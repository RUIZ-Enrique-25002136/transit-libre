import { useCallback, useEffect, useRef, useState } from 'react';
import { PRESET_CITIES } from '../data/presets';
import {
  fetchFullOsmRelation,
  fetchOsmTransitInBounds,
  fetchOsmTransitLines
} from '../services/osmService';
import { LatLng, LineDirection, MapBounds, Stop, TransitLine } from '../types/transit';
import { haversineDistance } from '../utils/geo';

interface UseOsmTransitDataOptions {
  searchRadiusMeters: number;
  userGps: LatLng | null;
  isInteractionPaused: boolean;
  onClearSelectedLine: () => void;
}

export function useOsmTransitData({
  searchRadiusMeters,
  userGps,
  isInteractionPaused,
  onClearSelectedLine
}: UseOsmTransitDataOptions) {
  const [activeCityId, setActiveCityId] = useState<string>(PRESET_CITIES[0].id);
  const [mapCenter, setMapCenter] = useState<LatLng>(PRESET_CITIES[0].center);
  const [mapZoom, setMapZoom] = useState<number>(15);
  const [isExploringMovedMap, setIsExploringMovedMap] = useState(false);

  const [lines, setLines] = useState<TransitLine[]>(PRESET_CITIES[0].lines);
  const [visibleStops, setVisibleStops] = useState<Stop[]>(() =>
    PRESET_CITIES[0].lines.flatMap((l) => l.directions[0].stops)
  );
  const [sourceLabel, setSourceLabel] = useState<string>(
    `${PRESET_CITIES[0].name} • ${PRESET_CITIES[0].network}`
  );
  const [isLoadingOsm, setIsLoadingOsm] = useState(false);

  const viewportDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewportAbortRef = useRef<AbortController | null>(null);
  const hybridAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      if (viewportDebounceRef.current) clearTimeout(viewportDebounceRef.current);
      viewportAbortRef.current?.abort();
      hybridAbortRef.current?.abort();
    };
  }, []);

  const applyOsmResultOrFallback = useCallback(
    (
      osmLines: TransitLine[],
      osmStops: Stop[],
      center: LatLng,
      fallbackCityId?: string,
      preserveLine?: TransitLine | null
    ) => {
      const mergePreserved = (base: TransitLine[]) => {
        if (!preserveLine) return base;
        if (base.some((l) => l.id === preserveLine.id)) return base;
        return [preserveLine, ...base];
      };

      const nearestPreset = PRESET_CITIES.reduce(
        (best, city) => {
          const d = haversineDistance(center, city.center);
          return d < best.dist ? { city, dist: d } : best;
        },
        { city: PRESET_CITIES[0], dist: Infinity }
      );

      if (osmLines.length >= 1) {
        setLines(mergePreserved(osmLines));
        setVisibleStops(
          osmStops.length > 0 ? osmStops : osmLines.flatMap((l) => l.directions[0].stops)
        );
        setSourceLabel(`Zone affichée • ${osmLines.length} lignes, ${osmStops.length} arrêts`);
      } else if (nearestPreset.dist <= 8000) {
        setLines(mergePreserved(nearestPreset.city.lines));
        setVisibleStops(
          osmStops.length > 0
            ? osmStops
            : nearestPreset.city.lines.flatMap((l) => l.directions[0].stops)
        );
        setActiveCityId(nearestPreset.city.id);
        setSourceLabel(`${nearestPreset.city.name} • ${nearestPreset.city.network}`);
      } else if (fallbackCityId) {
        const preset = PRESET_CITIES.find((c) => c.id === fallbackCityId) ?? PRESET_CITIES[0];
        setLines(mergePreserved(preset.lines));
        setVisibleStops(preset.lines.flatMap((l) => l.directions[0].stops));
        setSourceLabel(`${preset.name} • ${preset.network}`);
      } else {
        setLines(mergePreserved([]));
        setVisibleStops(osmStops);
        setSourceLabel('Aucun bus détecté dans cette zone');
      }
    },
    []
  );

  const loadHybridLines = useCallback(
    async (center: LatLng, fallbackCityId?: string, preserveLine?: TransitLine | null) => {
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
          searchRadiusMeters,
          controller.signal
        );
        if (controller.signal.aborted) return;
        applyOsmResultOrFallback(osmLines, osmStops, center, fallbackCityId, preserveLine);
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingOsm(false);
        }
      }
    },
    [searchRadiusMeters, applyOsmResultOrFallback]
  );

  const handleSelectPresetCity = useCallback(
    (cityId: string) => {
      const city = PRESET_CITIES.find((c) => c.id === cityId);
      if (!city) return;
      setActiveCityId(city.id);
      setMapCenter(city.center);
      setIsExploringMovedMap(false);
      onClearSelectedLine();
      setLines(city.lines);
      setVisibleStops(city.lines.flatMap((l) => l.directions[0].stops));
      setSourceLabel(`${city.name} • ${city.network}`);
      loadHybridLines(city.center, city.id);
    },
    [loadHybridLines, onClearSelectedLine]
  );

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

      if (isInteractionPaused) return;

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
    [userGps, activeCityId, isInteractionPaused, applyOsmResultOrFallback]
  );

  const upgradeLineDirection = useCallback(
    (
      lineId: string,
      dir0: LineDirection | null,
      dir1: LineDirection | null
    ): TransitLine | null => {
      if (!dir0 && !dir1) return null;
      let upgraded: TransitLine | null = null;
      setLines((prev) =>
        prev.map((item) => {
          if (item.id !== lineId) return item;
          upgraded = {
            ...item,
            directions: [dir0 ?? item.directions[0], dir1 ?? item.directions[1]]
          };
          return upgraded;
        })
      );
      return upgraded;
    },
    []
  );

  const ensureFullLineLoaded = useCallback(
    async (line: TransitLine): Promise<TransitLine | null> => {
      const needsFull0 = Boolean(
        line.directions[0].osmRelationId && !line.directions[0].isFullLoaded
      );
      const needsFull1 = Boolean(
        line.directions[1].osmRelationId && !line.directions[1].isFullLoaded
      );
      if (!needsFull0 && !needsFull1) return null;

      const [d0, d1] = await Promise.all([
        needsFull0 && line.directions[0].osmRelationId
          ? fetchFullOsmRelation(line.directions[0].osmRelationId, line.mode, line.shortName)
          : Promise.resolve(null),
        needsFull1 && line.directions[1].osmRelationId
          ? fetchFullOsmRelation(line.directions[1].osmRelationId, line.mode, line.shortName)
          : Promise.resolve(null)
      ]);
      return upgradeLineDirection(line.id, d0, d1);
    },
    [upgradeLineDirection]
  );

  return {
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
  };
}
