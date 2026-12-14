import { describe, expect, it } from 'vitest';
import { TransitLine } from '../../types/transit';
import { haversineDistance } from '../../utils/geo';
import { estimateRideMin } from '../tripPlanner';

describe('tripPlanner ride duration estimation', () => {
  const aixToLaDestrousse: TransitLine = {
    id: 'lecar-72',
    shortName: '72',
    longName: 'Aix-en-Provence ↔ La Destrousse',
    mode: 'bus',
    color: '#1F5AA6',
    operator: 'La Métropole Mobilité - LeCar',
    source: 'osm',
    directions: [
      {
        id: 'd0',
        headsign: 'La Destrousse',
        stops: [
          { id: 's0', name: 'Aix Gare Routière', lat: 43.5226, lng: 5.4445 },
          { id: 's1', name: 'Krypton', lat: 43.5112, lng: 5.4461 },
          { id: 's2', name: 'Luynes', lat: 43.479, lng: 5.414 },
          { id: 's3', name: 'La Destrousse', lat: 43.3761, lng: 5.6054 }
        ],
        polyline: [
          { lat: 43.5226, lng: 5.4445 },
          { lat: 43.5112, lng: 5.4461 },
          { lat: 43.479, lng: 5.414 },
          { lat: 43.3761, lng: 5.6054 }
        ],
        frequencyPeakMin: 20,
        frequencyOffPeakMin: 40,
        firstDepartureHour: 6,
        lastDepartureHour: 21
      },
      {
        id: 'd1',
        headsign: 'Aix Gare Routière',
        stops: [],
        polyline: [],
        frequencyPeakMin: 20,
        frequencyOffPeakMin: 40,
        firstDepartureHour: 6,
        lastDepartureHour: 21
      }
    ]
  };

  it('estimates realistic 30-55 min duration for Aix -> La Destrousse (~25 km, 3 stops)', () => {
    const dir = aixToLaDestrousse.directions[0];
    const directDist = haversineDistance(dir.stops[0], dir.stops[3]);
    const mins = estimateRideMin(aixToLaDestrousse, 3, directDist, dir.polyline);
    expect(mins).toBeGreaterThanOrEqual(30);
    expect(mins).toBeLessThanOrEqual(55);
  });

  it('estimates realistic 4-7 min duration for short urban Aix hop (~700 m, 2 stops)', () => {
    const poly = [
      { lat: 43.5263, lng: 5.4454 },
      { lat: 43.5226, lng: 5.4445 },
      { lat: 43.5204, lng: 5.4488 }
    ];
    const directDist = haversineDistance(poly[0], poly[2]);
    const mins = estimateRideMin(aixToLaDestrousse, 2, directDist, poly);
    expect(mins).toBeGreaterThanOrEqual(4);
    expect(mins).toBeLessThanOrEqual(7);
  });
});
