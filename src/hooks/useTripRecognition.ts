import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchFullOsmRelation } from '../services/osmService';
import {
  appendTripHistory,
  clearTripHistory,
  deleteTripHistoryEntry,
  importTripHistoryJson,
  loadTripHistory,
  updateTripHistoryEntry
} from '../services/tripHistoryStorage';
import {
  generateSimulatedGpsRide,
  predictTripsFromLocation,
  TripRecognitionTracker
} from '../services/tripRecognition';
import {
  DetectedActiveTrip,
  LatLng,
  PredictedHabitTrip,
  TransitLine,
  TripHistoryEntry
} from '../types/transit';
import { haversineDistance } from '../utils/geo';
import { triggerHaptic } from '../utils/haptics';
import { sendTransitNotification, watchUserPosition } from '../utils/nativePlatform';

interface UseTripRecognitionOptions {
  autoDetectTrips: boolean;
  hasActiveGoTrip: boolean;
  hapticEnabled: boolean;
  isExploringMovedMap: boolean;
  lines: TransitLine[];
  mapCenter: LatLng;
  userGps: LatLng | null;
  now: Date;
  onUserGpsUpdate: (coords: LatLng) => void;
  onMoveMapCenter: (coords: LatLng) => void;
  onRefreshLinesNearGps: (coords: LatLng, preserveLine?: TransitLine | null) => void;
  onToast: (message: string) => void;
}

export function useTripRecognition({
  autoDetectTrips,
  hasActiveGoTrip,
  hapticEnabled,
  isExploringMovedMap,
  lines,
  mapCenter,
  userGps,
  now,
  onUserGpsUpdate,
  onMoveMapCenter,
  onRefreshLinesNearGps,
  onToast
}: UseTripRecognitionOptions) {
  const [tripHistory, setTripHistory] = useState<TripHistoryEntry[]>(loadTripHistory);
  const [detectedTrip, setDetectedTrip] = useState<DetectedActiveTrip | null>(null);
  const [isSimulatingGps, setIsSimulatingGps] = useState(false);

  const tripRecognizerRef = useRef<TripRecognitionTracker | null>(null);
  const linesRef = useRef<TransitLine[]>(lines);
  const tripHistoryRef = useRef<TripHistoryEntry[]>(tripHistory);
  const isExploringRef = useRef<boolean>(isExploringMovedMap);
  const simIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const upgradedRelationIdsRef = useRef<Set<number>>(new Set());
  const lastGpsRefreshCenterRef = useRef<LatLng | null>(null);

  useEffect(() => {
    linesRef.current = lines;
  }, [lines]);

  useEffect(() => {
    tripHistoryRef.current = tripHistory;
  }, [tripHistory]);

  useEffect(() => {
    isExploringRef.current = isExploringMovedMap;
  }, [isExploringMovedMap]);

  useEffect(() => {
    return () => {
      if (simIntervalRef.current) {
        clearInterval(simIntervalRef.current);
      }
    };
  }, []);

  const recordCompletedTrip = useCallback(
    (entry: TripHistoryEntry) => {
      setTripHistory((prev) => appendTripHistory(entry, prev));
      triggerHaptic('success', hapticEnabled);
      const summary = `Trajet ${entry.lineShortName} enregistré (${entry.fromStopName} → ${entry.toStopName})`;
      onToast(summary);
      if (entry.source === 'auto-gps') {
        sendTransitNotification('Transit — Trajet enregistré', summary, 2002);
      }
    },
    [hapticEnabled, onToast]
  );

  // Issue #16: upgrade partial OSM relation in background when a line is detected
  const maybeUpgradeActiveLine = useCallback((active: DetectedActiveTrip | null) => {
    if (!active) return;
    const line = active.line;
    const dir = line.directions[active.directionIndex];
    const relId = dir.osmRelationId;
    if (!relId || dir.isFullLoaded || upgradedRelationIdsRef.current.has(relId)) {
      return;
    }

    upgradedRelationIdsRef.current.add(relId);
    fetchFullOsmRelation(relId, line.mode, line.shortName).then((fullDir) => {
      if (!fullDir) return;
      const upgradedLine: TransitLine = {
        ...line,
        directions:
          active.directionIndex === 0
            ? [fullDir, line.directions[1]]
            : [line.directions[0], fullDir]
      };
      const updatedActive = tripRecognizerRef.current?.upgradeLineReference(upgradedLine);
      if (updatedActive) {
        setDetectedTrip(updatedActive);
      }
    });
  }, []);

  // Passive GPS trip recognition watcher (#16 & #19)
  useEffect(() => {
    if (!tripRecognizerRef.current) {
      tripRecognizerRef.current = new TripRecognitionTracker();
    }

    if (!autoDetectTrips || hasActiveGoTrip || isSimulatingGps) {
      return;
    }

    return watchUserPosition(
      (sample) => {
        const coords = { lat: sample.lat, lng: sample.lng };
        onUserGpsUpdate(coords);

        const tracker = tripRecognizerRef.current;
        if (!tracker) return;

        const { activeTrip, completedTrip } = tracker.pushSample(
          sample,
          linesRef.current,
          tripHistoryRef.current
        );

        setDetectedTrip(activeTrip);
        maybeUpgradeActiveLine(activeTrip);

        // Refresh nearby lines if user moved > 400m while keeping tracked line
        if (!lastGpsRefreshCenterRef.current) {
          lastGpsRefreshCenterRef.current = coords;
        } else if (
          !isExploringRef.current &&
          haversineDistance(lastGpsRefreshCenterRef.current, coords) > 400
        ) {
          lastGpsRefreshCenterRef.current = coords;
          onRefreshLinesNearGps(coords, activeTrip?.line ?? null);
        }

        if (completedTrip) {
          recordCompletedTrip(completedTrip);
        }
      },
      undefined,
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );
  }, [
    autoDetectTrips,
    hasActiveGoTrip,
    isSimulatingGps,
    onUserGpsUpdate,
    onRefreshLinesNearGps,
    maybeUpgradeActiveLine,
    recordCompletedTrip
  ]);

  const stopSimulatedRide = useCallback(() => {
    if (simIntervalRef.current) {
      clearInterval(simIntervalRef.current);
      simIntervalRef.current = null;
    }
    setIsSimulatingGps(false);
  }, []);

  const startSimulatedRide = useCallback(() => {
    const candidateLine = linesRef.current.find(
      (l) => l.directions[0].polyline.length >= 2 || l.directions[0].stops.length >= 2
    );
    if (!candidateLine) return;

    stopSimulatedRide();
    if (!tripRecognizerRef.current) {
      tripRecognizerRef.current = new TripRecognitionTracker();
    }
    tripRecognizerRef.current.reset();
    setDetectedTrip(null);

    const samples = generateSimulatedGpsRide(candidateLine, 0, Date.now());
    if (samples.length === 0) return;

    setIsSimulatingGps(true);
    let idx = 0;

    const stepSample = () => {
      const s = samples[idx];
      idx += 1;
      if (!s) {
        stopSimulatedRide();
        return;
      }

      const coords = { lat: s.lat, lng: s.lng };
      onUserGpsUpdate(coords);
      onMoveMapCenter(coords);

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
        stopSimulatedRide();
      }
    };

    stepSample();
    simIntervalRef.current = setInterval(stepSample, 700);
  }, [stopSimulatedRide, onUserGpsUpdate, onMoveMapCenter, recordCompletedTrip]);

  const switchDetectedLine = useCallback(
    (line: TransitLine, directionIndex: 0 | 1) => {
      const updated = tripRecognizerRef.current?.switchActiveLine(
        line,
        directionIndex,
        tripHistoryRef.current,
        new Date()
      );
      if (updated) {
        setDetectedTrip(updated);
        maybeUpgradeActiveLine(updated);
      }
    },
    [maybeUpgradeActiveLine]
  );

  const finishDetectedTrip = useCallback(() => {
    stopSimulatedRide();
    const completed = tripRecognizerRef.current?.finalizeCurrentTrip(Date.now());
    setDetectedTrip(null);
    if (completed) {
      recordCompletedTrip(completed);
    }
  }, [stopSimulatedRide, recordCompletedTrip]);

  const dismissDetectedTrip = useCallback(() => {
    stopSimulatedRide();
    tripRecognizerRef.current?.dismissCurrentDetection();
    setDetectedTrip(null);
  }, [stopSimulatedRide]);

  const resetRecognition = useCallback(() => {
    stopSimulatedRide();
    tripRecognizerRef.current?.reset();
    setDetectedTrip(null);
  }, [stopSimulatedRide]);

  const updateHistoryEntry = useCallback(
    (
      id: string,
      patch: Partial<
        Pick<
          TripHistoryEntry,
          'lineShortName' | 'fromStopName' | 'toStopName' | 'excludeFromPredictions' | 'note'
        >
      >
    ) => {
      setTripHistory((prev) => updateTripHistoryEntry(id, patch, prev));
    },
    []
  );

  const deleteHistoryEntry = useCallback((id: string) => {
    setTripHistory((prev) => deleteTripHistoryEntry(id, prev));
  }, []);

  const clearHistoryEntries = useCallback(() => {
    setTripHistory(clearTripHistory());
  }, []);

  const importHistory = useCallback((rawJson: string) => {
    const res = importTripHistoryJson(rawJson, tripHistoryRef.current);
    setTripHistory(res.entries);
    return res;
  }, []);

  const predictedTrips: PredictedHabitTrip[] = useMemo(
    () => predictTripsFromLocation(userGps ?? mapCenter, tripHistory, lines, now, 2),
    [userGps, mapCenter, tripHistory, lines, now]
  );

  return {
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
  };
}
