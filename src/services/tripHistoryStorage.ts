import { LatLng, TripHistoryEntry, TripHistoryLeg, TripItinerary } from '../types/transit';
import { haversineDistance } from '../utils/geo';

export const TRIP_HISTORY_STORAGE_KEY = 'transit_libre_trip_history_v1';
export const MAX_TRIP_HISTORY_ENTRIES = 100;

function isValidLatLng(value: unknown): value is LatLng {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.lat === 'number' &&
    Number.isFinite(v.lat) &&
    typeof v.lng === 'number' &&
    Number.isFinite(v.lng)
  );
}

function isValidTripHistoryEntry(value: unknown): value is TripHistoryEntry {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    (v.source === 'auto-gps' || v.source === 'go') &&
    typeof v.startedAt === 'string' &&
    typeof v.endedAt === 'string' &&
    typeof v.durationMin === 'number' &&
    typeof v.distanceMeters === 'number' &&
    typeof v.lineId === 'string' &&
    typeof v.lineShortName === 'string' &&
    typeof v.lineColor === 'string' &&
    typeof v.mode === 'string' &&
    (v.directionIndex === 0 || v.directionIndex === 1) &&
    typeof v.fromStopName === 'string' &&
    typeof v.toStopName === 'string' &&
    isValidLatLng(v.fromCoords) &&
    isValidLatLng(v.toCoords) &&
    Array.isArray(v.gpsTrack)
  );
}

export function downsampleTrack(points: LatLng[], maxPoints = 80): LatLng[] {
  if (points.length <= maxPoints) return points.map((p) => ({ lat: p.lat, lng: p.lng }));
  const step = (points.length - 1) / (maxPoints - 1);
  const sampled: LatLng[] = [];
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.min(points.length - 1, Math.round(i * step));
    sampled.push({ lat: points[idx].lat, lng: points[idx].lng });
  }
  return sampled;
}

export function loadTripHistory(): TripHistoryEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(TRIP_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidTripHistoryEntry).slice(0, MAX_TRIP_HISTORY_ENTRIES);
  } catch {
    return [];
  }
}

export function saveTripHistory(entries: TripHistoryEntry[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      TRIP_HISTORY_STORAGE_KEY,
      JSON.stringify(entries.slice(0, MAX_TRIP_HISTORY_ENTRIES))
    );
  } catch {
    // Ignore storage quota errors
  }
}

function entryToLegs(entry: TripHistoryEntry): TripHistoryLeg[] {
  if (entry.legs && entry.legs.length > 0) return entry.legs;
  return [
    {
      lineId: entry.lineId,
      lineShortName: entry.lineShortName,
      lineLongName: entry.lineLongName,
      lineColor: entry.lineColor,
      mode: entry.mode,
      directionIndex: entry.directionIndex,
      directionHeadsign: entry.directionHeadsign,
      fromStopName: entry.fromStopName,
      toStopName: entry.toStopName,
      stopsCount: entry.stopsCount,
      distanceMeters: entry.distanceMeters,
      durationMin: entry.durationMin
    }
  ];
}

export function appendTripHistory(
  entry: TripHistoryEntry,
  current?: TripHistoryEntry[]
): TripHistoryEntry[] {
  const list = current ?? loadTripHistory();
  const entryStartMs = Date.parse(entry.startedAt);

  const isDuplicate = list.some((item) => {
    if (item.lineId !== entry.lineId || item.directionIndex !== entry.directionIndex) {
      return false;
    }
    const itemStartMs = Date.parse(item.startedAt);
    if (!Number.isFinite(entryStartMs) || !Number.isFinite(itemStartMs)) {
      return item.id === entry.id;
    }
    return Math.abs(itemStartMs - entryStartMs) < 120000;
  });

  if (isDuplicate) return list;

  // Auto-merge consecutive auto-gps rides into a single transfer trip (< 10 min, < 450 m)
  const latest = list[0];
  if (
    entry.source === 'auto-gps' &&
    latest &&
    latest.source === 'auto-gps' &&
    latest.lineId !== entry.lineId
  ) {
    const latestEndMs = Date.parse(latest.endedAt);
    const gapMs = entryStartMs - latestEndMs;
    const transferDist = haversineDistance(latest.toCoords, entry.fromCoords);
    if (Number.isFinite(gapMs) && gapMs >= 0 && gapMs <= 10 * 60000 && transferDist <= 450) {
      const mergedLegs = [...entryToLegs(latest), ...entryToLegs(entry)];
      const totalEndMs = Date.parse(entry.endedAt);
      const totalStartMs = Date.parse(latest.startedAt);
      const mergedDurationMin =
        Number.isFinite(totalStartMs) && Number.isFinite(totalEndMs)
          ? Math.max(1, Math.round((totalEndMs - totalStartMs) / 60000))
          : latest.durationMin + entry.durationMin;

      const merged: TripHistoryEntry = {
        ...latest,
        endedAt: entry.endedAt,
        durationMin: mergedDurationMin,
        distanceMeters: latest.distanceMeters + entry.distanceMeters,
        toStopName: entry.toStopName,
        toCoords: entry.toCoords,
        stopsCount: latest.stopsCount + entry.stopsCount,
        confidence: Number(((latest.confidence + entry.confidence) / 2).toFixed(2)),
        co2SavedGrams: latest.co2SavedGrams + entry.co2SavedGrams,
        gpsTrack: downsampleTrack([...latest.gpsTrack, ...entry.gpsTrack], 80),
        legs: mergedLegs
      };

      const updated = [merged, ...list.slice(1)].slice(0, MAX_TRIP_HISTORY_ENTRIES);
      saveTripHistory(updated);
      return updated;
    }
  }

  const normalizedEntry: TripHistoryEntry = entry.legs?.length
    ? entry
    : { ...entry, legs: entryToLegs(entry) };

  const updated = [normalizedEntry, ...list].slice(0, MAX_TRIP_HISTORY_ENTRIES);
  saveTripHistory(updated);
  return updated;
}

export function updateTripHistoryEntry(
  id: string,
  patch: Partial<
    Pick<
      TripHistoryEntry,
      'lineShortName' | 'fromStopName' | 'toStopName' | 'excludeFromPredictions' | 'note'
    >
  >,
  current?: TripHistoryEntry[]
): TripHistoryEntry[] {
  const list = current ?? loadTripHistory();
  const updated = list.map((item) => (item.id === id ? { ...item, ...patch } : item));
  saveTripHistory(updated);
  return updated;
}

function escapeCsvCell(value: string | number | boolean): string {
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportTripHistoryJson(entries: TripHistoryEntry[]): string {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      entries
    },
    null,
    2
  );
}

export function exportTripHistoryCsv(entries: TripHistoryEntry[]): string {
  const header = [
    'id',
    'source',
    'startedAt',
    'endedAt',
    'durationMin',
    'distanceMeters',
    'lineShortName',
    'mode',
    'fromStopName',
    'toStopName',
    'stopsCount',
    'co2SavedGrams'
  ].join(',');

  const rows = entries.map((e) =>
    [
      e.id,
      e.source,
      e.startedAt,
      e.endedAt,
      e.durationMin,
      e.distanceMeters,
      e.legs && e.legs.length > 1
        ? e.legs.map((l) => l.lineShortName).join(' > ')
        : e.lineShortName,
      e.mode,
      e.fromStopName,
      e.toStopName,
      e.stopsCount,
      e.co2SavedGrams
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [header, ...rows].join('\n');
}

export function importTripHistoryJson(
  rawJson: string,
  current?: TripHistoryEntry[]
): { entries: TripHistoryEntry[]; importedCount: number; error?: string } {
  const existing = current ?? loadTripHistory();
  try {
    const parsed: unknown = JSON.parse(rawJson);
    const rawList = Array.isArray(parsed)
      ? parsed
      : parsed &&
          typeof parsed === 'object' &&
          Array.isArray((parsed as { entries?: unknown }).entries)
        ? (parsed as { entries: unknown[] }).entries
        : null;

    if (!rawList) {
      return { entries: existing, importedCount: 0, error: 'Format JSON invalide.' };
    }

    const valid = rawList.filter(isValidTripHistoryEntry);
    if (valid.length === 0) {
      return { entries: existing, importedCount: 0, error: 'Aucun trajet valide trouvé.' };
    }

    const existingIds = new Set(existing.map((e) => e.id));
    const newOnes = valid.filter((e) => !existingIds.has(e.id));
    const merged = [...newOnes, ...existing]
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
      .slice(0, MAX_TRIP_HISTORY_ENTRIES);

    saveTripHistory(merged);
    return { entries: merged, importedCount: newOnes.length };
  } catch {
    return { entries: existing, importedCount: 0, error: 'Impossible de lire le fichier JSON.' };
  }
}

export function deleteTripHistoryEntry(
  id: string,
  current?: TripHistoryEntry[]
): TripHistoryEntry[] {
  const list = current ?? loadTripHistory();
  const updated = list.filter((item) => item.id !== id);
  saveTripHistory(updated);
  return updated;
}

export function clearTripHistory(): TripHistoryEntry[] {
  saveTripHistory([]);
  return [];
}

export interface TripHistoryStats {
  totalTrips: number;
  totalDistanceMeters: number;
  totalDurationMin: number;
  totalCo2SavedGrams: number;
  autoDetectedCount: number;
  topLine: { shortName: string; color: string; count: number } | null;
}

export function computeTripHistoryStats(entries: TripHistoryEntry[]): TripHistoryStats {
  if (entries.length === 0) {
    return {
      totalTrips: 0,
      totalDistanceMeters: 0,
      totalDurationMin: 0,
      totalCo2SavedGrams: 0,
      autoDetectedCount: 0,
      topLine: null
    };
  }

  let totalDistanceMeters = 0;
  let totalDurationMin = 0;
  let totalCo2SavedGrams = 0;
  let autoDetectedCount = 0;
  const lineCounts = new Map<string, { shortName: string; color: string; count: number }>();

  for (const entry of entries) {
    totalDistanceMeters += entry.distanceMeters;
    totalDurationMin += entry.durationMin;
    totalCo2SavedGrams += entry.co2SavedGrams;
    if (entry.source === 'auto-gps') autoDetectedCount += 1;

    const key = `${entry.lineShortName}::${entry.mode}`;
    const existing = lineCounts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      lineCounts.set(key, {
        shortName: entry.lineShortName,
        color: entry.lineColor,
        count: 1
      });
    }
  }

  let topLine: TripHistoryStats['topLine'] = null;
  for (const item of lineCounts.values()) {
    if (!topLine || item.count > topLine.count) {
      topLine = item;
    }
  }

  return {
    totalTrips: entries.length,
    totalDistanceMeters,
    totalDurationMin,
    totalCo2SavedGrams,
    autoDetectedCount,
    topLine
  };
}

export function createHistoryEntryFromGoTrip(
  trip: TripItinerary,
  startedAt: Date,
  endedAt: Date
): TripHistoryEntry | null {
  const transitLegs = trip.legs.filter((l) => l.type === 'transit' && l.line);
  if (transitLegs.length === 0) return null;

  const mainLeg = transitLegs.reduce((best, leg) =>
    leg.distanceMeters > best.distanceMeters ? leg : best
  );
  const line = mainLeg.line!;
  const dirIndex: 0 | 1 = mainLeg.directionIndex ?? 0;
  const dir = line.directions[dirIndex];

  const elapsedMin = Math.round((endedAt.getTime() - startedAt.getTime()) / 60000);
  const totalTransitDist = transitLegs.reduce((sum, l) => sum + l.distanceMeters, 0);
  const totalTransitStops = transitLegs.reduce((sum, l) => sum + (l.stopsCount ?? 1), 0);
  const firstTransit = transitLegs[0];
  const lastTransit = transitLegs[transitLegs.length - 1];

  const firstPt = firstTransit.polyline[0] ?? dir.stops[0];
  const lastPt =
    lastTransit.polyline[lastTransit.polyline.length - 1] ??
    dir.stops[dir.stops.length - 1] ??
    firstPt;

  if (!firstPt || !lastPt) return null;

  const combinedPoly = transitLegs.flatMap((l) => l.polyline);
  const distanceMeters = Math.max(
    Math.round(totalTransitDist),
    Math.round(haversineDistance(firstPt, lastPt))
  );

  const historyLegs: TripHistoryLeg[] = transitLegs.map((leg) => {
    const legLine = leg.line!;
    const legDirIdx: 0 | 1 = leg.directionIndex ?? 0;
    const legDir = legLine.directions[legDirIdx];
    return {
      lineId: legLine.id,
      lineShortName: legLine.shortName,
      lineLongName: legLine.longName,
      lineColor: legLine.color,
      mode: legLine.mode,
      directionIndex: legDirIdx,
      directionHeadsign: legDir?.headsign || leg.toName,
      fromStopName: leg.fromName,
      toStopName: leg.toName,
      stopsCount: Math.max(1, leg.stopsCount ?? 1),
      distanceMeters: Math.round(leg.distanceMeters),
      durationMin: Math.max(1, leg.durationMin)
    };
  });

  return {
    id: `go-${startedAt.getTime()}-${line.id}`,
    source: 'go',
    startedAt: startedAt.toISOString(),
    endedAt: endedAt.toISOString(),
    durationMin: Math.max(1, elapsedMin > 0 ? elapsedMin : trip.totalDurationMin),
    distanceMeters,
    lineId: line.id,
    lineShortName: line.shortName,
    lineLongName: line.longName,
    lineColor: line.color,
    mode: line.mode,
    directionIndex: dirIndex,
    directionHeadsign: dir?.headsign || lastTransit.toName,
    fromStopName: firstTransit.fromName,
    toStopName: lastTransit.toName,
    fromCoords: { lat: firstPt.lat, lng: firstPt.lng },
    toCoords: { lat: lastPt.lat, lng: lastPt.lng },
    stopsCount: Math.max(1, totalTransitStops),
    confidence: 1,
    co2SavedGrams: trip.co2SavedGrams || Math.round(distanceMeters * 0.14),
    gpsTrack: downsampleTrack(combinedPoly.length >= 2 ? combinedPoly : [firstPt, lastPt], 80),
    legs: historyLegs
  };
}

export function tripHistoryEntryToPreviewItinerary(entry: TripHistoryEntry): TripItinerary {
  const start = new Date(entry.startedAt);
  const end = new Date(entry.endedAt);
  const polyline = entry.gpsTrack.length >= 2 ? entry.gpsTrack : [entry.fromCoords, entry.toCoords];

  return {
    id: `history-preview-${entry.id}`,
    badgeLabel: entry.source === 'auto-gps' ? 'Détecté GPS' : 'Mode GO',
    totalDurationMin: entry.durationMin,
    walkDistanceMeters: 0,
    departureTime: Number.isNaN(start.getTime()) ? new Date() : start,
    arrivalTime: Number.isNaN(end.getTime()) ? new Date() : end,
    co2SavedGrams: entry.co2SavedGrams,
    legs: [
      {
        type: 'transit',
        durationMin: entry.durationMin,
        distanceMeters: entry.distanceMeters,
        fromName: entry.fromStopName,
        toName: entry.toStopName,
        polyline,
        directionIndex: entry.directionIndex,
        stopsCount: entry.stopsCount,
        departureTime: Number.isNaN(start.getTime()) ? undefined : start,
        arrivalTime: Number.isNaN(end.getTime()) ? undefined : end,
        line: {
          id: entry.lineId,
          shortName: entry.lineShortName,
          longName: entry.lineLongName,
          mode: entry.mode,
          color: entry.lineColor,
          source: 'preset',
          directions: [
            {
              id: `${entry.lineId}-d0`,
              headsign: entry.directionHeadsign,
              stops: [],
              polyline,
              frequencyPeakMin: 15,
              frequencyOffPeakMin: 25,
              firstDepartureHour: 5,
              lastDepartureHour: 23
            },
            {
              id: `${entry.lineId}-d1`,
              headsign: entry.fromStopName,
              stops: [],
              polyline: [...polyline].reverse(),
              frequencyPeakMin: 15,
              frequencyOffPeakMin: 25,
              firstDepartureHour: 5,
              lastDepartureHour: 23
            }
          ]
        }
      }
    ]
  };
}
