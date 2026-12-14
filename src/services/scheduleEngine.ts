import {
  Departure,
  LineDirection,
  LiveVehicle,
  TransitLine,
  TransportMode
} from '../types/transit';
import { haversineDistance, interpolateAlongPolyline } from '../utils/geo';

function seededUnit(seedStr: string): number {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

function getMinutesBetweenStops(mode: TransportMode): number {
  switch (mode) {
    case 'metro':
      return 1.5;
    case 'tram':
      return 1.8;
    case 'rail':
      return 2.5;
    default:
      return 1.8;
  }
}

function computeStopOffsetMin(dir: LineDirection, stopIndex: number, mode: TransportMode): number {
  if (stopIndex <= 0 || dir.stops.length < 2) return 0;
  const clampedIdx = Math.min(stopIndex, dir.stops.length - 1);
  let directMeters = 0;
  for (let i = 0; i < clampedIdx; i++) {
    directMeters += haversineDistance(dir.stops[i], dir.stops[i + 1]);
  }
  const roadMeters = directMeters * 1.22;
  const avgSpacing = roadMeters / Math.max(1, clampedIdx);
  const speedKmh =
    mode === 'metro'
      ? 30
      : mode === 'tram'
        ? 20
        : mode === 'rail'
          ? 60
          : roadMeters > 6000 || avgSpacing > 1800
            ? 46
            : 18;
  const distanceMin = (roadMeters / 1000 / speedKmh) * 60 + clampedIdx * 0.5;
  return Math.max(distanceMin, clampedIdx * getMinutesBetweenStops(mode));
}

function getHeadwayForHour(hour: number, freqPeak: number, freqOffPeak: number): number {
  const isMorningPeak = hour >= 7 && hour < 10;
  const isEveningPeak = hour >= 16 && hour < 20;
  const isLateNight = hour >= 22 || hour < 6;

  if (isMorningPeak || isEveningPeak) return freqPeak;
  if (isLateNight) return Math.round(freqOffPeak * 1.45);
  return freqOffPeak;
}

export function getUpcomingDepartures(
  line: TransitLine,
  directionIndex: 0 | 1,
  stopIndex: number,
  now: Date,
  count = 6
): Departure[] {
  const dir = line.directions[directionIndex];
  const stopOffsetMin = computeStopOffsetMin(dir, stopIndex, line.mode);

  const baseMidnight = new Date(now);
  baseMidnight.setHours(0, 0, 0, 0);
  const nowMinOfDay = (now.getTime() - baseMidnight.getTime()) / 60000;

  const departures: Departure[] = [];
  let cursorMin = dir.firstDepartureHour * 60 + stopOffsetMin;
  const endMin = dir.lastDepartureHour * 60 + stopOffsetMin;
  let slot = 0;

  // Phase shift per line & direction so not all lines depart at :00
  const phaseShift = Math.floor(seededUnit(`${line.id}-${directionIndex}-phase`) * 7);
  cursorMin += phaseShift;

  while (cursorMin <= endMin + 120 && departures.length < count) {
    const hourOfCursor = Math.floor(cursorMin / 60) % 24;
    const headway = getHeadwayForHour(hourOfCursor, dir.frequencyPeakMin, dir.frequencyOffPeakMin);

    if (cursorMin >= nowMinOfDay - 0.3) {
      const slotKey = `${line.id}-${directionIndex}-${slot}`;
      const r = seededUnit(slotKey);
      const hasJitter = departures.length < 3;
      const delayMin = hasJitter ? (r > 0.9 ? 2 : r > 0.72 ? 1 : r < 0.2 ? -1 : 0) : 0;

      const scheduledTime = new Date(baseMidnight.getTime() + cursorMin * 60000);
      const estimatedTime = new Date(scheduledTime.getTime() + delayMin * 60000);
      const minutesAway = Math.max(
        0,
        Math.round((estimatedTime.getTime() - now.getTime()) / 60000)
      );

      const occRand = seededUnit(`${slotKey}-occ`);
      const occupancy: Departure['occupancy'] =
        occRand < 0.45 ? 'low' : occRand < 0.82 ? 'medium' : 'high';

      departures.push({
        tripId: slotKey,
        minutesAway,
        scheduledTime,
        estimatedTime,
        isRealTime: false,
        source: 'estimated',
        delayMin,
        occupancy
      });
    }

    cursorMin += headway;
    slot++;
  }

  return departures;
}

export function getFullDaySchedule(
  line: TransitLine,
  directionIndex: 0 | 1,
  stopIndex: number,
  dayType: 'today' | 'tomorrow' | 'saturday' | 'sunday'
): Array<{ hour: number; minutes: number[] }> {
  const dir = line.directions[directionIndex];
  const stopOffsetMin = Math.round(computeStopOffsetMin(dir, stopIndex, line.mode));
  const phaseShift = Math.floor(seededUnit(`${line.id}-${directionIndex}-phase`) * 7);

  const weekendMultiplier = dayType === 'saturday' ? 1.25 : dayType === 'sunday' ? 1.55 : 1;

  const byHour = new Map<number, number[]>();
  let cursorMin = dir.firstDepartureHour * 60 + stopOffsetMin + phaseShift;
  const endMin = dir.lastDepartureHour * 60 + stopOffsetMin;

  while (cursorMin <= endMin) {
    const rawHour = Math.floor(cursorMin / 60);
    const displayHour = rawHour % 24;
    const minute = Math.floor(cursorMin % 60);

    const list = byHour.get(displayHour) ?? [];
    if (!list.includes(minute)) {
      list.push(minute);
    }
    byHour.set(displayHour, list);

    const baseHeadway = getHeadwayForHour(
      displayHour,
      dir.frequencyPeakMin,
      dir.frequencyOffPeakMin
    );
    cursorMin += Math.max(2, Math.round(baseHeadway * weekendMultiplier));
  }

  return Array.from(byHour.entries()).map(([hour, minutes]) => ({
    hour,
    minutes: minutes.sort((a, b) => a - b)
  }));
}

export function getLiveVehicles(lines: TransitLine[], now: Date): LiveVehicle[] {
  const vehicles: LiveVehicle[] = [];
  const secOfDay =
    now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds() + now.getMilliseconds() / 1000;

  for (const line of lines) {
    const minPerStop = getMinutesBetweenStops(line.mode);

    for (const dirIndex of [0, 1] as const) {
      const dir = line.directions[dirIndex];
      if (dir.polyline.length < 2 || dir.stops.length < 2) continue;

      const totalTripSec = Math.max(360, (dir.stops.length - 1) * minPerStop * 60);
      const vehiclesPerDir = line.mode === 'metro' ? 2 : 1;

      for (let v = 0; v < vehiclesPerDir; v++) {
        const offset =
          seededUnit(`${line.id}-${dirIndex}-${v}`) * totalTripSec +
          (v * totalTripSec) / vehiclesPerDir;
        const fraction = ((secOfDay + offset) % totalTripSec) / totalTripSec;
        const pos = interpolateAlongPolyline(dir.polyline, fraction);

        const nextStopIndex = Math.min(
          dir.stops.length - 1,
          Math.max(1, Math.ceil(fraction * (dir.stops.length - 1)))
        );
        const stopSpan = 1 / (dir.stops.length - 1);
        const progressToNext = (fraction % stopSpan) / stopSpan;

        vehicles.push({
          id: `veh-${line.id}-${dirIndex}-${v}`,
          lineId: line.id,
          directionIndex: dirIndex,
          shortName: line.shortName,
          mode: line.mode,
          color: line.color,
          lat: pos.lat,
          lng: pos.lng,
          heading: pos.heading,
          nextStopIndex,
          progressToNext
        });
      }
    }
  }

  return vehicles;
}
