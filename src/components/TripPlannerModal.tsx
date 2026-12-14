import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Bike,
  Briefcase,
  Footprints,
  Home,
  Leaf,
  Loader2,
  MapPin,
  Navigation,
  X
} from 'lucide-react';
import { useModalDialog } from '../hooks/useModalNavigation';
import { geocodeSearch } from '../services/osmService';
import { planTripsAsync } from '../services/tripPlanner';
import { GeocodeResult, LatLng, TransitLine, TripItinerary, UserSettings } from '../types/transit';
import { formatClockTime, formatDistance, getContrastTextColor } from '../utils/geo';
import { triggerHaptic } from '../utils/haptics';
import { ModeIcon } from './ModeIcon';

interface TripPlannerModalProps {
  currentCenter: LatLng;
  lines: TransitLine[];
  settings: UserSettings;
  initialDestination: { name: string; coords: LatLng } | null;
  onClose: () => void;
  onPreviewTrip: (trip: TripItinerary | null) => void;
  onStartGo: (trip: TripItinerary) => void;
}

export function TripPlannerModal({
  currentCenter,
  lines,
  settings,
  initialDestination,
  onClose,
  onPreviewTrip,
  onStartGo
}: TripPlannerModalProps) {
  const [originText, setOriginText] = useState('Ma position actuelle');
  const [originCoords, setOriginCoords] = useState<LatLng>(currentCenter);
  const [destText, setDestText] = useState(initialDestination?.name ?? '');
  const [destCoords, setDestCoords] = useState<LatLng | null>(initialDestination?.coords ?? null);
  const [activeField, setActiveField] = useState<'origin' | 'dest'>('dest');
  const [suggestions, setSuggestions] = useState<GeocodeResult[]>([]);
  const [itineraries, setItineraries] = useState<TripItinerary[]>([]);
  const [isPlanning, setIsPlanning] = useState(false);
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const dialogRef = useModalDialog<HTMLDivElement>(onClose);
  const onPreviewTripRef = useRef(onPreviewTrip);
  useEffect(() => {
    onPreviewTripRef.current = onPreviewTrip;
  });

  const shouldShowSuggestions = (() => {
    const q = activeField === 'origin' ? originText : destText;
    return (
      Boolean(q) &&
      q !== 'Ma position actuelle' &&
      q.trim().length >= 2 &&
      !(activeField === 'dest' && destCoords !== null)
    );
  })();

  // Autocomplete search (#18 AbortSignal)
  useEffect(() => {
    if (!shouldShowSuggestions) return;
    const q = activeField === 'origin' ? originText : destText;

    const controller = new AbortController();
    const timer = setTimeout(() => {
      geocodeSearch(q, currentCenter, lines, controller.signal).then((res) => {
        if (!controller.signal.aborted) setSuggestions(res);
      });
    }, 220);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [shouldShowSuggestions, originText, destText, activeField, currentCenter, lines]);

  // Compute itineraries whenever origin & destination are set (#18 AbortSignal)
  useEffect(() => {
    if (!destCoords) {
      onPreviewTripRef.current(null);
      return;
    }

    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) setIsPlanning(true);
    });
    planTripsAsync(
      originCoords,
      originText || 'Départ',
      destCoords,
      destText || 'Destination',
      lines,
      settings,
      new Date(),
      controller.signal
    )
      .then((results) => {
        if (controller.signal.aborted) return;
        setItineraries(results);
        if (results.length > 0) {
          setSelectedTripId(results[0].id);
          onPreviewTripRef.current(results[0]);
        } else {
          onPreviewTripRef.current(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsPlanning(false);
      });

    return () => {
      controller.abort();
    };
  }, [originCoords, destCoords, originText, destText, lines, settings]);

  const displayedSuggestions = shouldShowSuggestions ? suggestions : [];

  const handleSelectSuggestion = (item: GeocodeResult) => {
    if (activeField === 'origin') {
      setOriginText(item.name);
      setOriginCoords({ lat: item.lat, lng: item.lng });
      setActiveField('dest');
    } else {
      setDestText(item.name);
      setDestCoords({ lat: item.lat, lng: item.lng });
    }
    setSuggestions([]);
  };

  const handleSwap = () => {
    if (!destCoords) return;
    const prevOriginText = originText;
    const prevOriginCoords = originCoords;
    setOriginText(destText);
    setOriginCoords(destCoords);
    setDestText(prevOriginText);
    setDestCoords(prevOriginCoords);
  };

  const quickStops = (() => {
    const seen = new Set<string>();
    const list: Array<{ line: TransitLine; stop: TransitLine['directions'][0]['stops'][0] }> = [];
    for (const l of lines) {
      for (const s of l.directions[0].stops.slice(0, 2)) {
        const key = s.name.trim().toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({ line: l, stop: s });
        if (list.length >= 5) return list;
      }
    }
    return list;
  })();

  // Split-screen results sheet (top 38% shows live map with drawn route!)
  if (destCoords) {
    return (
      <section
        ref={dialogRef}
        className="trip-planner-results-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Alternatives d'itinéraire"
      >
        <div className="trip-results-header">
          <button
            type="button"
            className="modal-close-btn"
            onClick={() => {
              setDestCoords(null);
              setActiveField('dest');
              onPreviewTrip(null);
            }}
            aria-label="Modifier la recherche"
          >
            <ArrowLeft size={17} />
          </button>

          <button
            type="button"
            style={{
              flex: 1,
              minWidth: 0,
              cursor: 'pointer',
              border: 'none',
              background: 'transparent',
              color: 'inherit',
              textAlign: 'left',
              padding: 0
            }}
            onClick={() => {
              setDestCoords(null);
              setActiveField('dest');
              onPreviewTrip(null);
            }}
          >
            <div
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: 'var(--text-secondary)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis'
              }}
            >
              De : {originText}
            </div>
            <div
              style={{
                fontSize: 15,
                fontWeight: 800,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis'
              }}
            >
              Vers : {destText}
            </div>
          </button>

          <button
            type="button"
            className="modal-close-btn"
            onClick={handleSwap}
            title="Inverser départ et arrivée"
          >
            <ArrowUpDown size={15} />
          </button>

          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Fermer">
            <X size={17} />
          </button>
        </div>

        <div className="modal-scroll" style={{ paddingTop: 10 }}>
          {isPlanning ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                padding: '28px 12px',
                color: 'var(--text-secondary)',
                fontWeight: 700,
                fontSize: 14
              }}
            >
              <Loader2 size={18} className="icon-spin" />
              Calcul des meilleurs trajets et alternatives...
            </div>
          ) : (
            <>
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: 'var(--text-secondary)',
                  paddingLeft: 2
                }}
              >
                {itineraries.length} alternatives disponibles — Départ maintenant
              </div>

              {itineraries.map((trip) => {
                const isSelected = trip.id === selectedTripId;
                const legsSumMin = trip.legs.reduce((sum, l) => sum + l.durationMin, 0);
                const waitMin = Math.max(0, trip.totalDurationMin - legsSumMin);
                return (
                  <article
                    key={trip.id}
                    className={`itinerary-card ${isSelected ? 'is-selected' : ''}`}
                  >
                    <button
                      type="button"
                      className="itinerary-card-overlay-btn"
                      aria-label={`Sélectionner l'itinéraire ${trip.badgeLabel ?? ''} de ${trip.totalDurationMin} minutes`}
                      aria-pressed={isSelected}
                      onClick={() => {
                        triggerHaptic('selection', settings.hapticFeedback);
                        setSelectedTripId(trip.id);
                        onPreviewTrip(trip);
                      }}
                    />
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {trip.badgeLabel && (
                          <span className="itinerary-badge-pill">{trip.badgeLabel}</span>
                        )}
                        <span
                          style={{
                            fontSize: 12.5,
                            fontWeight: 700,
                            color: 'var(--text-secondary)'
                          }}
                        >
                          {formatClockTime(trip.departureTime)} →{' '}
                          {formatClockTime(trip.arrivalTime)}
                        </span>
                      </div>
                      <div style={{ fontSize: 20, fontWeight: 900, whiteSpace: 'nowrap' }}>
                        {trip.totalDurationMin} min
                      </div>
                    </div>

                    <div className="itinerary-badges">
                      {trip.legs.map((leg, idx) =>
                        leg.type === 'walk' ? (
                          <span
                            key={idx}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 3,
                              fontSize: 12,
                              fontWeight: 700,
                              color: 'var(--text-secondary)'
                            }}
                          >
                            <Footprints size={13} />
                            {leg.durationMin}m
                          </span>
                        ) : leg.type === 'bike' ? (
                          <span
                            key={idx}
                            className="transit-badge"
                            style={{ backgroundColor: '#0ea5e9', color: '#ffffff' }}
                          >
                            <Bike size={13} />
                            Vélo • {formatDistance(leg.distanceMeters)}
                          </span>
                        ) : (
                          <span
                            key={idx}
                            className="transit-badge"
                            style={{
                              backgroundColor: leg.line?.color || 'var(--accent)',
                              color: getContrastTextColor(leg.line?.color || '#44B65B')
                            }}
                          >
                            {leg.line && <ModeIcon mode={leg.line.mode} size={13} />}
                            {leg.line?.shortName}
                          </span>
                        )
                      )}
                    </div>

                    {isSelected && (
                      <div className="trip-steps-box">
                        <div
                          style={{
                            fontSize: 11,
                            fontWeight: 800,
                            textTransform: 'uppercase',
                            letterSpacing: '0.05em',
                            color: 'var(--text-secondary)'
                          }}
                        >
                          Comment y aller :
                        </div>

                        {trip.legs.map((leg, i) => (
                          <div key={i} className="trip-step-row">
                            <div style={{ flex: 1 }}>
                              {leg.type === 'walk' ? (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 5,
                                    flexWrap: 'wrap'
                                  }}
                                >
                                  <Footprints
                                    size={14}
                                    style={{ color: 'var(--text-secondary)', flexShrink: 0 }}
                                  />
                                  <span>
                                    Marchez jusqu’à <strong>{leg.toName}</strong>{' '}
                                    <span style={{ color: 'var(--text-secondary)' }}>
                                      ({formatDistance(leg.distanceMeters)})
                                    </span>
                                  </span>
                                </span>
                              ) : leg.type === 'bike' ? (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 5,
                                    flexWrap: 'wrap'
                                  }}
                                >
                                  <Bike size={14} style={{ color: '#0ea5e9', flexShrink: 0 }} />
                                  <span>
                                    Roulez à vélo jusqu’à <strong>{leg.toName}</strong>{' '}
                                    <span style={{ color: 'var(--text-secondary)' }}>
                                      ({formatDistance(leg.distanceMeters)})
                                    </span>
                                  </span>
                                </span>
                              ) : (
                                <>
                                  <span
                                    className="transit-badge"
                                    style={{
                                      backgroundColor: leg.line?.color || 'var(--accent)',
                                      color: getContrastTextColor(leg.line?.color || '#44B65B'),
                                      padding: '1px 6px',
                                      fontSize: 11,
                                      marginRight: 5
                                    }}
                                  >
                                    {leg.line?.shortName}
                                  </span>
                                  de <strong>{leg.fromName}</strong> à <strong>{leg.toName}</strong>
                                  <div
                                    style={{
                                      fontSize: 11.5,
                                      color: 'var(--text-secondary)',
                                      marginTop: 2
                                    }}
                                  >
                                    Départ{' '}
                                    {leg.departureTime
                                      ? formatClockTime(leg.departureTime)
                                      : '--:--'}{' '}
                                    • {leg.stopsCount ?? 1} arrêt
                                    {(leg.stopsCount ?? 1) > 1 ? 's' : ''} • Descente{' '}
                                    {leg.arrivalTime ? formatClockTime(leg.arrivalTime) : '--:--'}
                                  </div>
                                </>
                              )}
                            </div>
                            <span style={{ fontWeight: 800, whiteSpace: 'nowrap' }}>
                              {leg.durationMin} min
                            </span>
                          </div>
                        ))}

                        {waitMin >= 2 && (
                          <div
                            style={{
                              fontSize: 11.5,
                              color: 'var(--text-secondary)',
                              fontWeight: 600
                            }}
                          >
                            ⏱ Inclut ~{waitMin} min d’attente / correspondance
                          </div>
                        )}

                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            marginTop: 6
                          }}
                        >
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                              fontSize: 12,
                              fontWeight: 700,
                              color: 'var(--accent-dark)'
                            }}
                          >
                            <Leaf size={14} />
                            {trip.co2SavedGrams} g CO₂ économisés
                          </span>

                          <button
                            type="button"
                            className="go-pill-btn"
                            onClick={() => {
                              triggerHaptic('success', settings.hapticFeedback);
                              onStartGo(trip);
                            }}
                          >
                            <Navigation size={15} fill="currentColor" />
                            GO
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </>
          )}
        </div>
      </section>
    );
  }

  // Full-screen search picker when no destination is chosen yet
  return (
    <div
      ref={dialogRef}
      className="modal-sheet"
      role="dialog"
      aria-modal="true"
      aria-label="Planifier un trajet"
    >
      <header className="modal-header">
        <h2 className="modal-title">Itinéraire</h2>
        <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Fermer">
          <X size={18} />
        </button>
      </header>

      <div className="modal-scroll">
        <div className="planner-inputs-card">
          <div className="planner-fields">
            <input
              type="text"
              className="planner-input"
              value={originText}
              onFocus={() => {
                setActiveField('origin');
                if (originText === 'Ma position actuelle') setOriginText('');
              }}
              onBlur={() => {
                if (originText.trim() === '') {
                  setOriginText('Ma position actuelle');
                  setOriginCoords(currentCenter);
                }
              }}
              onChange={(e) => {
                setOriginText(e.target.value);
                setOriginCoords(currentCenter);
              }}
              placeholder="Point de départ"
            />
            <input
              type="text"
              className="planner-input"
              value={destText}
              autoFocus
              onFocus={() => setActiveField('dest')}
              onChange={(e) => {
                setDestText(e.target.value);
                setDestCoords(null);
              }}
              placeholder="Où allez-vous ? (adresse, gare, arrêt...)"
            />
          </div>

          <button
            type="button"
            className="modal-close-btn"
            onClick={handleSwap}
            disabled={!destCoords}
            style={{ opacity: destCoords ? 1 : 0.45 }}
            title="Inverser départ et arrivée"
          >
            <ArrowUpDown size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {settings.home && (
            <button
              type="button"
              className="filter-pill"
              onClick={() => {
                setDestText(settings.home!.label);
                setDestCoords({ lat: settings.home!.lat, lng: settings.home!.lng });
              }}
            >
              <Home size={13} />
              Maison
            </button>
          )}
          {settings.work && (
            <button
              type="button"
              className="filter-pill"
              onClick={() => {
                setDestText(settings.work!.label);
                setDestCoords({ lat: settings.work!.lat, lng: settings.work!.lng });
              }}
            >
              <Briefcase size={13} />
              Travail
            </button>
          )}
          {quickStops.map(({ line, stop }) => (
            <button
              key={`${line.id}-${stop.id}`}
              type="button"
              className="filter-pill"
              onClick={() => {
                setDestText(stop.name);
                setDestCoords({ lat: stop.lat, lng: stop.lng });
                setSuggestions([]);
              }}
            >
              <MapPin size={12} />
              {stop.name}
            </button>
          ))}
        </div>

        {displayedSuggestions.length > 0 && (
          <div className="settings-group">
            {displayedSuggestions.map((item) => (
              <button
                type="button"
                key={item.id}
                className="settings-row"
                style={{
                  width: '100%',
                  border: 'none',
                  background: 'transparent',
                  color: 'inherit',
                  cursor: 'pointer',
                  textAlign: 'left'
                }}
                onClick={() => handleSelectSuggestion(item)}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <MapPin size={16} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700 }}>{item.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {item.subtitle}
                    </div>
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
