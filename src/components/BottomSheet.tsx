import { memo, useRef, useState } from 'react';
import { Compass, RefreshCw, Star } from 'lucide-react';
import { Departure, PredictedHabitTrip, SavedPlace, TransitLine } from '../types/transit';
import { getContrastTextColor } from '../utils/geo';
import { triggerHaptic } from '../utils/haptics';
import { LineCard } from './LineCard';
import { ModeIcon } from './ModeIcon';
import { SearchBar } from './SearchBar';

export type SheetSnap = 'collapsed' | 'half' | 'expanded';
export type LineFilter = 'all' | 'favorites' | 'bus' | 'rail';

interface NearbyLineItem {
  line: TransitLine;
  directionIndex: 0 | 1;
  nearestStopName: string;
  walkDistanceMeters: number;
  departures: Departure[];
  isFavorite: boolean;
}

interface BottomSheetProps {
  snap: SheetSnap;
  onSnapChange: (snap: SheetSnap) => void;
  filter: LineFilter;
  onFilterChange: (filter: LineFilter) => void;
  items: NearbyLineItem[];
  totalCount: number;
  favoritesCount: number;
  sourceLabel: string;
  isLoadingOsm: boolean;
  onRefreshOsm: () => void;
  walkSpeedMpm: number;
  hapticEnabled: boolean;
  home: SavedPlace | null;
  work: SavedPlace | null;
  predictedTrips: PredictedHabitTrip[];
  onSelectPredictedTrip: (trip: PredictedHabitTrip) => void;
  onOpenPlanner: () => void;
  onQuickPlace: (kind: 'home' | 'work') => void;
  onSelectLine: (line: TransitLine) => void;
  onSwapDirection: (lineId: string) => void;
  onToggleFavorite: (lineId: string) => void;
}

// BottomSheet has height: 90%; translateY(0%) = expanded (90%), 36% = half (~57%), 70% = collapsed (~27%)
const SNAP_TRANSLATE_PCT: Record<SheetSnap, number> = {
  expanded: 0,
  half: 36,
  collapsed: 70
};

export const BottomSheet = memo(function BottomSheet({
  snap,
  onSnapChange,
  filter,
  onFilterChange,
  items,
  totalCount,
  favoritesCount,
  sourceLabel,
  isLoadingOsm,
  onRefreshOsm,
  walkSpeedMpm,
  hapticEnabled,
  home,
  work,
  predictedTrips,
  onSelectPredictedTrip,
  onOpenPlanner,
  onQuickPlace,
  onSelectLine,
  onSwapDirection,
  onToggleFavorite
}: BottomSheetProps) {
  const [dragTranslatePct, setDragTranslatePct] = useState<number | null>(null);
  const dragStartRef = useRef<{
    y: number;
    time: number;
    lastY: number;
    lastTime: number;
    vy: number;
    startPct: number;
  } | null>(null);

  const activeTranslatePct = dragTranslatePct ?? SNAP_TRANSLATE_PCT[snap];

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const now = performance.now();
    dragStartRef.current = {
      y: e.clientY,
      time: now,
      lastY: e.clientY,
      lastTime: now,
      vy: 0,
      startPct: SNAP_TRANSLATE_PCT[snap]
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    const now = performance.now();
    const dt = Math.max(1, now - dragStartRef.current.lastTime);
    dragStartRef.current.vy = (e.clientY - dragStartRef.current.lastY) / dt;
    dragStartRef.current.lastY = e.clientY;
    dragStartRef.current.lastTime = now;

    const dy = e.clientY - dragStartRef.current.y;
    const sheetPx = window.innerHeight * 0.9 || 720;
    const deltaPct = (dy / sheetPx) * 100;
    const next = Math.max(0, Math.min(76, dragStartRef.current.startPct + deltaPct));
    setDragTranslatePct(next);
  };

  const handlePointerUp = () => {
    if (!dragStartRef.current) return;
    const vy = dragStartRef.current.vy;
    const finalPct = dragTranslatePct ?? SNAP_TRANSLATE_PCT[snap];
    dragStartRef.current = null;
    setDragTranslatePct(null);

    let nextSnap: SheetSnap;
    if (vy < -0.45) {
      nextSnap = snap === 'collapsed' ? 'half' : 'expanded';
    } else if (vy > 0.45) {
      nextSnap = snap === 'expanded' ? 'half' : 'collapsed';
    } else if (finalPct < 18) {
      nextSnap = 'expanded';
    } else if (finalPct < 53) {
      nextSnap = 'half';
    } else {
      nextSnap = 'collapsed';
    }

    if (nextSnap !== snap) {
      triggerHaptic('tick', hapticEnabled);
    }
    onSnapChange(nextSnap);
  };

  return (
    <section
      className={`bottom-sheet ${dragTranslatePct === null ? 'is-animating' : ''}`}
      style={{ transform: `translateY(${activeTranslatePct}%)` }}
      aria-label="Lignes à proximité"
    >
      <div
        className="sheet-drag-zone"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div className="sheet-handle" />
      </div>

      <SearchBar
        home={home}
        work={work}
        onOpenPlanner={() => {
          triggerHaptic('tick', hapticEnabled);
          onOpenPlanner();
        }}
        onQuickPlace={(kind) => {
          triggerHaptic('tick', hapticEnabled);
          onQuickPlace(kind);
        }}
      />

      <div className="sheet-filters">
        <button
          type="button"
          className={`filter-pill ${filter === 'all' ? 'is-active' : ''}`}
          onClick={() => {
            triggerHaptic('selection', hapticEnabled);
            onFilterChange('all');
          }}
        >
          À proximité ({totalCount})
        </button>
        <button
          type="button"
          className={`filter-pill ${filter === 'favorites' ? 'is-active' : ''}`}
          onClick={() => {
            triggerHaptic('selection', hapticEnabled);
            onFilterChange('favorites');
          }}
        >
          <Star size={12} fill={filter === 'favorites' ? 'currentColor' : 'none'} />
          Favoris{favoritesCount > 0 ? ` (${favoritesCount})` : ''}
        </button>
        <button
          type="button"
          className={`filter-pill ${filter === 'bus' ? 'is-active' : ''}`}
          onClick={() => {
            triggerHaptic('selection', hapticEnabled);
            onFilterChange('bus');
          }}
        >
          Bus
        </button>
        <button
          type="button"
          className={`filter-pill ${filter === 'rail' ? 'is-active' : ''}`}
          onClick={() => {
            triggerHaptic('selection', hapticEnabled);
            onFilterChange('rail');
          }}
        >
          Train, Métro &amp; Tram
        </button>
      </div>

      <div className="sheet-status-row">
        <span>{sourceLabel}</span>
        <button
          type="button"
          onClick={() => {
            triggerHaptic('tick', hapticEnabled);
            onRefreshOsm();
          }}
          style={{
            border: 'none',
            background: 'transparent',
            color: 'var(--accent-dark)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            fontSize: 11,
            fontWeight: 700,
            cursor: 'pointer'
          }}
        >
          <RefreshCw size={12} className={isLoadingOsm ? 'icon-spin' : ''} />
          {isLoadingOsm ? 'Actualisation...' : 'Actualiser'}
        </button>
      </div>

      <div className="sheet-scroll">
        {filter === 'all' && predictedTrips.length > 0 && (
          <div className="predicted-trips-section">
            <div className="predicted-trips-title">
              <Compass size={12} style={{ color: 'var(--accent)' }} />
              <span>Prévu depuis votre position</span>
            </div>
            <div className="predicted-trips-list">
              {predictedTrips.map((trip) => (
                <button
                  key={trip.id}
                  type="button"
                  className="predicted-trip-card"
                  onClick={() => {
                    triggerHaptic('selection', hapticEnabled);
                    onSelectPredictedTrip(trip);
                  }}
                >
                  <span
                    className="transit-badge"
                    style={{
                      backgroundColor: trip.lineColor,
                      color: getContrastTextColor(trip.lineColor)
                    }}
                  >
                    <ModeIcon mode={trip.mode} size={13} />
                    {trip.lineShortName}
                  </span>
                  <div className="predicted-trip-body">
                    <div className="predicted-trip-reason">{trip.reasonLabel}</div>
                    <div className="predicted-trip-route">
                      {trip.fromStopName} → {trip.toStopName}
                    </div>
                  </div>
                  <div className="predicted-trip-eta">
                    {trip.nextDepartureMin !== undefined ? (
                      <>
                        <strong>
                          {trip.nextDepartureMin === 0
                            ? 'Imminent'
                            : `${trip.nextDepartureMin} min`}
                        </strong>
                        <span>prochain</span>
                      </>
                    ) : (
                      <>
                        <strong>~{trip.typicalDurationMin} min</strong>
                        <span>habituel</span>
                      </>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {items.length === 0 ? (
          <div
            style={{ padding: '28px 20px', textAlign: 'center', color: 'var(--text-secondary)' }}
          >
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Aucune ligne dans ce filtre</div>
            <div style={{ fontSize: 13 }}>
              Déplacez la carte ou changez de filtre pour voir toutes les lignes autour de vous.
            </div>
          </div>
        ) : (
          items.map((item) => (
            <LineCard
              key={item.line.id}
              line={item.line}
              directionIndex={item.directionIndex}
              nearestStopName={item.nearestStopName}
              walkDistanceMeters={item.walkDistanceMeters}
              walkSpeedMpm={walkSpeedMpm}
              departures={item.departures}
              isFavorite={item.isFavorite}
              hapticEnabled={hapticEnabled}
              onSelect={() => onSelectLine(item.line)}
              onSwapDirection={() => onSwapDirection(item.line.id)}
              onToggleFavorite={() => onToggleFavorite(item.line.id)}
            />
          ))
        )}
      </div>
    </section>
  );
});
