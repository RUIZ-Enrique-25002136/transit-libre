import { useEffect, useState } from 'react';
import {
  Briefcase,
  Check,
  Crosshair,
  Database,
  ExternalLink,
  Home,
  MapPin,
  RefreshCw,
  X
} from 'lucide-react';
import { PRESET_CITIES } from '../data/presets';
import { useModalDialog } from '../hooks/useModalNavigation';
import { geocodeSearch } from '../services/osmService';
import { discoverFrenchOpenDataFeeds, getScheduleProvider } from '../services/scheduleProvider';
import {
  AccentTheme,
  GeocodeResult,
  LatLng,
  OpenDataFeedInfo,
  ThemeMode,
  TransitLine,
  UserSettings
} from '../types/transit';
import { APP_ICON_CONFIGS } from '../utils/appIcon';
import { triggerHaptic } from '../utils/haptics';

interface SettingsModalProps {
  settings: UserSettings;
  currentCenter: LatLng;
  activeCityName: string;
  lines: TransitLine[];
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onSelectPresetCity: (cityId: string) => void;
  onUseGps: () => void;
  onRefreshOsm: () => void;
  onClose: () => void;
}

const ACCENT_OPTIONS: Array<{ id: AccentTheme; label: string; color: string }> = [
  { id: 'transit-green', label: 'Vert Transit', color: '#44B65B' },
  { id: 'ocean-blue', label: 'Bleu Océan', color: '#0EA5E9' },
  { id: 'royal-purple', label: 'Violet', color: '#8B5CF6' },
  { id: 'sunset-coral', label: 'Corail', color: '#F97316' },
  { id: 'midnight-teal', label: 'Turquoise', color: '#14B8A6' }
];

export function SettingsModal({
  settings,
  currentCenter,
  activeCityName,
  lines,
  onUpdateSettings,
  onSelectPresetCity,
  onUseGps,
  onRefreshOsm,
  onClose
}: SettingsModalProps) {
  const [editingPlace, setEditingPlace] = useState<'home' | 'work' | null>(null);
  const [placeQuery, setPlaceQuery] = useState('');
  const [placeResults, setPlaceResults] = useState<GeocodeResult[]>([]);
  const [openDataFeeds, setOpenDataFeeds] = useState<OpenDataFeedInfo[]>([]);
  const dialogRef = useModalDialog(onClose);

  const provider = getScheduleProvider();

  useEffect(() => {
    if (!editingPlace || placeQuery.trim().length < 2) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      geocodeSearch(placeQuery, currentCenter, lines).then((results) => {
        if (!cancelled) setPlaceResults(results);
      });
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [editingPlace, placeQuery, currentCenter, lines]);

  const displayedPlaceResults = editingPlace && placeQuery.trim().length >= 2 ? placeResults : [];

  useEffect(() => {
    let cancelled = false;
    discoverFrenchOpenDataFeeds(activeCityName).then((feeds) => {
      if (!cancelled) setOpenDataFeeds(feeds);
    });
    return () => {
      cancelled = true;
    };
  }, [activeCityName]);

  return (
    <div
      ref={dialogRef}
      className="modal-sheet"
      role="dialog"
      aria-modal="true"
      aria-label="Paramètres"
    >
      <header className="modal-header">
        <h2 className="modal-title">Paramètres</h2>
        <button
          type="button"
          className="modal-close-btn"
          onClick={() => {
            triggerHaptic('tick', settings.hapticFeedback);
            onClose();
          }}
          aria-label="Fermer"
        >
          <X size={18} />
        </button>
      </header>

      <div className="modal-scroll">
        <div className="settings-group-title">Thème &amp; Apparence</div>
        <div className="settings-group">
          <div className="settings-row">
            <span style={{ fontSize: 14, fontWeight: 700 }}>Mode d’affichage</span>
            <div className="segmented-control" role="group" aria-label="Mode d’affichage">
              {(
                [
                  ['light', 'Clair'],
                  ['dark', 'Sombre'],
                  ['oled', 'OLED']
                ] as Array<[ThemeMode, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`segmented-btn ${settings.themeMode === id ? 'is-active' : ''}`}
                  onClick={() => {
                    triggerHaptic('selection', settings.hapticFeedback);
                    onUpdateSettings({ themeMode: id });
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div
            className="settings-row"
            style={{ flexDirection: 'column', alignItems: 'flex-start' }}
          >
            <span style={{ fontSize: 14, fontWeight: 700 }}>Couleur d’accent</span>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {ACCENT_OPTIONS.map((opt) => {
                const active = settings.accentTheme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    title={opt.label}
                    aria-label={opt.label}
                    onClick={() => {
                      triggerHaptic('selection', settings.hapticFeedback);
                      onUpdateSettings({ accentTheme: opt.id });
                    }}
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 999,
                      border: active ? '3px solid var(--text-primary)' : '2px solid transparent',
                      background: opt.color,
                      color: '#fff',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer'
                    }}
                  >
                    {active && <Check size={16} strokeWidth={3} />}
                  </button>
                );
              })}
            </div>
          </div>

          <div
            className="settings-row"
            style={{ flexDirection: 'column', alignItems: 'flex-start' }}
          >
            <span style={{ fontSize: 14, fontWeight: 700 }}>Icône de l’application</span>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {APP_ICON_CONFIGS.map((icon) => {
                const active = settings.appIcon === icon.id;
                return (
                  <button
                    key={icon.id}
                    type="button"
                    onClick={() => onUpdateSettings({ appIcon: icon.id })}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 4,
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--text-primary)',
                      cursor: 'pointer',
                      padding: 2
                    }}
                  >
                    <div
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 12,
                        background: icon.bgCss,
                        color: icon.fg,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontWeight: 900,
                        fontSize: 16,
                        boxShadow: active ? '0 0 0 3px var(--accent)' : 'none'
                      }}
                    >
                      T
                    </div>
                    <span style={{ fontSize: 11, fontWeight: 600 }}>{icon.label}</span>
                  </button>
                );
              })}
            </div>
            <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              L’icône s’applique immédiatement sur le Web / PWA (sur Android natif, l’icône est
              fixée à la compilation).
            </span>
          </div>
        </div>

        <div className="settings-group-title">Ville &amp; Données en direct</div>
        <div className="settings-group">
          <button
            type="button"
            className="settings-row"
            style={{
              width: '100%',
              border: 'none',
              background: 'transparent',
              color: 'inherit',
              cursor: 'pointer',
              textAlign: 'left'
            }}
            onClick={() => {
              onUseGps();
              onClose();
            }}
          >
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 14,
                fontWeight: 700
              }}
            >
              <Crosshair size={16} style={{ color: 'var(--accent)' }} />
              Utiliser ma position GPS
            </span>
          </button>

          <div
            className="settings-row"
            style={{ flexDirection: 'column', alignItems: 'flex-start' }}
          >
            <span style={{ fontSize: 14, fontWeight: 700 }}>Villes prêtes hors-ligne</span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {PRESET_CITIES.map((city) => {
                const isActiveCity = city.name === activeCityName;
                return (
                  <button
                    key={city.id}
                    type="button"
                    aria-pressed={isActiveCity}
                    className={`filter-pill ${isActiveCity ? 'is-active' : ''}`}
                    onClick={() => {
                      onSelectPresetCity(city.id);
                      onClose();
                    }}
                  >
                    {city.name}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            className="settings-row"
            style={{
              width: '100%',
              border: 'none',
              background: 'transparent',
              color: 'inherit',
              cursor: 'pointer',
              textAlign: 'left'
            }}
            onClick={onRefreshOsm}
          >
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 14,
                fontWeight: 700
              }}
            >
              <RefreshCw size={16} style={{ color: 'var(--accent)' }} />
              Actualiser les arrêts OpenStreetMap
            </span>
          </button>
        </div>

        <div className="settings-group-title">Flux Open-Data (transport.data.gouv.fr)</div>
        <div className="settings-group">
          <div
            className="settings-row"
            style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}
          >
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 13,
                fontWeight: 700
              }}
            >
              <Database size={14} style={{ color: 'var(--accent)' }} />
              Mode actuel : {provider.label}
            </span>
            {openDataFeeds.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
                {openDataFeeds.map((feed) => (
                  <a
                    key={feed.pageUrl}
                    href={feed.pageUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      fontSize: 12,
                      color: 'var(--accent-dark)',
                      textDecoration: 'none',
                      fontWeight: 600
                    }}
                  >
                    <span>
                      {feed.datasetTitle} ({feed.hasRealtime ? 'GTFS-RT / Temps réel' : 'GTFS'})
                    </span>
                    <ExternalLink size={12} style={{ flexShrink: 0 }} />
                  </a>
                ))}
              </div>
            ) : (
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Tracé et arrêts issus d’OpenStreetMap ; horaires estimés hors-ligne.
              </span>
            )}
          </div>
        </div>

        <div className="settings-group-title">Déplacements &amp; Confort</div>
        <div className="settings-group">
          <div className="settings-row">
            <span style={{ fontSize: 14, fontWeight: 700 }}>Vitesse de marche</span>
            <div className="segmented-control" role="group" aria-label="Vitesse de marche">
              {(
                [
                  [65, 'Lente'],
                  [80, 'Normale'],
                  [98, 'Rapide']
                ] as const
              ).map(([speed, label]) => (
                <button
                  key={speed}
                  type="button"
                  className={`segmented-btn ${settings.walkSpeedMpm === speed ? 'is-active' : ''}`}
                  onClick={() => {
                    triggerHaptic('selection', settings.hapticFeedback);
                    onUpdateSettings({ walkSpeedMpm: speed });
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-row">
            <span style={{ fontSize: 14, fontWeight: 700 }}>Rayon de recherche</span>
            <div className="segmented-control" role="group" aria-label="Rayon de recherche">
              {[500, 1000, 1800].map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`segmented-btn ${settings.searchRadiusMeters === r ? 'is-active' : ''}`}
                  onClick={() => {
                    triggerHaptic('selection', settings.hapticFeedback);
                    onUpdateSettings({ searchRadiusMeters: r });
                  }}
                >
                  {r >= 1000 ? `${(r / 1000).toFixed(1).replace('.0', '')} km` : `${r} m`}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-row">
            <span style={{ fontSize: 14, fontWeight: 700 }}>Bus animés sur la carte</span>
            <button
              type="button"
              role="switch"
              aria-checked={settings.showVehicleMarkers}
              aria-label="Bus animés sur la carte"
              className={`native-switch ${settings.showVehicleMarkers ? 'is-on' : ''}`}
              onClick={() => {
                triggerHaptic('tick', settings.hapticFeedback);
                onUpdateSettings({ showVehicleMarkers: !settings.showVehicleMarkers });
              }}
            >
              <span className="native-switch-thumb" />
            </button>
          </div>

          <div className="settings-row">
            <div>
              <div style={{ fontSize: 14, fontWeight: 700 }}>Vibrations tactiles (petit tic)</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                Léger retour haptique lors de l’appui sur les boutons
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.hapticFeedback}
              aria-label="Vibrations tactiles"
              className={`native-switch ${settings.hapticFeedback ? 'is-on' : ''}`}
              onClick={() => {
                const next = !settings.hapticFeedback;
                if (next) triggerHaptic('tick', true);
                onUpdateSettings({ hapticFeedback: next });
              }}
            >
              <span className="native-switch-thumb" />
            </button>
          </div>

          <div className="settings-row">
            <div>
              <div style={{ fontSize: 14, fontWeight: 700 }}>Détection automatique des trajets</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                Reconnaît votre bus par GPS sans le sélectionner et prévoit vos trajets habituels
                (100 % local)
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.autoDetectTrips}
              aria-label="Détection automatique des trajets"
              className={`native-switch ${settings.autoDetectTrips ? 'is-on' : ''}`}
              onClick={() => {
                triggerHaptic('tick', settings.hapticFeedback);
                onUpdateSettings({ autoDetectTrips: !settings.autoDetectTrips });
              }}
            >
              <span className="native-switch-thumb" />
            </button>
          </div>
        </div>

        <div className="settings-group-title">Lieux enregistrés</div>
        <div className="settings-group">
          <button
            type="button"
            className="settings-row"
            style={{
              width: '100%',
              border: 'none',
              background: 'transparent',
              color: 'inherit',
              cursor: 'pointer',
              textAlign: 'left'
            }}
            onClick={() => {
              setEditingPlace('home');
              setPlaceQuery('');
              setPlaceResults([]);
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Home size={17} style={{ color: 'var(--accent)' }} />
              <div>
                <div style={{ fontSize: 14, fontWeight: 700 }}>Maison</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  {settings.home ? settings.home.label : 'Appuyez pour définir'}
                </div>
              </div>
            </div>
          </button>

          <button
            type="button"
            className="settings-row"
            style={{
              width: '100%',
              border: 'none',
              background: 'transparent',
              color: 'inherit',
              cursor: 'pointer',
              textAlign: 'left'
            }}
            onClick={() => {
              setEditingPlace('work');
              setPlaceQuery('');
              setPlaceResults([]);
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Briefcase size={17} style={{ color: 'var(--accent)' }} />
              <div>
                <div style={{ fontSize: 14, fontWeight: 700 }}>Travail</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  {settings.work ? settings.work.label : 'Appuyez pour définir'}
                </div>
              </div>
            </div>
          </button>
        </div>

        {editingPlace && (
          <div className="settings-group" style={{ padding: 12 }}>
            <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 8 }}>
              Définir {editingPlace === 'home' ? 'Maison' : 'Travail'}
            </div>
            <input
              type="text"
              className="planner-input"
              placeholder="Rechercher une adresse ou un arrêt..."
              value={placeQuery}
              onChange={(e) => setPlaceQuery(e.target.value)}
              autoFocus
            />
            {displayedPlaceResults.map((res) => (
              <button
                type="button"
                key={res.id}
                className="settings-row"
                style={{
                  width: '100%',
                  border: 'none',
                  background: 'transparent',
                  color: 'inherit',
                  cursor: 'pointer',
                  textAlign: 'left'
                }}
                onClick={() => {
                  onUpdateSettings({
                    [editingPlace]: {
                      id: editingPlace,
                      label: res.name,
                      address: res.subtitle,
                      lat: res.lat,
                      lng: res.lng
                    }
                  });
                  setEditingPlace(null);
                }}
              >
                <span
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13 }}
                >
                  <MapPin size={14} style={{ color: 'var(--accent)' }} />
                  <strong>{res.name}</strong> — {res.subtitle}
                </span>
              </button>
            ))}
          </div>
        )}

        <div
          style={{
            textAlign: 'center',
            fontSize: 11.5,
            color: 'var(--text-secondary)',
            padding: '8px 0 18px'
          }}
        >
          Transit Libre • Gratuit &amp; Open-Source (MIT)
        </div>
      </div>
    </div>
  );
}
