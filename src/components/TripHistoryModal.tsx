import { ChangeEvent, useMemo, useRef, useState } from 'react';
import {
  Check,
  Compass,
  Download,
  EyeOff,
  History,
  Leaf,
  Map as MapIcon,
  Pencil,
  Play,
  Radio,
  RotateCcw,
  Search,
  Square,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import { useModalDialog } from '../hooks/useModalNavigation';
import {
  computeTripHistoryStats,
  exportTripHistoryCsv,
  exportTripHistoryJson
} from '../services/tripHistoryStorage';
import {
  DetectedActiveTrip,
  PredictedHabitTrip,
  TransitLine,
  TripHistoryEntry
} from '../types/transit';
import { formatClockTime, formatDistance, getContrastTextColor } from '../utils/geo';
import { triggerHaptic } from '../utils/haptics';
import { ModeIcon } from './ModeIcon';

interface TripHistoryModalProps {
  entries: TripHistoryEntry[];
  predictedTrips: PredictedHabitTrip[];
  detectedTrip: DetectedActiveTrip | null;
  autoDetectEnabled: boolean;
  isSimulatingGps: boolean;
  canSimulate: boolean;
  hapticEnabled: boolean;
  lines: TransitLine[];
  onToggleAutoDetect: (enabled: boolean) => void;
  onStartSimulation: () => void;
  onStopSimulation: () => void;
  onRepeatTrip: (entry: TripHistoryEntry) => void;
  onPreviewTripOnMap: (entry: TripHistoryEntry) => void;
  onSelectPredictedTrip: (trip: PredictedHabitTrip) => void;
  onUpdateEntry: (
    id: string,
    patch: Partial<
      Pick<
        TripHistoryEntry,
        'lineShortName' | 'fromStopName' | 'toStopName' | 'excludeFromPredictions'
      >
    >
  ) => void;
  onImportHistory: (rawJson: string) => { importedCount: number; error?: string };
  onDeleteEntry: (id: string) => void;
  onClearHistory: () => void;
  onClose: () => void;
}

type HistorySourceFilter = 'all' | 'auto-gps' | 'go';

function getDayGroupLabel(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return 'Récents';

  const now = new Date();
  const todayKey = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const entryKey = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((todayKey - entryKey) / 86400000);

  if (diffDays === 0) return 'Aujourd’hui';
  if (diffDays === 1) return 'Hier';

  return date.toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long'
  });
}

function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TripHistoryModal({
  entries,
  predictedTrips,
  detectedTrip,
  autoDetectEnabled,
  isSimulatingGps,
  canSimulate,
  hapticEnabled,
  lines,
  onToggleAutoDetect,
  onStartSimulation,
  onStopSimulation,
  onRepeatTrip,
  onPreviewTripOnMap,
  onSelectPredictedTrip,
  onUpdateEntry,
  onImportHistory,
  onDeleteEntry,
  onClearHistory,
  onClose
}: TripHistoryModalProps) {
  const dialogRef = useModalDialog(onClose);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [confirmClear, setConfirmClear] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<HistorySourceFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [transferStatus, setTransferStatus] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLine, setEditLine] = useState('');
  const [editFrom, setEditFrom] = useState('');
  const [editTo, setEditTo] = useState('');
  const [editExclude, setEditExclude] = useState(false);

  const stats = useMemo(() => computeTripHistoryStats(entries), [entries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (sourceFilter !== 'all' && entry.source !== sourceFilter) return false;
      if (!q) return true;
      const legMatch = entry.legs?.some(
        (l) =>
          l.lineShortName.toLowerCase().includes(q) ||
          l.fromStopName.toLowerCase().includes(q) ||
          l.toStopName.toLowerCase().includes(q)
      );
      return (
        entry.lineShortName.toLowerCase().includes(q) ||
        entry.fromStopName.toLowerCase().includes(q) ||
        entry.toStopName.toLowerCase().includes(q) ||
        Boolean(legMatch)
      );
    });
  }, [entries, sourceFilter, searchQuery]);

  const groupedEntries = useMemo(() => {
    const groups: Array<{ label: string; items: TripHistoryEntry[] }> = [];
    for (const entry of filteredEntries) {
      const label = getDayGroupLabel(entry.startedAt);
      const lastGroup = groups[groups.length - 1];
      if (lastGroup && lastGroup.label === label) {
        lastGroup.items.push(entry);
      } else {
        groups.push({ label, items: [entry] });
      }
    }
    return groups;
  }, [filteredEntries]);

  const simulatableLine = lines.find(
    (l) => l.directions[0].polyline.length >= 2 || l.directions[0].stops.length >= 2
  );

  const startEditing = (entry: TripHistoryEntry) => {
    setEditingId(entry.id);
    setEditLine(entry.lineShortName);
    setEditFrom(entry.fromStopName);
    setEditTo(entry.toStopName);
    setEditExclude(Boolean(entry.excludeFromPredictions));
  };

  const saveEdit = (entryId: string) => {
    onUpdateEntry(entryId, {
      lineShortName: editLine.trim() || undefined,
      fromStopName: editFrom.trim() || undefined,
      toStopName: editTo.trim() || undefined,
      excludeFromPredictions: editExclude
    });
    setEditingId(null);
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const res = onImportHistory(text);
      if (res.error) {
        setTransferStatus(res.error);
      } else {
        setTransferStatus(
          `${res.importedCount} trajet${res.importedCount > 1 ? 's' : ''} importé${
            res.importedCount > 1 ? 's' : ''
          }`
        );
      }
    } catch {
      setTransferStatus('Erreur lors de la lecture du fichier.');
    }
  };

  return (
    <div
      ref={dialogRef}
      className="modal-sheet"
      role="dialog"
      aria-modal="true"
      aria-label="Historique des trajets"
    >
      <header className="modal-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <History size={19} style={{ color: 'var(--accent)' }} />
          <h2 className="modal-title">Historique &amp; Prévisions</h2>
        </div>
        <button
          type="button"
          className="modal-close-btn"
          onClick={() => {
            triggerHaptic('tick', hapticEnabled);
            onClose();
          }}
          aria-label="Fermer"
        >
          <X size={18} />
        </button>
      </header>

      <div className="modal-scroll">
        <div className="settings-group">
          <div className="settings-row">
            <div>
              <div
                style={{
                  fontSize: 14,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6
                }}
              >
                <Radio
                  size={15}
                  className={autoDetectEnabled ? 'radar-pulse' : ''}
                  style={{ color: autoDetectEnabled ? 'var(--accent)' : 'var(--text-secondary)' }}
                />
                Reconnaissance GPS automatique
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                {detectedTrip
                  ? `En cours : ligne ${detectedTrip.line.shortName} (${Math.round(
                      detectedTrip.confidence * 100
                    )}%)`
                  : isSimulatingGps
                    ? 'Simulation GPS en cours le long du tracé...'
                    : autoDetectEnabled
                      ? 'Détecte votre bus en arrière-plan sans le sélectionner (100 % local)'
                      : 'Désactivée — activez pour enregistrer vos trajets automatiquement'}
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={autoDetectEnabled}
              aria-label="Reconnaissance GPS automatique"
              className={`native-switch ${autoDetectEnabled ? 'is-on' : ''}`}
              onClick={() => {
                triggerHaptic('tick', hapticEnabled);
                onToggleAutoDetect(!autoDetectEnabled);
              }}
            >
              <span className="native-switch-thumb" />
            </button>
          </div>

          {canSimulate && simulatableLine && (
            <div className="settings-row" style={{ justifyContent: 'space-between' }}>
              <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', fontWeight: 600 }}>
                Tester la détection sans monter dans un bus ({simulatableLine.shortName})
              </span>
              {isSimulatingGps ? (
                <button
                  type="button"
                  className="filter-pill is-active"
                  style={{ background: '#ef4444' }}
                  onClick={() => {
                    triggerHaptic('tick', hapticEnabled);
                    onStopSimulation();
                  }}
                >
                  <Square size={11} fill="currentColor" />
                  Arrêter
                </button>
              ) : (
                <button
                  type="button"
                  className="filter-pill is-active"
                  onClick={() => {
                    triggerHaptic('tick', hapticEnabled);
                    onStartSimulation();
                  }}
                >
                  <Play size={11} fill="currentColor" />
                  Simuler un trajet GPS
                </button>
              )}
            </div>
          )}
        </div>

        <div className="history-stats-grid">
          <div className="history-stat-card">
            <div className="history-stat-value">{stats.totalTrips}</div>
            <div className="history-stat-label">
              Trajet{stats.totalTrips > 1 ? 's' : ''}
              {stats.autoDetectedCount > 0 ? ` (${stats.autoDetectedCount} auto)` : ''}
            </div>
          </div>
          <div className="history-stat-card">
            <div className="history-stat-value">{formatDistance(stats.totalDistanceMeters)}</div>
            <div className="history-stat-label">Distance totale</div>
          </div>
          <div className="history-stat-card">
            <div className="history-stat-value" style={{ color: 'var(--accent-dark)' }}>
              <Leaf size={14} style={{ verticalAlign: 'middle', marginRight: 3 }} />
              {stats.totalCo2SavedGrams >= 1000
                ? `${(stats.totalCo2SavedGrams / 1000).toFixed(1).replace('.', ',')} kg`
                : `${stats.totalCo2SavedGrams} g`}
            </div>
            <div className="history-stat-label">CO₂ économisé</div>
          </div>
        </div>

        {predictedTrips.length > 0 && (
          <>
            <div className="settings-group-title">Prévisions depuis votre position</div>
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
                    <div className="predicted-trip-reason">
                      <Compass size={11} />
                      {trip.reasonLabel}
                    </div>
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
          </>
        )}

        <div className="history-toolbar">
          <div className="history-filter-pills">
            {(
              [
                ['all', 'Tous'],
                ['auto-gps', 'Auto GPS'],
                ['go', 'Mode GO']
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`filter-pill ${sourceFilter === key ? 'is-active' : ''}`}
                onClick={() => {
                  triggerHaptic('selection', hapticEnabled);
                  setSourceFilter(key);
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="history-search-box">
            <Search size={14} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
            <input
              type="text"
              className="history-search-input"
              placeholder="Filtrer par ligne ou arrêt..."
              aria-label="Filtrer les trajets"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>

        <div className="history-transfer-bar">
          <button
            type="button"
            className="filter-pill"
            disabled={entries.length === 0}
            onClick={() => {
              downloadTextFile(
                `transit-libre-historique.json`,
                exportTripHistoryJson(entries),
                'application/json'
              );
              setTransferStatus('Historique exporté en JSON.');
            }}
          >
            <Download size={12} />
            Exporter JSON
          </button>
          <button
            type="button"
            className="filter-pill"
            disabled={entries.length === 0}
            onClick={() => {
              downloadTextFile(
                `transit-libre-historique.csv`,
                exportTripHistoryCsv(entries),
                'text/csv;charset=utf-8'
              );
              setTransferStatus('Historique exporté en CSV.');
            }}
          >
            <Download size={12} />
            CSV
          </button>
          <button
            type="button"
            className="filter-pill"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={12} />
            Importer JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={handleImportFile}
          />
        </div>

        {transferStatus && (
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent-dark)' }}>
            {transferStatus}
          </div>
        )}

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8
          }}
        >
          <div className="settings-group-title">Trajets effectués ({filteredEntries.length})</div>
          {entries.length > 0 && !confirmClear && (
            <button type="button" className="filter-pill" onClick={() => setConfirmClear(true)}>
              <Trash2 size={12} />
              Effacer
            </button>
          )}
          {entries.length > 0 && confirmClear && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="filter-pill is-active"
                style={{ background: '#ef4444' }}
                onClick={() => {
                  triggerHaptic('tick', hapticEnabled);
                  onClearHistory();
                  setConfirmClear(false);
                }}
              >
                Confirmer tout effacer
              </button>
              <button type="button" className="filter-pill" onClick={() => setConfirmClear(false)}>
                Annuler
              </button>
            </div>
          )}
        </div>

        {filteredEntries.length === 0 ? (
          <div className="settings-group" style={{ padding: '24px 18px', textAlign: 'center' }}>
            <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 6 }}>
              {entries.length === 0
                ? 'Aucun trajet enregistré pour le moment'
                : 'Aucun trajet ne correspond à ce filtre'}
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
              {entries.length === 0
                ? 'Vos trajets détectés automatiquement par GPS et ceux terminés en Mode GO apparaîtront ici pour anticiper vos prochains déplacements.'
                : 'Modifiez votre recherche ou le filtre de source pour revoir vos trajets.'}
            </div>
          </div>
        ) : (
          groupedEntries.map((group) => (
            <div key={group.label} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 800,
                  color: 'var(--text-secondary)',
                  textTransform: 'capitalize',
                  paddingLeft: 4
                }}
              >
                {group.label}
              </div>

              {group.items.map((entry) => {
                const start = new Date(entry.startedAt);
                const end = new Date(entry.endedAt);
                const timeRange =
                  !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())
                    ? `${formatClockTime(start)} → ${formatClockTime(end)}`
                    : `${entry.durationMin} min`;
                const isEditing = editingId === entry.id;
                const displayLegs = entry.legs && entry.legs.length > 1 ? entry.legs : null;

                return (
                  <article key={entry.id} className="history-trip-card">
                    <div className="history-trip-header">
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          flexWrap: 'wrap',
                          minWidth: 0
                        }}
                      >
                        {displayLegs ? (
                          displayLegs.map((leg, idx) => (
                            <span
                              key={`${leg.lineId}-${idx}`}
                              style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                            >
                              <span
                                className="transit-badge"
                                style={{
                                  backgroundColor: leg.lineColor,
                                  color: getContrastTextColor(leg.lineColor)
                                }}
                              >
                                <ModeIcon mode={leg.mode} size={13} />
                                {leg.lineShortName}
                              </span>
                              {idx < displayLegs.length - 1 && (
                                <span style={{ fontSize: 11, fontWeight: 800 }}>→</span>
                              )}
                            </span>
                          ))
                        ) : (
                          <span
                            className="transit-badge"
                            style={{
                              backgroundColor: entry.lineColor,
                              color: getContrastTextColor(entry.lineColor)
                            }}
                          >
                            <ModeIcon mode={entry.mode} size={13} />
                            {entry.lineShortName}
                          </span>
                        )}
                        <span
                          className={`history-source-pill ${
                            entry.source === 'auto-gps' ? 'is-auto' : 'is-go'
                          }`}
                        >
                          {entry.source === 'auto-gps'
                            ? `Auto GPS • ${Math.round(entry.confidence * 100)}%`
                            : 'Mode GO'}
                        </span>
                        {entry.excludeFromPredictions && (
                          <span className="history-source-pill is-go" title="Exclu des prévisions">
                            <EyeOff size={10} style={{ marginRight: 3, verticalAlign: 'middle' }} />
                            Exclu
                          </span>
                        )}
                      </div>
                      <span
                        style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)' }}
                      >
                        {timeRange}
                      </span>
                    </div>

                    {isEditing ? (
                      <div className="history-edit-box">
                        <div className="history-edit-row">
                          <input
                            type="text"
                            className="planner-input"
                            value={editLine}
                            onChange={(e) => setEditLine(e.target.value)}
                            aria-label="Ligne"
                            placeholder="Ligne"
                            style={{ maxWidth: 84 }}
                          />
                          <input
                            type="text"
                            className="planner-input"
                            value={editFrom}
                            onChange={(e) => setEditFrom(e.target.value)}
                            aria-label="Arrêt de départ"
                            placeholder="Départ"
                          />
                          <input
                            type="text"
                            className="planner-input"
                            value={editTo}
                            onChange={(e) => setEditTo(e.target.value)}
                            aria-label="Arrêt d'arrivée"
                            placeholder="Arrivée"
                          />
                        </div>
                        <div className="history-edit-footer">
                          <label className="history-exclude-label">
                            <input
                              type="checkbox"
                              checked={editExclude}
                              onChange={(e) => setEditExclude(e.target.checked)}
                            />
                            Exclure des prévisions
                          </label>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              type="button"
                              className="filter-pill"
                              onClick={() => setEditingId(null)}
                            >
                              Annuler
                            </button>
                            <button
                              type="button"
                              className="filter-pill is-active"
                              onClick={() => saveEdit(entry.id)}
                            >
                              <Check size={12} />
                              Enregistrer
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="history-trip-route">
                        <strong>{entry.fromStopName}</strong> → <strong>{entry.toStopName}</strong>
                      </div>
                    )}

                    <div className="history-trip-meta">
                      <span>
                        {entry.durationMin} min • {formatDistance(entry.distanceMeters)} •{' '}
                        {entry.stopsCount} arrêt{entry.stopsCount > 1 ? 's' : ''}
                      </span>

                      <div className="history-trip-actions">
                        <button
                          type="button"
                          className="history-delete-btn"
                          aria-label={`Modifier le trajet ${entry.lineShortName}`}
                          onClick={() => {
                            triggerHaptic('tick', hapticEnabled);
                            if (isEditing) setEditingId(null);
                            else startEditing(entry);
                          }}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="filter-pill"
                          onClick={() => {
                            triggerHaptic('tick', hapticEnabled);
                            onPreviewTripOnMap(entry);
                          }}
                        >
                          <MapIcon size={12} />
                          Carte
                        </button>
                        <button
                          type="button"
                          className="filter-pill is-active"
                          onClick={() => {
                            triggerHaptic('selection', hapticEnabled);
                            onRepeatTrip(entry);
                          }}
                        >
                          <RotateCcw size={12} />
                          Refaire
                        </button>
                        <button
                          type="button"
                          className="history-delete-btn"
                          aria-label={`Supprimer le trajet ${entry.lineShortName}`}
                          onClick={() => {
                            triggerHaptic('tick', hapticEnabled);
                            onDeleteEntry(entry.id);
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
