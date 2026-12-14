import { memo } from 'react';
import { AlertTriangle, ArrowLeftRight, Clock, Star } from 'lucide-react';
import { Departure, TransitLine } from '../types/transit';
import { formatWalkTime, getContrastTextColor } from '../utils/geo';
import { triggerHaptic } from '../utils/haptics';
import { LiveRadarIcon, ModeIcon } from './ModeIcon';

interface LineCardProps {
  line: TransitLine;
  directionIndex: 0 | 1;
  nearestStopName: string;
  walkDistanceMeters: number;
  walkSpeedMpm: number;
  departures: Departure[];
  isFavorite: boolean;
  hapticEnabled: boolean;
  onSelect: () => void;
  onSwapDirection: () => void;
  onToggleFavorite: () => void;
}

export const LineCard = memo(function LineCard({
  line,
  directionIndex,
  nearestStopName,
  walkDistanceMeters,
  walkSpeedMpm,
  departures,
  isFavorite,
  hapticEnabled,
  onSelect,
  onSwapDirection,
  onToggleFavorite
}: LineCardProps) {
  const textColor = getContrastTextColor(line.color);
  const dir = line.directions[directionIndex];
  const nextDep = departures[0];
  const secondaryDeps = departures.slice(1, 3);

  return (
    <article
      className="line-card"
      style={{ backgroundColor: line.color, color: textColor }}
    >
      <button
        type="button"
        className="line-card-overlay-btn"
        onClick={() => {
          triggerHaptic('tick', hapticEnabled);
          onSelect();
        }}
        aria-label={`Voir les détails de la ligne ${line.shortName} vers ${dir.headsign}`}
      />

      <div className="line-card-left">
        <div className="line-card-header">
          <ModeIcon mode={line.mode} size={18} />
          <span className="line-card-short">{line.shortName}</span>
          <button
            type="button"
            className="line-card-dir-btn"
            onClick={() => {
              triggerHaptic('selection', hapticEnabled);
              onSwapDirection();
            }}
            title="Changer de direction"
            aria-label={`Changer la direction de la ligne ${line.shortName}`}
          >
            <ArrowLeftRight
              size={12}
              strokeWidth={2.5}
              className={`swap-icon-flip ${directionIndex === 1 ? 'is-flipped' : ''}`}
            />
            <span className="line-card-dir-text">→ {dir.headsign}</span>
          </button>
        </div>

        <div className="line-card-stop">
          {formatWalkTime(walkDistanceMeters, walkSpeedMpm)} • {nearestStopName}
        </div>

        {line.alert && (
          <div className="line-card-alert-pill">
            <AlertTriangle size={11} />
            <span>{line.alert.title}</span>
          </div>
        )}
      </div>

      <div className="line-card-right">
        <div className="line-card-top-actions">
          {nextDep?.source === 'realtime' ? (
            <LiveRadarIcon size={14} />
          ) : nextDep ? (
            <span
              title="Horaire estimé"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
                fontSize: 10,
                fontWeight: 700,
                opacity: 0.85
              }}
            >
              <Clock size={11} />
              Estimé
            </span>
          ) : null}
          <button
            type="button"
            className="line-fav-btn"
            onClick={() => {
              triggerHaptic('selection', hapticEnabled);
              onToggleFavorite();
            }}
            aria-label={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
          >
            <Star
              size={16}
              className={isFavorite ? 'fav-star-pop' : ''}
              fill={isFavorite ? 'currentColor' : 'none'}
              strokeWidth={2.3}
            />
          </button>
        </div>

        <div className="line-countdown-row">
          <span className="line-countdown-num">
            {nextDep ? (nextDep.minutesAway === 0 ? '0' : nextDep.minutesAway) : '--'}
          </span>
          <span className="line-countdown-unit">min</span>
        </div>

        <div className="line-secondary-deps">
          {secondaryDeps.length > 0
            ? `${secondaryDeps.map((d) => d.minutesAway).join(', ')} min`
            : 'Fin de service'}
        </div>
      </div>
    </article>
  );
});
