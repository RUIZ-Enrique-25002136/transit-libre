import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

export type HapticKind = 'tick' | 'selection' | 'success';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function triggerHaptic(kind: HapticKind, enabled: boolean): void {
  if (!enabled || prefersReducedMotion()) return;

  if (Capacitor.isNativePlatform()) {
    if (kind === 'success') {
      Haptics.notification({ type: NotificationType.Success }).catch(() => {});
    } else if (kind === 'selection') {
      Haptics.selectionChanged().catch(() => {});
    } else {
      Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    }
    return;
  }

  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(kind === 'success' ? [10, 35, 12] : 8);
    } catch {
      // Ignore vibration errors on restricted webviews
    }
  }
}
