import {
  LatLng,
  LineDirection,
  TransitLine,
  TripItinerary,
  TripLeg,
  UserSettings
} from '../types/transit';
import { computePolylineDistanceMeters, haversineDistance } from '../utils/geo';
import { fetchFullOsmRelation, fetchOsmTransitLines, fetchOsrmRoute } from './osmService';
import { getUpcomingDepartures } from './scheduleEngine';

interface StopCandidate {
  line: TransitLine;
  directionIndex: 0 | 1;
  stopIndex: number;
  stopName: string;
  lat: number;
  lng: number;
  walkMeters: number;
}

function findNearbyStopCandidates(
  point: LatLng,
  lines: TransitLine[],
  maxWalkMeters: number
): StopCandidate[] {
  const candidates: StopCandidate[] = [];
  for (const line of lines) {
    for (const dirIndex of [0, 1] as const) {
      const stops = line.directions[dirIndex].stops;
      let bestIdx = -1;
      let bestDist = Infinity;
      for (let i = 0; i < stops.length; i++) {
        const d = haversineDistance(point, stops[i]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0 && bestDist <= maxWalkMeters) {
        candidates.push({
          line,
          directionIndex: dirIndex,
          stopIndex: bestIdx,
          stopName: stops[bestIdx].name,
          lat: stops[bestIdx].lat,
          lng: stops[bestIdx].lng,
          walkMeters: bestDist
        });
      }
    }
  }
  return candidates.sort((a, b) => a.walkMeters - b.walkMeters);
}

export function estimateRideMin(
  line: TransitLine,
  stopsCount: number,
  directSegmentMeters: number,
  polyline: LatLng[]
): number {
  const polyMeters = computePolylineDistanceMeters(polyline);
  const routeMeters = Math.max(directSegmentMeters * 1.22, polyMeters);
  const safeStops = Math.max(1, stopsCount);
  const avgStopSpacing = routeMeters / safeStops;

  let speedKmh = 17;
  if (line.mode === 'metro') speedKmh = 30;
  else if (line.mode === 'tram') speedKmh = 20;
  else if (line.mode === 'rail') speedKmh = 60;
  else if (routeMeters > 6000 || avgStopSpacing > 1800) {
    speedKmh = routeMeters > 12000 ? 46 : 38;
  }

  const dwellMin = safeStops * 0.55;
  const distanceBasedMin = Math.round((routeMeters / 1000 / speedKmh) * 60 + dwellMin + 1);
  const stopsBasedMin = Math.round(
    safeStops * (line.mode === 'metro' ? 1.5 : line.mode === 'tram' ? 1.8 : 1.7)
  );
  return Math.max(2, distanceBasedMin, stopsBasedMin);
}

function sliceDirectionPolyline(dir: LineDirection, fromIdx: number, toIdx: number): LatLng[] {
  const stopsSlice = dir.stops.slice(fromIdx, toIdx + 1).map((s) => ({ lat: s.lat, lng: s.lng }));
  if (dir.polyline.length < 4 || dir.stops.length < 2) {
    return stopsSlice;
  }

  const startStop = dir.stops[fromIdx];
  const endStop = dir.stops[toIdx];
  let bestPolyStart = 0;
  let bestPolyStartDist = Infinity;
  let bestPolyEnd = dir.polyline.length - 1;
  let bestPolyEndDist = Infinity;

  for (let i = 0; i < dir.polyline.length; i++) {
    const dStart = haversineDistance(dir.polyline[i], startStop);
    if (dStart < bestPolyStartDist) {
      bestPolyStartDist = dStart;
      bestPolyStart = i;
    }
    const dEnd = haversineDistance(dir.polyline[i], endStop);
    if (dEnd < bestPolyEndDist) {
      bestPolyEndDist = dEnd;
      bestPolyEnd = i;
    }
  }

  if (bestPolyStart < bestPolyEnd) {
    return dir.polyline.slice(bestPolyStart, bestPolyEnd + 1);
  }
  return stopsSlice;
}

export async function planTripsAsync(
  origin: LatLng,
  originName: string,
  dest: LatLng,
  destName: string,
  baseLines: TransitLine[],
  settings: UserSettings,
  targetTime: Date
): Promise<TripItinerary[]> {
  const walkSpeed = Math.max(50, settings.walkSpeedMpm);
  const directMeters = haversineDistance(origin, dest);

  // Always fetch live OSM 0.6 lines at origin & dest so cross-city trips find shared lines
  const [originOsm, destOsm, bikeOsrm, walkOsrm] = await Promise.all([
    fetchOsmTransitLines(origin, 1000),
    fetchOsmTransitLines(dest, 1000),
    directMeters <= 20000 ? fetchOsrmRoute(origin, dest, 'bike') : Promise.resolve(null),
    directMeters <= 10000 ? fetchOsrmRoute(origin, dest, 'foot') : Promise.resolve(null)
  ]);

  const mergedMap = new Map<string, TransitLine>();
  for (const l of baseLines) mergedMap.set(l.id, l);
  for (const l of originOsm.lines) mergedMap.set(l.id, l);
  for (const l of destOsm.lines) {
    if (!mergedMap.has(l.id)) mergedMap.set(l.id, l);
  }

  // Enrich up to 4 shared lines (present near both origin & dest) with full terminus-to-terminus stops
  const originLineIds = new Set(originOsm.lines.map((l) => l.id));
  const sharedIds = destOsm.lines
    .filter((l) => originLineIds.has(l.id))
    .map((l) => l.id)
    .slice(0, 4);

  const enrichTargets =
    sharedIds.length > 0
      ? sharedIds
      : originOsm.lines.slice(0, 2).map((l) => l.id);

  await Promise.all(
    enrichTargets.map(async (id) => {
      const line = mergedMap.get(id);
      if (!line) return;
      const [d0, d1] = await Promise.all([
        line.directions[0].osmRelationId && !line.directions[0].isFullLoaded
          ? fetchFullOsmRelation(line.directions[0].osmRelationId, line.mode, line.shortName)
          : Promise.resolve(null),
        line.directions[1].osmRelationId && !line.directions[1].isFullLoaded
          ? fetchFullOsmRelation(line.directions[1].osmRelationId, line.mode, line.shortName)
          : Promise.resolve(null)
      ]);
      if (d0 || d1) {
        mergedMap.set(id, {
          ...line,
          directions: [d0 ?? line.directions[0], d1 ?? line.directions[1]]
        });
      }
    })
  );

  const allLines = Array.from(mergedMap.values());

  const transitItineraries: TripItinerary[] = [];

  // 1. Direct transit routes (1 line)
  const originCandidates = findNearbyStopCandidates(origin, allLines, 1400);

  for (const start of originCandidates) {
    const dir = start.line.directions[start.directionIndex];
    let bestDestIdx = -1;
    let bestDestWalk = Infinity;

    for (let i = start.stopIndex + 1; i < dir.stops.length; i++) {
      const d = haversineDistance(dir.stops[i], dest);
      if (d < bestDestWalk) {
        bestDestWalk = d;
        bestDestIdx = i;
      }
    }

    if (bestDestIdx <= start.stopIndex || bestDestWalk > 1400) continue;

    const walk1Min = Math.max(1, Math.round(start.walkMeters / walkSpeed));
    const arrivalAtStop = new Date(targetTime.getTime() + walk1Min * 60000);
    const deps = getUpcomingDepartures(
      start.line,
      start.directionIndex,
      start.stopIndex,
      arrivalAtStop,
      2
    );
    if (deps.length === 0) continue;

    const chosenDep = deps[0];
    const segmentPolyline = sliceDirectionPolyline(dir, start.stopIndex, bestDestIdx);
    const directSegmentMeters = haversineDistance(start, dir.stops[bestDestIdx]);
    const rideMin = estimateRideMin(
      start.line,
      bestDestIdx - start.stopIndex,
      directSegmentMeters,
      segmentPolyline
    );
    const alightTime = new Date(chosenDep.estimatedTime.getTime() + rideMin * 60000);
    const walk2Min = Math.max(1, Math.round(bestDestWalk / walkSpeed));
    const finalArrival = new Date(alightTime.getTime() + walk2Min * 60000);
    const totalDurationMin = Math.max(
      1,
      Math.round((finalArrival.getTime() - targetTime.getTime()) / 60000)
    );

    const segmentStops = dir.stops.slice(start.stopIndex, bestDestIdx + 1);
    const legs: TripLeg[] = [];

    if (start.walkMeters > 35) {
      legs.push({
        type: 'walk',
        durationMin: walk1Min,
        distanceMeters: Math.round(start.walkMeters),
        fromName: originName,
        toName: start.stopName,
        polyline: [origin, { lat: start.lat, lng: start.lng }]
      });
    }

    legs.push({
      type: 'transit',
      durationMin: rideMin,
      distanceMeters: Math.round(directSegmentMeters),
      fromName: start.stopName,
      toName: dir.stops[bestDestIdx].name,
      polyline: segmentPolyline,
      line: start.line,
      directionIndex: start.directionIndex,
      stopsCount: bestDestIdx - start.stopIndex,
      departureTime: chosenDep.estimatedTime,
      arrivalTime: alightTime,
      stopNames: segmentStops.map((s) => s.name)
    });

    if (bestDestWalk > 35) {
      legs.push({
        type: 'walk',
        durationMin: walk2Min,
        distanceMeters: Math.round(bestDestWalk),
        fromName: dir.stops[bestDestIdx].name,
        toName: destName,
        polyline: [{ lat: dir.stops[bestDestIdx].lat, lng: dir.stops[bestDestIdx].lng }, dest]
      });
    }

    transitItineraries.push({
      id: `direct-${start.line.id}-${start.directionIndex}`,
      badgeLabel: 'Direct',
      totalDurationMin,
      walkDistanceMeters: Math.round(start.walkMeters + bestDestWalk),
      departureTime: targetTime,
      arrivalTime: finalArrival,
      legs,
      co2SavedGrams: Math.round((directMeters / 1000) * 165)
    });
  }

  // 2. 1-Transfer transit routes (2 lines)
  const destCandidates = findNearbyStopCandidates(dest, allLines, 1400);
  for (const leg1Start of originCandidates.slice(0, 12)) {
    const dir1 = leg1Start.line.directions[leg1Start.directionIndex];

    for (const leg2End of destCandidates.slice(0, 12)) {
      if (leg1Start.line.id === leg2End.line.id) continue;
      const dir2 = leg2End.line.directions[leg2End.directionIndex];

      let bestTransfer: {
        i1: number;
        i2: number;
        transferDist: number;
      } | null = null;

      for (let i1 = leg1Start.stopIndex + 1; i1 < dir1.stops.length; i1++) {
        for (let i2 = 0; i2 < leg2End.stopIndex; i2++) {
          const dist = haversineDistance(dir1.stops[i1], dir2.stops[i2]);
          if (dist <= 400 && (!bestTransfer || dist < bestTransfer.transferDist)) {
            bestTransfer = { i1, i2, transferDist: dist };
          }
        }
      }

      if (!bestTransfer) continue;

      const walk1Min = Math.max(1, Math.round(leg1Start.walkMeters / walkSpeed));
      const arrStop1 = new Date(targetTime.getTime() + walk1Min * 60000);
      const deps1 = getUpcomingDepartures(
        leg1Start.line,
        leg1Start.directionIndex,
        leg1Start.stopIndex,
        arrStop1,
        1
      );
      if (deps1.length === 0) continue;

      const poly1 = sliceDirectionPolyline(dir1, leg1Start.stopIndex, bestTransfer.i1);
      const dist1 = haversineDistance(leg1Start, dir1.stops[bestTransfer.i1]);
      const ride1Min = estimateRideMin(
        leg1Start.line,
        bestTransfer.i1 - leg1Start.stopIndex,
        dist1,
        poly1
      );
      const arrTransfer = new Date(deps1[0].estimatedTime.getTime() + ride1Min * 60000);
      const transferWalkMin = Math.max(2, Math.round(bestTransfer.transferDist / walkSpeed) + 1);
      const readyAtStop2 = new Date(arrTransfer.getTime() + transferWalkMin * 60000);

      const deps2 = getUpcomingDepartures(
        leg2End.line,
        leg2End.directionIndex,
        bestTransfer.i2,
        readyAtStop2,
        1
      );
      if (deps2.length === 0) continue;

      const poly2 = sliceDirectionPolyline(dir2, bestTransfer.i2, leg2End.stopIndex);
      const dist2 = haversineDistance(dir2.stops[bestTransfer.i2], leg2End);
      const ride2Min = estimateRideMin(
        leg2End.line,
        leg2End.stopIndex - bestTransfer.i2,
        dist2,
        poly2
      );
      const alight2 = new Date(deps2[0].estimatedTime.getTime() + ride2Min * 60000);
      const walk3Min = Math.max(1, Math.round(leg2End.walkMeters / walkSpeed));
      const finalArrival = new Date(alight2.getTime() + walk3Min * 60000);
      const totalDurationMin = Math.max(
        1,
        Math.round((finalArrival.getTime() - targetTime.getTime()) / 60000)
      );

      const seg1Stops = dir1.stops.slice(leg1Start.stopIndex, bestTransfer.i1 + 1);
      const seg2Stops = dir2.stops.slice(bestTransfer.i2, leg2End.stopIndex + 1);

      const legs: TripLeg[] = [];
      if (leg1Start.walkMeters > 35) {
        legs.push({
          type: 'walk',
          durationMin: walk1Min,
          distanceMeters: Math.round(leg1Start.walkMeters),
          fromName: originName,
          toName: leg1Start.stopName,
          polyline: [origin, { lat: leg1Start.lat, lng: leg1Start.lng }]
        });
      }
      legs.push({
        type: 'transit',
        durationMin: ride1Min,
        distanceMeters: Math.round(dist1),
        fromName: leg1Start.stopName,
        toName: dir1.stops[bestTransfer.i1].name,
        polyline: poly1,
        line: leg1Start.line,
        directionIndex: leg1Start.directionIndex,
        stopsCount: bestTransfer.i1 - leg1Start.stopIndex,
        departureTime: deps1[0].estimatedTime,
        arrivalTime: arrTransfer,
        stopNames: seg1Stops.map((s) => s.name)
      });
      legs.push({
        type: 'walk',
        durationMin: transferWalkMin,
        distanceMeters: Math.round(bestTransfer.transferDist),
        fromName: dir1.stops[bestTransfer.i1].name,
        toName: dir2.stops[bestTransfer.i2].name,
        polyline: [
          { lat: dir1.stops[bestTransfer.i1].lat, lng: dir1.stops[bestTransfer.i1].lng },
          { lat: dir2.stops[bestTransfer.i2].lat, lng: dir2.stops[bestTransfer.i2].lng }
        ]
      });
      legs.push({
        type: 'transit',
        durationMin: ride2Min,
        distanceMeters: Math.round(dist2),
        fromName: dir2.stops[bestTransfer.i2].name,
        toName: leg2End.stopName,
        polyline: poly2,
        line: leg2End.line,
        directionIndex: leg2End.directionIndex,
        stopsCount: leg2End.stopIndex - bestTransfer.i2,
        departureTime: deps2[0].estimatedTime,
        arrivalTime: alight2,
        stopNames: seg2Stops.map((s) => s.name)
      });
      if (leg2End.walkMeters > 35) {
        legs.push({
          type: 'walk',
          durationMin: walk3Min,
          distanceMeters: Math.round(leg2End.walkMeters),
          fromName: leg2End.stopName,
          toName: destName,
          polyline: [{ lat: leg2End.lat, lng: leg2End.lng }, dest]
        });
      }

      transitItineraries.push({
        id: `xfer-${leg1Start.line.id}-${leg2End.line.id}`,
        badgeLabel: '1 correspondance',
        totalDurationMin,
        walkDistanceMeters: Math.round(
          leg1Start.walkMeters + bestTransfer.transferDist + leg2End.walkMeters
        ),
        departureTime: targetTime,
        arrivalTime: finalArrival,
        legs,
        co2SavedGrams: Math.round((directMeters / 1000) * 165)
      });
    }
  }

  // Deduplicate transit options by line chain
  const seenTransit = new Set<string>();
  const uniqueTransit = transitItineraries
    .sort((a, b) => a.totalDurationMin - b.totalDurationMin)
    .filter((it) => {
      const sig = it.legs
        .filter((l) => l.type === 'transit')
        .map((l) => l.line?.shortName)
        .join('>');
      if (seenTransit.has(sig)) return false;
      seenTransit.add(sig);
      return true;
    })
    .slice(0, 4);

  // 3. Fallback Bus corridor if no direct/transfer OSM lines connected origin & dest
  if (uniqueTransit.length === 0 && directMeters > 700) {
    const driveRoute = await fetchOsrmRoute(origin, dest, 'driving');
    const busDist = driveRoute?.distanceMeters ?? Math.round(directMeters * 1.25);
    const estStops = Math.max(2, Math.round(busDist / 900));
    const dwellMin = Math.round(estStops * 0.55);
    const busRideMin = driveRoute
      ? Math.max(5, Math.round(driveRoute.durationMin * 1.45) + dwellMin)
      : Math.max(5, Math.round((busDist / 1000 / 28) * 60) + dwellMin);
    const waitMin = 4;
    const totalMin = waitMin + busRideMin;
    const depTime = new Date(targetTime.getTime() + waitMin * 60000);
    const arrTime = new Date(targetTime.getTime() + totalMin * 60000);
    const nearestLine = originCandidates[0]?.line;

    uniqueTransit.push({
      id: 'corridor-bus',
      badgeLabel: 'Bus estimé',
      totalDurationMin: totalMin,
      walkDistanceMeters: 180,
      departureTime: targetTime,
      arrivalTime: arrTime,
      co2SavedGrams: Math.round((busDist / 1000) * 140),
      legs: [
        {
          type: 'transit',
          durationMin: busRideMin,
          distanceMeters: busDist,
          fromName: originCandidates[0]?.stopName ?? originName,
          toName: destCandidates[0]?.stopName ?? destName,
          polyline: driveRoute?.polyline ?? [origin, dest],
          line: nearestLine ?? {
            id: 'est-bus',
            shortName: 'Bus',
            longName: `${originName} → ${destName}`,
            mode: 'bus',
            color: '#0072CE',
            operator: 'Réseau local',
            directions: [
              {
                id: 'est-d0',
                headsign: destName,
                stops: [],
                polyline: [],
                frequencyPeakMin: 10,
                frequencyOffPeakMin: 15,
                firstDepartureHour: 6,
                lastDepartureHour: 22
              },
              {
                id: 'est-d1',
                headsign: originName,
                stops: [],
                polyline: [],
                frequencyPeakMin: 10,
                frequencyOffPeakMin: 15,
                firstDepartureHour: 6,
                lastDepartureHour: 22
              }
            ],
            source: 'osm'
          },
          stopsCount: Math.max(2, Math.round(busDist / 380)),
          departureTime: depTime,
          arrivalTime: arrTime
        }
      ]
    });
  }

  // Mark fastest transit option
  if (uniqueTransit.length > 0) {
    uniqueTransit[0] = { ...uniqueTransit[0], badgeLabel: 'Le plus rapide' };
  }

  const finalResults: TripItinerary[] = [...uniqueTransit];

  // 4. Bike alternative (use realistic 15 km/h = 250 m/min urban bike speed)
  if (directMeters <= 20000) {
    const bikeDist = bikeOsrm?.distanceMeters ?? Math.round(directMeters * 1.15);
    const bikeMin = Math.max(2, Math.round(bikeDist / 250));
    finalResults.push({
      id: 'bike-only',
      badgeLabel: 'À vélo',
      totalDurationMin: bikeMin,
      walkDistanceMeters: 0,
      departureTime: targetTime,
      arrivalTime: new Date(targetTime.getTime() + bikeMin * 60000),
      co2SavedGrams: Math.round((bikeDist / 1000) * 170),
      legs: [
        {
          type: 'bike',
          durationMin: bikeMin,
          distanceMeters: bikeDist,
          fromName: originName,
          toName: destName,
          polyline: bikeOsrm?.polyline ?? [origin, dest]
        }
      ]
    });
  }

  // 5. Walk alternative (use user's walking speed instead of OSRM car-speed duration)
  if (directMeters <= 10000 || finalResults.length === 0) {
    const walkDist = walkOsrm?.distanceMeters ?? Math.round(directMeters * 1.15);
    const walkMin = Math.max(1, Math.round(walkDist / walkSpeed));
    finalResults.push({
      id: 'walk-only',
      badgeLabel: 'À pied',
      totalDurationMin: walkMin,
      walkDistanceMeters: walkDist,
      departureTime: targetTime,
      arrivalTime: new Date(targetTime.getTime() + walkMin * 60000),
      co2SavedGrams: Math.round((walkDist / 1000) * 170),
      legs: [
        {
          type: 'walk',
          durationMin: walkMin,
          distanceMeters: walkDist,
          fromName: originName,
          toName: destName,
          polyline: walkOsrm?.polyline ?? [origin, dest]
        }
      ]
    });
  }

  return finalResults.slice(0, 6);
}
