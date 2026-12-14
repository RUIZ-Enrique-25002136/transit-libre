export type TransportMode = 'bus' | 'tram' | 'metro' | 'rail';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface MapBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface Stop {
  id: string;
  name: string;
  lat: number;
  lng: number;
  code?: string;
}

export interface LineDirection {
  id: string;
  headsign: string;
  stops: Stop[];
  polyline: LatLng[];
  frequencyPeakMin: number;
  frequencyOffPeakMin: number;
  firstDepartureHour: number;
  lastDepartureHour: number;
  osmRelationId?: number;
  isFullLoaded?: boolean;
}

export interface ServiceAlert {
  id: string;
  severity: 'info' | 'warning';
  title: string;
  description: string;
}

export interface TransitLine {
  id: string;
  shortName: string;
  longName: string;
  mode: TransportMode;
  color: string;
  operator?: string;
  directions: [LineDirection, LineDirection];
  alert?: ServiceAlert;
  source: 'osm' | 'preset';
}

export interface Departure {
  tripId: string;
  minutesAway: number;
  scheduledTime: Date;
  estimatedTime: Date;
  isRealTime: boolean;
  source: 'realtime' | 'estimated';
  delayMin: number;
  occupancy: 'low' | 'medium' | 'high';
}

export interface OpenDataFeedInfo {
  datasetTitle: string;
  publisher: string;
  hasRealtime: boolean;
  pageUrl: string;
}

export interface LiveVehicle {
  id: string;
  lineId: string;
  directionIndex: 0 | 1;
  shortName: string;
  mode: TransportMode;
  color: string;
  lat: number;
  lng: number;
  heading: number;
  nextStopIndex: number;
  progressToNext: number;
}

export interface TripLeg {
  type: 'walk' | 'transit' | 'bike';
  durationMin: number;
  distanceMeters: number;
  fromName: string;
  toName: string;
  polyline: LatLng[];
  line?: TransitLine;
  directionIndex?: 0 | 1;
  stopsCount?: number;
  departureTime?: Date;
  arrivalTime?: Date;
  stopNames?: string[];
}

export interface TripItinerary {
  id: string;
  badgeLabel?: string;
  totalDurationMin: number;
  walkDistanceMeters: number;
  departureTime: Date;
  arrivalTime: Date;
  legs: TripLeg[];
  co2SavedGrams: number;
}

export interface SavedPlace {
  id: 'home' | 'work';
  label: string;
  address: string;
  lat: number;
  lng: number;
}

export type ThemeMode = 'light' | 'dark' | 'oled';
export type AccentTheme =
  'transit-green' | 'ocean-blue' | 'royal-purple' | 'sunset-coral' | 'midnight-teal';
export type AppIconId = 'classic' | 'dark' | 'neon' | 'retro' | 'pride' | 'minimal';

export interface UserSettings {
  themeMode: ThemeMode;
  accentTheme: AccentTheme;
  appIcon: AppIconId;
  walkSpeedMpm: number;
  searchRadiusMeters: number;
  showVehicleMarkers: boolean;
  hapticFeedback: boolean;
  home: SavedPlace | null;
  work: SavedPlace | null;
  favoriteLineIds: string[];
  autoDetectTrips: boolean;
}

export interface GpsSample {
  lat: number;
  lng: number;
  timestamp: number;
  accuracy?: number;
  speedMps?: number | null;
  heading?: number | null;
}

export type TripDetectionSource = 'auto-gps' | 'go';

export interface TripHistoryLeg {
  lineId: string;
  lineShortName: string;
  lineLongName: string;
  lineColor: string;
  mode: TransportMode;
  directionIndex: 0 | 1;
  directionHeadsign: string;
  fromStopName: string;
  toStopName: string;
  stopsCount: number;
  distanceMeters: number;
  durationMin: number;
}

export interface TripHistoryEntry {
  id: string;
  source: TripDetectionSource;
  startedAt: string;
  endedAt: string;
  durationMin: number;
  distanceMeters: number;
  lineId: string;
  lineShortName: string;
  lineLongName: string;
  lineColor: string;
  mode: TransportMode;
  directionIndex: 0 | 1;
  directionHeadsign: string;
  fromStopName: string;
  toStopName: string;
  fromCoords: LatLng;
  toCoords: LatLng;
  stopsCount: number;
  confidence: number;
  co2SavedGrams: number;
  gpsTrack: LatLng[];
  legs?: TripHistoryLeg[];
  excludeFromPredictions?: boolean;
  note?: string;
}

export interface DetectedActiveTrip {
  line: TransitLine;
  directionIndex: 0 | 1;
  confidence: number;
  boardingStop: Stop;
  currentStop: Stop;
  nextStop: Stop | null;
  predictedAlightingStop: Stop | null;
  startedAt: number;
  distanceMeters: number;
  speedKmh: number;
  samplesCount: number;
  gpsTrack: LatLng[];
  alternatives: Array<{
    line: TransitLine;
    directionIndex: 0 | 1;
    confidence: number;
  }>;
}

export interface PredictedHabitTrip {
  id: string;
  lineId: string;
  lineShortName: string;
  lineColor: string;
  mode: TransportMode;
  directionIndex: 0 | 1;
  directionHeadsign: string;
  fromStopName: string;
  toStopName: string;
  fromCoords: LatLng;
  toCoords: LatLng;
  occurrences: number;
  confidence: number;
  typicalDurationMin: number;
  reasonLabel: string;
  matchedLine?: TransitLine;
  nextDepartureMin?: number;
}

export interface GeocodeResult {
  id: string;
  name: string;
  subtitle: string;
  lat: number;
  lng: number;
  kind: 'stop' | 'place';
}
