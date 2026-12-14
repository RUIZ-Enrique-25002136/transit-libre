import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { LocalNotifications } from '@capacitor/local-notifications';
import { GpsSample, LatLng } from '../types/transit';

export interface PositionOptions {
  enableHighAccuracy?: boolean;
  timeout?: number;
  maximumAge?: number;
}

export async function getCurrentPosition(options?: PositionOptions): Promise<LatLng | null> {
  const opts = {
    enableHighAccuracy: options?.enableHighAccuracy ?? false,
    timeout: options?.timeout ?? 5000,
    maximumAge: options?.maximumAge ?? 60000
  };

  if (Capacitor.isNativePlatform()) {
    try {
      const perms = await Geolocation.checkPermissions();
      if (perms.location !== 'granted' && perms.coarseLocation !== 'granted') {
        const req = await Geolocation.requestPermissions();
        if (req.location !== 'granted' && req.coarseLocation !== 'granted') {
          return null;
        }
      }
      const pos = await Geolocation.getCurrentPosition(opts);
      return { lat: pos.coords.latitude, lng: pos.coords.longitude };
    } catch {
      return null;
    }
  }

  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    return null;
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      opts
    );
  });
}

export function watchUserPosition(
  onSample: (sample: GpsSample) => void,
  onError?: () => void,
  options?: PositionOptions
): () => void {
  const opts = {
    enableHighAccuracy: options?.enableHighAccuracy ?? true,
    timeout: options?.timeout ?? 10000,
    maximumAge: options?.maximumAge ?? 5000
  };

  if (Capacitor.isNativePlatform()) {
    let cancelled = false;
    let watchId: string | null = null;

    (async () => {
      try {
        const perms = await Geolocation.checkPermissions();
        if (perms.location !== 'granted' && perms.coarseLocation !== 'granted') {
          const req = await Geolocation.requestPermissions();
          if (req.location !== 'granted' && req.coarseLocation !== 'granted') {
            if (!cancelled) onError?.();
            return;
          }
        }
        if (cancelled) return;

        const id = await Geolocation.watchPosition(opts, (pos, err) => {
          if (cancelled) return;
          if (err || !pos) {
            onError?.();
            return;
          }
          onSample({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            timestamp: pos.timestamp || Date.now(),
            accuracy: pos.coords.accuracy,
            speedMps: pos.coords.speed,
            heading: pos.coords.heading
          });
        });

        if (cancelled) {
          await Geolocation.clearWatch({ id });
        } else {
          watchId = id;
        }
      } catch {
        if (!cancelled) onError?.();
      }
    })();

    return () => {
      cancelled = true;
      if (watchId !== null) {
        const idToClear = watchId;
        watchId = null;
        Geolocation.clearWatch({ id: idToClear }).catch(() => {});
      }
    };
  }

  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    return () => {};
  }

  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      onSample({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        timestamp: pos.timestamp || Date.now(),
        accuracy: pos.coords.accuracy,
        speedMps: pos.coords.speed,
        heading: pos.coords.heading
      });
    },
    () => {
      onError?.();
    },
    opts
  );

  return () => {
    navigator.geolocation.clearWatch(watchId);
  };
}

export async function requestNotificationPermission(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    try {
      const check = await LocalNotifications.checkPermissions();
      if (check.display === 'granted') return true;
      const req = await LocalNotifications.requestPermissions();
      return req.display === 'granted';
    } catch {
      return false;
    }
  }

  if (typeof Notification === 'undefined') return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  try {
    const res = await Notification.requestPermission();
    return res === 'granted';
  } catch {
    return false;
  }
}

export function sendTransitNotification(title: string, body: string, id = 1001): void {
  if (Capacitor.isNativePlatform()) {
    LocalNotifications.checkPermissions()
      .then((perm) => {
        if (perm.display !== 'granted') return;
        return LocalNotifications.schedule({
          notifications: [
            {
              id,
              title,
              body,
              schedule: { at: new Date(Date.now() + 50) }
            }
          ]
        });
      })
      .catch(() => {});
    return;
  }

  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(title, { body });
    } catch {
      // Ignore Notification errors in restricted webviews
    }
  }
}
