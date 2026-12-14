import { describe, expect, it } from 'vitest';
import { TransitLine } from '../../types/transit';
import { estimateStopDeltaMin } from '../rideTime';

describe('rideTime shared estimation', () => {
  const intercityLine: TransitLine = {
    id: 'lecar-72',
    shortName: '72',
    longName: 'Aix ↔ La Destrousse',
    mode: 'bus',
    color: '#1F5AA6',
    source: 'osm',
    directions: [
      {
        id: 'd0',
        headsign: 'La Destrousse',
        stops: [
          { id: 's0', name: 'Aix Gare Routière', lat: 43.5226, lng: 5.4445 },
          { id: 's1', name: 'Luynes', lat: 43.479, lng: 5.414 },
          { id: 's2', name: 'La Destrousse', lat: 43.3761, lng: 5.6054 }
        ],
        polyline: [
          { lat: 43.5226, lng: 5.4445 },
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
        headsign: 'Aix',
        stops: [],
        polyline: [],
        frequencyPeakMin: 20,
        frequencyOffPeakMin: 40,
        firstDepartureHour: 6,
        lastDepartureHour: 21
      }
    ]
  };

  it('returns 0 when target stop is at or before origin stop', () => {
    expect(estimateStopDeltaMin(intercityLine, 0, 1, 1)).toBe(0);
    expect(estimateStopDeltaMin(intercityLine, 0, 2, 0)).toBe(0);
  });

  it('estimates realistic 30-55 min duration for intercity bus segment', () => {
    const mins = estimateStopDeltaMin(intercityLine, 0, 0, 2);
    expect(mins).toBeGreaterThanOrEqual(30);
    expect(mins).toBeLessThanOrEqual(55);
  });
});
