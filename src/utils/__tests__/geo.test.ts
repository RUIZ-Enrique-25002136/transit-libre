import { describe, expect, it } from 'vitest';
import {
  angularDifferenceDeg,
  calculateBearing,
  findNearestStop,
  formatWalkTime,
  getContrastTextColor,
  haversineDistance,
  interpolateAlongPolyline,
  pointToSegmentDistanceMeters,
  projectPointOntoPolyline
} from '../geo';

describe('geo utilities', () => {
  it('computes haversine distance accurately between two Aix stops', () => {
    const rotonde = { lat: 43.5263, lng: 5.4454 };
    const gareRoutiere = { lat: 43.5226, lng: 5.4445 };
    const dist = haversineDistance(rotonde, gareRoutiere);
    expect(dist).toBeGreaterThan(380);
    expect(dist).toBeLessThan(460);
  });

  it('computes cardinal bearings', () => {
    const north = calculateBearing({ lat: 43.5, lng: 5.4 }, { lat: 43.6, lng: 5.4 });
    const east = calculateBearing({ lat: 43.5, lng: 5.4 }, { lat: 43.5, lng: 5.5 });
    expect(north).toBeCloseTo(0, 0);
    expect(east).toBeCloseTo(90, 0);
  });

  it('interpolates along a polyline', () => {
    const poly = [
      { lat: 43.5, lng: 5.4 },
      { lat: 43.6, lng: 5.4 }
    ];
    const mid = interpolateAlongPolyline(poly, 0.5);
    expect(mid.lat).toBeCloseTo(43.55, 2);
    expect(mid.lng).toBeCloseTo(5.4, 3);
  });

  it('formats walk times cleanly', () => {
    expect(formatWalkTime(20, 80)).toBe('< 1 min');
    expect(formatWalkTime(240, 80)).toBe('3 min');
  });

  it('picks WCAG-compliant contrast text colors', () => {
    expect(getContrastTextColor('#FFCD00')).toBe('#111827');
    expect(getContrastTextColor('#7AD44C')).toBe('#111827');
    expect(getContrastTextColor('#0064B0')).toBe('#FFFFFF');
  });

  it('finds nearest stop from a list', () => {
    const stops = [
      { id: '1', name: 'A', lat: 43.52, lng: 5.44 },
      { id: '2', name: 'B', lat: 43.53, lng: 5.45 }
    ];
    const res = findNearestStop(stops, { lat: 43.529, lng: 5.449 });
    expect(res?.stop.id).toBe('2');
    expect(res?.index).toBe(1);
  });

  it('computes minimal angular difference across 0/360 wraparound', () => {
    expect(angularDifferenceDeg(350, 10)).toBe(20);
    expect(angularDifferenceDeg(10, 350)).toBe(20);
    expect(angularDifferenceDeg(90, 270)).toBe(180);
  });

  it('projects a point onto a segment and clamps t in [0, 1]', () => {
    const start = { lat: 43.52, lng: 5.44 };
    const end = { lat: 43.53, lng: 5.44 };
    const midOff = { lat: 43.525, lng: 5.441 };
    const proj = pointToSegmentDistanceMeters(midOff, start, end);
    expect(proj.t).toBeCloseTo(0.5, 2);
    expect(proj.distanceMeters).toBeGreaterThan(60);
    expect(proj.distanceMeters).toBeLessThan(110);

    const beforeStart = { lat: 43.515, lng: 5.44 };
    const clamped = pointToSegmentDistanceMeters(beforeStart, start, end);
    expect(clamped.t).toBe(0);
  });

  it('projects a point onto a multi-segment polyline with cumulative distance', () => {
    const poly = [
      { lat: 43.52, lng: 5.44 },
      { lat: 43.525, lng: 5.44 },
      { lat: 43.525, lng: 5.446 }
    ];
    const nearSecondSeg = { lat: 43.5251, lng: 5.443 };
    const proj = projectPointOntoPolyline(nearSecondSeg, poly);
    expect(proj.distanceMeters).toBeLessThan(20);
    expect(proj.distanceAlongMeters).toBeGreaterThan(550);
    expect(proj.segmentHeading).toBeCloseTo(90, -1);
  });
});
