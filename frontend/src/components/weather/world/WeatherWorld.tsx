import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useStore } from '$lib/react/useStore';
import { minuteClock } from '$lib/weather/clock';
import type { HourlyMiniTimelinePoint } from '$lib/weather/hourlyMiniTimeline';
import type { WeatherData } from '$lib/weather/types';
import { digitWidth } from '$lib/weather/world/digits';
import { loadRealTerrain, storedTerrain } from '$lib/weather/world/elevationTiles';
import { useStage, type StageWeather, type WorldStage } from '$lib/weather/world/stage';
import { reliefAt } from '$lib/weather/world/state';
import { placeSeed, proceduralTerrain, type Terrain } from '$lib/weather/world/terrain';
import { DISSOLVE, momentsOf, paletteOf, publish, textAt, widestOf, WorldPainter } from './worldPainter';
import { WorldStill } from './WorldStill';
import css from './WeatherWorld.module.css';

interface Props {
  /** Without data the sky follows the clock */
  data: WeatherData | null;
  points: HourlyMiniTimelinePoint[];
  stage: WorldStage;
  /** Only background while a large chart is open further down: drawn more coarsely and less often */
  economy?: boolean;
}

/** Behind the header of the weather page; the lower edge dissolves and reveals the show */
export function WeatherWorld({ data, points, stage, economy = false }: Props) {
  const now = useStore(minuteClock);
  const terrain = useTerrain(data?.location);
  const height = useStage(stage, (s) => s.height);
  const [drawn, setDrawn] = useState(false);
  const [failed, setFailed] = useState(false);
  const scene = useRef<HTMLDivElement>(null);
  const painter = useRef<WorldPainter | null>(null);

  useEffect(() => {
    // The canvas is created along with the painter: cleanup releases the graphics memory,
    // and the same canvas cannot be drawn on a second time
    const canvas = document.createElement('canvas');
    canvas.className = css['ww-canvas'];
    scene.current!.append(canvas);
    const created = new WorldPainter(canvas, stage, {
      onDrawn: () => setDrawn(true),
      onFail: () => {
        canvas.remove();
        setFailed(true);
      },
    });
    painter.current = created;
    return () => {
      painter.current = null;
      created.destroy();
      canvas.remove();
    };
  }, [stage]);

  useEffect(() => {
    painter.current?.show({ data, points, now, terrain, economy });
  }, [stage, data, points, now, terrain, economy]);

  return (
    <div
      ref={scene}
      className={`${css['ww-scene']} ${drawn ? '' : css['ww-solid']}`}
      style={{ height: `${(height || 700) + DISSOLVE}px`, '--dissolve': `${DISSOLVE + 40}px` } as CSSProperties}
      aria-hidden="true"
    >
      {failed && <Fallback data={data} points={points} now={now} terrain={terrain} stage={stage} />}
    </div>
  );
}

interface FallbackProps extends Omit<Props, 'economy'> {
  now: Date;
  terrain: Terrain;
}

/** Fallback without WebGL: the same colors, a calm picture */
function Fallback({ stage, ...input }: FallbackProps) {
  const weather = useStage(stage, (s) => s.weather);
  return weather && <StillWorld stage={stage} weather={weather} {...input} />;
}

function StillWorld({ data, points, now, terrain, stage, weather }: FallbackProps & { weather: StageWeather }) {
  const { moment } = weather;
  const position = useStage(stage, (s) => Math.round(s.position));
  const moments = momentsOf({ data, points, now });
  const text = textAt(moments, position, moment);

  useEffect(() => publish(stage, paletteOf(moment)), [stage, moment]);

  return (
    <WorldStill
      palette={paletteOf(moment)}
      moment={moment}
      terrain={terrain}
      stage={stage}
      text={data ? text : ''}
      widest={Math.max(digitWidth(text), widestOf(moments))}
    />
  );
}

// ---- Terrain ----

interface Spot {
  latitude: number;
  longitude: number;
  elevation: number | null;
}

interface Land {
  /** Place, accurate to about one kilometer: new weather data for it changes nothing about the terrain */
  key: string;
  terrain: Terrain;
  /** Invented landscape, the real profile of the place is still missing */
  search: { spot: Spot; invented: Terrain } | null;
}

const landscape = ({ latitude, longitude, elevation }: Spot, relief: number): Terrain =>
  proceduralTerrain(placeSeed(latitude, longitude), relief, elevation ?? 200);

/** The elevation data shows no mountains there */
const flat = (spot: Spot): Terrain => landscape(spot, 0.08);

function landAt(key: string, spot: Spot): Land {
  const stored = storedTerrain(spot.latitude, spot.longitude);
  if (stored !== undefined) return { key, terrain: stored ?? flat(spot), search: null };
  const invented = landscape(spot, reliefAt(spot.latitude, spot.longitude, spot.elevation));
  return { key, terrain: invented, search: { spot, invented } };
}

/** Terrain at the place: immediately the remembered or an invented one, then the real one */
function useTerrain(location: WeatherData['location'] | undefined): Terrain {
  const [land, setLand] = useState<Land>(() => ({ key: '', terrain: proceduralTerrain(1, 0.5, 300), search: null }));
  const key = location ? `${location.latitude.toFixed(2)},${location.longitude.toFixed(2)}` : '';
  if (location && land.key !== key) {
    const { latitude, longitude, elevation } = location;
    setLand(landAt(key, { latitude, longitude, elevation: elevation ?? null }));
  }

  const { search } = land;
  useEffect(() => {
    if (!search) return;
    const { spot, invented } = search;
    let wanted = true;
    loadRealTerrain(spot.latitude, spot.longitude, invented).then(
      (real) => {
        if (wanted) setLand((last) => ({ ...last, terrain: real ?? flat(spot), search: null }));
      },
      () => {
        // Without a network the invented landscape stays
      },
    );
    return () => {
      wanted = false;
    };
  }, [search]);

  return land.terrain;
}
