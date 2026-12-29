import type { CSSProperties } from 'react';

/** Custom CSS properties for finanzplan.css (`--i`, `--sz`, …), which React's types do not know */
export const eigene = (werte: Record<`--${string}`, string | number>) => werte as CSSProperties;
