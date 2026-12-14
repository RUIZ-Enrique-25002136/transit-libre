import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, BellOff, BellRing, ChevronRight, Flag, Navigation, X } from 'lucide-react';
import { TripItinerary } from '../types/transit';
import { formatClockTime, formatDistance, haversineDistance } from '../utils/geo';
import { triggerHaptic } from '../utils/haptics';

interface GoNavigationOverlayProps {
  trip: TripItinerary;
  hapticEnabled: boolean;
  onStopGo: (completed: boolean) => void;
}

export function GoNavigationOverlay({ trip, hapticEnabled, onStopGo }: GoNavigationOverlayProps) {
  const [legIndex, setLegIndex] = useState(0);
  const [alertsEnabled, setAlertsEnabled] = useState(true);
  const [gpsDistanceMeters, setGpsDistanceMeters] = useState<number | null>(null);
  const [alertBannerText, setAlertBannerText] = useState<string | null>(null);
  const alertedLegsRef = useRef<Set<number>>(new Set());

  const safeIndex = Math.min(legIndex, Math.max(0, trip.legs.length - 1));
  const currentLeg = trip.legs[safeIndex];
  const targetPoint = currentLeg?.polyline[currentLeg.polyline.length - 1] ?? null;

  const triggerDescentAlert = useCallback(
    (stopName: string, legType: 'walk' | 'transit' | 'bike') => {
      const isTransit = legType === 'transit';
      const title = isTransit
        ? 'Transit — Préparez-vous à descendre !'
        : 'Transit — Vous arrivez bientôt !';
      const banner = isTransit
        ? `Approche de ${stopName} : préparez-vous à descendre !`
        : `Vous approchez de ${stopName} !`;

      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate([250, 120, 250, 120, 400]);
      }
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification(title, {
            body: `Vous approchez de ${stopName}`
          });
        } catch {
          // Ignore Notification constructor errors in restricted webviews
        }
      }
      setAlertBannerText(banner);
    },
    []
  );

  // Watch GPS position when descent alerts are enabled
  useEffect(() => {
    if (!alertsEnabled || !targetPoint || !('geolocation' in navigator)) {
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const dist = Math.round(
          haversineDistance(
            { lat: pos.coords.latitude, lng: pos.coords.longitude },
            targetPoint
          )
        );
        setGpsDistanceMeters(dist);
        if (dist <= 250 && !alertedLegsRef.current.has(safeIndex) && currentLeg) {
          alertedLegsRef.current.add(safeIndex);
          triggerDescentAlert(currentLeg.toName, currentLeg.type);
        }
      },
      () => {
        setGpsDistanceMeters(null);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [alertsEnabled, targetPoint, safeIndex, currentLeg, triggerDescentAlert]);

  if (trip.legs.length === 0 || !currentLeg) return null;

  const isLastLeg = safeIndex >= trip.legs.length - 1;

  const instructionTitle =
    currentLeg.type === 'walk'
      ? `Marchez vers ${currentLeg.toName}`
      : currentLeg.type === 'bike'
      ? `Roulez à vélo vers ${currentLeg.toName}`
      : `Prenez ${currentLeg.line?.shortName} jusqu’à ${currentLeg.toName}`;

  const instructionSubtitle =
    currentLeg.type === 'walk' || currentLeg.type === 'bike'
      ? `${currentLeg.durationMin} min • ${formatDistance(currentLeg.distanceMeters)}`
      : `${currentLeg.stopsCount ?? 1} arrêt${(currentLeg.stopsCount ?? 1) > 1 ? 's' : ''} • Descente prévue à ${
          currentLeg.arrivalTime ? formatClockTime(currentLeg.arrivalTime) : '--:--'
        }`;

  const handleToggleAlerts = () => {
    const next = !alertsEnabled;
    setAlertsEnabled(next);
    if (next && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {
        // Ignore permission errors
      });
    }
    if (!next) {
      setAlertBannerText(null);
    }
  };

  return (
    <>
      <div className="go-top-banner">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 12,
            fontWeight: 800,
            opacity: 0.92
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Navigation size={14} fill="currentColor" />
            MODE GO • ÉTAPE {safeIndex + 1}/{trip.legs.length}
          </span>
          <span>Arrivée {formatClockTime(trip.arrivalTime)}</span>
        </div>

        <div style={{ fontSize: 18, fontWeight: 900, lineHeight: 1.2 }}>
          {instructionTitle}
        </div>
        <div style={{ fontSize: 13, fontWeight: 600, opacity: 0.92 }}>
          {instructionSubtitle}
          {alertsEnabled && gpsDistanceMeters !== null && (
            <span> • GPS actif : à {formatDistance(gpsDistanceMeters)}</span>
          )}
        </div>

        {alertBannerText && (
          <div
            style={{
              marginTop: 4,
              background: 'rgba(0, 0, 0, 0.25)',
              padding: '8px 10px',
              borderRadius: 10,
              fontSize: 12.5,
              fontWeight: 800,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <BellRing size={14} style={{ flexShrink: 0 }} />
              {alertBannerText}
            </span>
            <button
              type="button"
              onClick={() => setAlertBannerText(null)}
              style={{
                border: 'none',
                background: 'transparent',
                color: '#ffffff',
                cursor: 'pointer',
                padding: 2
              }}
              aria-label="Fermer l’alerte"
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      <div className="go-bottom-card">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
            flexWrap: 'wrap'
          }}
        >
          <button
            type="button"
            className={`filter-pill ${alertsEnabled ? 'is-active' : ''}`}
            onClick={() => {
              triggerHaptic('selection', hapticEnabled);
              handleToggleAlerts();
            }}
          >
            {alertsEnabled ? <Bell size={13} /> : <BellOff size={13} />}
            {alertsEnabled ? 'Alerte descente activée' : 'Alerte coupée'}
          </button>

          {alertsEnabled && (
            <button
              type="button"
              className="filter-pill"
              onClick={() => {
                triggerHaptic('tick', hapticEnabled);
                triggerDescentAlert(currentLeg.toName, currentLeg.type);
              }}
            >
              Tester l’alerte
            </button>
          )}

          <button
            type="button"
            className="filter-pill"
            onClick={() => {
              triggerHaptic('tick', hapticEnabled);
              setAlertBannerText(null);
              if (!isLastLeg) setLegIndex((i) => i + 1);
              else onStopGo(true);
            }}
          >
            {isLastLeg ? (
              <>
                <Flag size={13} />
                Arrivé !
              </>
            ) : (
              <>
                Étape suivante
                <ChevronRight size={13} />
              </>
            )}
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10
          }}
        >
          <div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 600 }}>
              Durée totale estimée
            </div>
            <div style={{ fontSize: 17, fontWeight: 900 }}>
              {trip.totalDurationMin} min
            </div>
          </div>

          <button
            type="button"
            onClick={() => onStopGo(false)}
            style={{
              border: 'none',
              background: '#ef4444',
              color: '#ffffff',
              borderRadius: 12,
              padding: '10px 16px',
              fontSize: 13,
              fontWeight: 800,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              cursor: 'pointer'
            }}
          >
            <X size={15} />
            Terminer GO
          </button>
        </div>
      </div>
    </>
  );
}
