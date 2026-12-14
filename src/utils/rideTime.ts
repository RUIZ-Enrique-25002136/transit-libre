import { LatLng, LineDirection, TransitLine } from '../types/transit';
import { computePolylineDistanceMeters, haversineDistance } from './geo';

export function sliceDirectionPolyline(
  dir: LineDirection,
  fromIdx: number,
  toIdx: number
): LatLng[] {
  const safeFrom = Math.max(0, Math.min(fromIdx, Math.max(0, dir.stops.length - 1)));
  const safeTo = Math.max(safeFrom, Math.min(toIdx, Math.max(0, dir.stops.length - 1)));
  const stopsSlice = dir.stops.slice(safeFrom, safeTo + 1).map((s) => ({ lat: s.lat, lng: s.lng }));

  if (dir.polyline.length < 4 || dir.stops.length < 2 || safeFrom === safeTo) {
    return stopsSlice;
  }

  const startStop = dir.stops[safeFrom];
  const endStop = dir.stops[safeTo];
  if (!startStop || !endStop) return stopsSlice;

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

export function estimateSegmentRideMin(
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

export function estimateStopDeltaMin(
  line: TransitLine,
  directionIndex: 0 | 1,
  fromStopIndex: number,
  toStopIndex: number
): number {
  if (toStopIndex <= fromStopIndex) return 0;
  const dir = line.directions[directionIndex];
  const fromStop = dir.stops[fromStopIndex];
  const toStop = dir.stops[toStopIndex];
  if (!fromStop || !toStop) {
    return Math.max(2, Math.round((toStopIndex - fromStopIndex) * 1.8));
  }
  const poly = sliceDirectionPolyline(dir, fromStopIndex, toStopIndex);
  const directMeters = haversineDistance(fromStop, toStop);
  return estimateSegmentRideMin(line, toStopIndex - fromStopIndex, directMeters, poly);
}
