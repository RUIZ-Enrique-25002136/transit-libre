import { describe, expect, it } from 'vitest';
import {
  buildOverpassRelationQuery,
  buildOverpassTransitQuery,
  clampTransitBounds
} from '../osmService';

describe('osmService Overpass helpers', () => {
  it('clamps transit bounds around center while preserving user radius', () => {
    const center = { lat: 43.5263, lng: 5.4454 };
    const tight = clampTransitBounds(
      { south: 43.526, north: 43.5266, west: 5.445, east: 5.4458 },
      center
    );
    expect(tight.north - tight.south).toBeCloseTo(0.006, 3);

    const wide = clampTransitBounds({ south: 43.4, north: 43.7, west: 5.2, east: 5.7 }, center);
    expect(wide.north - wide.south).toBeCloseTo(0.07, 3);
    expect(wide.east - wide.west).toBeCloseTo(0.07, 3);
  });

  it('builds a targeted Overpass transit query with bbox', () => {
    const query = buildOverpassTransitQuery({
      south: 43.52,
      west: 5.44,
      north: 43.53,
      east: 5.45
    });
    expect(query).toContain('[out:json]');
    expect(query).toContain('43.52000,5.44000,43.53000,5.45000');
    expect(query).toContain('relation["type"="route"]');
  });

  it('builds a relation query for full stops & polyline loading', () => {
    const query = buildOverpassRelationQuery(123456);
    expect(query).toContain('relation(123456);');
    expect(query).toContain('out skel qt;');
  });
});
