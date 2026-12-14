import {
  DetectedActiveTrip,
  GpsSample,
  LatLng,
  PredictedHabitTrip,
  Stop,
  TransitLine,
  TripHistoryEntry
} from '../types/transit';
import {
  angularDifferenceDeg,
  calculateBearing,
  computePolylineDistanceMeters,
  findNearestStop,
  haversineDistance,
  interpolateAlongPolyline,
  projectPointOntoPolyline
} from '../utils/geo';
import { getScheduleProvider } from './scheduleProvider';
import { downsampleTrack } from './tripHistoryStorage';

export interface LineDirectionMatch {
  line: TransitLine;
  directionIndex: 0 | 1;
  confidence: number;
  avgDistanceMeters: number;
  progressionMeters: number;
  speedMps: number;
  boardingStop: Stop;
  currentStop: Stop;
  nextStop: Stop | null;
  stopsPassedCount: number;
}

function lineKey(lineId: string, directionIndex: 0 | 1): string {
  return `${lineId}::${directionIndex}`;
}

function getEffectivePolyline(line: TransitLine, directionIndex: 0 | 1): LatLng[] {
  const dir = line.directions[directionIndex];
  if (dir.polyline.length >= 2) return dir.polyline;
  return dir.stops.map((s) => ({ lat: s.lat, lng: s.lng }));
}

function normalizeStopName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function isSameLineRef(
  entry: Pick<TripHistoryEntry, 'lineId' | 'lineShortName' | 'mode'>,
  line: TransitLine
): boolean {
  if (entry.lineId === line.id) return true;
  return (
    entry.mode === line.mode &&
    entry.lineShortName.trim().toLowerCase() === line.shortName.trim().toLowerCase()
  );
}

function circularMinutesDiff(aMin: number, bMin: number): number {
  const diff = Math.abs(aMin - bMin) % 1440;
  return diff > 720 ? 1440 - diff : diff;
}

function isWeekendDay(date: Date): boolean {
  const day = date.getDay();
  return day === 0 || day === 6;
}

export function scoreLineDirectionMatch(
  samples: GpsSample[],
  line: TransitLine,
  directionIndex: 0 | 1
): LineDirectionMatch | null {
  const dir = line.directions[directionIndex];
  const polyline = getEffectivePolyline(line, directionIndex);
  if (polyline.length < 2 || samples.length < 2) return null;

  const windowSamples = samples.slice(-20);
  const projections = windowSamples.map((s) => projectPointOntoPolyline(s, polyline));

  const avgDistanceMeters =
    projections.reduce((sum, p) => sum + p.distanceMeters, 0) / projections.length;
  const inCorridorCount = projections.filter((p) => p.distanceMeters <= 115).length;
  const inCorridorRatio = inCorridorCount / projections.length;

  if (avgDistanceMeters > 140 || inCorridorRatio < 0.6) {
    return null;
  }

  const firstAlong = projections[0].distanceAlongMeters;
  const lastAlong = projections[projections.length - 1].distanceAlongMeters;
  const progressionMeters = lastAlong - firstAlong;

  if (progressionMeters < 60) {
    return null;
  }

  let nonRetrogradePairs = 0;
  for (let i = 1; i < projections.length; i++) {
    if (projections[i].distanceAlongMeters - projections[i - 1].distanceAlongMeters >= -25) {
      nonRetrogradePairs += 1;
    }
  }
  const forwardRatio = nonRetrogradePairs / Math.max(1, projections.length - 1);

  // Heading alignment on segments with sufficient displacement
  const headingDiffs: number[] = [];
  for (let i = 1; i < windowSamples.length; i++) {
    const prev = windowSamples[i - 1];
    const curr = windowSamples[i];
    const dist = haversineDistance(prev, curr);
    if (dist >= 25) {
      const gpsBearing = calculateBearing(prev, curr);
      const segHeading = projections[i].segmentHeading;
      headingDiffs.push(angularDifferenceDeg(gpsBearing, segHeading));
    }
  }

  let headingScore = 0.7;
  if (headingDiffs.length > 0) {
    const avgHeadingDiff = headingDiffs.reduce((sum, d) => sum + d, 0) / headingDiffs.length;
    if (avgHeadingDiff <= 25) {
      headingScore = 1;
    } else if (avgHeadingDiff >= 90) {
      headingScore = 0;
    } else {
      headingScore = 1 - (avgHeadingDiff - 25) / 65;
    }
  }

  // Speed profile
  let totalTrackDist = 0;
  for (let i = 1; i < windowSamples.length; i++) {
    totalTrackDist += haversineDistance(windowSamples[i - 1], windowSamples[i]);
  }
  const dtSec = Math.max(
    1,
    (windowSamples[windowSamples.length - 1].timestamp - windowSamples[0].timestamp) / 1000
  );
  const validSpeeds = windowSamples
    .map((s) => s.speedMps)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0);

  const speedMps =
    validSpeeds.length > 0
      ? Math.max(
          totalTrackDist / dtSec,
          validSpeeds.reduce((sum, s) => sum + s, 0) / validSpeeds.length
        )
      : totalTrackDist / dtSec;

  let speedScore = 0.25;
  if (speedMps > 45) {
    speedScore = 0.1;
  } else if (speedMps > 36) {
    speedScore = 1 - ((speedMps - 36) / 9) * 0.9;
  } else if (speedMps >= 3.0) {
    speedScore = 1;
  } else if (speedMps >= 1.8) {
    speedScore = 0.65;
  }

  // Proximity & progression scores
  const proximityScore = Math.max(0, Math.min(1, 1 - avgDistanceMeters / 150)) * inCorridorRatio;
  const progressionNorm = Math.min(1, progressionMeters / 350);
  const progressionScore = progressionNorm * forwardRatio;

  // Ordered stops passed check
  const stops = dir.stops;
  let stopsPassedCount = 0;
  let lastMatchedStopIdx = -1;
  if (stops.length >= 2) {
    for (const s of windowSamples) {
      const nearest = findNearestStop(stops, s);
      if (nearest && nearest.distanceMeters <= 85 && nearest.index > lastMatchedStopIdx) {
        lastMatchedStopIdx = nearest.index;
        stopsPassedCount += 1;
      }
    }
  }

  const stopBonus = stopsPassedCount >= 2 ? 0.05 : 0;
  const rawConfidence =
    0.4 * proximityScore +
    0.25 * progressionScore +
    0.2 * headingScore +
    0.15 * speedScore +
    stopBonus;
  const confidence = Math.max(0, Math.min(0.99, rawConfidence));

  const fallbackStart: Stop = {
    id: `${line.id}-${directionIndex}-start`,
    name: dir.stops[0]?.name ?? 'Départ',
    lat: polyline[0].lat,
    lng: polyline[0].lng
  };
  const fallbackEnd: Stop = {
    id: `${line.id}-${directionIndex}-end`,
    name: dir.headsign || 'Terminus',
    lat: polyline[polyline.length - 1].lat,
    lng: polyline[polyline.length - 1].lng
  };

  const boardingStop =
    stops.length > 0 ? (findNearestStop(stops, samples[0])?.stop ?? fallbackStart) : fallbackStart;

  const currentNearest =
    stops.length > 0 ? findNearestStop(stops, windowSamples[windowSamples.length - 1]) : null;
  const currentStop = currentNearest?.stop ?? fallbackEnd;
  const nextStop =
    currentNearest && currentNearest.index + 1 < stops.length
      ? stops[currentNearest.index + 1]
      : null;

  return {
    line,
    directionIndex,
    confidence,
    avgDistanceMeters,
    progressionMeters,
    speedMps,
    boardingStop,
    currentStop,
    nextStop,
    stopsPassedCount
  };
}

export function predictAlightingStopFromHistory(
  line: TransitLine,
  directionIndex: 0 | 1,
  boardingStop: Stop,
  history: TripHistoryEntry[],
  now: Date
): Stop | null {
  const dir = line.directions[directionIndex];
  const stops = dir.stops;
  if (stops.length < 2) return null;

  const boardingIdx = stops.findIndex(
    (s) =>
      s.id === boardingStop.id || normalizeStopName(s.name) === normalizeStopName(boardingStop.name)
  );
  const effectiveBoardingIdx = boardingIdx >= 0 ? boardingIdx : 0;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const stopScores = new Map<string, { stop: Stop; score: number }>();

  for (const entry of history) {
    if (entry.excludeFromPredictions) continue;
    if (!isSameLineRef(entry, line) || entry.directionIndex !== directionIndex) continue;

    const sameOrigin =
      normalizeStopName(entry.fromStopName) === normalizeStopName(boardingStop.name) ||
      haversineDistance(entry.fromCoords, boardingStop) <= 350;
    if (!sameOrigin) continue;

    const destIdx = stops.findIndex(
      (s) =>
        normalizeStopName(s.name) === normalizeStopName(entry.toStopName) ||
        haversineDistance(s, entry.toCoords) <= 220
    );
    if (destIdx <= effectiveBoardingIdx) continue;

    const destStop = stops[destIdx];
    const entryDate = new Date(entry.startedAt);
    let timeWeight = 1;
    if (!Number.isNaN(entryDate.getTime())) {
      const entryMin = entryDate.getHours() * 60 + entryDate.getMinutes();
      const diff = circularMinutesDiff(nowMinutes, entryMin);
      timeWeight = diff <= 120 ? 1.8 : diff <= 240 ? 1.2 : 0.8;
    }

    const existing = stopScores.get(destStop.id);
    if (existing) {
      existing.score += timeWeight;
    } else {
      stopScores.set(destStop.id, { stop: destStop, score: timeWeight });
    }
  }

  let best: { stop: Stop; score: number } | null = null;
  for (const candidate of stopScores.values()) {
    if (!best || candidate.score > best.score) {
      best = candidate;
    }
  }
  return best?.stop ?? null;
}

export function predictTripsFromLocation(
  location: LatLng,
  history: TripHistoryEntry[],
  lines: TransitLine[],
  now: Date,
  maxResults = 2
): PredictedHabitTrip[] {
  if (history.length === 0) return [];

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const nowWeekend = isWeekendDay(now);

  interface HabitCluster {
    entries: TripHistoryEntry[];
    representative: TripHistoryEntry;
    minOriginDist: number;
    timeMatchedCount: number;
    bestTimeScore: number;
    latestTs: number;
  }

  const clusters: HabitCluster[] = [];

  for (const entry of history) {
    if (entry.excludeFromPredictions) continue;
    const originDist = haversineDistance(location, entry.fromCoords);
    if (originDist > 450) continue;

    const entryDate = new Date(entry.startedAt);
    const entryTs = Number.isNaN(entryDate.getTime()) ? 0 : entryDate.getTime();
    const entryMin = Number.isNaN(entryDate.getTime())
      ? nowMinutes
      : entryDate.getHours() * 60 + entryDate.getMinutes();
    const timeDiff = circularMinutesDiff(nowMinutes, entryMin);
    const sameDayType = Number.isNaN(entryDate.getTime())
      ? true
      : isWeekendDay(entryDate) === nowWeekend;

    const timeScore = Math.max(0, 1 - timeDiff / 180) * (sameDayType ? 1 : 0.65);

    const existing = clusters.find((c) => {
      const rep = c.representative;
      const sameLine =
        (rep.lineId === entry.lineId ||
          (rep.lineShortName.toLowerCase() === entry.lineShortName.toLowerCase() &&
            rep.mode === entry.mode)) &&
        rep.directionIndex === entry.directionIndex;
      if (!sameLine) return false;

      const sameDest =
        normalizeStopName(rep.toStopName) === normalizeStopName(entry.toStopName) ||
        haversineDistance(rep.toCoords, entry.toCoords) <= 350;
      return sameDest;
    });

    if (existing) {
      existing.entries.push(entry);
      existing.minOriginDist = Math.min(existing.minOriginDist, originDist);
      if (timeDiff <= 120) existing.timeMatchedCount += 1;
      existing.bestTimeScore = Math.max(existing.bestTimeScore, timeScore);
      if (entryTs > existing.latestTs) {
        existing.latestTs = entryTs;
        existing.representative = entry;
      }
    } else {
      clusters.push({
        entries: [entry],
        representative: entry,
        minOriginDist: originDist,
        timeMatchedCount: timeDiff <= 120 ? 1 : 0,
        bestTimeScore: timeScore,
        latestTs: entryTs
      });
    }
  }

  const scored: PredictedHabitTrip[] = clusters.map((cluster) => {
    const rep = cluster.representative;
    const occurrences = cluster.entries.length;

    const originScore = Math.max(0, 1 - cluster.minOriginDist / 450);
    const freqScore = Math.min(1, occurrences / 4);
    const ageDays = Math.max(0, (now.getTime() - cluster.latestTs) / 86400000);
    const recencyScore = Math.max(0.2, 1 - ageDays / 30);
    const freqRecencyScore = 0.65 * freqScore + 0.35 * recencyScore;

    const confidence = Math.min(
      0.99,
      0.35 * originScore + 0.35 * cluster.bestTimeScore + 0.3 * freqRecencyScore
    );

    const avgDuration = Math.max(
      1,
      Math.round(
        cluster.entries.reduce((sum, e) => sum + e.durationMin, 0) / cluster.entries.length
      )
    );

    let reasonLabel = 'Déjà effectué depuis cette zone';
    if (cluster.timeMatchedCount > 0 && occurrences >= 2) {
      reasonLabel = `Trajet habituel à cette heure • ${occurrences}×`;
    } else if (occurrences >= 2) {
      reasonLabel = `Trajet fréquent depuis ici • ${occurrences}×`;
    } else if (cluster.timeMatchedCount > 0) {
      reasonLabel = 'Effectué à cette heure récemment';
    }

    const matchedLine = lines.find((l) => isSameLineRef(rep, l));
    let nextDepartureMin: number | undefined;
    if (matchedLine) {
      const dir = matchedLine.directions[rep.directionIndex];
      const nearest = findNearestStop(dir.stops, rep.fromCoords);
      const stopIdx = nearest?.index ?? 0;
      const deps = getScheduleProvider().getUpcomingDepartures(
        matchedLine,
        rep.directionIndex,
        stopIdx,
        now,
        1
      );
      if (deps.length > 0) {
        nextDepartureMin = deps[0].minutesAway;
      }
    }

    return {
      id: `pred-${rep.lineId}-${rep.directionIndex}-${normalizeStopName(rep.toStopName)}`,
      lineId: rep.lineId,
      lineShortName: rep.lineShortName,
      lineColor: rep.lineColor,
      mode: rep.mode,
      directionIndex: rep.directionIndex,
      directionHeadsign: rep.directionHeadsign,
      fromStopName: rep.fromStopName,
      toStopName: rep.toStopName,
      fromCoords: rep.fromCoords,
      toCoords: rep.toCoords,
      occurrences,
      confidence,
      typicalDurationMin: avgDuration,
      reasonLabel,
      matchedLine,
      nextDepartureMin
    };
  });

  return scored.sort((a, b) => b.confidence - a.confidence).slice(0, maxResults);
}

export class TripRecognitionTracker {
  private samples: GpsSample[] = [];
  private activeTrip: DetectedActiveTrip | null = null;
  private lockedLineKey: string | null = null;
  private dismissedLineKeys: Set<string> = new Set();
  private offRouteCount = 0;
  private lastSignificantMoveTs = 0;
  private lastSignificantPos: LatLng | null = null;
  private lowSpeedSinceTs: number | null = null;
  private rideTrack: LatLng[] = [];

  getActiveTrip(): DetectedActiveTrip | null {
    return this.activeTrip;
  }

  reset(): void {
    this.samples = [];
    this.activeTrip = null;
    this.lockedLineKey = null;
    this.dismissedLineKeys.clear();
    this.offRouteCount = 0;
    this.lastSignificantMoveTs = 0;
    this.lastSignificantPos = null;
    this.lowSpeedSinceTs = null;
    this.rideTrack = [];
  }

  dismissCurrentDetection(): void {
    if (this.lockedLineKey) {
      this.dismissedLineKeys.add(this.lockedLineKey);
    }
    this.activeTrip = null;
    this.lockedLineKey = null;
    this.offRouteCount = 0;
    this.lowSpeedSinceTs = null;
    this.rideTrack = [];
  }

  switchActiveLine(
    line: TransitLine,
    directionIndex: 0 | 1,
    history: TripHistoryEntry[],
    now: Date
  ): DetectedActiveTrip | null {
    if (!this.activeTrip) return null;
    const dir = line.directions[directionIndex];
    const stops = dir.stops;
    const firstPt = this.rideTrack[0] ?? {
      lat: this.activeTrip.boardingStop.lat,
      lng: this.activeTrip.boardingStop.lng
    };
    const lastPt = this.rideTrack[this.rideTrack.length - 1] ?? {
      lat: this.activeTrip.currentStop.lat,
      lng: this.activeTrip.currentStop.lng
    };

    const boardingStop = findNearestStop(stops, firstPt)?.stop ?? this.activeTrip.boardingStop;
    const currentNearest = findNearestStop(stops, lastPt);
    const currentStop = currentNearest?.stop ?? this.activeTrip.currentStop;
    const nextStop =
      currentNearest && currentNearest.index + 1 < stops.length
        ? stops[currentNearest.index + 1]
        : null;

    this.lockedLineKey = lineKey(line.id, directionIndex);
    this.dismissedLineKeys.delete(this.lockedLineKey);

    this.activeTrip = {
      ...this.activeTrip,
      line,
      directionIndex,
      boardingStop,
      currentStop,
      nextStop,
      predictedAlightingStop: predictAlightingStopFromHistory(
        line,
        directionIndex,
        boardingStop,
        history,
        now
      )
    };

    return this.activeTrip;
  }

  upgradeLineReference(updatedLine: TransitLine): DetectedActiveTrip | null {
    if (!this.activeTrip || this.activeTrip.line.id !== updatedLine.id) {
      return this.activeTrip;
    }

    const dir = updatedLine.directions[this.activeTrip.directionIndex];
    const stops = dir.stops;
    const firstPt = this.rideTrack[0] ?? {
      lat: this.activeTrip.boardingStop.lat,
      lng: this.activeTrip.boardingStop.lng
    };
    const lastPt = this.rideTrack[this.rideTrack.length - 1] ?? {
      lat: this.activeTrip.currentStop.lat,
      lng: this.activeTrip.currentStop.lng
    };

    const boardingStop = findNearestStop(stops, firstPt)?.stop ?? this.activeTrip.boardingStop;
    const currentNearest = findNearestStop(stops, lastPt);
    const currentStop = currentNearest?.stop ?? this.activeTrip.currentStop;
    const nextStop =
      currentNearest && currentNearest.index + 1 < stops.length
        ? stops[currentNearest.index + 1]
        : null;

    this.offRouteCount = 0;
    this.activeTrip = {
      ...this.activeTrip,
      line: updatedLine,
      boardingStop,
      currentStop,
      nextStop
    };
    return this.activeTrip;
  }

  finalizeCurrentTrip(endTimestamp?: number): TripHistoryEntry | null {
    const active = this.activeTrip;
    if (!active) return null;

    const endTs =
      endTimestamp ?? this.samples[this.samples.length - 1]?.timestamp ?? active.startedAt + 60000;
    const durationMin = Math.max(1, Math.round((endTs - active.startedAt) / 60000));
    const distanceMeters = Math.round(active.distanceMeters);

    const dir = active.line.directions[active.directionIndex];
    const stops = dir.stops;
    const startIdx = stops.findIndex((s) => s.id === active.boardingStop.id);
    const endIdx = stops.findIndex((s) => s.id === active.currentStop.id);
    const stopsCount = startIdx >= 0 && endIdx >= startIdx ? Math.max(1, endIdx - startIdx) : 1;

    const entry: TripHistoryEntry = {
      id: `auto-${active.startedAt}-${active.line.id}`,
      source: 'auto-gps',
      startedAt: new Date(active.startedAt).toISOString(),
      endedAt: new Date(endTs).toISOString(),
      durationMin,
      distanceMeters,
      lineId: active.line.id,
      lineShortName: active.line.shortName,
      lineLongName: active.line.longName,
      lineColor: active.line.color,
      mode: active.line.mode,
      directionIndex: active.directionIndex,
      directionHeadsign: dir.headsign,
      fromStopName: active.boardingStop.name,
      toStopName: active.currentStop.name,
      fromCoords: { lat: active.boardingStop.lat, lng: active.boardingStop.lng },
      toCoords: { lat: active.currentStop.lat, lng: active.currentStop.lng },
      stopsCount,
      confidence: Number(active.confidence.toFixed(2)),
      co2SavedGrams: Math.round(distanceMeters * 0.14),
      gpsTrack: downsampleTrack(
        this.rideTrack.length >= 2
          ? this.rideTrack
          : [
              { lat: active.boardingStop.lat, lng: active.boardingStop.lng },
              { lat: active.currentStop.lat, lng: active.currentStop.lng }
            ],
        80
      )
    };

    this.activeTrip = null;
    this.lockedLineKey = null;
    this.offRouteCount = 0;
    this.lowSpeedSinceTs = null;
    this.rideTrack = [];

    if (distanceMeters < 250) {
      return null;
    }

    return entry;
  }

  pushSample(
    sample: GpsSample,
    lines: TransitLine[],
    history: TripHistoryEntry[]
  ): { activeTrip: DetectedActiveTrip | null; completedTrip: TripHistoryEntry | null } {
    if (sample.accuracy !== undefined && sample.accuracy > 120) {
      return { activeTrip: this.activeTrip, completedTrip: null };
    }

    const lastSample = this.samples[this.samples.length - 1];
    if (lastSample) {
      if (sample.timestamp <= lastSample.timestamp) {
        return { activeTrip: this.activeTrip, completedTrip: null };
      }
      const dist = haversineDistance(lastSample, sample);
      const dtSec = (sample.timestamp - lastSample.timestamp) / 1000;
      const impliedSpeed = dist / Math.max(0.5, dtSec);
      if (impliedSpeed > 55 && dist > 500) {
        return { activeTrip: this.activeTrip, completedTrip: null };
      }
    }

    this.samples.push(sample);
    if (this.samples.length > 40) {
      this.samples = this.samples.slice(-40);
    }

    if (!this.lastSignificantPos) {
      this.lastSignificantPos = { lat: sample.lat, lng: sample.lng };
      this.lastSignificantMoveTs = sample.timestamp;
    } else if (haversineDistance(this.lastSignificantPos, sample) >= 25) {
      this.lastSignificantPos = { lat: sample.lat, lng: sample.lng };
      this.lastSignificantMoveTs = sample.timestamp;
    }

    const now = new Date(sample.timestamp);

    // Score all non-dismissed (line, direction) pairs
    const candidates: LineDirectionMatch[] = [];
    for (const line of lines) {
      for (const dirIdx of [0, 1] as const) {
        const key = lineKey(line.id, dirIdx);
        if (this.dismissedLineKeys.has(key)) continue;
        const match = scoreLineDirectionMatch(this.samples, line, dirIdx);
        if (match) candidates.push(match);
      }
    }
    candidates.sort((a, b) => b.confidence - a.confidence);

    // If not currently in an active trip, check activation criteria
    if (!this.activeTrip) {
      const top = candidates[0];
      if (!top) {
        return { activeTrip: null, completedTrip: null };
      }

      const trackDist = computePolylineDistanceMeters([...this.samples]);
      if (
        this.samples.length >= 3 &&
        trackDist >= 180 &&
        top.confidence >= 0.56 &&
        (top.speedMps >= 2.4 || top.stopsPassedCount >= 2)
      ) {
        this.lockedLineKey = lineKey(top.line.id, top.directionIndex);
        this.offRouteCount = 0;
        this.lowSpeedSinceTs = null;
        this.rideTrack = this.samples.map((s) => ({ lat: s.lat, lng: s.lng }));

        const alternatives = candidates
          .slice(1)
          .filter((c) => c.confidence >= 0.48)
          .slice(0, 2)
          .map((c) => ({
            line: c.line,
            directionIndex: c.directionIndex,
            confidence: c.confidence
          }));

        this.activeTrip = {
          line: top.line,
          directionIndex: top.directionIndex,
          confidence: top.confidence,
          boardingStop: top.boardingStop,
          currentStop: top.currentStop,
          nextStop: top.nextStop,
          predictedAlightingStop: predictAlightingStopFromHistory(
            top.line,
            top.directionIndex,
            top.boardingStop,
            history,
            now
          ),
          startedAt: this.samples[0].timestamp,
          distanceMeters: trackDist,
          speedKmh: Math.round(top.speedMps * 3.6),
          samplesCount: this.samples.length,
          gpsTrack: downsampleTrack(this.rideTrack, 80),
          alternatives
        };
      }

      return { activeTrip: this.activeTrip, completedTrip: null };
    }

    // Active trip tracking
    this.rideTrack.push({ lat: sample.lat, lng: sample.lng });
    const rideDist = computePolylineDistanceMeters([...this.rideTrack]);

    const lockedMatch = candidates.find(
      (c) => lineKey(c.line.id, c.directionIndex) === this.lockedLineKey
    );
    const top = candidates[0];

    let chosenMatch = lockedMatch ?? null;
    if (
      top &&
      lineKey(top.line.id, top.directionIndex) !== this.lockedLineKey &&
      (!lockedMatch || top.confidence >= lockedMatch.confidence + 0.14)
    ) {
      chosenMatch = top;
      this.lockedLineKey = lineKey(top.line.id, top.directionIndex);
    }

    const activeLine = chosenMatch?.line ?? this.activeTrip.line;
    const activeDirIdx = chosenMatch?.directionIndex ?? this.activeTrip.directionIndex;
    const poly = getEffectivePolyline(activeLine, activeDirIdx);
    const currentProj = projectPointOntoPolyline(sample, poly);

    if (currentProj.distanceMeters > 180) {
      this.offRouteCount += 1;
    } else {
      this.offRouteCount = 0;
    }

    const instantSpeedMps =
      typeof sample.speedMps === 'number' && Number.isFinite(sample.speedMps)
        ? sample.speedMps
        : lastSample
          ? haversineDistance(lastSample, sample) /
            Math.max(1, (sample.timestamp - lastSample.timestamp) / 1000)
          : 0;

    if (instantSpeedMps < 1.6 && currentProj.distanceMeters > 70) {
      if (this.lowSpeedSinceTs === null) {
        this.lowSpeedSinceTs = sample.timestamp;
      }
    } else {
      this.lowSpeedSinceTs = null;
    }

    const stationaryDurationMs = sample.timestamp - this.lastSignificantMoveTs;
    const stops = activeLine.directions[activeDirIdx].stops;
    const lastStop = stops[stops.length - 1];
    const nearTerminus = Boolean(lastStop) && haversineDistance(sample, lastStop) < 80;

    const shouldFinalize =
      this.offRouteCount >= 2 ||
      stationaryDurationMs >= 150000 ||
      (this.lowSpeedSinceTs !== null && sample.timestamp - this.lowSpeedSinceTs >= 90000) ||
      (nearTerminus && stationaryDurationMs >= 45000);

    if (shouldFinalize) {
      const completed = this.finalizeCurrentTrip(sample.timestamp);
      return { activeTrip: null, completedTrip: completed };
    }

    // Update active trip state
    const currentNearest = stops.length > 0 ? findNearestStop(stops, sample) : null;
    const currentStop =
      chosenMatch?.currentStop ?? currentNearest?.stop ?? this.activeTrip.currentStop;
    const nextStop =
      chosenMatch?.nextStop ??
      (currentNearest && currentNearest.index + 1 < stops.length
        ? stops[currentNearest.index + 1]
        : null);

    const alternatives = candidates
      .filter(
        (c) => lineKey(c.line.id, c.directionIndex) !== this.lockedLineKey && c.confidence >= 0.48
      )
      .slice(0, 2)
      .map((c) => ({
        line: c.line,
        directionIndex: c.directionIndex,
        confidence: c.confidence
      }));

    this.activeTrip = {
      ...this.activeTrip,
      line: activeLine,
      directionIndex: activeDirIdx,
      confidence: chosenMatch?.confidence ?? this.activeTrip.confidence,
      currentStop,
      nextStop,
      predictedAlightingStop:
        this.activeTrip.predictedAlightingStop ??
        predictAlightingStopFromHistory(
          activeLine,
          activeDirIdx,
          this.activeTrip.boardingStop,
          history,
          now
        ),
      distanceMeters: Math.max(this.activeTrip.distanceMeters, rideDist),
      speedKmh: Math.round((chosenMatch?.speedMps ?? instantSpeedMps) * 3.6),
      samplesCount: this.rideTrack.length,
      gpsTrack: downsampleTrack(this.rideTrack, 80),
      alternatives
    };

    return { activeTrip: this.activeTrip, completedTrip: null };
  }
}

export function generateSimulatedGpsRide(
  line: TransitLine,
  directionIndex: 0 | 1,
  startTimestamp: number
): GpsSample[] {
  const dir = line.directions[directionIndex];
  const poly = getEffectivePolyline(line, directionIndex);
  if (poly.length < 2) return [];

  const totalLen = computePolylineDistanceMeters(poly);
  const targetFrac =
    dir.stops.length >= 6
      ? Math.min(0.85, 5 / (dir.stops.length - 1))
      : Math.min(0.9, totalLen > 2500 ? 2200 / totalLen : 0.85);

  const ridePointsCount = 14;
  const samples: GpsSample[] = [];
  const stepMs = 15000;

  for (let i = 0; i < ridePointsCount; i++) {
    const frac = (i / (ridePointsCount - 1)) * targetFrac;
    const pt = interpolateAlongPolyline(poly, frac);
    samples.push({
      lat: pt.lat,
      lng: pt.lng,
      timestamp: startTimestamp + i * stepMs,
      accuracy: 8,
      speedMps: 7.8,
      heading: pt.heading
    });
  }

  // Add 3 off-route walking points (>180m from polyline) to trigger automatic alighting
  const last = samples[samples.length - 1];
  const dLatPerMeter = 1 / 111320;
  const dLngPerMeter = 1 / Math.max(1, 111320 * Math.cos((last.lat * Math.PI) / 180));

  const headingPlus = (((last.heading ?? 0) + 90) * Math.PI) / 180;
  const headingMinus = (((last.heading ?? 0) - 90) * Math.PI) / 180;
  const probePlus = {
    lat: last.lat + Math.cos(headingPlus) * 260 * dLatPerMeter,
    lng: last.lng + Math.sin(headingPlus) * 260 * dLngPerMeter
  };
  const probeMinus = {
    lat: last.lat + Math.cos(headingMinus) * 260 * dLatPerMeter,
    lng: last.lng + Math.sin(headingMinus) * 260 * dLngPerMeter
  };
  const perpRad =
    projectPointOntoPolyline(probePlus, poly).distanceMeters >=
    projectPointOntoPolyline(probeMinus, poly).distanceMeters
      ? headingPlus
      : headingMinus;

  const walkOffsets = [120, 230, 320];
  walkOffsets.forEach((offsetMeters, idx) => {
    samples.push({
      lat: last.lat + Math.cos(perpRad) * offsetMeters * dLatPerMeter,
      lng: last.lng + Math.sin(perpRad) * offsetMeters * dLngPerMeter,
      timestamp: startTimestamp + (ridePointsCount + idx) * stepMs,
      accuracy: 10,
      speedMps: 1.3,
      heading: ((last.heading ?? 0) + 90) % 360
    });
  });

  return samples;
}
