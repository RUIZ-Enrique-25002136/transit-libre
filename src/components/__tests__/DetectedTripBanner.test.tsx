// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DetectedActiveTrip, TransitLine } from '../../types/transit';
import { DetectedTripBanner } from '../DetectedTripBanner';

afterEach(() => {
  cleanup();
});

const LINE_A: TransitLine = {
  id: 'line-a',
  shortName: 'A',
  longName: 'Saint-Mitre ↔ Krypton',
  mode: 'bus',
  color: '#E11D48',
  source: 'preset',
  directions: [
    {
      id: 'd0',
      headsign: 'Krypton',
      stops: [
        { id: 's0', name: 'Rotonde', lat: 43.5263, lng: 5.4454 },
        { id: 's1', name: 'Gare Routière', lat: 43.5226, lng: 5.4445 },
        { id: 's2', name: 'Krypton', lat: 43.5112, lng: 5.4461 }
      ],
      polyline: [],
      frequencyPeakMin: 8,
      frequencyOffPeakMin: 12,
      firstDepartureHour: 5,
      lastDepartureHour: 23
    },
    {
      id: 'd1',
      headsign: 'Saint-Mitre',
      stops: [],
      polyline: [],
      frequencyPeakMin: 8,
      frequencyOffPeakMin: 12,
      firstDepartureHour: 5,
      lastDepartureHour: 23
    }
  ]
};

const LINE_2: TransitLine = {
  ...LINE_A,
  id: 'line-2',
  shortName: '2',
  color: '#2563EB'
};

describe('DetectedTripBanner', () => {
  it('renders detected line, predicted alighting stop, alternatives and action handlers', () => {
    const onStartGo = vi.fn();
    const onSwitchLine = vi.fn();
    const onFinish = vi.fn();
    const onDismiss = vi.fn();

    const trip: DetectedActiveTrip = {
      line: LINE_A,
      directionIndex: 0,
      confidence: 0.91,
      boardingStop: LINE_A.directions[0].stops[0],
      currentStop: LINE_A.directions[0].stops[0],
      nextStop: LINE_A.directions[0].stops[1],
      predictedAlightingStop: LINE_A.directions[0].stops[2],
      startedAt: Date.now() - 120000,
      distanceMeters: 640,
      speedKmh: 28,
      samplesCount: 5,
      gpsTrack: [],
      alternatives: [{ line: LINE_2, directionIndex: 0, confidence: 0.72 }]
    };

    render(
      <DetectedTripBanner
        trip={trip}
        hapticEnabled={false}
        onStartGoFromDetected={onStartGo}
        onSwitchLine={onSwitchLine}
        onFinishAndSave={onFinish}
        onDismiss={onDismiss}
      />
    );

    expect(screen.getByText(/91% • 28 km\/h/)).toBeTruthy();
    expect(screen.getByText('→ Krypton')).toBeTruthy();
    expect(screen.getByText(/Descente probable :/)).toBeTruthy();

    fireEvent.click(screen.getByText('Plutôt 2 ?'));
    expect(onSwitchLine).toHaveBeenCalledWith(LINE_2, 0);

    fireEvent.click(screen.getByText('Suivre en GO'));
    expect(onStartGo).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('Terminer'));
    expect(onFinish).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText('Ignorer la détection'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
