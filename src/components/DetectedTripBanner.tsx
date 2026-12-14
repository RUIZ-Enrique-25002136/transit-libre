import { Check, Navigation, Radio, X } from 'lucide-react';
import { DetectedActiveTrip, TransitLine } from '../types/transit';
import { formatDistance, getContrastTextColor } from '../utils/geo';
import { triggerHaptic } from '../utils/haptics';
import { ModeIcon } from './ModeIcon';

interface DetectedTripBannerProps {
  trip: DetectedActiveTrip;
  hapticEnabled: boolean;
  onStartGoFromDetected: () => void;
  onSwitchLine: (line: TransitLine, directionIndex: 0 | 1) => void;
  onFinishAndSave: () => void;
  onDismiss: () => void;
}

export function DetectedTripBanner({
  trip,
  hapticEnabled,
  onStartGoFromDetected,
  onSwitchLine,
  onFinishAndSave,
  onDismiss
}: DetectedTripBannerProps) {
  const dir = trip.line.directions[trip.directionIndex];
  const confidencePct = Math.round(trip.confidence * 100);
  const badgeText = getContrastTextColor(trip.line.color);

  return (
    <aside
      className="detected-trip-banner"
      role="status"
      aria-live="polite"
      aria-label="Trajet détecté automatiquement"
    >
      <div className="detected-trip-top">
        <div className="detected-trip-status">
          <Radio size={14} className="radar-pulse" style={{ color: 'var(--accent)' }} />
          <span>Trajet détecté par GPS</span>
          <span className="detected-confidence-pill">
            {confidencePct}%{trip.speedKmh > 0 ? ` • ${trip.speedKmh} km/h` : ''}
          </span>
        </div>

        <button
          type="button"
          className="detected-close-btn"
          aria-label="Ignorer la détection"
          onClick={() => {
            triggerHaptic('tick', hapticEnabled);
            onDismiss();
          }}
        >
          <X size={15} />
        </button>
      </div>

      <div className="detected-trip-main">
        <span
          className="transit-badge"
          style={{
            backgroundColor: trip.line.color,
            color: badgeText,
            fontSize: 14,
            padding: '5px 10px'
          }}
        >
          <ModeIcon mode={trip.line.mode} size={14} />
          {trip.line.shortName}
        </span>

        <div className="detected-trip-info">
          <div className="detected-trip-headsign">→ {dir.headsign}</div>
          <div className="detected-trip-sub">
            Montée : <strong>{trip.boardingStop.name}</strong>
            {trip.nextStop ? ` • Prochain : ${trip.nextStop.name}` : ''}
            {` • ${formatDistance(trip.distanceMeters)}`}
          </div>
          {trip.predictedAlightingStop && (
            <div className="detected-trip-prediction">
              Descente probable : <strong>{trip.predictedAlightingStop.name}</strong>
            </div>
          )}
        </div>
      </div>

      {trip.alternatives.length > 0 && (
        <div className="detected-trip-alts">
          {trip.alternatives.map((alt) => (
            <button
              key={`${alt.line.id}-${alt.directionIndex}`}
              type="button"
              className="detected-alt-pill"
              onClick={() => {
                triggerHaptic('selection', hapticEnabled);
                onSwitchLine(alt.line, alt.directionIndex);
              }}
            >
              Plutôt {alt.line.shortName} ?
            </button>
          ))}
        </div>
      )}

      <div className="detected-trip-actions">
        <button
          type="button"
          className="detected-action-secondary"
          onClick={() => {
            triggerHaptic('success', hapticEnabled);
            onFinishAndSave();
          }}
        >
          <Check size={14} />
          Terminer
        </button>
        <button
          type="button"
          className="detected-action-primary"
          onClick={() => {
            triggerHaptic('success', hapticEnabled);
            onStartGoFromDetected();
          }}
        >
          <Navigation size={14} fill="currentColor" />
          Suivre en GO
        </button>
      </div>
    </aside>
  );
}
