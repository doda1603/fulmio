import type { Rgb, WorldPalette } from './palette';
import { CLOUD_FRAGMENT, SCENE_FRAGMENT, VERTEX } from './shaders';
import { RIDGE_COLUMNS, RIDGE_LAYERS, seededRandom, type Terrain } from './terrain';

/** Everything one frame needs; coordinates as in the shader (sky height = 1) */
export interface WorldFrame {
  /** Seconds since start, stands still with reduced motion */
  time: number;
  palette: WorldPalette;
  sun: { x: number; y: number };
  moon: { x: number; y: number; phase: number; light: number };
  /** 0–1: 1 = bright day */
  day: number;
  stars: number;
  cloud: number;
  rain: number;
  snow: number;
  fog: number;
  storm: number;
  rainbow: number;
  /** -1 to 1, sign = direction in the image */
  wind: number;
  snowCover: number;
  /** 0 wooded hilltops, 1 rock */
  rock: number;
  /** Image height of the snow line per layer */
  snowLines: readonly number[];
  warmNight: number;
  flash: number;
  flashX: number;
  /** 0 conifer, 1 broadleaf tree, 2 palm */
  trees: number;
  seed: number;
  /** 0–1: mountains grow when they first appear */
  grow: number;
  digits: { x0: number; y0: number; x1: number; y1: number; alpha: number; rise: number };
  /** 0–1: transition to the next terrain */
  terrainMix: number;
  calm: number;
}

export interface WorldLayout {
  /** CSS pixels */
  width: number;
  height: number;
  /** Distance of the waterline from the top edge in CSS pixels */
  horizon: number;
  /** Height of the strip at the bottom in which the image dissolves */
  split: number;
}

const MAX_PIXEL_RATIO = 2;
/** On large screens the frame rate matters more than the last pixel */
const MAX_PIXELS = 2_400_000;
/** Clouds do not need full resolution, that saves the most expensive part */
const CLOUD_SCALE = 0.5;
const CLOUD_TOP = 1.16;

/** Narrow screens show more of the panorama, otherwise you would only see one slope */
export const ridgeHalfWidth = (halfWidth: number): number => Math.max(0.72, Math.min(2.2, halfWidth * 1.12));

type Uniforms = Record<string, WebGLUniformLocation | null>;

function compile(gl: WebGL2RenderingContext, fragment: string): { program: WebGLProgram; uniforms: Uniforms } {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('Shader nicht angelegt');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) ?? 'Shader fehlerhaft');
    }
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.bindAttribLocation(program, 0, 'aPos');
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) ?? 'Programm fehlerhaft');
  }
  const uniforms: Uniforms = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < count; i++) {
    const name = gl.getActiveUniform(program, i)?.name;
    if (name) uniforms[name] = gl.getUniformLocation(program, name);
  }
  return { program, uniforms };
}

function texture(gl: WebGL2RenderingContext, filter: number, wrap: number): WebGLTexture {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  return tex;
}

/** Draws the landscape. Throws on creation if WebGL2 is missing or a shader fails. */
export class WorldRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly clouds: ReturnType<typeof compile>;
  private readonly scene: ReturnType<typeof compile>;
  private readonly noise: WebGLTexture;
  private readonly cloudTexture: WebGLTexture;
  private readonly cloudBuffer: WebGLFramebuffer;
  private readonly digits: WebGLTexture;
  private ridges: WebGLTexture;
  private ridgesNext: WebGLTexture;
  private cloudSize = { width: 0, height: 0 };
  private layout: WorldLayout = { width: 1, height: 1, horizon: 1, split: 1 };
  private ratio = 1;
  /** Less than 1 if the device cannot keep up */
  private quality = 1;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      // The bottom edge is transparent, the nature show shines through there
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
    });
    if (!gl) throw new Error('WebGL2 fehlt');
    this.gl = gl;
    this.clouds = compile(gl, CLOUD_FRAGMENT);
    this.scene = compile(gl, SCENE_FRAGMENT);

    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const random = seededRandom(7);
    this.noise = texture(gl, gl.LINEAR, gl.REPEAT);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(
      gl.TEXTURE_2D, 0, gl.R8, 256, 256, 0, gl.RED, gl.UNSIGNED_BYTE,
      Uint8Array.from({ length: 65536 }, () => random() * 256),
    );
    this.cloudTexture = texture(gl, gl.LINEAR, gl.CLAMP_TO_EDGE);
    this.cloudBuffer = gl.createFramebuffer();
    this.digits = texture(gl, gl.LINEAR_MIPMAP_LINEAR, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.generateMipmap(gl.TEXTURE_2D);
    this.ridges = texture(gl, gl.LINEAR, gl.CLAMP_TO_EDGE);
    this.ridgesNext = texture(gl, gl.LINEAR, gl.CLAMP_TO_EDGE);
    this.uploadTerrain(this.ridges, null);
    this.uploadTerrain(this.ridgesNext, null);
  }

  resize(layout: WorldLayout): void {
    this.layout = layout;
    const { gl } = this;
    this.ratio =
      Math.min(
        window.devicePixelRatio || 1,
        MAX_PIXEL_RATIO,
        Math.sqrt(MAX_PIXELS / Math.max(1, layout.width * layout.height)),
      ) * this.quality;
    this.canvas.width = Math.max(1, Math.round(layout.width * this.ratio));
    this.canvas.height = Math.max(1, Math.round(layout.height * this.ratio));
    this.cloudSize = {
      width: Math.max(1, Math.round(layout.width * CLOUD_SCALE * this.quality)),
      height: Math.max(1, Math.round(layout.horizon * CLOUD_TOP * CLOUD_SCALE * this.quality)),
    };
    gl.bindTexture(gl.TEXTURE_2D, this.cloudTexture);
    gl.texImage2D(
      gl.TEXTURE_2D, 0, gl.RGBA8, this.cloudSize.width, this.cloudSize.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null,
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.cloudBuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.cloudTexture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Lower the resolution or raise it again; after that it has to be redrawn */
  setQuality(quality: number): void {
    if (quality === this.quality) return;
    this.quality = quality;
    this.resize(this.layout);
  }

  get pixelRatio(): number {
    return this.ratio;
  }

  private uploadTerrain(target: WebGLTexture, terrain: Terrain | null): void {
    const { gl } = this;
    const packed = new Float32Array(RIDGE_COLUMNS * 4);
    if (terrain) {
      for (let c = 0; c < RIDGE_COLUMNS; c++) {
        for (let layer = 0; layer < RIDGE_LAYERS; layer++) {
          packed[c * 4 + layer] = terrain.heights[layer * RIDGE_COLUMNS + c];
        }
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, target);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, RIDGE_COLUMNS, 1, 0, gl.RGBA, gl.FLOAT, packed);
  }

  /** Get the next terrain ready; `terrainMix` fades it in */
  setNextTerrain(terrain: Terrain): void {
    this.uploadTerrain(this.ridgesNext, terrain);
  }

  /** The faded-in terrain becomes the current one */
  commitTerrain(): void {
    [this.ridges, this.ridgesNext] = [this.ridgesNext, this.ridges];
  }

  setDigits(source: HTMLCanvasElement): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.digits);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  render(frame: WorldFrame): void {
    const { gl, layout } = this;
    if (gl.isContextLost()) return;
    const halfW = layout.width / 2 / layout.horizon;

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.cloudBuffer);
    gl.viewport(0, 0, this.cloudSize.width, this.cloudSize.height);
    gl.useProgram(this.clouds.program);
    this.shared(this.clouds.uniforms, frame, halfW, this.cloudSize.width, this.cloudSize.height, this.cloudSize.height / CLOUD_TOP, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.scene.program);
    const u = this.scene.uniforms;
    const unit = layout.horizon * this.ratio;
    this.shared(u, frame, halfW, this.canvas.width, this.canvas.height, unit, this.canvas.height - unit);
    this.bind(u.uClouds, 1, this.cloudTexture);
    this.bind(u.uRidges, 2, this.ridges);
    this.bind(u.uRidgesNext, 3, this.ridgesNext);
    this.bind(u.uDigits, 4, this.digits);

    const p = frame.palette;
    const colors: [string, Rgb][] = [
      ['uSkyTop', p.skyTop], ['uSkyMid', p.skyMid], ['uSkyHorizon', p.skyHorizon],
      ['uMountainFar', p.mountainFar], ['uMountainNear', p.mountainNear], ['uShore', p.shore],
      ['uSnowColor', p.snow], ['uWater', p.water], ['uDeep', p.deep[0]],
      ['uDigitTop', p.digitTop], ['uDigitBottom', p.digitBottom],
    ];
    for (const [name, color] of colors) gl.uniform3f(u[name], color[0], color[1], color[2]);
    const d = frame.digits;
    gl.uniform4f(u.uDigitRect, d.x0, d.y0, d.x1, d.y1);
    gl.uniform1f(u.uDigitAlpha, d.alpha);
    gl.uniform1f(u.uDigitRise, d.rise);
    gl.uniform1f(u.uRidgeMix, frame.terrainMix);
    gl.uniform1f(u.uRidgeHalf, ridgeHalfWidth(halfW));
    gl.uniform1f(u.uGrow, frame.grow);
    gl.uniform1f(u.uStars, frame.stars);
    gl.uniform1f(u.uMoonPhase, frame.moon.phase);
    gl.uniform1f(u.uMoonLight, frame.moon.light);
    gl.uniform1f(u.uRainbow, frame.rainbow);
    gl.uniform1f(u.uSnowCover, frame.snowCover);
    gl.uniform4f(u.uSnowLine, frame.snowLines[0], frame.snowLines[1], frame.snowLines[2], frame.snowLines[3]);
    gl.uniform1f(u.uRock, frame.rock);
    gl.uniform1f(u.uTrees, frame.trees);
    gl.uniform1f(u.uWarmNight, frame.warmNight);
    gl.uniform1f(u.uCalm, frame.calm);
    gl.uniform1f(u.uSplitPx, layout.split * this.ratio);
    gl.uniform1f(u.uSeed, frame.seed);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private bind(location: WebGLUniformLocation | null, unit: number, tex: WebGLTexture): void {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(location, unit);
    gl.activeTexture(gl.TEXTURE0);
  }

  private shared(
    u: Uniforms, frame: WorldFrame, halfW: number, width: number, height: number, unit: number, horizon: number,
  ): void {
    const { gl } = this;
    this.bind(u.uNoise, 0, this.noise);
    gl.uniform2f(u.uRes, width, height);
    gl.uniform1f(u.uTime, frame.time);
    gl.uniform1f(u.uHorizonPx, horizon);
    gl.uniform1f(u.uUnitPx, unit);
    gl.uniform1f(u.uHalfW, halfW);
    gl.uniform2f(u.uWind, frame.wind, 0);
    gl.uniform2f(u.uSun, frame.sun.x, frame.sun.y);
    gl.uniform2f(u.uMoon, frame.moon.x, frame.moon.y);
    gl.uniform1f(u.uCloud, frame.cloud);
    gl.uniform1f(u.uStorm, frame.storm);
    gl.uniform1f(u.uRain, frame.rain);
    gl.uniform1f(u.uSnow, frame.snow);
    gl.uniform1f(u.uFog, frame.fog);
    gl.uniform1f(u.uFlash, frame.flash);
    gl.uniform1f(u.uFlashX, frame.flashX);
    gl.uniform1f(u.uDay, frame.day);
    const p = frame.palette;
    for (const [name, c] of [
      ['uSunColor', p.sun], ['uGlow', p.glow], ['uCloudLit', p.cloudLit], ['uCloudShade', p.cloudShade],
    ] as [string, Rgb][]) {
      gl.uniform3f(u[name], c[0], c[1], c[2]);
    }
  }

  dispose(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
