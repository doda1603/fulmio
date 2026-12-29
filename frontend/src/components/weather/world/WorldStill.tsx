import { useId } from 'react';
import { useWidth } from '$lib/react/useWidth';
import { digitWidth, placeDigits, ridgeScale } from '$lib/weather/world/digits';
import { mix, toCss, type WorldPalette } from '$lib/weather/world/palette';
import { ridgeHalfWidth } from '$lib/weather/world/renderer';
import { useStage, type WorldStage } from '$lib/weather/world/stage';
import type { WorldMoment } from '$lib/weather/world/state';
import { RIDGE_COLUMNS, RIDGE_LAYERS, type Terrain } from '$lib/weather/world/terrain';

interface Props {
  palette: WorldPalette;
  moment: WorldMoment;
  terrain: Terrain;
  stage: WorldStage;
  text: string;
  widest: number;
}

const STEP = 4;

/** The same landscape as a still picture, for devices without WebGL2: sky, sun, number, mountains, lake. */
export function WorldStill({ palette, moment, terrain, stage, text, widest }: Props) {
  const uid = useId();
  const [ref, measured] = useWidth();
  const width = measured || 390;
  const horizon = useStage(stage, (s) => s.horizon) || 380;
  const height = (useStage(stage, (s) => s.height) || 700) + 100;
  const headroom = useStage(stage, (s) => s.headroom);

  const half = width / 2 / horizon;
  const limit = Math.max(0.28, Math.min(0.94, 1 - headroom / horizon));
  const squash = ridgeScale(limit);
  const digits = placeDigits(widest, terrain, { width: half * 2, limit, ridgeHalf: ridgeHalfWidth(half), ridgeScale: squash });
  const size = digits.size * horizon;
  const day = moment.sunElevation > -3;
  const orb = {
    x: (day ? moment.sunX : moment.moonX) * width,
    y: horizon * (1 - (day ? moment.sunY : moment.moonY) * (limit - 0.05)),
  };

  return (
    <div className="h-full w-full" ref={ref}>
      <svg className="block h-full w-full" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id={`${uid}-sky`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={toCss(palette.skyTop)} />
            <stop offset="0.55" stopColor={toCss(palette.skyMid)} />
            <stop offset="1" stopColor={toCss(palette.skyHorizon)} />
          </linearGradient>
          <linearGradient id={`${uid}-water`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={toCss(palette.water)} />
            <stop offset="0.5" stopColor={toCss(palette.deep[1])} />
            <stop offset="1" stopColor={toCss(palette.deep[0])} />
          </linearGradient>
          <radialGradient id={`${uid}-glow`}>
            <stop offset="0" stopColor={toCss(palette.sun)} stopOpacity="0.9" />
            <stop offset="1" stopColor={toCss(palette.glow)} stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width={width} height={horizon} fill={`url(#${uid}-sky)`} />
        <g opacity={1 - moment.cloud * 0.8}>
          <circle cx={orb.x} cy={orb.y} r={horizon * (day ? 0.36 : 0.16)} fill={`url(#${uid}-glow)`} opacity="0.7" />
          <circle cx={orb.x} cy={orb.y} r={horizon * 0.045} fill={day ? toCss(palette.sun) : '#eef2ff'} />
        </g>
        {text && (
          <text
            x={width / 2 - (digitWidth(text) / 2 - 0.07) * size}
            y={horizon * (1 - digits.base)}
            fontSize={size}
            fontWeight="800"
            fontFamily="'Mona Sans', 'Outfit', system-ui, sans-serif"
            fill={toCss(palette.digitTop)}
          >
            {text}
            <tspan fontSize={size * 0.66} dy={-size * 0.25}>
              °
            </tspan>
          </text>
        )}
        {ridgesOf(terrain, width, horizon, squash).map((d, layer) => (
          <path key={layer} d={d} fill={toCss(mix(palette.mountainFar, palette.mountainNear, layer / (RIDGE_LAYERS - 1)))} />
        ))}
        <rect y={horizon} width={width} height={height - horizon} fill={`url(#${uid}-water)`} />
      </svg>
    </div>
  );
}

/** Mountain ranges as areas, from far to near */
function ridgesOf(terrain: Terrain, width: number, horizon: number, squash: number): string[] {
  const reach = ridgeHalfWidth(width / 2 / horizon) * horizon;
  return Array.from({ length: RIDGE_LAYERS }, (_, layer) => {
    const points: string[] = [];
    for (let c = 0; c < RIDGE_COLUMNS; c += STEP) {
      const x = width / 2 + ((c / (RIDGE_COLUMNS - 1)) * 2 - 1) * reach;
      points.push(`${x.toFixed(1)} ${(horizon * (1 - terrain.heights[layer * RIDGE_COLUMNS + c] * squash)).toFixed(1)}`);
    }
    return `M${points[0].split(' ')[0]} ${horizon}L${points.join('L')}V${horizon}Z`;
  });
}
