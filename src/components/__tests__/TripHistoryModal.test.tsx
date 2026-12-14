// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TripHistoryEntry } from '../../types/transit';
import { TripHistoryModal } from '../TripHistoryModal';

afterEach(() => {
  cleanup();
});

const ENTRIES: TripHistoryEntry[] = [
  {
    id: 'h-auto',
    source: 'auto-gps',
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    durationMin: 11,
    distanceMeters: 2100,
    lineId: 'aix-a',
    lineShortName: 'A',
    lineLongName: 'Aixpress',
    lineColor: '#E11D48',
    mode: 'bus',
    directionIndex: 0,
    directionHeadsign: 'Krypton',
    fromStopName: 'Rotonde',
    toStopName: 'Krypton',
    fromCoords: { lat: 43.5263, lng: 5.4454 },
    toCoords: { lat: 43.5112, lng: 5.4461 },
    stopsCount: 4,
    confidence: 0.88,
    co2SavedGrams: 294,
    gpsTrack: []
  },
  {
    id: 'h-go',
    source: 'go',
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    durationMin: 16,
    distanceMeters: 3200,
    lineId: 'aix-4',
    lineShortName: '4',
    lineLongName: 'Ligne 4',
    lineColor: '#2563EB',
    mode: 'bus',
    directionIndex: 0,
    directionHeadsign: 'Pôle d’Activités',
    fromStopName: 'Gare',
    toStopName: 'Les Milles',
    fromCoords: { lat: 43.5226, lng: 5.4445 },
    toCoords: { lat: 43.5, lng: 5.39 },
    stopsCount: 6,
    confidence: 1,
    co2SavedGrams: 448,
    gpsTrack: []
  }
];

describe('TripHistoryModal', () => {
  it('filters entries by source and search query, edits inline, and closes on Escape', () => {
    const onUpdateEntry = vi.fn();
    const onClose = vi.fn();

    render(
      <TripHistoryModal
        entries={ENTRIES}
        predictedTrips={[]}
        detectedTrip={null}
        autoDetectEnabled={true}
        isSimulatingGps={false}
        canSimulate={false}
        hapticEnabled={false}
        lines={[]}
        onToggleAutoDetect={vi.fn()}
        onStartSimulation={vi.fn()}
        onStopSimulation={vi.fn()}
        onRepeatTrip={vi.fn()}
        onPreviewTripOnMap={vi.fn()}
        onSelectPredictedTrip={vi.fn()}
        onUpdateEntry={onUpdateEntry}
        onImportHistory={() => ({ importedCount: 0 })}
        onDeleteEntry={vi.fn()}
        onClearHistory={vi.fn()}
        onClose={onClose}
      />
    );

    expect(screen.getByText('Trajets effectués (2)')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Mode GO' }));
    expect(screen.getByText('Trajets effectués (1)')).toBeTruthy();
    expect(screen.getByText('Les Milles')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Tous' }));
    fireEvent.change(screen.getByLabelText('Filtrer les trajets'), {
      target: { value: 'Rotonde' }
    });
    expect(screen.getByText('Trajets effectués (1)')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Modifier le trajet A'));
    fireEvent.change(screen.getByLabelText('Ligne'), { target: { value: 'A2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(onUpdateEntry).toHaveBeenCalledWith(
      'h-auto',
      expect.objectContaining({ lineShortName: 'A2' })
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
