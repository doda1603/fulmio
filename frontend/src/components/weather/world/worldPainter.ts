import type { HourlyMiniTimelinePoint } from '$lib/weather/hourlyMiniTimeline';
import type { WeatherData } from '$lib/weather/types';
import {
  digitRect,
  digitText,
  digitWidth,
  drawDigits,
  placeDigits,
  ridgeScale,
  type DigitPlace,
} from '$lib/weather/world/digits';
import { Lightning } from '$lib/weather/world/lightning';
import { smoothstep, worldPalette, type WorldPalette } from '$lib/weather/world/palette';
import { ridgeHalfWidth, WorldRenderer } from '$lib/weather/world/renderer';
import type { WorldStage } from '$lib/weather/world/stage';
import {
  buildWorldMoments,
  idleMoment,
  mixMoments,
  momentAt,
  momentDistance,
  moonAge,
  treesAt,
  type WorldMoment,
  type WorldPlace,
} from '$lib/weather/world/state';
import { placeSeed, snowLineHeights, type Terrain } from '$lib/weather/world/terrain';

// Frame loop of the landscape. It draws continuously and therefore lives outside React.

/** Without a place: Central Europe, only for the sky while loading */
const DEFAULT_PLACE: WorldPlace = { latitude: 49, longitude: 10 };
/** The picture reaches this far below the header and dissolves into haze there */
export const DISSOLVE = 100;
const INTRO_MS = 1900;
const MORPH_MS = 1100;
const IDLE_FRAME_MS = 32;
const ECONOMY_FRAME_MS = 64;
/** Below this frame time the device counts as fast enough */
const SLOW_FRAME_MS = 26;
const QUALITIES = [1, 0.8, 0.62];
/** A still picture (reduced motion) shows this moment of the clouds */
const STILL_TIME = 12;

const ease = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

/** What the landscape shows. The stage says which hour currently applies. */
export interface WorldInput {
  /** Without data the sky follows the clock */
  data: WeatherData | null;
  points: HourlyMiniTimelinePoint[];
  now: Date;
  terrain: Terrain;
  /** A large chart is open further down: draw more coarsely and less often */
  economy: boolean;
}

export const momentsOf = ({ data, points, now }: Pick<WorldInput, 'data' | 'points' | 'now'>): WorldMoment[] =>
  data ? buildWorldMoments(data, points, now) : [];

/** The number at a position of the strip: while paging it only switches halfway between two hours */
export const textAt = (moments: readonly WorldMoment[], position: number, target: WorldMoment): string =>
  digitText(moments[Math.round(position)]?.temperature ?? target.temperature);

/** Widest number of the strip. One size for all hours, otherwise the number pulsates while paging. */
export const widestOf = (moments: readonly WorldMoment[]): number =>
  Math.max(0, ...moments.map((m) => digitWidth(digitText(m.temperature))));

export const paletteOf = (m: WorldMoment): WorldPalette =>
  worldPalette({
    sunElevation: m.sunElevation,
    cloud: m.cloud,
    rain: m.rain,
    snow: m.snow,
    fog: m.fog,
    storm: m.storm,
    temperature: m.temperature,
  });

/** Page, navigation and footer take their colors from the scene */
export const publish = (stage: WorldStage, palette: WorldPalette): void =>
  stage.colors.setSky(palette.skyTop, palette.skyHorizon, palette.glow, palette.deep);

/** The landscape at the selected position */
interface Scene {
  target: WorldMoment;
  time: Date;
  place: WorldPlace;
  text: string;
}

interface Events {
  /** The first frame is up */
  onDrawn: () => void;
  /** Without WebGL there is nothing to draw here */
  onFail: () => void;
}

/**
 * Draws the landscape on a canvas until `destroy` releases everything. After that the
 * canvas is used up too: it does not get its graphics context back.
 */
export class WorldPainter {
  private readonly calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private renderer: WorldRenderer | null = null;
  private input: WorldInput | null = null;
  private moments: WorldMoment[] = [];
  private scene: Scene | null = null;
  /** Widest number of the strip in `moments` */
  private widest = 0;
  private fontReady = false;
  /** Last seen state of the stage */
  private seen: { position: number; horizon: number; height: number };

  private raf = 0;
  private visible = true;
  private lastFrame = 0;
  private born = 0;
  private busyUntil = 0;
  private width = 0;
  private drawn = false;

  private shown: WorldMoment | null = null;
  private shownPlace: DigitPlace | null = null;
  private shownSquash = 1;
  private shownRock = 0;
  private shownLines = [9, 9, 9, 9];
  private shownDigits = 0;
  private current: Terrain | null = null;
  /** Start of the crossfade, `null` = only one terrain is in the picture */
  private morphFrom: number | null = null;
  private drawnText = '';
  private drawnSize = 0;
  private readonly digitCanvas = document.createElement('canvas');
  private readonly lightning = new Lightning();

  private quality = 0; // Index into QUALITIES
  private slowSum = 0;
  private slowCount = 0;

  private readonly seenObserver: IntersectionObserver;
  private readonly sizeObserver: ResizeObserver;
  private readonly unsubscribe: () => void;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly stage: WorldStage,
    private readonly events: Events,
  ) {
    const { position, horizon, height } = stage.state;
    this.seen = { position, horizon, height };
    this.unsubscribe = stage.subscribe(this.follow);

    if (document.fonts) {
      void document.fonts
        .load("800 100px 'Mona Sans'")
        .catch(() => {})
        .then(this.takeFont);
    } else {
      this.takeFont();
    }
    this.boot();

    canvas.addEventListener('webglcontextlost', this.lost);
    canvas.addEventListener('webglcontextrestored', this.boot);

    const frame = canvas.parentElement;
    this.seenObserver = new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting;
      if (this.visible) this.wake(100);
    });
    this.sizeObserver = new ResizeObserver(() => {
      if (!frame || frame.clientWidth === this.width) return;
      this.applyLayout();
      this.wake(100);
    });
    if (frame) {
      this.seenObserver.observe(frame);
      this.sizeObserver.observe(frame);
    }
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.unsubscribe();
    this.seenObserver.disconnect();
    this.sizeObserver.disconnect();
    this.canvas.removeEventListener('webglcontextlost', this.lost);
    this.canvas.removeEventListener('webglcontextrestored', this.boot);
    this.renderer?.dispose();
    this.renderer = null;
    this.stage.colors.clear();
  }

  /** New data, new minute, new terrain, large chart opened or closed */
  show(input: WorldInput): void {
    const last = this.input;
    this.input = input;
    if (input.data !== last?.data || input.points !== last?.points || input.now !== last?.now) {
      this.moments = momentsOf(input);
      this.widest = widestOf(this.moments);
      this.aim();
    }
    if (input.terrain !== last?.terrain) this.wake(200);
    if (input.economy !== last?.economy) {
      this.applyQuality();
      this.drawnText = '';
      this.wake(100);
    }
  }

  // iOS takes the graphics memory away from the page in the background
  private readonly lost = (e: Event): void => {
    e.preventDefault();
    this.renderer = null;
  };

  private readonly boot = (): void => {
    try {
      this.renderer = new WorldRenderer(this.canvas);
      this.current = null;
      this.morphFrom = null;
      this.drawnText = '';
      this.applyQuality();
      this.applyLayout();
      this.wake();
    } catch (err) {
      console.warn('Landschaft ohne WebGL:', err);
      this.renderer = null;
      this.events.onFail();
    }
  };

  private readonly takeFont = (): void => {
    this.fontReady = true;
    // Up to here, measurements were taken with the fallback font
    this.widest = widestOf(this.moments);
    this.wake(200);
  };

  /** The strip keeps moving, or the page header has a different height */
  private readonly follow = (): void => {
    const { position, horizon, height } = this.stage.state;
    const last = this.seen;
    this.seen = { position, horizon, height };
    if (position !== last.position) this.aim();
    if (horizon !== last.horizon || height !== last.height) {
      this.applyLayout();
      this.wake(100);
    }
  };

  /** New target: state, time and number at the position of the strip, also between two hours */
  private aim(): void {
    const { input, moments } = this;
    if (!input) return;
    const { position } = this.seen;
    const place: WorldPlace = input.data?.location ?? DEFAULT_PLACE;
    const target = momentAt(moments, position) ?? idleMoment(input.now, place);
    const now = input.now.getTime();
    const i = Math.floor(position);
    const from = i <= 0 ? now : (input.points[i]?.time.getTime() ?? now);
    const to = input.points[i + 1]?.time.getTime() ?? from;
    const time = new Date(from + (to - from) * (position - i));
    this.scene = { target, time, place, text: textAt(moments, position, target) };
    this.stage.update({ weather: { moment: target, time, place } });
    this.wake(200);
  }

  private applyLayout(): void {
    const { horizon, height } = this.seen;
    if (!this.renderer || !(height > 0 && horizon > 0)) return;
    this.width = this.canvas.parentElement?.clientWidth ?? window.innerWidth;
    this.renderer.resize({ width: this.width, height: height + DISSOLVE, horizon, split: DISSOLVE + 40 });
    this.drawnText = '';
  }

  private applyQuality(): void {
    this.renderer?.setQuality(QUALITIES[Math.max(this.quality, this.input?.economy ? 1 : 0)]);
  }

  private wake(ms = 0): void {
    this.busyUntil = Math.max(this.busyUntil, performance.now() + ms);
    if (!this.raf && this.visible && this.renderer) this.raf = requestAnimationFrame(this.frame);
  }

  private stayBusy(until: number): void {
    this.busyUntil = Math.max(this.busyUntil, until);
  }

  private placeOrb(x: number, y: number, clear: boolean): void {
    const { orb: now, horizon } = this.stage.state;
    if (!clear || y <= 0.08) {
      this.stage.update({ orb: null });
      return;
    }
    const px = { x: this.width / 2 + x * horizon, y: horizon * (1 - y) };
    if (!now || Math.hypot(now.x - px.x, now.y - px.y) > 2) this.stage.update({ orb: px });
  }

  private measureSpeed(dt: number, busy: boolean): void {
    // Calm frames are throttled, there only a clear lag counts
    this.slowSum += busy ? dt : dt * (SLOW_FRAME_MS / (IDLE_FRAME_MS + 16));
    this.slowCount += 1;
    if (this.slowCount < 24) return;
    if (this.slowSum / this.slowCount > SLOW_FRAME_MS && this.quality < QUALITIES.length - 1) {
      this.quality += 1;
      this.applyQuality();
    }
    this.slowSum = 0;
    this.slowCount = 0;
  }

  private readonly frame = (now: number): void => {
    this.raf = 0;
    const { renderer, input, scene, calm } = this;
    const { horizon, height } = this.seen;
    if (!renderer || !input || !scene || !(height > 0 && horizon > 0) || !this.visible) return;
    const { terrain, economy } = input;
    const { target, text, place } = scene;
    const busy = now < this.busyUntil;
    const dt = now - this.lastFrame;
    if (!calm) this.raf = requestAnimationFrame(this.frame);
    if (!calm && !busy && dt < (economy ? ECONOMY_FRAME_MS : IDLE_FRAME_MS) - 4) return;
    this.lastFrame = now;
    if (dt < 250 && !calm && !economy) this.measureSpeed(dt, busy);
    if (!this.born) this.born = now;

    // Glide toward the target: new data, new hour, new place
    const follow = calm || !this.shown ? 1 : 1 - Math.exp(-Math.min(dt, 100) / 130);
    const m = this.shown ? mixMoments(this.shown, target, follow) : target;
    this.shown = m;
    if (momentDistance(m, target) > 0.004) this.stayBusy(now + 120);

    if (terrain !== this.current) {
      if (this.morphFrom !== null) renderer.commitTerrain();
      renderer.setNextTerrain(terrain);
      this.morphFrom = now;
      if (this.current === null || calm) {
        renderer.commitTerrain();
        this.morphFrom = null;
      }
      this.current = terrain;
    }
    let morph = 0;
    if (this.morphFrom !== null) {
      morph = (now - this.morphFrom) / MORPH_MS;
      if (morph >= 1) {
        renderer.commitTerrain();
        this.morphFrom = null;
        morph = 0;
      } else {
        this.stayBusy(now + 60);
      }
    }

    const halfW = this.width / 2 / horizon;
    const limit = Math.max(0.28, Math.min(0.94, 1 - this.stage.state.headroom / horizon));
    const squash = ridgeScale(limit);
    const goal = placeDigits(Math.max(digitWidth(text), this.widest), terrain, {
      width: halfW * 2,
      limit,
      ridgeHalf: ridgeHalfWidth(halfW),
      ridgeScale: squash,
    });
    const glide = this.shownPlace && !calm ? 1 - Math.exp(-Math.min(dt, 100) / 260) : 1;
    const before = this.shownPlace;
    const digitPlace = before
      ? {
          size: before.size + (goal.size - before.size) * glide,
          base: before.base + (goal.base - before.base) * glide,
        }
      : goal;
    this.shownPlace = digitPlace;
    this.shownSquash += (squash - this.shownSquash) * glide;
    this.shownRock += (terrain.rock - this.shownRock) * glide;
    const lines = snowLineHeights(terrain, m.snowLine);
    this.shownLines = this.shownLines.map((v, i) => v + (lines[i] - v) * glide);

    const wanted = input.data && this.fontReady ? 1 : 0;
    this.shownDigits = calm
      ? wanted
      : this.shownDigits + (wanted - this.shownDigits) * (1 - Math.exp(-Math.min(dt, 100) / 320));
    if (Math.abs(wanted - this.shownDigits) > 0.01) this.stayBusy(now + 60);
    const pixels = Math.min(720, Math.round(goal.size * horizon * renderer.pixelRatio));
    if (this.fontReady && (text !== this.drawnText || Math.abs(pixels - this.drawnSize) > this.drawnSize * 0.2)) {
      drawDigits(this.digitCanvas, text, pixels);
      renderer.setDigits(this.digitCanvas);
      this.drawnText = text;
      this.drawnSize = pixels;
    }

    const flash = this.lightning.at(now, m.storm > 0.55 && !calm, halfW);
    if (flash > 0) this.stayBusy(now + 100);

    const intro = calm ? 1 : ease((now - this.born) / INTRO_MS);
    if (intro < 1) this.stayBusy(now + 60);

    const palette = paletteOf(m);
    publish(this.stage, palette);
    const day = smoothstep(-6, 5, m.sunElevation);
    const night = 1 - smoothstep(-11, -3, m.sunElevation);
    const top = limit - 0.05;
    const sun = { x: (m.sunX * 2 - 1) * halfW, y: m.sunY * top };
    const age = moonAge(scene.time);
    const full = 0.5 - 0.5 * Math.cos(age * 2 * Math.PI);
    const moon = {
      x: (m.moonX * 2 - 1) * halfW,
      y: m.moonY * top,
      phase: age,
      light: night * smoothstep(0.02, 0.12, full) * smoothstep(-0.05, 0.1, m.moonY) * (1 - 0.8 * smoothstep(0.55, 1, m.cloud)),
    };
    if (day > 0.5) this.placeOrb(sun.x, sun.y, m.cloud < 0.92 && m.rain < 0.3 && m.snow < 0.3);
    else this.placeOrb(moon.x, moon.y, moon.light > 0.25);

    renderer.render({
      time: calm ? STILL_TIME : 40 + now / 1000,
      palette,
      sun,
      moon,
      day,
      stars: night * (1 - smoothstep(0.25, 0.95, m.cloud)),
      cloud: m.cloud,
      rain: m.rain,
      snow: m.snow,
      fog: m.fog,
      storm: m.storm,
      rainbow: m.rainbow * day,
      wind: m.wind,
      snowCover: m.snowCover,
      rock: this.shownRock,
      snowLines: this.shownLines.map((line) => line * this.shownSquash),
      warmNight: m.warmNight * night,
      flash,
      flashX: this.lightning.x,
      trees: treesAt(place.latitude),
      seed: Math.abs(placeSeed(place.latitude, place.longitude)) % 97,
      grow: intro * this.shownSquash,
      digits: {
        ...digitRect(text, digitPlace),
        alpha: this.shownDigits,
        rise: (1 - ease((now - this.born - 350) / 1300)) * (calm ? 0 : 0.35),
      },
      terrainMix: morph,
      calm: 1,
    });
    if (!this.drawn) {
      this.drawn = true;
      this.events.onDrawn();
    }
  };
}
