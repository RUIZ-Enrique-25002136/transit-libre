import { describe, expect, it } from 'vitest';
import { TripHistoryEntry, TripItinerary } from '../../types/transit';
import {
  appendTripHistory,
  computeTripHistoryStats,
  createHistoryEntryFromGoTrip,
  deleteTripHistoryEntry,
  exportTripHistoryCsv,
  exportTripHistoryJson,
  importTripHistoryJson,
  MAX_TRIP_HISTORY_ENTRIES,
  tripHistoryEntryToPreviewItinerary,
  updateTripHistoryEntry
} from '../tripHistoryStorage';

function makeEntry(overrides: Partial<TripHistoryEntry> = {}): TripHistoryEntry {
  return {
    id: overrides.id ?? 'entry-1',
    source: overrides.source ?? 'auto-gps',
    startedAt: overrides.startedAt ?? '2026-12-14T08:00:00.000Z',
    endedAt: overrides.endedAt ?? '2026-12-14T08:12:00.000Z',
    durationMin: overrides.durationMin ?? 12,
    distanceMeters: overrides.distanceMeters ?? 2400,
    lineId: overrides.lineId ?? 'aix-a',
    lineShortName: overrides.lineShortName ?? 'A',
    lineLongName: overrides.lineLongName ?? 'Aixpress',
    lineColor: overrides.lineColor ?? '#E11D48',
    mode: overrides.mode ?? 'bus',
    directionIndex: overrides.directionIndex ?? 0,
    directionHeadsign: overrides.directionHeadsign ?? 'Krypton',
    fromStopName: overrides.fromStopName ?? 'Rotonde',
    toStopName: overrides.toStopName ?? 'Krypton',
    fromCoords: overrides.fromCoords ?? { lat: 43.5263, lng: 5.4454 },
    toCoords: overrides.toCoords ?? { lat: 43.5112, lng: 5.4461 },
    stopsCount: overrides.stopsCount ?? 4,
    confidence: overrides.confidence ?? 0.89,
    co2SavedGrams: overrides.co2SavedGrams ?? 336,
    gpsTrack: overrides.gpsTrack ?? [
      { lat: 43.5263, lng: 5.4454 },
      { lat: 43.5112, lng: 5.4461 }
    ]
  };
}

describe('tripHistoryStorage', () => {
  it('deduplicates entries for the same line/direction within 2 minutes', () => {
    const first = makeEntry({ id: 'e1', startedAt: '2026-12-14T08:00:00.000Z' });
    const dup = makeEntry({ id: 'e2', startedAt: '2026-12-14T08:01:30.000Z' });
    const later = makeEntry({ id: 'e3', startedAt: '2026-12-14T09:00:00.000Z' });

    const list1 = appendTripHistory(first, []);
    expect(list1).toHaveLength(1);

    const list2 = appendTripHistory(dup, list1);
    expect(list2).toHaveLength(1);

    const list3 = appendTripHistory(later, list2);
    expect(list3).toHaveLength(2);
    expect(list3[0].id).toBe('e3');
  });

  it('caps history at MAX_TRIP_HISTORY_ENTRIES', () => {
    let list: TripHistoryEntry[] = [];
    for (let i = 0; i < MAX_TRIP_HISTORY_ENTRIES + 5; i++) {
      const start = new Date(Date.UTC(2026, 0, 1, 0, i * 10)).toISOString();
      list = appendTripHistory(makeEntry({ id: `e-${i}`, startedAt: start }), list);
    }
    expect(list).toHaveLength(MAX_TRIP_HISTORY_ENTRIES);
  });

  it('deletes an entry by id and computes aggregate stats', () => {
    const e1 = makeEntry({
      id: 'e1',
      source: 'auto-gps',
      distanceMeters: 2000,
      co2SavedGrams: 280
    });
    const e2 = makeEntry({
      id: 'e2',
      source: 'go',
      lineId: 'aix-2',
      lineShortName: '2',
      distanceMeters: 1500,
      co2SavedGrams: 210
    });
    const e3 = makeEntry({
      id: 'e3',
      source: 'auto-gps',
      startedAt: '2026-12-14T12:00:00.000Z',
      distanceMeters: 2500,
      co2SavedGrams: 350
    });

    const stats = computeTripHistoryStats([e1, e2, e3]);
    expect(stats.totalTrips).toBe(3);
    expect(stats.autoDetectedCount).toBe(2);
    expect(stats.totalDistanceMeters).toBe(6000);
    expect(stats.totalCo2SavedGrams).toBe(840);
    expect(stats.topLine?.shortName).toBe('A');
    expect(stats.topLine?.count).toBe(2);

    const afterDelete = deleteTripHistoryEntry('e2', [e1, e2, e3]);
    expect(afterDelete.map((e) => e.id)).toEqual(['e1', 'e3']);
  });

  it('creates a history entry from a GO TripItinerary and converts it back for preview', () => {
    const start = new Date('2026-12-14T10:00:00.000Z');
    const end = new Date('2026-12-14T10:15:00.000Z');

    const trip: TripItinerary = {
      id: 'trip-go-1',
      totalDurationMin: 18,
      walkDistanceMeters: 200,
      departureTime: start,
      arrivalTime: end,
      co2SavedGrams: 410,
      legs: [
        {
          type: 'walk',
          durationMin: 3,
          distanceMeters: 200,
          fromName: 'Ma position',
          toName: 'Rotonde',
          polyline: [
            { lat: 43.527, lng: 5.445 },
            { lat: 43.5263, lng: 5.4454 }
          ]
        },
        {
          type: 'transit',
          durationMin: 15,
          distanceMeters: 3100,
          fromName: 'Rotonde',
          toName: 'Krypton',
          directionIndex: 0,
          stopsCount: 5,
          polyline: [
            { lat: 43.5263, lng: 5.4454 },
            { lat: 43.5112, lng: 5.4461 }
          ],
          line: {
            id: 'aix-a',
            shortName: 'A',
            longName: 'Aixpress',
            mode: 'bus',
            color: '#E11D48',
            source: 'preset',
            directions: [
              {
                id: 'd0',
                headsign: 'Krypton',
                stops: [],
                polyline: [],
                frequencyPeakMin: 10,
                frequencyOffPeakMin: 15,
                firstDepartureHour: 5,
                lastDepartureHour: 23
              },
              {
                id: 'd1',
                headsign: 'Saint-Mitre',
                stops: [],
                polyline: [],
                frequencyPeakMin: 10,
                frequencyOffPeakMin: 15,
                firstDepartureHour: 5,
                lastDepartureHour: 23
              }
            ]
          }
        }
      ]
    };

    const entry = createHistoryEntryFromGoTrip(trip, start, end);
    expect(entry).not.toBeNull();
    expect(entry?.source).toBe('go');
    expect(entry?.lineShortName).toBe('A');
    expect(entry?.fromStopName).toBe('Rotonde');
    expect(entry?.toStopName).toBe('Krypton');
    expect(entry?.durationMin).toBe(15);

    const preview = tripHistoryEntryToPreviewItinerary(entry!);
    expect(preview.legs).toHaveLength(1);
    expect(preview.legs[0].type).toBe('transit');
    expect(preview.legs[0].line?.shortName).toBe('A');
  });

  it('merges consecutive auto-gps trips within 10 min and 450 m into a multi-leg transfer', () => {
    const leg1 = makeEntry({
      id: 'gps-1',
      lineId: 'aix-a',
      lineShortName: 'A',
      startedAt: '2026-12-14T08:00:00.000Z',
      endedAt: '2026-12-14T08:10:00.000Z',
      fromStopName: 'Saint-Mitre',
      toStopName: 'Rotonde',
      toCoords: { lat: 43.5263, lng: 5.4454 },
      distanceMeters: 2000,
      stopsCount: 3
    });
    const leg2 = makeEntry({
      id: 'gps-2',
      lineId: 'aix-2',
      lineShortName: '2',
      startedAt: '2026-12-14T08:14:00.000Z',
      endedAt: '2026-12-14T08:22:00.000Z',
      fromStopName: 'Rotonde',
      toStopName: 'Krypton',
      fromCoords: { lat: 43.5264, lng: 5.4455 },
      toCoords: { lat: 43.5112, lng: 5.4461 },
      distanceMeters: 1500,
      stopsCount: 2
    });

    const list1 = appendTripHistory(leg1, []);
    const list2 = appendTripHistory(leg2, list1);
    expect(list2).toHaveLength(1);
    expect(list2[0].legs).toHaveLength(2);
    expect(list2[0].fromStopName).toBe('Saint-Mitre');
    expect(list2[0].toStopName).toBe('Krypton');
    expect(list2[0].distanceMeters).toBe(3500);
    expect(list2[0].stopsCount).toBe(5);
  });

  it('supports updating entries and exporting/importing JSON & CSV', () => {
    const e1 = makeEntry({ id: 'exp-1', lineShortName: 'A' });
    const updated = updateTripHistoryEntry(
      'exp-1',
      { lineShortName: 'A+', excludeFromPredictions: true },
      [e1]
    );
    expect(updated[0].lineShortName).toBe('A+');
    expect(updated[0].excludeFromPredictions).toBe(true);

    const csv = exportTripHistoryCsv(updated);
    expect(csv).toContain('lineShortName');
    expect(csv).toContain('A+');

    const json = exportTripHistoryJson(updated);
    const imported = importTripHistoryJson(json, []);
    expect(imported.error).toBeUndefined();
    expect(imported.importedCount).toBe(1);
    expect(imported.entries[0].id).toBe('exp-1');
  });
});
