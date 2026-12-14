import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  LatLng,
  LiveVehicle,
  MapBounds,
  Stop,
  ThemeMode,
  TransitLine,
  TripItinerary
} from '../types/transit';
import { getContrastTextColor } from '../utils/geo';

interface TransitMapProps {
  center: LatLng;
  userGps: LatLng | null;
  isExploringMovedMap: boolean;
  themeMode: ThemeMode;
  allLines: TransitLine[];
  visibleStops: Stop[];
  selectedLine: TransitLine | null;
  selectedDirection: 0 | 1;
  selectedStopIndex: number;
  activeTrip: TripItinerary | null;
  liveVehicles: LiveVehicle[];
  showVehicleMarkers: boolean;
  bottomPaddingFraction?: number;
  onViewportChange: (center: LatLng, bounds: MapBounds, zoom: number) => void;
  onSelectStop: (stopIndex: number) => void;
}

const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHexColor(color: string): string {
  return /^#[0-9A-Fa-f]{3,6}$/.test(color) ? color : '#44B65B';
}

export function TransitMap({
  center,
  userGps,
  isExploringMovedMap,
  themeMode,
  allLines,
  visibleStops,
  selectedLine,
  selectedDirection,
  selectedStopIndex,
  activeTrip,
  liveVehicles,
  showVehicleMarkers,
  bottomPaddingFraction = 0.62,
  onViewportChange,
  onSelectStop
}: TransitMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const contextLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const stopsLayerRef = useRef<L.LayerGroup | null>(null);
  const userMarkerRef = useRef<L.Marker | null>(null);
  const targetPinRef = useRef<L.Marker | null>(null);
  const vehicleMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const programmaticMoveRef = useRef(false);
  const [currentZoom, setCurrentZoom] = useState(15);

  const initialCenterRef = useRef(center);

  const onViewportChangeRef = useRef(onViewportChange);
  const onSelectStopRef = useRef(onSelectStop);
  useEffect(() => {
    onViewportChangeRef.current = onViewportChange;
    onSelectStopRef.current = onSelectStop;
  });

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const vehicleMarkers = vehicleMarkersRef.current;

    const map = L.map(containerRef.current, {
      center: [initialCenterRef.current.lat, initialCenterRef.current.lng],
      zoom: 15,
      zoomControl: false,
      attributionControl: true
    });
    map.attributionControl?.setPrefix(false);

    const tileLayer = L.tileLayer(OSM_TILES, {
      maxZoom: 19,
      attribution: '© OpenStreetMap'
    }).addTo(map);

    contextLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
    stopsLayerRef.current = L.layerGroup().addTo(map);

    const emitViewport = () => {
      const c = map.getCenter();
      const b = map.getBounds();
      onViewportChangeRef.current(
        { lat: c.lat, lng: c.lng },
        {
          south: b.getSouth(),
          west: b.getWest(),
          north: b.getNorth(),
          east: b.getEast()
        },
        map.getZoom()
      );
    };

    map.on('moveend', () => {
      setCurrentZoom(map.getZoom());
      if (programmaticMoveRef.current) {
        programmaticMoveRef.current = false;
        return;
      }
      emitViewport();
    });

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            map.invalidateSize();
          })
        : null;
    if (resizeObserver && containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    mapRef.current = map;
    tileLayerRef.current = tileLayer;

    return () => {
      resizeObserver?.disconnect();
      map.remove();
      mapRef.current = null;
      vehicleMarkers.clear();
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.invalidateSize();
  }, [themeMode]);

  // Smooth pan when center prop changes externally (city switch / recenter)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const current = map.getCenter();
    const dist = Math.hypot(current.lat - center.lat, current.lng - center.lng);
    if (dist > 0.0005) {
      programmaticMoveRef.current = true;
      map.setView([center.lat, center.lng], map.getZoom(), { animate: false });
    }
  }, [center.lat, center.lng]);

  // User GPS marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (userGps) {
      if (!userMarkerRef.current) {
        userMarkerRef.current = L.marker([userGps.lat, userGps.lng], {
          icon: L.divIcon({
            className: '',
            html: '<div class="user-gps-marker"></div>',
            iconSize: [18, 18],
            iconAnchor: [9, 9]
          }),
          zIndexOffset: 900
        }).addTo(map);
      } else {
        userMarkerRef.current.setLatLng([userGps.lat, userGps.lng]);
      }
    } else if (userMarkerRef.current) {
      map.removeLayer(userMarkerRef.current);
      userMarkerRef.current = null;
    }
  }, [userGps]);

  // Center exploration pin when panned away
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (isExploringMovedMap && !selectedLine && !activeTrip) {
      if (!targetPinRef.current) {
        targetPinRef.current = L.marker([center.lat, center.lng], {
          icon: L.divIcon({
            className: '',
            html: '<div class="map-target-pin"></div>',
            iconSize: [22, 22],
            iconAnchor: [11, 11]
          }),
          zIndexOffset: 850
        }).addTo(map);
      } else {
        targetPinRef.current.setLatLng([center.lat, center.lng]);
      }
    } else if (targetPinRef.current) {
      map.removeLayer(targetPinRef.current);
      targetPinRef.current = null;
    }
  }, [isExploringMovedMap, center.lat, center.lng, selectedLine, activeTrip]);

  // Render subtle nearby transit lines + bus stops when exploring
  useEffect(() => {
    const map = mapRef.current;
    const contextLayer = contextLayerRef.current;
    if (!map || !contextLayer) return;

    contextLayer.clearLayers();
    if (selectedLine || activeTrip) return;

    for (const line of allLines.slice(0, 10)) {
      const dir = line.directions[0];
      if (dir.polyline.length < 2) continue;
      L.polyline(
        dir.polyline.map((p) => [p.lat, p.lng] as L.LatLngExpression),
        {
          color: line.color,
          weight: 3,
          opacity: 0.3
        }
      ).addTo(contextLayer);
    }

    if (currentZoom >= 14) {
      for (const stop of visibleStops.slice(0, 120)) {
        const dot = L.circleMarker([stop.lat, stop.lng], {
          radius: 4.5,
          color: '#2f9744',
          weight: 2,
          fillColor: '#ffffff',
          fillOpacity: 1
        }).addTo(contextLayer);
        dot.bindTooltip(stop.name, { direction: 'top', offset: [0, -5] });
      }
    }
  }, [allLines, visibleStops, selectedLine, activeTrip, center.lat, center.lng, currentZoom]);

  // Draw selected line or active trip polyline & stops
  useEffect(() => {
    const map = mapRef.current;
    const routeLayer = routeLayerRef.current;
    const stopsLayer = stopsLayerRef.current;
    if (!map || !routeLayer || !stopsLayer) return;

    routeLayer.clearLayers();
    stopsLayer.clearLayers();

    if (activeTrip) {
      const allPoints: L.LatLngExpression[] = [];
      for (const leg of activeTrip.legs) {
        const latLngs = leg.polyline.map((p) => [p.lat, p.lng] as L.LatLngExpression);
        allPoints.push(...latLngs);
        if (leg.type === 'walk') {
          L.polyline(latLngs, {
            color: '#6b7280',
            weight: 5,
            dashArray: '6, 8',
            opacity: 0.92
          }).addTo(routeLayer);
        } else if (leg.type === 'bike') {
          L.polyline(latLngs, { color: '#ffffff', weight: 8, opacity: 0.9 }).addTo(routeLayer);
          L.polyline(latLngs, {
            color: '#0ea5e9',
            weight: 5,
            dashArray: '10, 6',
            opacity: 0.98
          }).addTo(routeLayer);
        } else {
          const color = leg.line?.color || '#44b65b';
          L.polyline(latLngs, { color: '#ffffff', weight: 9, opacity: 0.92 }).addTo(routeLayer);
          L.polyline(latLngs, { color, weight: 5.5, opacity: 1 }).addTo(routeLayer);
        }
      }

      if (allPoints.length >= 2) {
        const startPt = allPoints[0];
        const endPt = allPoints[allPoints.length - 1];

        L.marker(startPt, {
          icon: L.divIcon({
            className: '',
            html: '<div class="trip-pin-start"></div>',
            iconSize: [16, 16],
            iconAnchor: [8, 8]
          }),
          zIndexOffset: 750
        })
          .bindTooltip('Départ', { direction: 'top' })
          .addTo(stopsLayer);

        L.marker(endPt, {
          icon: L.divIcon({
            className: '',
            html: '<div class="trip-pin-end"></div>',
            iconSize: [18, 18],
            iconAnchor: [9, 9]
          }),
          zIndexOffset: 760
        })
          .bindTooltip('Arrivée', { direction: 'top' })
          .addTo(stopsLayer);

        programmaticMoveRef.current = true;
        const mapHeight = map.getSize().y || 600;
        map.fitBounds(L.latLngBounds(allPoints), {
          paddingTopLeft: [24, 52],
          paddingBottomRight: [24, Math.round(mapHeight * bottomPaddingFraction)]
        });
      }
      return;
    }

    if (selectedLine) {
      const dir = selectedLine.directions[selectedDirection];
      const latLngs = dir.polyline.map((p) => [p.lat, p.lng] as L.LatLngExpression);

      L.polyline(latLngs, { color: '#ffffff', weight: 10, opacity: 0.92 }).addTo(routeLayer);
      L.polyline(latLngs, { color: selectedLine.color, weight: 6, opacity: 1 }).addTo(routeLayer);

      dir.stops.forEach((stop, idx) => {
        const isActive = idx === selectedStopIndex;
        const marker = L.circleMarker([stop.lat, stop.lng], {
          radius: isActive ? 8 : 5,
          color: selectedLine.color,
          weight: isActive ? 3.5 : 2.5,
          fillColor: isActive ? selectedLine.color : '#ffffff',
          fillOpacity: 1
        }).addTo(stopsLayer);

        if (isActive) {
          marker.bindTooltip(stop.name, {
            permanent: true,
            direction: 'top',
            offset: [0, -8]
          });
        }

        marker.on('click', () => {
          onSelectStopRef.current(idx);
        });
      });

      if (latLngs.length >= 2) {
        programmaticMoveRef.current = true;
        const mapHeight = map.getSize().y || 600;
        map.fitBounds(L.latLngBounds(latLngs), {
          paddingTopLeft: [26, 60],
          paddingBottomRight: [26, Math.round(mapHeight * 0.68)]
        });
      }
    }
  }, [selectedLine, selectedDirection, selectedStopIndex, activeTrip, bottomPaddingFraction]);

  // Update live vehicle markers smoothly
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const tripLineIds = activeTrip
      ? new Set(
          activeTrip.legs
            .map((leg) => leg.line?.id)
            .filter((id): id is string => Boolean(id))
        )
      : null;

    const visibleVehicles = showVehicleMarkers
      ? activeTrip
        ? liveVehicles.filter((v) => tripLineIds?.has(v.lineId))
        : selectedLine
        ? liveVehicles.filter((v) => v.lineId === selectedLine.id)
        : liveVehicles
      : [];

    const activeIds = new Set(visibleVehicles.map((v) => v.id));

    for (const [id, marker] of vehicleMarkersRef.current.entries()) {
      if (!activeIds.has(id)) {
        map.removeLayer(marker);
        vehicleMarkersRef.current.delete(id);
      }
    }

    for (const v of visibleVehicles) {
      const existing = vehicleMarkersRef.current.get(v.id);
      if (existing) {
        existing.setLatLng([v.lat, v.lng]);
      } else {
        const safeColor = safeHexColor(v.color);
        const textColor = getContrastTextColor(safeColor);
        const safeName = escapeHtml(v.shortName);
        const icon = L.divIcon({
          className: 'live-vehicle-marker',
          html: `<div class="live-vehicle-pill" style="background:${safeColor};color:${textColor}"><span>${safeName}</span></div>`,
          iconSize: [38, 22],
          iconAnchor: [19, 11]
        });
        const marker = L.marker([v.lat, v.lng], { icon, zIndexOffset: 700 }).addTo(map);
        vehicleMarkersRef.current.set(v.id, marker);
      }
    }
  }, [liveVehicles, showVehicleMarkers, selectedLine, activeTrip]);

  return <div ref={containerRef} className="map-container" />;
}
