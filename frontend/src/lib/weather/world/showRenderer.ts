import type { Rgb, WorldPalette } from './palette';
import { seededRandom } from './terrain';
import { AURORA } from './shows/aurora';
import { CLOUD_SEA } from './shows/cloudSea';
import { SHOW_HEAD, SHOW_MAIN } from './shows/common';
import { DUNES } from './shows/dunes';
import { FIELDS } from './shows/fields';
import { FOREST } from './shows/forest';
import { HALO } from './shows/halo';
import { ICE_CAVE } from './shows/iceCave';
import { LIGHTHOUSE } from './shows/lighthouse';
import { STAR_TRAILS } from './shows/starTrails';
import { SUPERCELL } from './shows/supercell';
import { WATERFALL } from './shows/waterfall';
import type { ShaderId, ShowTones } from './shows';

const SCENES: Record<ShaderId, string> = {
  cloudSea: CLOUD_SEA,
  supercell: SUPERCELL,
  waterfall: WATERFALL,
  iceCave: ICE_CAVE,
  lighthouse: LIGHTHOUSE,
  aurora: AURORA,
  starTrails: STAR_TRAILS,
  halo: HALO,
  fields: FIELDS,
  dunes: DUNES,
  forest: FOREST,
};

/** Scenes through whose space the view marches step by step cost many times more per pixel */
const HEAVY: ReadonlySet<ShaderId> = new Set(['cloudSea', 'supercell', 'aurora', 'lighthouse', 'fields', 'dunes', 'forest']);
const PIXELS = { heavy: 420_000, light: 900_000 };
const MAX_RATIO = { heavy: 1.25, light: 2 };

const VERTEX = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

export interface ShowFrame {
  shader: ShaderId;
  palette: WorldPalette;
  tones: ShowTones;
  /** 0–1: opacity during the crossfade */
  alpha: number;
  day: number;
  dusk: number;
  sunUp: number;
  /** Amount of rain or snow, 0–1 */
  amount: number;
  /** 1 = golden sunlit forest, 0 = misty forest */
  gold: number;
  /** 0 tulips, 1 lavender */
  season: number;
}

export interface ShowView {
  /** Seconds, stands still with reduced motion */
  time: number;
  /** Way through the page 0–1 and in screen heights */
  scroll: number;
  travel: number;
  moonPhase: number;
  wind: number;
  temperature: number;
  seed: number;
  flash: number;
  flashX: number;
  calm: number;
  /** Open outlooks: top and bottom, in image heights from the top */
  open: readonly [number, number, number, number];
}

interface Program {
  program: WebGLProgram;
  shaders: WebGLShader[];
  at: Map<string, WebGLUniformLocation | null>;
  /** Compiled and ready; until then the driver works on it in parallel */
  linked: boolean;
}

/** Draws the nature shows. Throws on creation if WebGL2 is missing. */
export class ShowRenderer {
  private readonly gl: WebGL2RenderingContext;
  /** null = the device cannot do this scene */
  private readonly programs = new Map<ShaderId, Program | null>();
  private readonly parallel: { COMPLETION_STATUS_KHR: number } | null;
  private readonly noise: WebGLTexture;
  private size = { width: 1, height: 1 };
  private heavy = true;
  private quality = 1;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
    });
    if (!gl) throw new Error('WebGL2 fehlt');
    this.gl = gl;
    this.parallel = gl.getExtension('KHR_parallel_shader_compile');
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // Green is red shifted by one layer, so that one lookup yields noise in space (n3)
    const random = seededRandom(11);
    const red = Uint8Array.from({ length: 65536 }, () => random() * 256);
    const pixels = new Uint8Array(65536 * 2);
    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 256; x++) {
        pixels[(y * 256 + x) * 2] = red[y * 256 + x];
        pixels[(y * 256 + x) * 2 + 1] = red[((y - 17) & 255) * 256 + ((x - 37) & 255)];
      }
    }
    this.noise = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.noise);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 256, 256, 0, gl.RG, gl.UNSIGNED_BYTE, pixels);
  }

  /**
   * Compiles the shader of a scene when it is first needed. That takes noticeably long on a phone, so
   * the driver does it in parallel; the program is only returned once it is ready.
   */
  prepare(id: ShaderId): Program | null {
    const { gl } = this;
    let entry = this.programs.get(id);
    if (entry === undefined) {
      entry = this.compile(SHOW_HEAD + SCENES[id] + SHOW_MAIN);
      this.programs.set(id, entry);
    }
    if (!entry || entry.linked) return entry;
    if (this.parallel && !gl.getProgramParameter(entry.program, this.parallel.COMPLETION_STATUS_KHR)) return null;
    if (!gl.getProgramParameter(entry.program, gl.LINK_STATUS)) {
      const log = entry.shaders.map((s) => gl.getShaderInfoLog(s)).join('\n') || gl.getProgramInfoLog(entry.program);
      console.warn(`Naturschauspiel ${id} nicht übersetzt:`, log);
      this.programs.set(id, null);
      return null;
    }
    for (const shader of entry.shaders) gl.deleteShader(shader);
    entry.linked = true;
    return entry;
  }

  private compile(fragment: string): Program {
    const { gl } = this;
    const program = gl.createProgram();
    const shaders: WebGLShader[] = [];
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) continue;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      shaders.push(shader);
    }
    gl.bindAttribLocation(program, 0, 'aPos');
    gl.linkProgram(program);
    return { program, shaders, at: new Map(), linked: false };
  }

  resize(width: number, height: number): void {
    this.size = { width: Math.max(1, width), height: Math.max(1, height) };
    this.applySize();
  }

  /** Lower the resolution if the device cannot keep up */
  setQuality(quality: number): void {
    if (quality === this.quality) return;
    this.quality = quality;
    this.applySize();
  }

  private applySize(): void {
    const kind = this.heavy ? 'heavy' : 'light';
    const { width, height } = this.size;
    const ratio =
      Math.min(window.devicePixelRatio || 1, MAX_RATIO[kind], Math.sqrt(PIXELS[kind] / (width * height))) * this.quality;
    const w = Math.max(1, Math.round(width * ratio));
    const h = Math.max(1, Math.round(height * ratio));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  /** false as long as the topmost scene is still compiling */
  render(frames: readonly ShowFrame[], view: ShowView): boolean {
    const { gl } = this;
    if (gl.isContextLost()) return false;
    const heavy = frames.some((f) => HEAVY.has(f.shader));
    if (heavy !== this.heavy) {
      this.heavy = heavy;
      this.applySize();
    }
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindTexture(gl.TEXTURE_2D, this.noise);
    let drawn = false;
    for (const frame of frames) {
      const program = this.prepare(frame.shader);
      drawn = program !== null;
      if (program) this.draw(program, frame, view);
    }
    return drawn;
  }

  private draw({ program, at }: Program, frame: ShowFrame, view: ShowView): void {
    const { gl } = this;
    gl.useProgram(program);
    const loc = (name: string) => {
      if (!at.has(name)) at.set(name, gl.getUniformLocation(program, name));
      return at.get(name) ?? null;
    };
    const floats: Record<string, number> = {
      uTime: view.time, uScroll: view.scroll, uTravel: view.travel, uDay: frame.day, uDusk: frame.dusk,
      uSunUp: frame.sunUp, uMoonPhase: view.moonPhase, uWind: view.wind, uAmount: frame.amount, uTemp: view.temperature,
      uGold: frame.gold, uSeason: frame.season, uSeed: view.seed, uFlash: view.flash, uFlashX: view.flashX,
      uCalm: view.calm, uAlpha: frame.alpha,
    };
    for (const [name, value] of Object.entries(floats)) gl.uniform1f(loc(name), value);
    const p = frame.palette;
    const colors: Record<string, Rgb> = {
      uSkyTop: p.skyTop, uSkyMid: p.skyMid, uSkyLow: p.skyHorizon, uSunColor: p.sun, uGlow: p.glow,
      uFloor: frame.tones.floor, uTone: frame.tones.deep[1],
    };
    for (const [name, c] of Object.entries(colors)) gl.uniform3f(loc(name), c[0], c[1], c[2]);
    gl.uniform2f(loc('uRes'), this.canvas.width, this.canvas.height);
    gl.uniform4f(loc('uOpen'), ...view.open);
    gl.uniform1i(loc('uNoise'), 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
