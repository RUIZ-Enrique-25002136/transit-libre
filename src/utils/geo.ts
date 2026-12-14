import { LatLng, Stop } from '../types/transit';

const EARTH_RADIUS_M = 6371000;

export function haversineDistance(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function calculateBearing(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLng = toRad(b.lng - a.lng);

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

interface PolylineMetrics {
  segLengths: number[];
  totalLength: number;
}

const polylineMetricsCache = new WeakMap<LatLng[], PolylineMetrics>();

function getPolylineMetrics(polyline: LatLng[]): PolylineMetrics {
  const cached = polylineMetricsCache.get(polyline);
  if (cached) return cached;

  const segLengths: number[] = [];
  let totalLength = 0;

  for (let i = 0; i < polyline.length - 1; i++) {
    const len = haversineDistance(polyline[i], polyline[i + 1]);
    segLengths.push(len);
    totalLength += len;
  }

  const metrics = { segLengths, totalLength };
  polylineMetricsCache.set(polyline, metrics);
  return metrics;
}

export function interpolateAlongPolyline(
  polyline: LatLng[],
  fraction: number
): { lat: number; lng: number; heading: number } {
  if (polyline.length === 0) {
    return { lat: 0, lng: 0, heading: 0 };
  }
  if (polyline.length === 1) {
    return { lat: polyline[0].lat, lng: polyline[0].lng, heading: 0 };
  }

  const clamped = Math.max(0, Math.min(1, fraction));
  const { segLengths, totalLength } = getPolylineMetrics(polyline);

  if (totalLength === 0) {
    return { lat: polyline[0].lat, lng: polyline[0].lng, heading: 0 };
  }

  const targetDist = clamped * totalLength;
  let accumulated = 0;

  for (let i = 0; i < segLengths.length; i++) {
    const segLen = segLengths[i];
    if (accumulated + segLen >= targetDist || i === segLengths.length - 1) {
      const localRatio = segLen > 0 ? (targetDist - accumulated) / segLen : 0;
      const p1 = polyline[i];
      const p2 = polyline[i + 1];
      return {
        lat: p1.lat + (p2.lat - p1.lat) * localRatio,
        lng: p1.lng + (p2.lng - p1.lng) * localRatio,
        heading: calculateBearing(p1, p2)
      };
    }
    accumulated += segLen;
  }

  const last = polyline[polyline.length - 1];
  const prev = polyline[polyline.length - 2];
  return { lat: last.lat, lng: last.lng, heading: calculateBearing(prev, last) };
}

export function formatWalkTime(distanceMeters: number, walkSpeedMpm: number): string {
  const mins = Math.round(distanceMeters / Math.max(40, walkSpeedMpm));
  if (mins <= 0) return '< 1 min';
  return `${mins} min`;
}

export function formatDistance(distanceMeters: number): string {
  if (distanceMeters < 1000) {
    return `${Math.round(distanceMeters / 10) * 10} m`;
  }
  return `${(distanceMeters / 1000).toFixed(1).replace('.', ',')} km`;
}

export function getContrastTextColor(hexColor: string): '#FFFFFF' | '#111827' {
  const clean = hexColor.replace('#', '');
  if (clean.length !== 6 && clean.length !== 3) return '#FFFFFF';
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;

  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return lum > 0.36 ? '#111827' : '#FFFFFF';
}

export function formatClockTime(date: Date): string {
  const h = date.getHours().toString().padStart(2, '0');
  const m = date.getMinutes().toString().padStart(2, '0');
  return `${h}:${m}`;
}

export function computePolylineDistanceMeters(polyline: LatLng[]): number {
  return getPolylineMetrics(polyline).totalLength;
}

export function findNearestStop(
  stops: Stop[],
  point: LatLng
): { stop: Stop; index: number; distanceMeters: number } | null {
  if (stops.length === 0) return null;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < stops.length; i++) {
    const d = haversineDistance(point, stops[i]);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return { stop: stops[bestIdx], index: bestIdx, distanceMeters: bestDist };
}

export function angularDifferenceDeg(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

export function pointToSegmentDistanceMeters(
  point: LatLng,
  segStart: LatLng,
  segEnd: LatLng
): { distanceMeters: number; t: number; projected: LatLng } {
  const latRad = (point.lat * Math.PI) / 180;
  const metersPerDegLat = 111320;
  const metersPerDegLng = Math.max(1, 111320 * Math.cos(latRad));

  const ax = (segStart.lng - point.lng) * metersPerDegLng;
  const ay = (segStart.lat - point.lat) * metersPerDegLat;
  const bx = (segEnd.lng - point.lng) * metersPerDegLng;
  const by = (segEnd.lat - point.lat) * metersPerDegLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;

  if (lenSq === 0) {
    return {
      distanceMeters: Math.hypot(ax, ay),
      t: 0,
      projected: { lat: segStart.lat, lng: segStart.lng }
    };
  }

  const rawT = -(ax * dx + ay * dy) / lenSq;
  const t = Math.max(0, Math.min(1, rawT));
  const px = ax + t * dx;
  const py = ay + t * dy;

  return {
    distanceMeters: Math.hypot(px, py),
    t,
    projected: {
      lat: segStart.lat + t * (segEnd.lat - segStart.lat),
      lng: segStart.lng + t * (segEnd.lng - segStart.lng)
    }
  };
}

export function projectPointOntoPolyline(
  point: LatLng,
  polyline: LatLng[]
): {
  distanceMeters: number;
  distanceAlongMeters: number;
  totalLengthMeters: number;
  segmentHeading: number;
} {
  if (polyline.length === 0) {
    return {
      distanceMeters: Infinity,
      distanceAlongMeters: 0,
      totalLengthMeters: 0,
      segmentHeading: 0
    };
  }
  if (polyline.length === 1) {
    return {
      distanceMeters: haversineDistance(point, polyline[0]),
      distanceAlongMeters: 0,
      totalLengthMeters: 0,
      segmentHeading: 0
    };
  }

  const { segLengths, totalLength } = getPolylineMetrics(polyline);
  let bestDist = Infinity;
  let bestAlong = 0;
  let bestHeading = 0;
  let accumulated = 0;

  for (let i = 0; i < polyline.length - 1; i++) {
    const p1 = polyline[i];
    const p2 = polyline[i + 1];
    const segLen = segLengths[i];
    const proj = pointToSegmentDistanceMeters(point, p1, p2);
    if (proj.distanceMeters < bestDist) {
      bestDist = proj.distanceMeters;
      bestAlong = accumulated + proj.t * segLen;
      bestHeading = segLen > 0 ? calculateBearing(p1, p2) : bestHeading;
    }
    accumulated += segLen;
  }

  return {
    distanceMeters: bestDist,
    distanceAlongMeters: bestAlong,
    totalLengthMeters: totalLength,
    segmentHeading: bestHeading
  };
}
