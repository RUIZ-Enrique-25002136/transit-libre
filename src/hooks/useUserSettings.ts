import { useCallback, useEffect, useState } from 'react';
import { UserSettings } from '../types/transit';
import { applyAppIconToDocument } from '../utils/appIcon';

const SETTINGS_STORAGE_KEY = 'transit_libre_settings_v1';

export const DEFAULT_SETTINGS: UserSettings = {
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
  if (typeof localStorage === 'undefined') return DEFAULT_SETTINGS;
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function useUserSettings() {
  const [settings, setSettings] = useState<UserSettings>(loadSettings);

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

  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const toggleFavorite = useCallback((lineId: string) => {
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

  return {
    settings,
    updateSettings,
    toggleFavorite
  };
}
