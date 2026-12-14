import { useState } from 'react';
import { AlertTriangle, ArrowLeft, ArrowLeftRight, Clock, Navigation, Star } from 'lucide-react';
import { useModalDialog } from '../hooks/useModalNavigation';
import { getScheduleProvider } from '../services/scheduleProvider';
import { LiveVehicle, TransitLine } from '../types/transit';
import { formatClockTime, getContrastTextColor } from '../utils/geo';
import { triggerHaptic } from '../utils/haptics';
import { estimateStopDeltaMin } from '../utils/rideTime';
import { LiveRadarIcon, ModeIcon } from './ModeIcon';

interface LineDetailSheetProps {
  line: TransitLine;
  directionIndex: 0 | 1;
  selectedStopIndex: number;
  now: Date;
  isFavorite: boolean;
  hapticEnabled: boolean;
  liveVehicles: LiveVehicle[];
  onClose: () => void;
  onSwapDirection: () => void;
  onSelectStop: (stopIndex: number) => void;
  onToggleFavorite: () => void;
  onStartGo: () => void;
}

type DetailTab = 'stops' | 'schedule';
type DayType = 'today' | 'tomorrow' | 'saturday' | 'sunday';

export function LineDetailSheet({
  line,
  directionIndex,
  selectedStopIndex,
  now,
  isFavorite,
  hapticEnabled,
  liveVehicles,
  onClose,
  onSwapDirection,
  onSelectStop,
  onToggleFavorite,
  onStartGo
}: LineDetailSheetProps) {
  const [tab, setTab] = useState<DetailTab>('stops');
  const [dayType, setDayType] = useState<DayType>('today');
  const dialogRef = useModalDialog<HTMLElement>(onClose);

  const provider = getScheduleProvider();
  const dir = line.directions[directionIndex];
  const safeStopIndex = Math.min(selectedStopIndex, Math.max(0, dir.stops.length - 1));
  const textColor = getContrastTextColor(line.color);
  const departures = provider.getUpcomingDepartures(line, directionIndex, safeStopIndex, now, 6);
  const fullSchedule = provider.getFullDaySchedule(line, directionIndex, safeStopIndex, dayType);

  const lineVehicles = liveVehicles.filter(
    (v) => v.lineId === line.id && v.directionIndex === directionIndex
  );

  const nextDeparture = departures[0];

  return (
    <section
      ref={dialogRef}
      className="detail-sheet"
      role="dialog"
      aria-modal="true"
      aria-label={`Détails ligne ${line.shortName}`}
    >
      <div className="detail-header" style={{ backgroundColor: line.color, color: textColor }}>
        <div className="detail-header-top">
          <button
            type="button"
            className="detail-back-btn"
            onClick={() => {
              triggerHaptic('tick', hapticEnabled);
              onClose();
            }}
            aria-label="Retour"
          >
            <ArrowLeft size={18} />
          </button>

          <div className="detail-title-group">
            <ModeIcon mode={line.mode} size={18} />
            <span className="detail-badge">{line.shortName}</span>
            <span
              style={{
                fontSize: 13,
                fontWeight: 700,
                opacity: 0.9,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis'
              }}
            >
              {line.operator || 'Réseau'}
            </span>
          </div>

          <button
            type="button"
            className="detail-back-btn"
            onClick={() => {
              triggerHaptic('selection', hapticEnabled);
              onToggleFavorite();
            }}
            aria-label="Favori"
          >
            <Star
              size={18}
              className={isFavorite ? 'fav-star-pop' : ''}
              fill={isFavorite ? 'currentColor' : 'none'}
            />
          </button>
        </div>

        <button
          type="button"
          className="detail-dir-switch"
          onClick={() => {
            triggerHaptic('selection', hapticEnabled);
            onSwapDirection();
          }}
        >
          <span>
            Direction : <strong>{dir.headsign}</strong>
          </span>
          <ArrowLeftRight
            size={15}
            className={`swap-icon-flip ${directionIndex === 1 ? 'is-flipped' : ''}`}
          />
        </button>

        {line.alert && (
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              background: 'rgba(0,0,0,0.18)',
              padding: '8px 10px',
              borderRadius: 10,
              fontSize: 12
            }}
          >
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <div>
              <strong>{line.alert.title}</strong>
              <div style={{ opacity: 0.9 }}>{line.alert.description}</div>
            </div>
          </div>
        )}
      </div>

      <div className="detail-departures-bar">
        <div className="detail-dep-chips">
          {departures.slice(0, 5).map((dep, idx) => (
            <div key={dep.tripId} className={`dep-chip ${idx === 0 ? 'is-next' : ''}`}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                {dep.source === 'realtime' ? (
                  <LiveRadarIcon size={11} />
                ) : (
                  <Clock size={10} style={{ opacity: 0.75 }} />
                )}
                <span className="dep-chip-min">{dep.minutesAway}m</span>
              </div>
              <span className="dep-chip-time">{formatClockTime(dep.estimatedTime)}</span>
            </div>
          ))}
        </div>

        <button
          type="button"
          className="go-pill-btn"
          onClick={() => {
            triggerHaptic('success', hapticEnabled);
            onStartGo();
          }}
        >
          <Navigation size={16} fill="currentColor" />
          GO
        </button>
      </div>

      <div className="detail-tabs" role="tablist" aria-label="Vues de la ligne">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'stops'}
          className={`detail-tab ${tab === 'stops' ? 'is-active' : ''}`}
          onClick={() => {
            triggerHaptic('selection', hapticEnabled);
            setTab('stops');
          }}
        >
          Arrêts ({dir.stops.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'schedule'}
          className={`detail-tab ${tab === 'schedule' ? 'is-active' : ''}`}
          onClick={() => {
            triggerHaptic('selection', hapticEnabled);
            setTab('schedule');
          }}
        >
          Horaires complets
        </button>
        <div
          className="detail-tab-indicator"
          style={{ transform: `translateX(${tab === 'schedule' ? '100%' : '0%'})` }}
        />
      </div>

      <div className="detail-body">
        {tab === 'stops' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {dir.stops.map((stop, idx) => {
              const isSelected = idx === safeStopIndex;
              const isPassed = idx < safeStopIndex;
              const deltaMin = estimateStopDeltaMin(line, directionIndex, safeStopIndex, idx);
              const eta =
                nextDeparture && idx >= safeStopIndex
                  ? formatClockTime(
                      new Date(nextDeparture.estimatedTime.getTime() + deltaMin * 60000)
                    )
                  : '';
              const vehicleHere = lineVehicles.find((v) => v.nextStopIndex === idx);

              return (
                <button
                  type="button"
                  key={stop.id}
                  className={`stop-row ${isSelected ? 'is-selected' : ''}`}
                  style={{
                    opacity: isPassed ? 0.55 : 1,
                    border: 'none',
                    background: isSelected ? 'var(--accent-soft)' : 'transparent',
                    color: 'inherit',
                    width: '100%',
                    textAlign: 'left',
                    ['--line-color' as string]: line.color
                  }}
                  onClick={() => onSelectStop(idx)}
                >
                  <div className="stop-dot-col">
                    <div className="stop-dot" />
                  </div>
                  <div className="stop-name">
                    {stop.name}
                    {vehicleHere && (
                      <span
                        style={{
                          marginLeft: 8,
                          fontSize: 10,
                          fontWeight: 800,
                          padding: '2px 6px',
                          borderRadius: 999,
                          background: line.color,
                          color: textColor
                        }}
                      >
                        En approche
                      </span>
                    )}
                  </div>
                  <div className="stop-eta">{eta}</div>
                </button>
              );
            })}
          </div>
        ) : (
          <div>
            <div className="day-pills">
              {(
                [
                  ['today', 'Aujourd’hui'],
                  ['tomorrow', 'Demain'],
                  ['saturday', 'Sam'],
                  ['sunday', 'Dim']
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={dayType === id}
                  className={`filter-pill ${dayType === id ? 'is-active' : ''}`}
                  onClick={() => setDayType(id)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div
              style={{
                fontSize: 12,
                color: 'var(--text-secondary)',
                marginBottom: 8,
                fontWeight: 600
              }}
            >
              Arrêt : {dir.stops[safeStopIndex]?.name} — Tous les horaires gratuits
            </div>

            {fullSchedule.map((row) => (
              <div key={row.hour} className="schedule-hour-row">
                <div className="schedule-hour-label">{row.hour.toString().padStart(2, '0')}h</div>
                <div className="schedule-mins">
                  {row.minutes.map((m) => (
                    <span key={`${row.hour}-${m}`} className="schedule-min-pill">
                      {m.toString().padStart(2, '0')}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
