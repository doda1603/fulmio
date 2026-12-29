import { percent } from '$lib/i18n/format';

interface Props {
  /** illuminated share in percent (0–100) */
  illumination: number;
  /** waxing: right side lit (northern hemisphere) */
  waxing: boolean;
  className?: string;
}

export function MoonPhaseIcon({ illumination, waxing, className = 'h-8 w-8' }: Props) {
  const lit = litPath(illumination, waxing);
  return (
    <svg viewBox="0 0 32 32" className={`shrink-0 ${className}`} aria-hidden="true">
      <circle cx="16" cy="16" r="13" fill="rgb(255 255 255 / 0.14)" stroke="rgb(255 255 255 / 0.45)" strokeWidth="1.2" />
      {illumination >= 99 ? <circle cx="16" cy="16" r="13" fill="#FBF3D0" /> : lit && <path d={lit} fill="#FBF3D0" />}
    </svg>
  );
}

/** Lit part as a path: one half of the outer edge, back along the shadow line (ellipse) */
function litPath(illumination: number, waxing: boolean): string {
  const k = Math.min(1, Math.max(0, illumination / 100));
  if (k <= 0.01) return '';
  const rx = Math.abs(1 - 2 * k) * 13;
  const limbSweep = waxing ? 1 : 0;
  const back = k < 0.5 ? 1 - limbSweep : limbSweep;
  return `M16 3A13 13 0 0 ${limbSweep} 16 29A${rx.toFixed(2)} 13 0 0 ${back} 16 3Z`;
}
