/**
 * Helpers de rasterização pixel-art e geometria isométrica 2:1.
 *
 * Tudo é desenhado em canvas 2D offscreen usando um rasterizador por scanline
 * (sem anti-aliasing) para manter os pixels nítidos. Depois o canvas vira uma
 * textura Pixi com `scaleMode: 'nearest'`.
 */
import { CanvasSource, Texture } from 'pixi.js';
import { HALF_H, HALF_W } from './layout';

export function createCanvas(
  width: number,
  height: number,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width));
  canvas.height = Math.max(1, Math.ceil(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D indisponível');
  ctx.imageSmoothingEnabled = false;
  return { canvas, ctx };
}

export function textureFromCanvas(canvas: HTMLCanvasElement): Texture {
  const source = new CanvasSource({
    resource: canvas,
    resolution: 1,
    scaleMode: 'nearest',
    autoGenerateMipmaps: false,
  });
  return new Texture({ source });
}

/* ------------------------------------------------------------------ */
/* Cores                                                               */
/* ------------------------------------------------------------------ */

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export function hexToRgb(hex: string): [number, number, number] {
  let clean = hex.trim().replace('#', '');
  if (clean.length === 3) clean = clean.split('').map((ch) => ch + ch).join('');
  const value = Number.parseInt(clean, 16);
  if (!Number.isFinite(value) || clean.length !== 6) return [0, 0, 0];
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** Clareia (amt > 0) ou escurece (amt < 0) uma cor hex. */
export function shade(hex: string, amt: number): string {
  const [r, g, b] = hexToRgb(hex);
  const target = amt >= 0 ? 255 : 0;
  const t = Math.min(1, Math.abs(amt));
  return rgbToHex(r + (target - r) * t, g + (target - g) * t, b + (target - b) * t);
}

export function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  const k = Math.max(0, Math.min(1, t));
  return rgbToHex(ar + (br - ar) * k, ag + (bg - ag) * k, ab + (bb - ab) * k);
}

export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha))})`;
}

export function hsl(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const lig = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lig - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

/* ------------------------------------------------------------------ */
/* RNG determinístico                                                  */
/* ------------------------------------------------------------------ */

export function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededRandom(seed: string): () => number {
  return mulberry32(hashString(seed));
}

/* ------------------------------------------------------------------ */
/* Rasterizador sem anti-aliasing                                      */
/* ------------------------------------------------------------------ */

export type Pt = readonly [number, number];

/** Caneta de pixels em coordenadas de canvas (pixels inteiros, sem AA). */
export class PixelPen {
  readonly ctx: CanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;

  constructor(ctx: CanvasRenderingContext2D, width: number, height: number) {
    this.ctx = ctx;
    this.width = width;
    this.height = height;
  }

  rect(x: number, y: number, w: number, h: number, color: string): void {
    const rx = Math.round(x);
    const ry = Math.round(y);
    const rw = Math.round(w);
    const rh = Math.round(h);
    if (rw <= 0 || rh <= 0) return;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(rx, ry, rw, rh);
  }

  px(x: number, y: number, color: string): void {
    this.rect(x, y, 1, 1, color);
  }

  hline(x0: number, x1: number, y: number, color: string): void {
    const a = Math.round(Math.min(x0, x1));
    const b = Math.round(Math.max(x0, x1));
    this.rect(a, y, b - a + 1, 1, color);
  }

  vline(x: number, y0: number, y1: number, color: string): void {
    const a = Math.round(Math.min(y0, y1));
    const b = Math.round(Math.max(y0, y1));
    this.rect(x, a, 1, b - a + 1, color);
  }

  /** Preenche um polígono por scanline (somente pixels cujo centro está dentro). */
  poly(points: ReadonlyArray<Pt>, color: string): void {
    const n = points.length;
    if (n < 3) return;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of points) {
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
    const yStart = Math.max(0, Math.floor(minY));
    const yEnd = Math.min(this.height, Math.ceil(maxY));
    if (yStart >= yEnd) return;
    const ctx = this.ctx;
    ctx.fillStyle = color;
    const xs: number[] = [];
    for (let y = yStart; y < yEnd; y += 1) {
      const yc = y + 0.5;
      xs.length = 0;
      for (let i = 0; i < n; i += 1) {
        const a = points[i];
        const b = points[(i + 1) % n];
        const ay = a[1];
        const by = b[1];
        if ((ay <= yc && by > yc) || (by <= yc && ay > yc)) {
          xs.push(a[0] + ((yc - ay) * (b[0] - a[0])) / (by - ay));
        }
      }
      if (xs.length < 2) continue;
      xs.sort((m, k) => m - k);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const xa = Math.max(0, Math.ceil(xs[i] - 0.5));
        const xb = Math.min(this.width, Math.ceil(xs[i + 1] - 0.5));
        if (xb > xa) ctx.fillRect(xa, y, xb - xa, 1);
      }
    }
  }

  /** Linha de pixels (Bresenham) com espessura opcional. */
  line(x0: number, y0: number, x1: number, y1: number, color: string, thickness = 1): void {
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const dy = Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx - dy;
    const t = Math.max(1, Math.round(thickness));
    const off = Math.floor((t - 1) / 2);
    let guard = dx + dy + 2;
    while (guard > 0) {
      guard -= 1;
      this.rect(ix0 - off, iy0 - off, t, t, color);
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        ix0 += sx;
      }
      if (e2 < dx) {
        err += dx;
        iy0 += sy;
      }
    }
  }

  stroke(points: ReadonlyArray<Pt>, color: string, closed = false, thickness = 1): void {
    for (let i = 0; i + 1 < points.length; i += 1) {
      this.line(points[i][0], points[i][1], points[i + 1][0], points[i + 1][1], color, thickness);
    }
    if (closed && points.length > 2) {
      const a = points[points.length - 1];
      const b = points[0];
      this.line(a[0], a[1], b[0], b[1], color, thickness);
    }
  }

  /** Elipse preenchida por scanline (pixelada). */
  ellipse(cx: number, cy: number, rx: number, ry: number, color: string): void {
    if (rx <= 0 || ry <= 0) return;
    const yStart = Math.max(0, Math.ceil(cy - ry - 0.5));
    const yEnd = Math.min(this.height, Math.floor(cy + ry + 0.5));
    const ctx = this.ctx;
    ctx.fillStyle = color;
    for (let y = yStart; y <= yEnd; y += 1) {
      const dy = (y + 0.5 - cy) / ry;
      const inner = 1 - dy * dy;
      if (inner < 0) continue;
      const half = Math.sqrt(inner) * rx;
      const xa = Math.max(0, Math.ceil(cx - half - 0.5));
      const xb = Math.min(this.width, Math.floor(cx + half - 0.5) + 1);
      if (xb > xa) ctx.fillRect(xa, y, xb - xa, 1);
    }
  }

  clear(): void {
    this.ctx.clearRect(0, 0, this.width, this.height);
  }
}

/* ------------------------------------------------------------------ */
/* Caneta em coordenadas de grade (isométrico 2:1)                     */
/* ------------------------------------------------------------------ */

export interface BoxColors {
  top: string;
  left: string;
  right: string;
}

export interface BoxOptions {
  outline?: string | null;
  /** Faixa de brilho no topo (1px) para dar acabamento. */
  highlight?: string | null;
}

/**
 * Caneta que converte coordenadas de grade (gx, gy, z) em pixels do canvas.
 * `(ox, oy)` é onde a origem local (0,0,zBase) cai no canvas.
 */
export class GridPen {
  readonly pen: PixelPen;
  readonly ox: number;
  readonly oy: number;
  readonly zBase: number;

  constructor(pen: PixelPen, ox: number, oy: number, zBase = 0) {
    this.pen = pen;
    this.ox = ox;
    this.oy = oy;
    this.zBase = zBase;
  }

  /** Ponto da grade (gx, gy, z) → pixel do canvas. */
  xy(gx: number, gy: number, z = 0): [number, number] {
    return [
      this.ox + (gx - gy) * HALF_W,
      this.oy + (gx + gy) * HALF_H - (z - this.zBase),
    ];
  }

  /** Vértices projetados de um retângulo no plano horizontal na altura z. */
  quad(gx: number, gy: number, w: number, d: number, z: number): [number, number][] {
    return [
      this.xy(gx, gy, z),
      this.xy(gx + w, gy, z),
      this.xy(gx + w, gy + d, z),
      this.xy(gx, gy + d, z),
    ];
  }

  diamond(gx: number, gy: number, w: number, d: number, z: number, color: string): void {
    this.pen.poly(this.quad(gx, gy, w, d, z), color);
  }

  /** Face vertical voltada para +gy (aparece à esquerda / baixo). */
  faceGy(gx: number, gy: number, w: number, z0: number, z1: number, color: string): void {
    this.pen.poly(
      [this.xy(gx, gy, z1), this.xy(gx + w, gy, z1), this.xy(gx + w, gy, z0), this.xy(gx, gy, z0)],
      color,
    );
  }

  /** Face vertical voltada para +gx (aparece à direita / baixo). */
  faceGx(gx: number, gy: number, d: number, z0: number, z1: number, color: string): void {
    this.pen.poly(
      [this.xy(gx, gy, z1), this.xy(gx, gy + d, z1), this.xy(gx, gy + d, z0), this.xy(gx, gy, z0)],
      color,
    );
  }

  /** Caixa isométrica com faces +gx (direita), +gy (esquerda) e topo. */
  box(
    gx: number,
    gy: number,
    w: number,
    d: number,
    z0: number,
    z1: number,
    colors: BoxColors,
    options: BoxOptions = {},
  ): void {
    const { pen } = this;
    if (z1 > z0) {
      this.faceGy(gx, gy + d, w, z0, z1, colors.left);
      this.faceGx(gx + w, gy, d, z0, z1, colors.right);
    }
    this.diamond(gx, gy, w, d, z1, colors.top);
    const outline = options.outline === undefined ? 'rgba(15,23,42,0.42)' : options.outline;
    if (outline) {
      const a = this.xy(gx, gy + d, z1);
      const b = this.xy(gx + w, gy + d, z1);
      const c = this.xy(gx + w, gy, z1);
      const dTop = this.xy(gx, gy, z1);
      pen.line(a[0], a[1], b[0], b[1], outline);
      pen.line(b[0], b[1], c[0], c[1], outline);
      pen.line(c[0], c[1], dTop[0], dTop[1], outline);
      pen.line(dTop[0], dTop[1], a[0], a[1], outline);
      if (z1 > z0) {
        const b0 = this.xy(gx + w, gy + d, z0);
        pen.line(b[0], b[1], b0[0], b0[1], outline);
        pen.line(a[0], a[1], a[0], this.xy(gx, gy + d, z0)[1], outline);
        pen.line(c[0], c[1], c[0], this.xy(gx + w, gy, z0)[1], outline);
      }
    }
    if (options.highlight) {
      const a = this.xy(gx, gy, z1);
      const b = this.xy(gx, gy + d, z1);
      pen.line(a[0], a[1], b[0], b[1], options.highlight);
    }
  }

  /** Sombra elíptica suave no chão (em coordenadas de grade). */
  groundShadow(cx: number, cy: number, rx: number, ry: number, color = 'rgba(10,15,30,0.28)'): void {
    const [x, y] = this.xy(cx, cy, 0);
    this.pen.ellipse(x, y, rx * HALF_W, ry * HALF_H, color);
  }
}

/* ------------------------------------------------------------------ */
/* Sprites construídos                                                 */
/* ------------------------------------------------------------------ */

export interface BuiltSprite {
  canvas: HTMLCanvasElement;
  texture: Texture;
  /** Em pixels do canvas: ponto que corresponde à origem local da grade. */
  anchorX: number;
  anchorY: number;
}

export interface IsoSpace {
  gx0: number;
  gy0: number;
  gx1: number;
  gy1: number;
  /** Altura mínima e máxima desenhada (em px lógicos). */
  zMin?: number;
  zMax?: number;
  /** Altura que corresponde ao ponto de ancoragem (default 0). */
  zBase?: number;
  pad?: number;
}

/** Constrói um sprite isométrico com limites calculados automaticamente. */
export function buildIsoSprite(space: IsoSpace, draw: (g: GridPen) => void): BuiltSprite {
  const zBase = space.zBase ?? 0;
  const zMin = space.zMin ?? zBase;
  const zMax = space.zMax ?? zBase;
  const pad = space.pad ?? 2;
  const xMin = (space.gx0 - space.gy1) * HALF_W;
  const xMax = (space.gx1 - space.gy0) * HALF_W;
  const yMin = (space.gx0 + space.gy0) * HALF_H - (zMax - zBase);
  const yMax = (space.gx1 + space.gy1) * HALF_H - (zMin - zBase);
  const width = Math.ceil(xMax - xMin + pad * 2);
  const height = Math.ceil(yMax - yMin + pad * 2);
  const { canvas, ctx } = createCanvas(width, height);
  const ox = pad - xMin;
  const oy = pad - yMin;
  const pen = new PixelPen(ctx, width, height);
  const g = new GridPen(pen, ox, oy, zBase);
  draw(g);
  return { canvas, texture: textureFromCanvas(canvas), anchorX: ox, anchorY: oy };
}

/** Constrói um sprite em pixels diretos, com âncora explícita. */
export function buildPixelSprite(
  width: number,
  height: number,
  anchorX: number,
  anchorY: number,
  draw: (pen: PixelPen) => void,
): BuiltSprite {
  const { canvas, ctx } = createCanvas(width, height);
  const pen = new PixelPen(ctx, width, height);
  draw(pen);
  return { canvas, texture: textureFromCanvas(canvas), anchorX, anchorY };
}
