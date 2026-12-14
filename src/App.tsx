import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, History, Maximize2, Minimize2, Settings, X } from 'lucide-react';
import { BottomSheet, LineFilter, SheetSnap } from './components/BottomSheet';
import { DetectedTripBanner } from './components/DetectedTripBanner';
import { GoNavigationOverlay } from './components/GoNavigationOverlay';
import { LineDetailSheet } from './components/LineDetailSheet';
import { SettingsModal } from './components/SettingsModal';
import { TransitMap } from './components/TransitMap';
import { TripHistoryModal } from './components/TripHistoryModal';
import { TripPlannerModal } from './components/TripPlannerModal';
import { PRESET_CITIES } from './data/presets';
import {
  fetchFullOsmRelation,
  fetchOsmTransitInBounds,
  fetchOsmTransitLines
} from './services/osmService';
import { getLiveVehicles } from './services/scheduleEngine';
import { getScheduleProvider } from './services/scheduleProvider';
import {
  appendTripHistory,
  clearTripHistory,
  createHistoryEntryFromGoTrip,
  deleteTripHistoryEntry,
  loadTripHistory,
  tripHistoryEntryToPreviewItinerary
} from './services/tripHistoryStorage';
import {
  generateSimulatedGpsRide,
  predictTripsFromLocation,
  TripRecognitionTracker
} from './services/tripRecognition';
import { applyAppIconToDocument } from './utils/appIcon';
import {
  DetectedActiveTrip,
  LatLng,
  MapBounds,
  PredictedHabitTrip,
  Stop,
  TransitLine,
  TripHistoryEntry,
  TripItinerary,
  UserSettings
} from './types/transit';
import { findNearestStop, haversineDistance } from './utils/geo';
import { triggerHaptic } from './utils/haptics';

const SETTINGS_STORAGE_KEY = 'transit_libre_settings_v1';

const DEFAULT_SETTINGS: UserSettings = {
  themeMode: 'light',
  accentTheme: 'transit-green',
  appIcon: 'classic',
  walkSpeedMpm: 80,
  searchRadiusMeters: 1000,
  showVehicleMarkers: true,
  hapticFeedback: true,
  home: null,
  work: null,
  favoriteLineIds: [],
  autoDetectTrips: true
};

function loadSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function App() {
  const [settings, setSettings] = useState<UserSettings>(loadSettings);
  const [isFullscreenDesktop, setIsFullscreenDesktop] = useState(false);

  const [activeCityId, setActiveCityId] = useState<string>(PRESET_CITIES[0].id);
  const [mapCenter, setMapCenter] = useState<LatLng>(PRESET_CITIES[0].center);
  const [mapZoom, setMapZoom] = useState<number>(15);
  const [userGps, setUserGps] = useState<LatLng | null>(null);
  const [isExploringMovedMap, setIsExploringMovedMap] = useState(false);

  const [lines, setLines] = useState<TransitLine[]>(PRESET_CITIES[0].lines);
  const [visibleStops, setVisibleStops] = useState<Stop[]>(() =>
    PRESET_CITIES[0].lines.flatMap((l) => l.directions[0].stops)
  );
  const [sourceLabel, setSourceLabel] = useState<string>(
    `${PRESET_CITIES[0].name} • ${PRESET_CITIES[0].network}`
  );
  const [isLoadingOsm, setIsLoadingOsm] = useState(false);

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

  const [tripHistory, setTripHistory] = useState<TripHistoryEntry[]>(loadTripHistory);
  const [detectedTrip, setDetectedTrip] = useState<DetectedActiveTrip | null>(null);
  const [isSimulatingGps, setIsSimulatingGps] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [now, setNow] = useState<Date>(() => new Date());
  const [vehicleTick, setVehicleTick] = useState<Date>(() => new Date());

  const viewportDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewportAbortRef = useRef<AbortController | null>(null);
  const hybridAbortRef = useRef<AbortController | null>(null);
  const tripRecognizerRef = useRef<TripRecognitionTracker | null>(null);
  const linesRef = useRef<TransitLine[]>(lines);
  const tripHistoryRef = useRef<TripHistoryEntry[]>(tripHistory);
  const goStartedAtRef = useRef<Date | null>(null);
  const simIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    linesRef.current = lines;
  }, [lines]);

  useEffect(() => {
    tripHistoryRef.current = tripHistory;
  }, [tripHistory]);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
    }, 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (viewportDebounceRef.current) {
        clearTimeout(viewportDebounceRef.current);
      }
      if (simIntervalRef.current) {
        clearInterval(simIntervalRef.current);
      }
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      viewportAbortRef.current?.abort();
      hybridAbortRef.current?.abort();
    };
  }, []);

  // Save settings to localStorage and sync document theme & app icon attributes
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage errors
    }
    document.documentElement.setAttribute('data-theme', settings.themeMode);
    document.documentElement.setAttribute('data-accent', settings.accentTheme);
    applyAppIconToDocument(settings.appIcon);
  }, [settings]);

  // 1s vehicle tick (paused when markers hidden or tab inactive) & 15s departure countdown tick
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

  const applyOsmResultOrFallback = useCallback(
    (
      osmLines: TransitLine[],
      osmStops: Stop[],
      center: LatLng,
      fallbackCityId?: string
    ) => {
      const nearestPreset = PRESET_CITIES.reduce(
        (best, city) => {
          const d = haversineDistance(center, city.center);
          return d < best.dist ? { city, dist: d } : best;
        },
        { city: PRESET_CITIES[0], dist: Infinity }
      );

      if (osmLines.length >= 1) {
        setLines(osmLines);
        setVisibleStops(
          osmStops.length > 0 ? osmStops : osmLines.flatMap((l) => l.directions[0].stops)
        );
        setSourceLabel(`Zone affichée • ${osmLines.length} lignes, ${osmStops.length} arrêts`);
      } else if (nearestPreset.dist <= 8000) {
        setLines(nearestPreset.city.lines);
        setVisibleStops(
          osmStops.length > 0
            ? osmStops
            : nearestPreset.city.lines.flatMap((l) => l.directions[0].stops)
        );
        setActiveCityId(nearestPreset.city.id);
        setSourceLabel(`${nearestPreset.city.name} • ${nearestPreset.city.network}`);
      } else if (fallbackCityId) {
        const preset = PRESET_CITIES.find((c) => c.id === fallbackCityId) ?? PRESET_CITIES[0];
        setLines(preset.lines);
        setVisibleStops(preset.lines.flatMap((l) => l.directions[0].stops));
        setSourceLabel(`${preset.name} • ${preset.network}`);
      } else {
        setLines([]);
        setVisibleStops(osmStops);
        setSourceLabel('Aucun bus détecté dans cette zone');
      }
    },
    []
  );

  const loadHybridLines = useCallback(
    async (center: LatLng, fallbackCityId?: string) => {
      if (viewportDebounceRef.current) {
        clearTimeout(viewportDebounceRef.current);
        viewportDebounceRef.current = null;
      }
      viewportAbortRef.current?.abort();
      hybridAbortRef.current?.abort();

      const controller = new AbortController();
      hybridAbortRef.current = controller;

      setIsLoadingOsm(true);
      try {
        const { lines: osmLines, stops: osmStops } = await fetchOsmTransitLines(
          center,
          settings.searchRadiusMeters,
          controller.signal
        );
        if (controller.signal.aborted) return;
        applyOsmResultOrFallback(osmLines, osmStops, center, fallbackCityId);
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingOsm(false);
        }
      }
    },
    [settings.searchRadiusMeters, applyOsmResultOrFallback]
  );

  // Initial geolocation attempt + background OSM load
  const initialLoadDoneRef = useRef(false);
  useEffect(() => {
    if (initialLoadDoneRef.current) return;
    initialLoadDoneRef.current = true;
    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          setUserGps(coords);
          setMapCenter(coords);
          setIsExploringMovedMap(false);
          loadHybridLines(coords);
        },
        () => {
          loadHybridLines(PRESET_CITIES[0].center, PRESET_CITIES[0].id);
        },
        { enableHighAccuracy: false, timeout: 4500, maximumAge: 60000 }
      );
    } else {
      queueMicrotask(() => {
        loadHybridLines(PRESET_CITIES[0].center, PRESET_CITIES[0].id);
      });
    }
  }, [loadHybridLines]);

  const handleUseGps = () => {
    if (!('geolocation' in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserGps(coords);
        setMapCenter(coords);
        setIsExploringMovedMap(false);
        loadHybridLines(coords);
      },
      () => {
        // Keep current city if user denies GPS
      },
      { enableHighAccuracy: true, timeout: 6000 }
    );
  };

  const handleSelectPresetCity = (cityId: string) => {
    const city = PRESET_CITIES.find((c) => c.id === cityId);
    if (!city) return;
    setActiveCityId(city.id);
    setMapCenter(city.center);
    setIsExploringMovedMap(false);
    setSelectedLineId(null);
    setLines(city.lines);
    setVisibleStops(city.lines.flatMap((l) => l.directions[0].stops));
    setSourceLabel(`${city.name} • ${city.network}`);
    loadHybridLines(city.center, city.id);
  };

  const handleViewportChange = useCallback(
    (newCenter: LatLng, bounds: MapBounds, zoom: number) => {
      setMapCenter(newCenter);
      setMapZoom(zoom);

      if (userGps && haversineDistance(userGps, newCenter) > 180) {
        setIsExploringMovedMap(true);
      } else if (!userGps) {
        const activePreset = PRESET_CITIES.find((c) => c.id === activeCityId);
        if (activePreset && haversineDistance(activePreset.center, newCenter) > 350) {
          setIsExploringMovedMap(true);
        }
      }

      if (selectedLineId || activeGoTrip || isPlannerOpen) return;

      if (viewportDebounceRef.current) {
        clearTimeout(viewportDebounceRef.current);
      }
      if (zoom < 12) return;

      viewportDebounceRef.current = setTimeout(async () => {
        hybridAbortRef.current?.abort();
        viewportAbortRef.current?.abort();
        const controller = new AbortController();
        viewportAbortRef.current = controller;

        setIsLoadingOsm(true);
        try {
          const { lines: osmLines, stops: osmStops } = await fetchOsmTransitInBounds(
            bounds,
            newCenter,
            controller.signal
          );
          if (controller.signal.aborted) return;
          applyOsmResultOrFallback(osmLines, osmStops, newCenter);
        } finally {
          if (!controller.signal.aborted) {
            setIsLoadingOsm(false);
          }
        }
      }, 550);
    },
    [userGps, activeCityId, selectedLineId, activeGoTrip, isPlannerOpen, applyOsmResultOrFallback]
  );

  const handleSwapDirection = useCallback((lineId: string) => {
    setDirectionMap((prev) => ({
      ...prev,
      [lineId]: prev[lineId] === 1 ? 0 : 1
    }));
  }, []);

  const handleToggleFavorite = useCallback((lineId: string) => {
    setSettings((prev) => {
      const exists = prev.favoriteLineIds.includes(lineId);
      return {
        ...prev,
        favoriteLineIds: exists
          ? prev.favoriteLineIds.filter((id) => id !== lineId)
          : [...prev.favoriteLineIds, lineId]
      };
    });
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

  const selectedDirection: 0 | 1 = selectedLine
    ? directionMap[selectedLine.id] ?? 0
    : 0;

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

      const needsFull0 = Boolean(line.directions[0].osmRelationId && !line.directions[0].isFullLoaded);
      const needsFull1 = Boolean(line.directions[1].osmRelationId && !line.directions[1].isFullLoaded);
      if (needsFull0 || needsFull1) {
        Promise.all([
          needsFull0 && line.directions[0].osmRelationId
            ? fetchFullOsmRelation(line.directions[0].osmRelationId, line.mode, line.shortName)
            : Promise.resolve(null),
          needsFull1 && line.directions[1].osmRelationId
            ? fetchFullOsmRelation(line.directions[1].osmRelationId, line.mode, line.shortName)
            : Promise.resolve(null)
        ]).then(([d0, d1]) => {
          if (!d0 && !d1) return;
          setLines((prev) =>
            prev.map((item) => {
              if (item.id !== line.id) return item;
              const updatedDir0 = d0 ?? item.directions[0];
              const updatedDir1 = d1 ?? item.directions[1];
              return { ...item, directions: [updatedDir0, updatedDir1] };
            })
          );
        });
      }
    },
    [directionMap, mapCenter]
  );

  const handleStartGoFromLine = () => {
    if (!selectedLine) return;
    const dir = selectedLine.directions[selectedDirection];
    const stop = dir.stops[selectedStopIndex] ?? dir.stops[0];
    const endStop = dir.stops[dir.stops.length - 1];
    const deps = getScheduleProvider().getUpcomingDepartures(
      selectedLine,
      selectedDirection,
      selectedStopIndex,
      now,
      1
    );
    const depTime = deps[0]?.estimatedTime ?? now;
    const stopsRemaining = Math.max(1, dir.stops.length - 1 - selectedStopIndex);
    const rideMin = Math.max(3, Math.round(stopsRemaining * 1.8));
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
          polyline: dir.stops.slice(selectedStopIndex).map((s) => ({ lat: s.lat, lng: s.lng })),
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

  const recordCompletedTrip = useCallback(
    (entry: TripHistoryEntry) => {
      setTripHistory((prev) => appendTripHistory(entry, prev));
      triggerHaptic('success', settings.hapticFeedback);
      showToast(
        `Trajet ${entry.lineShortName} enregistré (${entry.fromStopName} → ${entry.toStopName})`
      );
    },
    [settings.hapticFeedback, showToast]
  );

  // Passive GPS trip recognition watcher
  useEffect(() => {
    if (!tripRecognizerRef.current) {
      tripRecognizerRef.current = new TripRecognitionTracker();
    }

    if (!settings.autoDetectTrips || activeGoTrip || isSimulatingGps) {
      return;
    }

    if (!('geolocation' in navigator)) return;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserGps(coords);

        const tracker = tripRecognizerRef.current;
        if (!tracker) return;

        const { activeTrip, completedTrip } = tracker.pushSample(
          {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            timestamp: pos.timestamp || Date.now(),
            accuracy: pos.coords.accuracy,
            speedMps: pos.coords.speed,
            heading: pos.coords.heading
          },
          linesRef.current,
          tripHistoryRef.current
        );

        setDetectedTrip(activeTrip);
        if (completedTrip) {
          recordCompletedTrip(completedTrip);
        }
      },
      () => {
        // Ignore transient GPS watch errors
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [settings.autoDetectTrips, activeGoTrip, isSimulatingGps, recordCompletedTrip]);

  const handleStopSimulatedRide = useCallback(() => {
    if (simIntervalRef.current) {
      clearInterval(simIntervalRef.current);
      simIntervalRef.current = null;
    }
    setIsSimulatingGps(false);
  }, []);

  const handleStartSimulatedRide = useCallback(() => {
    const candidateLine = linesRef.current.find(
      (l) => l.directions[0].polyline.length >= 2 || l.directions[0].stops.length >= 2
    );
    if (!candidateLine) return;

    handleStopSimulatedRide();
    if (!tripRecognizerRef.current) {
      tripRecognizerRef.current = new TripRecognitionTracker();
    }
    tripRecognizerRef.current.reset();
    setDetectedTrip(null);
    setIsHistoryOpen(false);
    setSelectedLineId(null);
    setPreviewTrip(null);

    const samples = generateSimulatedGpsRide(candidateLine, 0, Date.now());
    if (samples.length === 0) return;

    setIsSimulatingGps(true);
    let idx = 0;

    const stepSample = () => {
      const s = samples[idx];
      idx += 1;
      if (!s) {
        handleStopSimulatedRide();
        return;
      }

      const coords = { lat: s.lat, lng: s.lng };
      setUserGps(coords);
      setMapCenter(coords);

      const tracker = tripRecognizerRef.current;
      if (tracker) {
        const { activeTrip, completedTrip } = tracker.pushSample(
          s,
          linesRef.current,
          tripHistoryRef.current
        );
        setDetectedTrip(activeTrip);
        if (completedTrip) {
          recordCompletedTrip(completedTrip);
        }
      }

      if (idx >= samples.length) {
        handleStopSimulatedRide();
      }
    };

    stepSample();
    simIntervalRef.current = setInterval(stepSample, 700);
  }, [handleStopSimulatedRide, recordCompletedTrip]);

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
    const rideMin = Math.max(3, Math.round(stopsCount * 1.8));
    const depTime = new Date();
    const arrTime = new Date(depTime.getTime() + rideMin * 60000);
    const sliceStops = dir.stops.slice(startIdx, endIdx + 1);
    const legPoly =
      sliceStops.length >= 2
        ? sliceStops.map((s) => ({ lat: s.lat, lng: s.lng }))
        : [
            { lat: detectedTrip.currentStop.lat, lng: detectedTrip.currentStop.lng },
            { lat: destStop.lat, lng: destStop.lng }
          ];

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
          polyline: legPoly,
          line,
          directionIndex: dirIdx,
          stopsCount,
          departureTime: depTime,
          arrivalTime: arrTime
        }
      ]
    };

    handleStopSimulatedRide();
    tripRecognizerRef.current?.reset();
    setDetectedTrip(null);
    goStartedAtRef.current = new Date(detectedTrip.startedAt);
    setActiveGoTrip(goTrip);
  }, [detectedTrip, handleStopSimulatedRide]);

  const predictedTrips = useMemo(
    () => predictTripsFromLocation(userGps ?? mapCenter, tripHistory, lines, now, 2),
    [userGps, mapCenter, tripHistory, lines, now]
  );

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
                {isExploringMovedMap
                  ? 'Zone explorée'
                  : activePreset?.name ?? 'Autour de moi'}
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
            {isLoadingOsm && (
              <div className="map-status-pill">Recherche des bus autour...</div>
            )}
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
              bottom:
                sheetSnap === 'collapsed'
                  ? '30%'
                  : sheetSnap === 'half'
                  ? '60%'
                  : '90%'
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

        {detectedTrip &&
          !activeGoTrip &&
          !isPlannerOpen &&
          !isSettingsOpen &&
          !isHistoryOpen && (
            <DetectedTripBanner
              trip={detectedTrip}
              hapticEnabled={settings.hapticFeedback}
              onStartGoFromDetected={handleStartGoFromDetected}
              onSwitchLine={(line, dirIdx) => {
                const updated = tripRecognizerRef.current?.switchActiveLine(
                  line,
                  dirIdx,
                  tripHistory,
                  new Date()
                );
                if (updated) setDetectedTrip(updated);
              }}
              onFinishAndSave={() => {
                handleStopSimulatedRide();
                const completed = tripRecognizerRef.current?.finalizeCurrentTrip(Date.now());
                setDetectedTrip(null);
                if (completed) {
                  recordCompletedTrip(completed);
                }
              }}
              onDismiss={() => {
                handleStopSimulatedRide();
                tripRecognizerRef.current?.dismissCurrentDetection();
                setDetectedTrip(null);
              }}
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
            onToggleFavorite={handleToggleFavorite}
          />
        )}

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
            onToggleFavorite={() => handleToggleFavorite(selectedLine.id)}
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
              setSettings((prev) => ({ ...prev, autoDetectTrips: enabled }));
              if (!enabled) {
                handleStopSimulatedRide();
                tripRecognizerRef.current?.reset();
                setDetectedTrip(null);
              }
            }}
            onStartSimulation={handleStartSimulatedRide}
            onStopSimulation={handleStopSimulatedRide}
            onRepeatTrip={handleRepeatHistoryTrip}
            onPreviewTripOnMap={(entry) => {
              setIsHistoryOpen(false);
              setSelectedLineId(null);
              setPreviewTrip(tripHistoryEntryToPreviewItinerary(entry));
            }}
            onSelectPredictedTrip={handleSelectPredictedTrip}
            onDeleteEntry={(id) => {
              setTripHistory((prev) => deleteTripHistoryEntry(id, prev));
            }}
            onClearHistory={() => {
              setTripHistory(clearTripHistory());
            }}
            onClose={() => setIsHistoryOpen(false)}
          />
        )}

        {toastMessage && (
          <div className="trip-toast" role="status" aria-live="polite">
            {toastMessage}
          </div>
        )}

        {isSettingsOpen && (
          <SettingsModal
            settings={settings}
            currentCenter={mapCenter}
            activeCityName={activePreset?.name ?? 'Aix-en-Provence'}
            lines={lines}
            onUpdateSettings={(patch) =>
              setSettings((prev) => ({ ...prev, ...patch }))
            }
            onSelectPresetCity={handleSelectPresetCity}
            onUseGps={handleUseGps}
            onRefreshOsm={() => loadHybridLines(mapCenter, activeCityId)}
            onClose={() => setIsSettingsOpen(false)}
          />
        )}
      </main>
    </div>
  );
}

export default App;
