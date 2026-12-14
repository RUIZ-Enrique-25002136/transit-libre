import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, History, Maximize2, Minimize2, Settings, X } from 'lucide-react';
import { BottomSheet, LineFilter, SheetSnap } from './components/BottomSheet';
import { DetectedTripBanner } from './components/DetectedTripBanner';
import { GoNavigationOverlay } from './components/GoNavigationOverlay';
import { TransitMap } from './components/TransitMap';
import { PRESET_CITIES } from './data/presets';
import { useAndroidBackButton } from './hooks/useModalNavigation';
import { useOsmTransitData } from './hooks/useOsmTransitData';
import { useTripRecognition } from './hooks/useTripRecognition';
import { useUserSettings } from './hooks/useUserSettings';
import { getLiveVehicles } from './services/scheduleEngine';
import { getScheduleProvider } from './services/scheduleProvider';
import {
  createHistoryEntryFromGoTrip,
  tripHistoryEntryToPreviewItinerary
} from './services/tripHistoryStorage';
import {
  LatLng,
  PredictedHabitTrip,
  TransitLine,
  TripHistoryEntry,
  TripItinerary
} from './types/transit';
import { findNearestStop, haversineDistance } from './utils/geo';
import { triggerHaptic } from './utils/haptics';
import { getCurrentPosition } from './utils/nativePlatform';
import { estimateStopDeltaMin, sliceDirectionPolyline } from './utils/rideTime';

const LineDetailSheet = lazy(() =>
  import('./components/LineDetailSheet').then((m) => ({ default: m.LineDetailSheet }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const TripHistoryModal = lazy(() =>
  import('./components/TripHistoryModal').then((m) => ({ default: m.TripHistoryModal }))
);
const TripPlannerModal = lazy(() =>
  import('./components/TripPlannerModal').then((m) => ({ default: m.TripPlannerModal }))
);

export function App() {
  const { settings, updateSettings, toggleFavorite } = useUserSettings();
  const [isFullscreenDesktop, setIsFullscreenDesktop] = useState(false);

  const [userGps, setUserGps] = useState<LatLng | null>(null);
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('half');
  const [lineFilter, setLineFilter] = useState<LineFilter>('all');
  const [directionMap, setDirectionMap] = useState<Record<string, 0 | 1>>({});

  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [selectedStopIndex, setSelectedStopIndex] = useState<number>(0);

  const [isPlannerOpen, setIsPlannerOpen] = useState(false);
  const [plannerInitialDest, setPlannerInitialDest] = useState<{
    name: string;
    coords: LatLng;
  } | null>(null);
  const [previewTrip, setPreviewTrip] = useState<TripItinerary | null>(null);
  const [activeGoTrip, setActiveGoTrip] = useState<TripItinerary | null>(null);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [now, setNow] = useState<Date>(() => new Date());
  const [vehicleTick, setVehicleTick] = useState<Date>(() => new Date());

  const goStartedAtRef = useRef<Date | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
    }, 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const clearSelectedLine = useCallback(() => {
    setSelectedLineId(null);
  }, []);

  const {
    activeCityId,
    mapCenter,
    setMapCenter,
    mapZoom,
    isExploringMovedMap,
    setIsExploringMovedMap,
    lines,
    visibleStops,
    sourceLabel,
    isLoadingOsm,
    loadHybridLines,
    handleSelectPresetCity,
    handleViewportChange,
    ensureFullLineLoaded
  } = useOsmTransitData({
    searchRadiusMeters: settings.searchRadiusMeters,
    userGps,
    isInteractionPaused: Boolean(selectedLineId || activeGoTrip || isPlannerOpen),
    onClearSelectedLine: clearSelectedLine
  });

  // 1s vehicle tick & 15s departure countdown tick
  useEffect(() => {
    const depTimer = setInterval(() => {
      if (!document.hidden) setNow(new Date());
    }, 15000);

    const vehTimer = settings.showVehicleMarkers
      ? setInterval(() => {
          if (!document.hidden) setVehicleTick(new Date());
        }, 1000)
      : null;

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        const current = new Date();
        setNow(current);
        if (settings.showVehicleMarkers) setVehicleTick(current);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      if (vehTimer) clearInterval(vehTimer);
      clearInterval(depTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [settings.showVehicleMarkers]);

  // Initial geolocation attempt + background Overpass load (#19)
  const initialLoadDoneRef = useRef(false);
  useEffect(() => {
    if (initialLoadDoneRef.current) return;
    initialLoadDoneRef.current = true;

    getCurrentPosition({ enableHighAccuracy: false, timeout: 4500, maximumAge: 60000 }).then(
      (coords) => {
        if (coords) {
          setUserGps(coords);
          setMapCenter(coords);
          setIsExploringMovedMap(false);
          loadHybridLines(coords);
        } else {
          loadHybridLines(PRESET_CITIES[0].center, PRESET_CITIES[0].id);
        }
      }
    );
  }, [loadHybridLines, setIsExploringMovedMap, setMapCenter]);

  const handleRefreshLinesNearGps = useCallback(
    (coords: LatLng, preserveLine?: TransitLine | null) => {
      loadHybridLines(coords, undefined, preserveLine);
    },
    [loadHybridLines]
  );

  const {
    tripHistory,
    detectedTrip,
    isSimulatingGps,
    predictedTrips,
    recordCompletedTrip,
    updateHistoryEntry,
    deleteHistoryEntry,
    clearHistoryEntries,
    importHistory,
    startSimulatedRide,
    stopSimulatedRide,
    switchDetectedLine,
    finishDetectedTrip,
    dismissDetectedTrip,
    resetRecognition
  } = useTripRecognition({
    autoDetectTrips: settings.autoDetectTrips,
    hasActiveGoTrip: Boolean(activeGoTrip),
    hapticEnabled: settings.hapticFeedback,
    isExploringMovedMap,
    lines,
    mapCenter,
    userGps,
    now,
    onUserGpsUpdate: setUserGps,
    onMoveMapCenter: setMapCenter,
    onRefreshLinesNearGps: handleRefreshLinesNearGps,
    onToast: showToast
  });

  const handleUseGps = useCallback(() => {
    getCurrentPosition({ enableHighAccuracy: true, timeout: 6000 }).then((coords) => {
      if (!coords) return;
      setUserGps(coords);
      setMapCenter(coords);
      setIsExploringMovedMap(false);
      loadHybridLines(coords);
    });
  }, [loadHybridLines, setIsExploringMovedMap, setMapCenter]);

  // Android hardware back button handling (#22)
  useAndroidBackButton(() => {
    if (isSettingsOpen) {
      setIsSettingsOpen(false);
      return true;
    }
    if (isHistoryOpen) {
      setIsHistoryOpen(false);
      return true;
    }
    if (isPlannerOpen) {
      setIsPlannerOpen(false);
      setPreviewTrip(null);
      return true;
    }
    if (activeGoTrip) {
      setActiveGoTrip(null);
      setPreviewTrip(null);
      return true;
    }
    if (selectedLineId) {
      setSelectedLineId(null);
      return true;
    }
    if (previewTrip) {
      setPreviewTrip(null);
      return true;
    }
    if (sheetSnap === 'expanded') {
      setSheetSnap('half');
      return true;
    }
    return false;
  });

  const handleSwapDirection = useCallback((lineId: string) => {
    setDirectionMap((prev) => ({
      ...prev,
      [lineId]: prev[lineId] === 1 ? 0 : 1
    }));
  }, []);

  const allNearbyItems = useMemo(() => {
    return lines
      .map((line) => {
        const dirIdx = directionMap[line.id] ?? 0;
        const dir = line.directions[dirIdx];
        const nearest = findNearestStop(dir.stops, mapCenter);
        if (!nearest) return null;

        const departures = getScheduleProvider().getUpcomingDepartures(
          line,
          dirIdx,
          nearest.index,
          now,
          4
        );
        const isFavorite = settings.favoriteLineIds.includes(line.id);

        return {
          line,
          directionIndex: dirIdx,
          nearestStopIndex: nearest.index,
          nearestStopName: nearest.stop.name,
          walkDistanceMeters: nearest.distanceMeters,
          departures,
          isFavorite
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => {
        if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
        return a.walkDistanceMeters - b.walkDistanceMeters;
      });
  }, [lines, directionMap, mapCenter, now, settings.favoriteLineIds]);

  const favoritesCount = useMemo(
    () => allNearbyItems.filter((item) => item.isFavorite).length,
    [allNearbyItems]
  );

  const nearbyItems = useMemo(() => {
    return allNearbyItems.filter((item) => {
      if (lineFilter === 'favorites') return item.isFavorite;
      if (lineFilter === 'bus') return item.line.mode === 'bus';
      if (lineFilter === 'rail') {
        return item.line.mode === 'metro' || item.line.mode === 'tram' || item.line.mode === 'rail';
      }
      return true;
    });
  }, [allNearbyItems, lineFilter]);

  const selectedLine = useMemo(
    () => lines.find((l) => l.id === selectedLineId) ?? null,
    [lines, selectedLineId]
  );

  const selectedDirection: 0 | 1 = selectedLine ? (directionMap[selectedLine.id] ?? 0) : 0;

  const liveVehicles = useMemo(
    () => (settings.showVehicleMarkers ? getLiveVehicles(lines, vehicleTick) : []),
    [lines, vehicleTick, settings.showVehicleMarkers]
  );

  const handleOpenLineDetail = useCallback(
    (line: TransitLine) => {
      const dirIdx = directionMap[line.id] ?? 0;
      const nearest = findNearestStop(line.directions[dirIdx].stops, mapCenter);
      setSelectedStopIndex(nearest?.index ?? 0);
      setSelectedLineId(line.id);
      ensureFullLineLoaded(line);
    },
    [directionMap, mapCenter, ensureFullLineLoaded]
  );

  const handleStartGoFromLine = () => {
    if (!selectedLine) return;
    const dir = selectedLine.directions[selectedDirection];
    const stop = dir.stops[selectedStopIndex] ?? dir.stops[0];
    const endIdx = Math.max(selectedStopIndex, dir.stops.length - 1);
    const endStop = dir.stops[endIdx];
    const deps = getScheduleProvider().getUpcomingDepartures(
      selectedLine,
      selectedDirection,
      selectedStopIndex,
      now,
      1
    );
    const depTime = deps[0]?.estimatedTime ?? now;
    const stopsRemaining = Math.max(1, endIdx - selectedStopIndex);
    const rideMin = estimateStopDeltaMin(
      selectedLine,
      selectedDirection,
      selectedStopIndex,
      endIdx
    );
    const arrTime = new Date(depTime.getTime() + rideMin * 60000);
    const walkDist = Math.round(haversineDistance(mapCenter, stop));
    const walkMin = Math.max(1, Math.round(walkDist / settings.walkSpeedMpm));

    const trip: TripItinerary = {
      id: `go-line-${selectedLine.id}`,
      totalDurationMin: walkMin + rideMin,
      walkDistanceMeters: walkDist,
      departureTime: now,
      arrivalTime: arrTime,
      co2SavedGrams: Math.round(stopsRemaining * 95),
      legs: [
        {
          type: 'walk',
          durationMin: walkMin,
          distanceMeters: walkDist,
          fromName: 'Ma position',
          toName: stop.name,
          polyline: [mapCenter, { lat: stop.lat, lng: stop.lng }]
        },
        {
          type: 'transit',
          durationMin: rideMin,
          distanceMeters: Math.round(haversineDistance(stop, endStop)),
          fromName: stop.name,
          toName: endStop.name,
          polyline: sliceDirectionPolyline(dir, selectedStopIndex, endIdx),
          line: selectedLine,
          directionIndex: selectedDirection,
          stopsCount: stopsRemaining,
          departureTime: depTime,
          arrivalTime: arrTime
        }
      ]
    };

    setSelectedLineId(null);
    goStartedAtRef.current = new Date();
    setActiveGoTrip(trip);
  };

  const handleStartGoFromDetected = useCallback(() => {
    if (!detectedTrip) return;
    const line = detectedTrip.line;
    const dirIdx = detectedTrip.directionIndex;
    const dir = line.directions[dirIdx];
    const startIdx = Math.max(
      0,
      dir.stops.findIndex((s) => s.id === detectedTrip.currentStop.id)
    );
    const destStop =
      detectedTrip.predictedAlightingStop ??
      dir.stops[dir.stops.length - 1] ??
      detectedTrip.currentStop;
    const endIdxRaw = dir.stops.findIndex((s) => s.id === destStop.id);
    const endIdx = endIdxRaw > startIdx ? endIdxRaw : Math.max(startIdx, dir.stops.length - 1);
    const stopsCount = Math.max(1, endIdx - startIdx);
    const rideMin = estimateStopDeltaMin(line, dirIdx, startIdx, endIdx);
    const depTime = new Date();
    const arrTime = new Date(depTime.getTime() + rideMin * 60000);
    const legPoly = sliceDirectionPolyline(dir, startIdx, endIdx);

    const goTrip: TripItinerary = {
      id: `go-detected-${line.id}-${Date.now()}`,
      totalDurationMin: rideMin,
      walkDistanceMeters: 0,
      departureTime: depTime,
      arrivalTime: arrTime,
      co2SavedGrams: Math.round(stopsCount * 95),
      legs: [
        {
          type: 'transit',
          durationMin: rideMin,
          distanceMeters: Math.round(haversineDistance(detectedTrip.currentStop, destStop)),
          fromName: detectedTrip.boardingStop.name,
          toName: destStop.name,
          polyline:
            legPoly.length >= 2
              ? legPoly
              : [
                  { lat: detectedTrip.currentStop.lat, lng: detectedTrip.currentStop.lng },
                  { lat: destStop.lat, lng: destStop.lng }
                ],
          line,
          directionIndex: dirIdx,
          stopsCount,
          departureTime: depTime,
          arrivalTime: arrTime
        }
      ]
    };

    resetRecognition();
    goStartedAtRef.current = new Date(detectedTrip.startedAt);
    setActiveGoTrip(goTrip);
  }, [detectedTrip, resetRecognition]);

  const handleQuickPlace = useCallback(
    (kind: 'home' | 'work') => {
      const place = kind === 'home' ? settings.home : settings.work;
      if (place) {
        setPlannerInitialDest({ name: place.label, coords: { lat: place.lat, lng: place.lng } });
        setIsPlannerOpen(true);
      } else {
        setIsSettingsOpen(true);
      }
    },
    [settings.home, settings.work]
  );

  const handleOpenPlanner = useCallback(() => {
    setPlannerInitialDest(null);
    setIsPlannerOpen(true);
  }, []);

  const handleRefreshOsm = useCallback(() => {
    loadHybridLines(mapCenter, activeCityId);
  }, [loadHybridLines, mapCenter, activeCityId]);

  const handleSelectPredictedTrip = useCallback((trip: PredictedHabitTrip) => {
    setIsHistoryOpen(false);
    setPlannerInitialDest({ name: trip.toStopName, coords: trip.toCoords });
    setIsPlannerOpen(true);
  }, []);

  const handleRepeatHistoryTrip = useCallback((entry: TripHistoryEntry) => {
    setIsHistoryOpen(false);
    setPlannerInitialDest({ name: entry.toStopName, coords: entry.toCoords });
    setIsPlannerOpen(true);
  }, []);

  const activePreset = PRESET_CITIES.find((c) => c.id === activeCityId);

  return (
    <div className={`app-outer ${isFullscreenDesktop ? 'is-fullscreen' : ''}`}>
      <button
        type="button"
        className="desktop-mode-toggle"
        onClick={() => setIsFullscreenDesktop((v) => !v)}
      >
        {isFullscreenDesktop ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        {isFullscreenDesktop ? 'Format mobile' : 'Plein écran'}
      </button>

      <main className="phone-frame">
        <TransitMap
          center={mapCenter}
          userGps={userGps}
          isExploringMovedMap={isExploringMovedMap}
          themeMode={settings.themeMode}
          allLines={lines}
          visibleStops={visibleStops}
          selectedLine={selectedLine}
          selectedDirection={selectedDirection}
          selectedStopIndex={selectedStopIndex}
          activeTrip={activeGoTrip ?? previewTrip}
          liveVehicles={liveVehicles}
          showVehicleMarkers={settings.showVehicleMarkers}
          bottomPaddingFraction={previewTrip ? 0.63 : 0.45}
          onViewportChange={handleViewportChange}
          onSelectStop={setSelectedStopIndex}
        />

        {!activeGoTrip && (
          <div className="map-top-bar">
            <button
              type="button"
              className="city-pill-btn"
              onClick={() => {
                triggerHaptic('tick', settings.hapticFeedback);
                setIsSettingsOpen(true);
              }}
            >
              <span className="city-pill-dot" />
              <span>
                {isExploringMovedMap ? 'Zone explorée' : (activePreset?.name ?? 'Autour de moi')}
              </span>
            </button>

            <div className="map-top-actions">
              <button
                type="button"
                className="map-circle-btn"
                onClick={() => {
                  triggerHaptic('tick', settings.hapticFeedback);
                  setIsHistoryOpen(true);
                }}
                aria-label="Historique des trajets"
                style={{ position: 'relative' }}
              >
                <History size={19} />
                {tripHistory.length > 0 && (
                  <span className="map-circle-badge">
                    {tripHistory.length > 99 ? '99+' : tripHistory.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                className="map-circle-btn"
                onClick={() => {
                  triggerHaptic('tick', settings.hapticFeedback);
                  setIsSettingsOpen(true);
                }}
                aria-label="Paramètres"
              >
                <Settings size={20} />
              </button>
            </div>
          </div>
        )}

        {!activeGoTrip && !selectedLine && !isPlannerOpen && (
          <>
            {isLoadingOsm && <div className="map-status-pill">Recherche des bus autour...</div>}
            {!isLoadingOsm && mapZoom < 12 && (
              <div className="map-status-pill">Zoomez pour voir les bus dans cette zone</div>
            )}
          </>
        )}

        {isExploringMovedMap && !selectedLine && !activeGoTrip && !isPlannerOpen && (
          <button
            type="button"
            className="recenter-btn"
            style={{
              bottom: sheetSnap === 'collapsed' ? '30%' : sheetSnap === 'half' ? '60%' : '90%'
            }}
            onClick={() => {
              triggerHaptic('tick', settings.hapticFeedback);
              const target = userGps ?? activePreset?.center ?? PRESET_CITIES[0].center;
              setMapCenter(target);
              setIsExploringMovedMap(false);
              loadHybridLines(target, activeCityId);
            }}
          >
            <Crosshair size={14} />
            Recentrer
          </button>
        )}

        {detectedTrip && !activeGoTrip && !isPlannerOpen && !isSettingsOpen && !isHistoryOpen && (
          <DetectedTripBanner
            trip={detectedTrip}
            hapticEnabled={settings.hapticFeedback}
            onStartGoFromDetected={handleStartGoFromDetected}
            onSwitchLine={switchDetectedLine}
            onFinishAndSave={finishDetectedTrip}
            onDismiss={dismissDetectedTrip}
          />
        )}

        {previewTrip && !isPlannerOpen && !activeGoTrip && (
          <button
            type="button"
            className="preview-close-pill"
            onClick={() => {
              triggerHaptic('tick', settings.hapticFeedback);
              setPreviewTrip(null);
            }}
          >
            <X size={14} />
            Fermer l’aperçu du trajet
          </button>
        )}

        {!selectedLine && !activeGoTrip && (
          <BottomSheet
            snap={sheetSnap}
            onSnapChange={setSheetSnap}
            filter={lineFilter}
            onFilterChange={setLineFilter}
            items={nearbyItems}
            totalCount={allNearbyItems.length}
            favoritesCount={favoritesCount}
            sourceLabel={sourceLabel}
            isLoadingOsm={isLoadingOsm}
            onRefreshOsm={handleRefreshOsm}
            walkSpeedMpm={settings.walkSpeedMpm}
            hapticEnabled={settings.hapticFeedback}
            home={settings.home}
            work={settings.work}
            predictedTrips={predictedTrips}
            onSelectPredictedTrip={handleSelectPredictedTrip}
            onOpenPlanner={handleOpenPlanner}
            onQuickPlace={handleQuickPlace}
            onSelectLine={handleOpenLineDetail}
            onSwapDirection={handleSwapDirection}
            onToggleFavorite={toggleFavorite}
          />
        )}

        <Suspense fallback={null}>
          {selectedLine && !activeGoTrip && (
            <LineDetailSheet
              line={selectedLine}
              directionIndex={selectedDirection}
              selectedStopIndex={selectedStopIndex}
              now={now}
              isFavorite={settings.favoriteLineIds.includes(selectedLine.id)}
              hapticEnabled={settings.hapticFeedback}
              liveVehicles={liveVehicles}
              onClose={() => setSelectedLineId(null)}
              onSwapDirection={() => handleSwapDirection(selectedLine.id)}
              onSelectStop={setSelectedStopIndex}
              onToggleFavorite={() => toggleFavorite(selectedLine.id)}
              onStartGo={handleStartGoFromLine}
            />
          )}

          {activeGoTrip && (
            <GoNavigationOverlay
              key={activeGoTrip.id}
              trip={activeGoTrip}
              hapticEnabled={settings.hapticFeedback}
              onStopGo={(completed) => {
                const endedAt = new Date();
                const startedAt = goStartedAtRef.current ?? endedAt;
                const elapsedMs = endedAt.getTime() - startedAt.getTime();
                if (completed || elapsedMs >= 60000) {
                  const entry = createHistoryEntryFromGoTrip(activeGoTrip, startedAt, endedAt);
                  if (entry) {
                    recordCompletedTrip(entry);
                  }
                }
                goStartedAtRef.current = null;
                setActiveGoTrip(null);
                setPreviewTrip(null);
              }}
            />
          )}

          {isPlannerOpen && (
            <TripPlannerModal
              currentCenter={mapCenter}
              lines={lines}
              settings={settings}
              initialDestination={plannerInitialDest}
              onClose={() => {
                setIsPlannerOpen(false);
                setPreviewTrip(null);
              }}
              onPreviewTrip={setPreviewTrip}
              onStartGo={(trip) => {
                setIsPlannerOpen(false);
                setPreviewTrip(null);
                goStartedAtRef.current = new Date();
                setActiveGoTrip(trip);
              }}
            />
          )}

          {isHistoryOpen && (
            <TripHistoryModal
              entries={tripHistory}
              predictedTrips={predictedTrips}
              detectedTrip={detectedTrip}
              autoDetectEnabled={settings.autoDetectTrips}
              isSimulatingGps={isSimulatingGps}
              canSimulate={lines.length > 0}
              hapticEnabled={settings.hapticFeedback}
              lines={lines}
              onToggleAutoDetect={(enabled) => {
                updateSettings({ autoDetectTrips: enabled });
                if (!enabled) {
                  resetRecognition();
                }
              }}
              onStartSimulation={() => {
                setIsHistoryOpen(false);
                setSelectedLineId(null);
                setPreviewTrip(null);
                startSimulatedRide();
              }}
              onStopSimulation={stopSimulatedRide}
              onRepeatTrip={handleRepeatHistoryTrip}
              onPreviewTripOnMap={(entry) => {
                setIsHistoryOpen(false);
                setSelectedLineId(null);
                setPreviewTrip(tripHistoryEntryToPreviewItinerary(entry));
              }}
              onSelectPredictedTrip={handleSelectPredictedTrip}
              onUpdateEntry={updateHistoryEntry}
              onImportHistory={importHistory}
              onDeleteEntry={deleteHistoryEntry}
              onClearHistory={clearHistoryEntries}
              onClose={() => setIsHistoryOpen(false)}
            />
          )}

          {isSettingsOpen && (
            <SettingsModal
              settings={settings}
              currentCenter={mapCenter}
              activeCityName={activePreset?.name ?? 'Aix-en-Provence'}
              lines={lines}
              onUpdateSettings={updateSettings}
              onSelectPresetCity={handleSelectPresetCity}
              onUseGps={handleUseGps}
              onRefreshOsm={() => loadHybridLines(mapCenter, activeCityId)}
              onClose={() => setIsSettingsOpen(false)}
            />
          )}
        </Suspense>

        {toastMessage && (
          <div className="trip-toast" role="status" aria-live="polite">
            {toastMessage}
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
