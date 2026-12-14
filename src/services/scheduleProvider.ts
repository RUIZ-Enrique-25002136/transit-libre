import { Departure, OpenDataFeedInfo, TransitLine } from '../types/transit';
import { getFullDaySchedule, getUpcomingDepartures } from './scheduleEngine';

export interface TransitScheduleProvider {
  id: string;
  label: string;
  isRealtimeCapable: boolean;
  getUpcomingDepartures: (
    line: TransitLine,
    directionIndex: 0 | 1,
    stopIndex: number,
    now: Date,
    count?: number
  ) => Departure[];
  getFullDaySchedule: (
    line: TransitLine,
    directionIndex: 0 | 1,
    stopIndex: number,
    dayType: 'today' | 'tomorrow' | 'saturday' | 'sunday'
  ) => Array<{ hour: number; minutes: number[] }>;
}

export const estimatedScheduleProvider: TransitScheduleProvider = {
  id: 'estimated-offline',
  label: 'Horaires estimés (fallback hors-ligne)',
  isRealtimeCapable: false,
  getUpcomingDepartures,
  getFullDaySchedule
};

export function getScheduleProvider(): TransitScheduleProvider {
  return estimatedScheduleProvider;
}

const feedCache = new Map<string, OpenDataFeedInfo[]>();
const DATASETS_TTL_MS = 30 * 60 * 1000;

export interface RawTransportDataset {
  type?: string;
  title?: string;
  slug?: string;
  page_url?: string;
  publisher?: { name?: string };
  covered_area?: Array<{ nom?: string; name?: string }>;
  resources?: Array<{ format?: string }>;
}

let allDatasetsCache: { timestamp: number; data: RawTransportDataset[] } | null = null;
let inflightDatasetsPromise: Promise<RawTransportDataset[]> | null = null;

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const CITY_SEARCH_ALIASES: Record<string, string[]> = {
  'aix-en-provence': ['aix-marseille', 'aix-en-provence', 'aix en provence'],
  marseille: ['aix-marseille', 'marseille', 'rtm'],
  paris: ['ile-de-france', 'idfm', 'ratp', 'paris'],
  lyon: ['lyon', 'tcl', 'sytral'],
  toulouse: ['toulouse', 'tisseo']
};

export function filterFrenchOpenDataDatasets(
  datasets: RawTransportDataset[],
  cityQuery: string
): OpenDataFeedInfo[] {
  const normalizedQuery = normalizeText(cityQuery.trim());
  if (!normalizedQuery) return [];

  const needles = CITY_SEARCH_ALIASES[normalizedQuery] ?? [normalizedQuery];

  const matched = datasets.filter((d) => {
    if (d.type !== 'public-transit') return false;
    const formats = (d.resources ?? []).map((r) => (r.format ?? '').toLowerCase());
    const hasTransitFormat = formats.some(
      (f) => f.includes('gtfs') || f.includes('siri') || f.includes('netex')
    );
    if (!hasTransitFormat) return false;

    const areaText = (d.covered_area ?? [])
      .map((a) => a.nom || a.name || '')
      .join(' ');
    const haystack = normalizeText(`${d.title ?? ''} ${d.publisher?.name ?? ''} ${areaText}`);
    return needles.some((needle) => haystack.includes(needle));
  });

  return matched.slice(0, 4).map((d) => {
    const formats = (d.resources ?? []).map((r) => (r.format ?? '').toLowerCase());
    const hasRealtime = formats.some((f) => f.includes('gtfs-rt') || f.includes('siri'));
    return {
      datasetTitle: d.title || 'Jeu de données transport',
      publisher: d.publisher?.name || 'transport.data.gouv.fr',
      hasRealtime,
      pageUrl:
        d.page_url ||
        (d.slug
          ? `https://transport.data.gouv.fr/datasets/${d.slug}`
          : 'https://transport.data.gouv.fr/')
    };
  });
}

async function fetchAllFrenchDatasets(): Promise<RawTransportDataset[]> {
  if (allDatasetsCache && Date.now() - allDatasetsCache.timestamp < DATASETS_TTL_MS) {
    return allDatasetsCache.data;
  }
  if (inflightDatasetsPromise) return inflightDatasetsPromise;

  inflightDatasetsPromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch('https://transport.data.gouv.fr/api/datasets', {
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!res.ok) return [];
      const data = (await res.json()) as RawTransportDataset[];
      if (Array.isArray(data)) {
        allDatasetsCache = { timestamp: Date.now(), data };
        return data;
      }
      return [];
    } catch {
      clearTimeout(timer);
      return [];
    } finally {
      inflightDatasetsPromise = null;
    }
  })();

  return inflightDatasetsPromise;
}

export async function discoverFrenchOpenDataFeeds(
  cityQuery: string
): Promise<OpenDataFeedInfo[]> {
  const key = normalizeText(cityQuery.trim());
  if (!key) return [];
  const cached = feedCache.get(key);
  if (cached) return cached;

  const datasets = await fetchAllFrenchDatasets();
  if (datasets.length === 0) return [];

  const feeds = filterFrenchOpenDataDatasets(datasets, cityQuery);
  feedCache.set(key, feeds);
  return feeds;
}
