import { Lightning } from '$lib/weather/world/lightning';
import { smoothstep } from '$lib/weather/world/palette';
import { ShowRenderer, type ShowFrame } from '$lib/weather/world/showRenderer';
import {
  mixShowTones,
  showFor,
  showLight,
  showPalette,
  SHOWS,
  showTones,
  type ShowId,
} from '$lib/weather/world/shows';
import type { StageWeather, WorldStage } from '$lib/weather/world/stage';
import { mixMoments, moonAge, type WorldMoment } from '$lib/weather/world/state';
import { placeSeed } from '$lib/weather/world/terrain';

// Frame loop of the nature shows. It draws continuously and therefore lives outside React.

const IDLE_FRAME_MS = 32;
const ECONOMY_FRAME_MS = 80;
/** The full frame rate keeps running this long after scrolling */
const SCROLL_BUSY_MS = 220;
const SLOW_FRAME_MS = 27;
const QUALITIES = [1, 0.8, 0.62, 0.48];
const FADE_MS = 900;
/** A still picture (reduced motion) shows this point of the camera move */
const STILL = { time: 60, scroll: 0.42, travel: 2.6 };

/**
 * Draws the show for the stage's weather on a canvas until `destroy` releases everything.
 * After that the canvas is used up too: it does not get its graphics context back.
 */
export class ShowPainter {
  private readonly calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly page: HTMLElement;
  private renderer: ShowRenderer | null = null;
  private economy = false;
  /** Last seen state of the stage and the show for it */
  private weather: StageWeather | null = null;
  private height = 0;
  private show: ShowId | null = null;

  private ready = false;
  private raf = 0;
  private lastFrame = 0;
  private scrolledAt = -Infinity;
  private quality = 0;
  private slowSum = 0;
  private slowCount = 0;

  private shown: WorldMoment | null = null;
  private current: ShowId | null = null;
  private previous: ShowId | null = null;
  private fadeFrom = 0;
  private scroll = 0;
  private travel = 0;
  private readonly lightning = new Lightning();

  private readonly sizeObserver: ResizeObserver;
  private readonly unsubscribe: () => void;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly stage: WorldStage,
    /** The first frame is up, or the graphics memory is gone */
    private readonly onReady: (ready: boolean) => void,
  ) {
    this.page = canvas.closest<HTMLElement>('[data-weather-page]') ?? document.body;
    this.unsubscribe = stage.subscribe(this.follow);
    this.follow();
    this.boot();

    canvas.addEventListener('webglcontextlost', this.lost);
    canvas.addEventListener('webglcontextrestored', this.boot);
    window.addEventListener('scroll', this.onScroll, { passive: true });
    document.addEventListener('visibilitychange', this.onVisibility);
    this.sizeObserver = new ResizeObserver(() => {
      this.resize();
      this.wake();
    });
    this.sizeObserver.observe(canvas);
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.unsubscribe();
    this.sizeObserver.disconnect();
    this.canvas.removeEventListener('webglcontextlost', this.lost);
    this.canvas.removeEventListener('webglcontextrestored', this.boot);
    window.removeEventListener('scroll', this.onScroll);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.renderer?.dispose();
    this.renderer = null;
  }

  /** A large chart is open: draw less often and more coarsely */
  setEconomy(economy: boolean): void {
    this.economy = economy;
    this.applyQuality();
  }

  private readonly lost = (e: Event): void => {
    e.preventDefault();
    this.renderer = null;
    this.setReady(false);
  };

  // Also after a lost context: iOS takes the graphics memory away from the page in the background
  private readonly boot = (): void => {
    try {
      this.renderer = new ShowRenderer(this.canvas);
      this.applyQuality();
      this.resize();
      this.wake();
    } catch (err) {
      // Without WebGL the gradient in the tones of the scene stays
      console.warn('Naturschauspiel ohne WebGL:', err);
      this.renderer = null;
      this.stage.update({ showFailed: true });
    }
  };

  private readonly onScroll = (): void => {
    this.scrolledAt = performance.now();
    this.wake();
  };

  private readonly onVisibility = (): void => {
    if (!document.hidden) this.wake();
  };

  private readonly follow = (): void => {
    const { weather, height, showFailed } = this.stage.state;
    const changed = weather !== this.weather || height !== this.height;
    if (weather !== this.weather) this.show = weather && showFor(weather.moment, weather.place, weather.time);
    this.weather = weather;
    this.height = height;
    // Without a painter, at least the cards get the tones of the scene
    if (showFailed && this.show && weather) {
      this.stage.colors.setShow(showTones(this.show, weather.moment.sunElevation));
    }
    if (changed) this.wake();
  };

  private setReady(ready: boolean): void {
    if (ready === this.ready) return;
    this.ready = ready;
    this.onReady(ready);
  }

  private wake(): void {
    if (!this.raf && this.renderer) this.raf = requestAnimationFrame(this.frame);
  }

  private resize(): void {
    const { canvas } = this;
    this.renderer?.resize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
  }

  private measureSpeed(dt: number, busy: boolean): void {
    this.slowSum += busy ? dt : dt * (SLOW_FRAME_MS / (IDLE_FRAME_MS + 16));
    this.slowCount += 1;
    if (this.slowCount < 20) return;
    if (this.slowSum / this.slowCount > SLOW_FRAME_MS && this.quality < QUALITIES.length - 1) {
      this.quality += 1;
      this.applyQuality();
    }
    this.slowSum = 0;
    this.slowCount = 0;
  }

  private applyQuality(): void {
    this.renderer?.setQuality(QUALITIES[Math.min(QUALITIES.length - 1, this.quality + (this.economy ? 1 : 0))]);
  }

  /** Open outlooks in screen heights from the top, at most two are visible at once */
  private openings(height: number): [number, number, number, number] {
    const found: number[] = [];
    for (const node of this.stage.outlooks) {
      const box = node.getBoundingClientRect();
      if (box.bottom < 0 || box.top > height || found.length === 4) continue;
      // The last one reaches past the edge of the page, nothing should be dimmed there anymore
      const bottom = node.dataset.finale === undefined ? box.bottom : box.bottom + height;
      found.push(box.top / height, bottom / height);
    }
    while (found.length < 4) found.push(0);
    return found as [number, number, number, number];
  }

  private readonly frame = (now: number): void => {
    this.raf = 0;
    const { renderer, page, weather, show, stage, calm, economy } = this;
    if (!renderer || !weather || !show || document.hidden) return;

    const height = window.innerHeight;
    const top = -page.getBoundingClientRect().top;
    const lake = this.height || height;
    // There is only something to see once the lake frees the bottom edge of the screen
    const visible = top + height > lake - 60;
    const busy = now - this.scrolledAt < SCROLL_BUSY_MS;
    const dt = now - this.lastFrame;

    // Colors apply even while nothing is being drawn yet
    const target = weather.moment;
    const follow = calm || !this.shown || !visible ? 1 : 1 - Math.exp(-Math.min(dt, 100) / 160);
    const shown = this.shown ? mixMoments(this.shown, target, follow) : target;
    this.shown = shown;
    if (show !== this.current) {
      this.previous = visible && !calm ? this.current : null;
      this.current = show;
      this.fadeFrom = now;
    }
    // The crossfade waits until the new shader is compiled
    if (this.previous && !renderer.prepare(SHOWS[show].shader)) this.fadeFrom = now;
    const fade = this.previous ? Math.min(1, (now - this.fadeFrom) / FADE_MS) : 1;
    if (fade >= 1) this.previous = null;
    const { previous } = this;
    const tones = showTones(show, shown.sunElevation);
    stage.colors.setShow(previous ? mixShowTones(showTones(previous, shown.sunElevation), tones, fade) : tones);
    stage.colors.setBelow(smoothstep(lake - height * 0.75, lake - height * 0.25, top));

    if (!visible) {
      // Compile already, so nothing stutters when scrolling down
      renderer.prepare(SHOWS[show].shader);
      return;
    }
    if (!calm) this.raf = requestAnimationFrame(this.frame);
    if (!calm && !busy && fade >= 1 && dt < (economy ? ECONOMY_FRAME_MS : IDLE_FRAME_MS) - 4) return;
    this.lastFrame = now;
    if (dt < 250 && !calm && !economy) this.measureSpeed(dt, busy);

    const start = Math.max(0, lake - height * 0.7);
    const end = Math.max(start + 1, page.offsetHeight - height);
    const wantScroll = Math.max(0, Math.min(1, (top - start) / (end - start)));
    const wantTravel = Math.max(0, top - start) / height;
    // When a card expands, the page gets longer: the camera then glides instead of jumping
    const glide = dt > 400 ? 1 : 1 - Math.exp(-dt / 90);
    this.scroll += (wantScroll - this.scroll) * glide;
    this.travel += (wantTravel - this.travel) * glide;

    const frames: ShowFrame[] = [];
    if (previous) frames.push(frameOf(previous, shown, 1));
    frames.push(frameOf(show, shown, fade * fade * (3 - 2 * fade)));
    const flash = this.lightning.at(now, show === 'supercell' && !calm);
    const drawn = renderer.render(frames, {
      time: calm ? STILL.time : 40 + (now / 1000) % 3600,
      scroll: calm ? STILL.scroll : this.scroll,
      travel: calm ? STILL.travel : this.travel,
      moonPhase: moonAge(weather.time),
      wind: shown.wind,
      temperature: shown.temperature,
      seed: Math.abs(placeSeed(weather.place.latitude, weather.place.longitude)) % 97,
      flash,
      flashX: this.lightning.x,
      calm: calm ? 0 : 1,
      open: this.openings(height),
    });
    if (drawn) this.setReady(true);
    // The shader is still compiling: check again right away
    if (!drawn && calm) this.wake();
  };
}

function frameOf(id: ShowId, m: WorldMoment, alpha: number): ShowFrame {
  return {
    shader: SHOWS[id].shader,
    palette: showPalette(id, m),
    tones: showTones(id, m.sunElevation),
    alpha,
    ...showLight(m.sunElevation),
    amount: Math.max(m.rain, m.snow),
    gold: id === 'goldForest' ? 1 : 0,
    season: id === 'lavender' ? 1 : 0,
  };
}
