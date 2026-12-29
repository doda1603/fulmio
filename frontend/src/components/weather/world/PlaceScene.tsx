import { useId, useState } from 'react';
import { toCss } from '$lib/weather/world/palette';
import { ridgePaths, scatter, type PlaceScene as Scene } from '$lib/weather/world/placeScene';
import type { Terrain } from '$lib/weather/world/terrain';

interface Props {
  scene: Scene;
  terrain: Terrain;
  seed: number;
}

const H = 128;
/** Ground from here on, the lower line of text sits on it */
const GROUND = 94;

/** Small picture of a place for "Meine Orte": sky, sun or moon, and the mountains there. */
export function PlaceScene({ scene, terrain, seed }: Props) {
  const uid = useId();
  /** Width within the picture, so wide cards show more landscape instead of cutting off the sky at the top */
  const [W, setW] = useState(360);

  function measure(node: HTMLDivElement | null) {
    if (!node) return;
    const read = () => setW(Math.round((node.clientWidth / Math.max(1, node.clientHeight)) * H));
    // Right on mount, otherwise the first frame would be distorted
    read();
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }

  // The name is on the left, so sun and moon stay right of center
  const orb = {
    x: W * (0.66 + 0.26 * scene.orb.x),
    y: GROUND - 6 - Math.max(-0.4, scene.orb.y) * (GROUND - 32),
  };
  const stars = scatter(seed, 26, W, 62);
  const drops = scatter(seed + 1, Math.round(16 + 40 * Math.max(scene.rain, scene.snow)), W + 20, GROUND);

  return (
    <div className="absolute inset-0" ref={measure} aria-hidden="true">
      <svg className="h-full w-full" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id={`${uid}-sky`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={toCss(scene.sky[0])} />
            <stop offset="0.5" stopColor={toCss(scene.sky[1])} />
            <stop offset="1" stopColor={toCss(scene.sky[2])} />
          </linearGradient>
          <radialGradient id={`${uid}-glow`}>
            <stop offset="0" stopColor={toCss(scene.orbColor)} stopOpacity="0.75" />
            <stop offset="1" stopColor={toCss(scene.glow)} stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${uid}-cloud`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={toCss(scene.cloudColor)} stopOpacity="0.75" />
            <stop offset="1" stopColor={toCss(scene.cloudColor)} stopOpacity="0.12" />
          </linearGradient>
        </defs>

        <rect width={W} height={GROUND} fill={`url(#${uid}-sky)`} />

        {scene.stars > 0.05 && (
          <g fill="#fff" opacity={scene.stars}>
            {stars.map((star, i) => (
              <circle key={i} cx={star.x} cy={star.y} r={star.r} opacity={0.35 + star.r * 0.45} />
            ))}
          </g>
        )}

        <circle cx={orb.x} cy={orb.y} r={scene.orb.isSun ? 58 : 30} fill={`url(#${uid}-glow)`} opacity={scene.orb.light} />
        {scene.orb.light > 0.4 && (
          <circle cx={orb.x} cy={orb.y} r={scene.orb.isSun ? 11 : 9} fill={toCss(scene.orbColor)} opacity={scene.orb.light} />
        )}

        {scene.cloud > 0.25 && (
          <g fill={`url(#${uid}-cloud)`} opacity={Math.min(0.85, scene.cloud)} transform={`translate(${W - 360})`}>
            <path d="M212 44a13 13 0 0 1 6-24a19 19 0 0 1 35-5a14 14 0 0 1 21 12a9 9 0 0 1 2 17Z" />
            {scene.cloud > 0.6 && <path d="M288 62a11 11 0 0 1 4-21a16 16 0 0 1 30-3a12 12 0 0 1 18 10a7 7 0 0 1 1 14Z" />}
          </g>
        )}

        {ridgePaths(terrain, W, GROUND, 126).map((d, i) => (
          <path key={i} d={d} fill={toCss(scene.ridges[i])} />
        ))}

        {scene.rain > 0 ? (
          <path
            d={drops.map((p) => `M${p.x} ${p.y}l-3 ${8 + p.r * 5}`).join('')}
            stroke="#e6f1fb"
            strokeOpacity="0.45"
            strokeWidth="1"
            strokeLinecap="round"
          />
        ) : (
          scene.snow > 0 && (
            <g fill="#fff" fillOpacity="0.8">
              {drops.map((p, i) => (
                <circle key={i} cx={p.x} cy={p.y} r={p.r + 0.4} />
              ))}
            </g>
          )
        )}

        <path
          d={`M0 ${GROUND - 2}Q${W * 0.25} ${GROUND - 7} ${W * 0.5} ${GROUND - 2}T${W} ${GROUND - 4}V${H}H0Z`}
          fill={toCss(scene.ground)}
        />
      </svg>
    </div>
  );
}
