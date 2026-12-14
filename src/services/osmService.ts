import {
  GeocodeResult,
  LatLng,
  LineDirection,
  MapBounds,
  Stop,
  TransitLine,
  TransportMode
} from '../types/transit';
import { haversineDistance } from '../utils/geo';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter'
];

const VIBRANT_PALETTE = [
  '#0072CE',
  '#E3051C',
  '#00814F',
  '#8D3892',
  '#F27038',
  '#009AA6',
  '#D52B1E',
  '#62259D',
  '#0055A4',
  '#C95100'
];

const CACHE_TTL_MS = 20 * 60 * 1000;
const memoryCache = new Map<string, { timestamp: number; lines: TransitLine[]; stops: Stop[] }>();
const fullRelationCache = new Map<number, LineDirection>();

interface OsmNode {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
  tags?: Record<string, string>;
}

interface OsmWay {
  type: 'way';
  id: number;
  nodes?: number[];
  tags?: Record<string, string>;
}

interface OsmRelationMember {
  type: 'node' | 'way' | 'relation';
  ref: number;
  role: string;
}

interface OsmRelation {
  type: 'relation';
  id: number;
  tags?: Record<string, string>;
  members?: OsmRelationMember[];
}

type OsmElement = OsmNode | OsmWay | OsmRelation;

function hashString(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

function mapOsmMode(routeTag?: string): TransportMode {
  switch (routeTag) {
    case 'tram':
    case 'light_rail':
      return 'tram';
    case 'subway':
      return 'metro';
    case 'train':
    case 'rail':
    case 'railway':
      return 'rail';
    default:
      return 'bus';
  }
}

function normalizeColor(rawColor: string | undefined, seed: string): string {
  if (rawColor) {
    const trimmed = rawColor.trim();
    if (/^#[0-9A-Fa-f]{6}$/.test(trimmed)) return trimmed.toUpperCase();
    if (/^#[0-9A-Fa-f]{3}$/.test(trimmed)) return trimmed.toUpperCase();
    if (/^[0-9A-Fa-f]{6}$/.test(trimmed)) return `#${trimmed.toUpperCase()}`;
  }
  return VIBRANT_PALETTE[hashString(seed) % VIBRANT_PALETTE.length];
}

function isTransitStopNode(node: OsmNode): boolean {
  const tags = node.tags;
  if (!tags?.name) return false;
  return (
    tags.highway === 'bus_stop' ||
    tags.public_transport === 'platform' ||
    tags.public_transport === 'stop_position' ||
    tags.railway === 'tram_stop' ||
    tags.railway === 'station' ||
    tags.railway === 'halt' ||
    tags.station === 'subway'
  );
}

export function clampTransitBounds(bounds: MapBounds, center: LatLng): MapBounds {
  const rawHalfLat = Math.abs(bounds.north - bounds.south) / 2;
  const rawHalfLng = Math.abs(bounds.east - bounds.west) / 2;
  const halfLat = Math.max(0.003, Math.min(0.035, rawHalfLat || 0.009));
  const halfLng = Math.max(0.003, Math.min(0.035, rawHalfLng || 0.012));
  return {
    south: center.lat - halfLat,
    north: center.lat + halfLat,
    west: center.lng - halfLng,
    east: center.lng + halfLng
  };
}

export function buildOverpassTransitQuery(bounds: MapBounds): string {
  const bbox = `${bounds.south.toFixed(5)},${bounds.west.toFixed(5)},${bounds.north.toFixed(5)},${bounds.east.toFixed(5)}`;
  return `[out:json][timeout:12];
(
  node["highway"="bus_stop"](${bbox});
  node["public_transport"~"platform|stop_position"](${bbox});
  node["railway"~"tram_stop|station|halt"](${bbox});
  relation["type"="route"]["route"~"^(bus|tram|subway|light_rail|trolleybus|train|coach)$"](${bbox});
);
out body;
>;
out skel qt;`;
}

export function buildOverpassRelationQuery(relationId: number): string {
  const safeId = Math.max(1, Math.floor(relationId));
  return `[out:json][timeout:12];
relation(${safeId});
out body;
>;
out skel qt;`;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function postOverpassQuery(query: string, signal?: AbortSignal): Promise<OsmElement[]> {
  for (let i = 0; i < OVERPASS_ENDPOINTS.length; i++) {
    if (signal?.aborted) return [];
    const endpoint = OVERPASS_ENDPOINTS[i];
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener('abort', onExternalAbort, { once: true });
    const timeoutId = setTimeout(() => controller.abort(), 10000);

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8'
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onExternalAbort);

      if (res.ok) {
        const json = (await res.json()) as { elements?: OsmElement[] };
        return Array.isArray(json.elements) ? json.elements : [];
      }

      if ((res.status === 429 || res.status >= 500) && i < OVERPASS_ENDPOINTS.length - 1) {
        await sleepWithAbort(250 * (i + 1), signal);
        continue;
      }
      return [];
    } catch {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onExternalAbort);
      if (signal?.aborted) return [];
      if (i < OVERPASS_ENDPOINTS.length - 1) {
        await sleepWithAbort(250 * (i + 1), signal);
      }
    }
  }
  return [];
}

function buildDirectionFromOsmRelation(
  rel: OsmRelation,
  nodeMap: Map<number, OsmNode>,
  wayMap: Map<number, OsmWay>,
  mode: TransportMode,
  shortName: string,
  isFullLoaded: boolean
): LineDirection | null {
  const tags = rel.tags ?? {};
  const members = rel.members ?? [];

  const stops: Stop[] = [];
  const polyline: LatLng[] = [];

  for (const m of members) {
    if (m.type === 'node') {
      const node = nodeMap.get(m.ref);
      if (!node) continue;
      const isStopRole =
        m.role === '' ||
        m.role.includes('stop') ||
        m.role.includes('platform') ||
        Boolean(node.tags?.name);

      if (isStopRole && node.tags?.name) {
        const name = node.tags.name;
        const lastStop = stops[stops.length - 1];
        if (lastStop && lastStop.name.toLowerCase() === name.toLowerCase()) {
          continue;
        }
        stops.push({
          id: `osm-n-${node.id}`,
          name,
          lat: node.lat,
          lng: node.lon,
          code: node.tags?.ref
        });
      }
    } else if (m.type === 'way') {
      const way = wayMap.get(m.ref);
      if (!way?.nodes) continue;
      for (const nid of way.nodes) {
        const n = nodeMap.get(nid);
        if (!n) continue;
        const prev = polyline[polyline.length - 1];
        if (!prev || Math.abs(prev.lat - n.lat) > 0.00002 || Math.abs(prev.lng - n.lon) > 0.00002) {
          polyline.push({ lat: n.lat, lng: n.lon });
        }
      }
    }
  }

  if (stops.length === 0) {
    if (polyline.length === 0) return null;
    const mid = polyline[Math.floor(polyline.length / 2)];
    stops.push({
      id: `osm-mid-${rel.id}`,
      name: tags.from || tags.name || `Ligne ${shortName}`,
      lat: mid.lat,
      lng: mid.lng
    });
  }

  const finalPolyline =
    polyline.length >= 2 ? polyline : stops.map((s) => ({ lat: s.lat, lng: s.lng }));
  const headsign =
    tags.to || tags.direction || stops[stops.length - 1].name || `Direction ${shortName}`;

  const freqPeak = mode === 'metro' ? 4 : mode === 'tram' ? 6 : 9;
  const freqOffPeak = mode === 'metro' ? 6 : mode === 'tram' ? 10 : 14;

  return {
    id: `osm-dir-${rel.id}`,
    headsign,
    stops,
    polyline: finalPolyline,
    frequencyPeakMin: freqPeak,
    frequencyOffPeakMin: freqOffPeak,
    firstDepartureHour: 5,
    lastDepartureHour: mode === 'metro' ? 25 : 24,
    osmRelationId: rel.id,
    isFullLoaded
  };
}

function clusterStopsIntoLocalLines(stops: Stop[], center: LatLng): TransitLine[] {
  if (stops.length < 2) return [];

  const sorted = [...stops].sort(
    (a, b) => haversineDistance(center, a) - haversineDistance(center, b)
  );

  const chunkCount = Math.min(6, Math.max(1, Math.floor(sorted.length / 4)));
  const lines: TransitLine[] = [];

  for (let i = 0; i < chunkCount; i++) {
    const chunk = sorted.slice(i * 5, i * 5 + 6);
    if (chunk.length < 2) break;

    const revStops = [...chunk].reverse();
    const shortName = `${i + 1}`;
    const color = VIBRANT_PALETTE[i % VIBRANT_PALETTE.length];

    lines.push({
      id: `osm-local-${i}`,
      shortName,
      longName: `${chunk[0].name} ↔ ${chunk[chunk.length - 1].name}`,
      mode: 'bus',
      color,
      operator: 'Réseau local',
      directions: [
        {
          id: `osm-local-${i}-d0`,
          headsign: chunk[chunk.length - 1].name,
          stops: chunk,
          polyline: chunk.map((s) => ({ lat: s.lat, lng: s.lng })),
          frequencyPeakMin: 10,
          frequencyOffPeakMin: 15,
          firstDepartureHour: 6,
          lastDepartureHour: 22
        },
        {
          id: `osm-local-${i}-d1`,
          headsign: revStops[revStops.length - 1].name,
          stops: revStops,
          polyline: revStops.map((s) => ({ lat: s.lat, lng: s.lng })),
          frequencyPeakMin: 10,
          frequencyOffPeakMin: 15,
          firstDepartureHour: 6,
          lastDepartureHour: 22
        }
      ],
      source: 'osm'
    });
  }

  return lines;
}

export async function fetchOsmTransitInBounds(
  bounds: MapBounds,
  center: LatLng,
  signal?: AbortSignal
): Promise<{ lines: TransitLine[]; stops: Stop[] }> {
  const safeBounds = clampTransitBounds(bounds, center);
  const spanKey = Math.round(((safeBounds.north - safeBounds.south) / 2) * 1000);
  const cacheKey = `${center.lat.toFixed(3)}:${center.lng.toFixed(3)}:${spanKey}`;
  const cached = memoryCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return { lines: cached.lines, stops: cached.stops };
  }

  const localKey = `transit_overpass_${cacheKey}`;
  if (typeof localStorage !== 'undefined') {
    try {
      const rawLocal = localStorage.getItem(localKey);
      if (rawLocal) {
        const parsed = JSON.parse(rawLocal) as {
          timestamp: number;
          lines: TransitLine[];
          stops: Stop[];
        };
        if (Date.now() - parsed.timestamp < CACHE_TTL_MS && parsed.lines.length > 0) {
          memoryCache.set(cacheKey, parsed);
          return { lines: parsed.lines, stops: parsed.stops };
        }
      }
    } catch {
      // Ignore storage read errors
    }
  }

  const elements = await postOverpassQuery(buildOverpassTransitQuery(safeBounds), signal);
  if (elements.length === 0 || signal?.aborted) {
    return { lines: [], stops: [] };
  }

  const nodeMap = new Map<number, OsmNode>();
  const wayMap = new Map<number, OsmWay>();
  const relations: OsmRelation[] = [];
  const stops: Stop[] = [];
  const seenStopDedup = new Set<string>();

  for (const el of elements) {
    if (el.type === 'node') {
      nodeMap.set(el.id, el);
      if (isTransitStopNode(el) && el.tags?.name) {
        const key = `${el.tags.name.toLowerCase()}-${el.lat.toFixed(3)}-${el.lon.toFixed(3)}`;
        if (!seenStopDedup.has(key) && stops.length < 150) {
          seenStopDedup.add(key);
          stops.push({
            id: `osm-stop-${el.id}`,
            name: el.tags.name,
            lat: el.lat,
            lng: el.lon,
            code: el.tags.ref
          });
        }
      }
    } else if (el.type === 'way') {
      wayMap.set(el.id, el);
    } else if (
      el.type === 'relation' &&
      el.tags?.type === 'route' &&
      /^(bus|tram|subway|light_rail|trolleybus|train|coach)$/.test(el.tags?.route ?? '')
    ) {
      relations.push(el);
    }
  }

  const grouped = new Map<
    string,
    {
      shortName: string;
      longName: string;
      mode: TransportMode;
      color: string;
      operator?: string;
      directions: LineDirection[];
    }
  >();

  for (const rel of relations) {
    const tags = rel.tags ?? {};
    const shortName = tags.ref || tags.name;
    if (!shortName) continue;
    const mode = mapOsmMode(tags.route);
    const dir = buildDirectionFromOsmRelation(rel, nodeMap, wayMap, mode, shortName, false);
    if (!dir) continue;

    const key = `${mode}-${shortName}`;
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, {
        shortName: shortName.slice(0, 10),
        longName: tags.name || `${dir.stops[0].name} ↔ ${dir.stops[dir.stops.length - 1].name}`,
        mode,
        color: normalizeColor(tags.colour || tags.color, key),
        operator: tags.operator || tags.network,
        directions: [dir]
      });
    } else if (existing.directions.length < 2) {
      existing.directions.push(dir);
    }
  }

  let lines: TransitLine[] = Array.from(grouped.entries()).map(([key, item]) => {
    const dir0 = item.directions[0];
    let dir1 = item.directions[1];
    if (!dir1) {
      const reversedStops = [...dir0.stops].reverse();
      dir1 = {
        ...dir0,
        id: `${dir0.id}-rev`,
        headsign: reversedStops[reversedStops.length - 1].name,
        stops: reversedStops,
        polyline: [...dir0.polyline].reverse()
      };
    }
    return {
      id: `osm-${key}`,
      shortName: item.shortName,
      longName: item.longName,
      mode: item.mode,
      color: item.color,
      operator: item.operator,
      directions: [dir0, dir1],
      source: 'osm'
    };
  });

  if (lines.length === 0 && stops.length >= 2) {
    lines = clusterStopsIntoLocalLines(stops, center);
  }

  const result = { lines: lines.slice(0, 60), stops };

  if (result.lines.length > 0 || result.stops.length > 0) {
    const payload = { timestamp: Date.now(), ...result };
    memoryCache.set(cacheKey, payload);
    if (typeof localStorage !== 'undefined') {
      try {
        const entries: Array<{ key: string; ts: number }> = [];
        const expiredKeys: string[] = [];
        const nowMs = Date.now();
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (!k || !k.startsWith('transit_overpass_')) continue;
          try {
            const item = JSON.parse(localStorage.getItem(k) || '{}') as { timestamp?: number };
            if (!item.timestamp || nowMs - item.timestamp >= CACHE_TTL_MS) {
              expiredKeys.push(k);
            } else {
              entries.push({ key: k, ts: item.timestamp });
            }
          } catch {
            expiredKeys.push(k);
          }
        }
        for (const expired of expiredKeys) {
          localStorage.removeItem(expired);
        }
        if (entries.length >= 15) {
          entries.sort((a, b) => a.ts - b.ts);
          for (const old of entries.slice(0, entries.length - 14)) {
            localStorage.removeItem(old.key);
          }
        }
        localStorage.setItem(localKey, JSON.stringify(payload));
      } catch {
        // Ignore storage quota errors
      }
    }
  }

  return result;
}

export async function fetchFullOsmRelation(
  relationId: number,
  mode: TransportMode,
  shortName: string,
  signal?: AbortSignal
): Promise<LineDirection | null> {
  const cached = fullRelationCache.get(relationId);
  if (cached) return cached;

  const elements = await postOverpassQuery(buildOverpassRelationQuery(relationId), signal);
  if (elements.length === 0 || signal?.aborted) return null;

  const nodeMap = new Map<number, OsmNode>();
  const wayMap = new Map<number, OsmWay>();
  let targetRel: OsmRelation | null = null;

  for (const el of elements) {
    if (el.type === 'node') nodeMap.set(el.id, el);
    else if (el.type === 'way') wayMap.set(el.id, el);
    else if (el.type === 'relation' && el.id === relationId) targetRel = el;
  }

  if (!targetRel) return null;
  const dir = buildDirectionFromOsmRelation(targetRel, nodeMap, wayMap, mode, shortName, true);
  if (dir) {
    fullRelationCache.set(relationId, dir);
  }
  return dir;
}

export async function fetchOsmTransitLines(
  center: LatLng,
  radiusMeters: number,
  signal?: AbortSignal
): Promise<{ lines: TransitLine[]; stops: Stop[]; stopCount: number }> {
  const latDelta = radiusMeters / 111320;
  const lngDelta = radiusMeters / (111320 * Math.max(0.25, Math.cos((center.lat * Math.PI) / 180)));
  const bounds: MapBounds = {
    south: center.lat - latDelta,
    north: center.lat + latDelta,
    west: center.lng - lngDelta,
    east: center.lng + lngDelta
  };
  const { lines, stops } = await fetchOsmTransitInBounds(bounds, center, signal);
  return { lines, stops, stopCount: stops.length };
}

export async function fetchOsrmRoute(
  from: LatLng,
  to: LatLng,
  profile: 'foot' | 'bike' | 'driving',
  signal?: AbortSignal
): Promise<{ durationMin: number; distanceMeters: number; polyline: LatLng[] } | null> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const url = `https://router.project-osrm.org/route/v1/${profile}/${from.lng},${from.lat};${to.lng},${to.lat}?overview=simplified&geometries=geojson`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      routes?: Array<{
        duration: number;
        distance: number;
        geometry?: { coordinates?: Array<[number, number]> };
      }>;
    };
    const route = json.routes?.[0];
    if (!route) return null;
    const coords = route.geometry?.coordinates ?? [];
    const polyline: LatLng[] =
      coords.length >= 2 ? coords.map(([lng, lat]) => ({ lat, lng })) : [from, to];

    return {
      durationMin: Math.max(1, Math.round(route.duration / 60)),
      distanceMeters: Math.round(route.distance),
      polyline
    };
  } catch {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
    return null;
  }
}

async function fetchNominatimPlaces(
  query: string,
  viewbox: string,
  bounded: boolean,
  signal?: AbortSignal
): Promise<GeocodeResult[]> {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=6&addressdetails=1&accept-language=fr&viewbox=${encodeURIComponent(
    viewbox
  )}${bounded ? '&bounded=1' : ''}&q=${encodeURIComponent(query)}`;

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
    if (!res.ok) return [];

    const data = (await res.json()) as Array<{
      place_id: number;
      display_name: string;
      lat: string;
      lon: string;
    }>;

    return data
      .map((item) => {
        const parts = item.display_name.split(',').map((p) => p.trim());
        const lat = parseFloat(item.lat);
        const lng = parseFloat(item.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        return {
          id: `nom-${item.place_id}`,
          name: parts[0] || item.display_name,
          subtitle: parts.slice(1, 3).join(', '),
          lat,
          lng,
          kind: 'place' as const
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  } catch {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
    return [];
  }
}

export async function geocodeSearch(
  query: string,
  biasCenter: LatLng,
  localLines: TransitLine[],
  signal?: AbortSignal
): Promise<GeocodeResult[]> {
  const trimmed = query.trim().toLowerCase();
  if (trimmed.length < 2 || signal?.aborted) return [];

  const stopResults: GeocodeResult[] = [];
  const seenStopNames = new Set<string>();

  for (const line of localLines) {
    for (const stop of line.directions[0].stops) {
      if (stop.name.toLowerCase().includes(trimmed) && !seenStopNames.has(stop.name)) {
        seenStopNames.add(stop.name);
        stopResults.push({
          id: `stop-${stop.id}`,
          name: stop.name,
          subtitle: `Arrêt ${line.shortName} • ${line.operator ?? 'Transport'}`,
          lat: stop.lat,
          lng: stop.lng,
          kind: 'stop'
        });
      }
      if (stopResults.length >= 4) break;
    }
    if (stopResults.length >= 4) break;
  }

  const delta = 0.22;
  const viewbox = `${biasCenter.lng - delta},${biasCenter.lat + delta},${biasCenter.lng + delta},${biasCenter.lat - delta}`;

  let placeResults = await fetchNominatimPlaces(query, viewbox, true, signal);
  if (placeResults.length === 0 && !signal?.aborted) {
    placeResults = await fetchNominatimPlaces(query, viewbox, false, signal);
  }

  // Deduplicate by normalized name + proximity (<120m) and sort by distance to biasCenter
  const dedupedPlaces: GeocodeResult[] = [];
  for (const place of placeResults.sort(
    (a, b) => haversineDistance(biasCenter, a) - haversineDistance(biasCenter, b)
  )) {
    const norm = place.name.trim().toLowerCase();
    const isDup = dedupedPlaces.some(
      (existing) =>
        existing.name.trim().toLowerCase() === norm && haversineDistance(existing, place) < 120
    );
    if (!isDup) {
      dedupedPlaces.push(place);
    }
  }

  return [...stopResults, ...dedupedPlaces].slice(0, 8);
}
