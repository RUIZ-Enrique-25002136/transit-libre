import { Bus, TrainFront, TramFront } from 'lucide-react';
import { TransportMode } from '../types/transit';

export function ModeIcon({ mode, size = 16 }: { mode: TransportMode; size?: number }) {
  switch (mode) {
    case 'metro':
    case 'rail':
      return <TrainFront size={size} strokeWidth={2.4} />;
    case 'tram':
      return <TramFront size={size} strokeWidth={2.4} />;
    default:
      return <Bus size={size} strokeWidth={2.4} />;
  }
}

export function LiveRadarIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className="radar-pulse"
      aria-label="Temps réel"
    >
      <circle cx="5" cy="19" r="2.3" fill="currentColor" />
      <path
        d="M5 12.5a6.5 6.5 0 0 1 6.5 6.5"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path
        d="M5 7a12 12 0 0 1 12 12"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
