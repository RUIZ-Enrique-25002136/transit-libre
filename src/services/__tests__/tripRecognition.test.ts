import { describe, expect, it } from 'vitest';
import { GpsSample, TransitLine, TripHistoryEntry } from '../../types/transit';
import {
  generateSimulatedGpsRide,
  predictAlightingStopFromHistory,
  predictTripsFromLocation,
  scoreLineDirectionMatch,
  TripRecognitionTracker
} from '../tripRecognition';

const LINE_A: TransitLine = {
  id: 'line-a',
  shortName: 'A',
  longName: 'Saint-Mitre ↔ Krypton',
  mode: 'bus',
  color: '#E11D48',
  source: 'preset',
  directions: [
    {
      id: 'a-d0',
      headsign: 'Krypton',
      stops: [
        { id: 'a0', name: 'Saint-Mitre', lat: 43.535, lng: 5.42 },
        { id: 'a1', name: 'Jas de Bouffan', lat: 43.531, lng: 5.43 },
        { id: 'a2', name: 'Rotonde', lat: 43.5263, lng: 5.4454 },
        { id: 'a3', name: 'Gare Routière', lat: 43.5226, lng: 5.4445 },
        { id: 'a4', name: 'Krypton', lat: 43.5112, lng: 5.4461 }
      ],
      polyline: [
        { lat: 43.535, lng: 5.42 },
        { lat: 43.531, lng: 5.43 },
        { lat: 43.5263, lng: 5.4454 },
        { lat: 43.5226, lng: 5.4445 },
        { lat: 43.5112, lng: 5.4461 }
      ],
      frequencyPeakMin: 8,
      frequencyOffPeakMin: 12,
      firstDepartureHour: 5,
      lastDepartureHour: 23
    },
    {
      id: 'a-d1',
      headsign: 'Saint-Mitre',
      stops: [
        { id: 'a4r', name: 'Krypton', lat: 43.5112, lng: 5.4461 },
        { id: 'a3r', name: 'Gare Routière', lat: 43.5226, lng: 5.4445 },
        { id: 'a2r', name: 'Rotonde', lat: 43.5263, lng: 5.4454 },
        { id: 'a1r', name: 'Jas de Bouffan', lat: 43.531, lng: 5.43 },
        { id: 'a0r', name: 'Saint-Mitre', lat: 43.535, lng: 5.42 }
      ],
      polyline: [
        { lat: 43.5112, lng: 5.4461 },
        { lat: 43.5226, lng: 5.4445 },
        { lat: 43.5263, lng: 5.4454 },
        { lat: 43.531, lng: 5.43 },
        { lat: 43.535, lng: 5.42 }
      ],
      frequencyPeakMin: 8,
      frequencyOffPeakMin: 12,
      firstDepartureHour: 5,
      lastDepartureHour: 23
    }
  ]
};

const LINE_B: TransitLine = {
  id: 'line-b',
  shortName: '6',
  longName: 'Nord ↔ Est',
  mode: 'bus',
  color: '#2563EB',
  source: 'preset',
  directions: [
    {
      id: 'b-d0',
      headsign: 'Est',
      stops: [
        { id: 'b0', name: 'Nord 1', lat: 43.55, lng: 5.44 },
        { id: 'b1', name: 'Nord 2', lat: 43.552, lng: 5.455 },
        { id: 'b2', name: 'Est', lat: 43.554, lng: 5.47 }
      ],
      polyline: [
        { lat: 43.55, lng: 5.44 },
        { lat: 43.552, lng: 5.455 },
        { lat: 43.554, lng: 5.47 }
      ],
      frequencyPeakMin: 15,
      frequencyOffPeakMin: 20,
      firstDepartureHour: 6,
      lastDepartureHour: 21
    },
    {
      id: 'b-d1',
      headsign: 'Nord 1',
      stops: [
        { id: 'b2r', name: 'Est', lat: 43.554, lng: 5.47 },
        { id: 'b1r', name: 'Nord 2', lat: 43.552, lng: 5.455 },
        { id: 'b0r', name: 'Nord 1', lat: 43.55, lng: 5.44 }
      ],
      polyline: [
        { lat: 43.554, lng: 5.47 },
        { lat: 43.552, lng: 5.455 },
        { lat: 43.55, lng: 5.44 }
      ],
      frequencyPeakMin: 15,
      frequencyOffPeakMin: 20,
      firstDepartureHour: 6,
      lastDepartureHour: 21
    }
  ]
};

describe('tripRecognition', () => {
  it('scores the matching line and direction higher than the reverse direction', () => {
    const t0 = Date.UTC(2026, 11, 14, 8, 0, 0);
    const samples: GpsSample[] = [
      { lat: 43.535, lng: 5.42, timestamp: t0, speedMps: 7.5 },
      { lat: 43.533, lng: 5.425, timestamp: t0 + 25000, speedMps: 8.0 },
      { lat: 43.531, lng: 5.43, timestamp: t0 + 50000, speedMps: 8.2 },
      { lat: 43.5285, lng: 5.438, timestamp: t0 + 80000, speedMps: 8.5 }
    ];

    const dir0Match = scoreLineDirectionMatch(samples, LINE_A, 0);
    const dir1Match = scoreLineDirectionMatch(samples, LINE_A, 1);
    const otherLineMatch = scoreLineDirectionMatch(samples, LINE_B, 0);

    expect(dir0Match).not.toBeNull();
    expect(dir0Match!.confidence).toBeGreaterThan(0.75);
    expect(dir1Match).toBeNull();
    expect(otherLineMatch).toBeNull();
  });

  it('automatically detects a simulated ride without specifying the line and finalizes on alighting', () => {
    const tracker = new TripRecognitionTracker();
    const startTs = Date.UTC(2026, 11, 14, 8, 15, 0);
    const samples = generateSimulatedGpsRide(LINE_A, 0, startTs);

    let sawActive = false;
    let completed = null;

    for (const sample of samples) {
      const res = tracker.pushSample(sample, [LINE_B, LINE_A], []);
      if (res.activeTrip) {
        sawActive = true;
        expect(res.activeTrip.line.id).toBe('line-a');
        expect(res.activeTrip.directionIndex).toBe(0);
      }
      if (res.completedTrip) {
        completed = res.completedTrip;
      }
    }

    expect(sawActive).toBe(true);
    expect(completed).not.toBeNull();
    expect(completed?.lineId).toBe('line-a');
    expect(completed?.source).toBe('auto-gps');
    expect(completed?.distanceMeters).toBeGreaterThan(250);
  });

  it('does not trigger false detection for slow walking or stationary GPS noise', () => {
    const tracker = new TripRecognitionTracker();
    const t0 = Date.UTC(2026, 11, 14, 10, 0, 0);
    const walkSamples: GpsSample[] = [
      { lat: 43.5263, lng: 5.4454, timestamp: t0, speedMps: 1.1 },
      { lat: 43.526, lng: 5.4453, timestamp: t0 + 30000, speedMps: 1.2 },
      { lat: 43.5256, lng: 5.4452, timestamp: t0 + 60000, speedMps: 1.1 },
      { lat: 43.5252, lng: 5.4451, timestamp: t0 + 90000, speedMps: 1.2 }
    ];

    for (const s of walkSamples) {
      const res = tracker.pushSample(s, [LINE_A, LINE_B], []);
      expect(res.activeTrip).toBeNull();
    }
  });

  it('finalizes an active trip after stationary dwell >= 150s', () => {
    const tracker = new TripRecognitionTracker();
    const t0 = Date.UTC(2026, 11, 14, 9, 0, 0);
    const samples: GpsSample[] = [
      { lat: 43.535, lng: 5.42, timestamp: t0, speedMps: 8 },
      { lat: 43.533, lng: 5.425, timestamp: t0 + 25000, speedMps: 8 },
      { lat: 43.531, lng: 5.43, timestamp: t0 + 50000, speedMps: 8 },
      { lat: 43.5285, lng: 5.438, timestamp: t0 + 80000, speedMps: 8 }
    ];

    for (const s of samples) {
      tracker.pushSample(s, [LINE_A], []);
    }
    expect(tracker.getActiveTrip()).not.toBeNull();

    // Stationary for 160 seconds at the same point
    const res = tracker.pushSample(
      { lat: 43.5285, lng: 5.438, timestamp: t0 + 240000, speedMps: 0 },
      [LINE_A],
      []
    );
    expect(res.activeTrip).toBeNull();
    expect(res.completedTrip).not.toBeNull();
    expect(res.completedTrip?.lineId).toBe('line-a');
  });

  it('predicts alighting stop and habit trips from geolocation and time of day', () => {
    const history: TripHistoryEntry[] = [
      {
        id: 'h1',
        source: 'auto-gps',
        startedAt: '2026-12-10T08:05:00.000Z',
        endedAt: '2026-12-10T08:17:00.000Z',
        durationMin: 12,
        distanceMeters: 2600,
        lineId: 'line-a',
        lineShortName: 'A',
        lineLongName: 'Saint-Mitre ↔ Krypton',
        lineColor: '#E11D48',
        mode: 'bus',
        directionIndex: 0,
        directionHeadsign: 'Krypton',
        fromStopName: 'Saint-Mitre',
        toStopName: 'Krypton',
        fromCoords: { lat: 43.535, lng: 5.42 },
        toCoords: { lat: 43.5112, lng: 5.4461 },
        stopsCount: 4,
        confidence: 0.91,
        co2SavedGrams: 364,
        gpsTrack: []
      },
      {
        id: 'h2',
        source: 'go',
        startedAt: '2026-12-11T08:10:00.000Z',
        endedAt: '2026-12-11T08:23:00.000Z',
        durationMin: 13,
        distanceMeters: 2600,
        lineId: 'line-a',
        lineShortName: 'A',
        lineLongName: 'Saint-Mitre ↔ Krypton',
        lineColor: '#E11D48',
        mode: 'bus',
        directionIndex: 0,
        directionHeadsign: 'Krypton',
        fromStopName: 'Saint-Mitre',
        toStopName: 'Krypton',
        fromCoords: { lat: 43.535, lng: 5.42 },
        toCoords: { lat: 43.5112, lng: 5.4461 },
        stopsCount: 4,
        confidence: 1,
        co2SavedGrams: 364,
        gpsTrack: []
      }
    ];

    const nowMorning = new Date('2026-12-14T08:08:00.000Z');
    const alighting = predictAlightingStopFromHistory(
      LINE_A,
      0,
      LINE_A.directions[0].stops[0],
      history,
      nowMorning
    );
    expect(alighting?.name).toBe('Krypton');

    const predictions = predictTripsFromLocation(
      { lat: 43.5351, lng: 5.4202 },
      history,
      [LINE_A, LINE_B],
      nowMorning,
      2
    );
    expect(predictions).toHaveLength(1);
    expect(predictions[0].lineShortName).toBe('A');
    expect(predictions[0].toStopName).toBe('Krypton');
    expect(predictions[0].occurrences).toBe(2);
    expect(predictions[0].reasonLabel).toContain('Trajet habituel');

    // Excluded entries are ignored by predictions (#20)
    const excludedHistory = history.map((h) => ({ ...h, excludeFromPredictions: true }));
    expect(
      predictTripsFromLocation(
        { lat: 43.5351, lng: 5.4202 },
        excludedHistory,
        [LINE_A, LINE_B],
        nowMorning,
        2
      )
    ).toHaveLength(0);
  });

  it('upgrades a partial OSM line in place during active tracking without resetting (#16)', () => {
    const partialLine: TransitLine = {
      ...LINE_A,
      directions: [
        {
          ...LINE_A.directions[0],
          stops: LINE_A.directions[0].stops.slice(0, 3),
          polyline: LINE_A.directions[0].polyline.slice(0, 3),
          osmRelationId: 999,
          isFullLoaded: false
        },
        LINE_A.directions[1]
      ]
    };

    const tracker = new TripRecognitionTracker();
    const t0 = Date.UTC(2026, 11, 14, 9, 0, 0);
    const samples: GpsSample[] = [
      { lat: 43.535, lng: 5.42, timestamp: t0, speedMps: 8 },
      { lat: 43.533, lng: 5.425, timestamp: t0 + 25000, speedMps: 8 },
      { lat: 43.531, lng: 5.43, timestamp: t0 + 50000, speedMps: 8 }
    ];

    for (const s of samples) {
      tracker.pushSample(s, [partialLine], []);
    }
    expect(tracker.getActiveTrip()).not.toBeNull();

    const upgraded = tracker.upgradeLineReference({
      ...LINE_A,
      directions: [
        { ...LINE_A.directions[0], osmRelationId: 999, isFullLoaded: true },
        LINE_A.directions[1]
      ]
    });
    expect(upgraded?.line.directions[0].stops).toHaveLength(5);

    // Continuing toward Krypton (beyond partial bbox) stays active without premature alighting
    const nextRes = tracker.pushSample(
      { lat: 43.5226, lng: 5.4445, timestamp: t0 + 95000, speedMps: 8 },
      [LINE_A],
      []
    );
    expect(nextRes.activeTrip).not.toBeNull();
    expect(nextRes.completedTrip).toBeNull();
  });
});
