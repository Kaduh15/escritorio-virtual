/**
 * Sprites procedurais do escritório: móveis isométricos, monitores dinâmicos,
 * painéis de vidro, personagens, balões de status e plaquinhas de nome.
 * Tudo é gerado em canvas offscreen (pixel art sem anti-aliasing) e vira
 * textura Pixi com `scaleMode: 'nearest'`.
 */
import type { BubbleKind } from '../../domain/behavior';
import type { AgentSnapshot } from '../../shared/types';
import type { PlantStyle, SofaColor } from '../../shared/officeConfig';
import { getSofaPalette, type FurnitureOptions } from './visualConfig';
import {
  DESKS,
  GLASS_PANELS,
  MEETING_SPOTS,
  deskLocalToWorld,
  project,
  type Desk,
  type Facing,
  type GlassPanelSpec,
} from './layout';
import {
  GridPen,
  PixelPen,
  buildIsoSprite,
  buildPixelSprite,
  createCanvas,
  hexToRgb,
  hsl,
  mulberry32,
  seededRandom,
  shade,
  textureFromCanvas,
  withAlpha,
  type BuiltSprite,
} from './pixel';
import { Rectangle, Texture } from 'pixi.js';

const OUT = 'rgba(15,23,42,0.42)';
const OUT_SOFT = 'rgba(15,23,42,0.28)';

type LocalMap = (lx: number, ly: number) => [number, number];

/**
 * GridPen que desenha em coordenadas locais de uma estação e projeta para o
 * mundo conforme a orientação (rotação de 0/90/180/270°). Caixas e faces são
 * emitidas já alinhadas aos eixos do mundo, então só as faces visíveis à
 * câmera isométrica aparecem, com sombreamento coerente.
 */
class MappedGridPen extends GridPen {
  private readonly map: LocalMap;
  private readonly swapAxes: boolean;

  constructor(base: GridPen, map: LocalMap, swapAxes = false) {
    super(base.pen, base.ox, base.oy, base.zBase);
    this.map = map;
    this.swapAxes = swapAxes;
  }

  override xy(lx: number, ly: number, z = 0): [number, number] {
    const [wx, wy] = this.map(lx, ly);
    return super.xy(wx, wy, z);
  }

  override box(
    gx: number,
    gy: number,
    w: number,
    d: number,
    z0: number,
    z1: number,
    colors: Parameters<GridPen['box']>[6],
    options?: Parameters<GridPen['box']>[7],
  ): void {
    const [ax, ay] = this.map(gx, gy);
    const [bx, by] = this.map(gx + w, gy + d);
    const minX = Math.min(ax, bx);
    const minY = Math.min(ay, by);
    super.box(minX, minY, Math.abs(bx - ax), Math.abs(by - ay), z0, z1, colors, options);
  }

  /** Face local voltada para +gy (girada junto com a estação). */
  override faceGy(gx: number, gy: number, w: number, z0: number, z1: number, color: string): void {
    const [ax, ay] = this.map(gx, gy);
    const [bx, by] = this.map(gx + w, gy);
    const normal = this.map(gx, gy + 1);
    if (Math.abs(ay - by) < 1e-6) {
      // Plano de gy constante no mundo: visível só se a normal aponta +gy.
      if (normal[1] - ay > 0) super.faceGy(Math.min(ax, bx), ay, Math.abs(bx - ax), z0, z1, color);
    } else if (Math.abs(ax - bx) < 1e-6) {
      // Plano de gx constante no mundo: visível só se a normal aponta +gx.
      if (normal[0] - ax > 0) super.faceGx(ax, Math.min(ay, by), Math.abs(by - ay), z0, z1, color);
    }
  }

  /** Face local voltada para +gx (girada junto com a estação). */
  override faceGx(gx: number, gy: number, d: number, z0: number, z1: number, color: string): void {
    const [ax, ay] = this.map(gx, gy);
    const [bx, by] = this.map(gx, gy + d);
    const normal = this.map(gx + 1, gy);
    if (Math.abs(ax - bx) < 1e-6) {
      if (normal[1] - ay > 0) super.faceGy(ax, Math.min(ay, by), Math.abs(by - ay), z0, z1, color);
    } else if (Math.abs(ay - by) < 1e-6) {
      if (normal[0] - ax > 0) super.faceGx(Math.min(ax, bx), ay, Math.abs(bx - ax), z0, z1, color);
    }
  }

  /** A face local +gy está voltada para a câmera depois da rotação? */
  faceGyVisible(gx: number, gy: number): boolean {
    const [ax, ay] = this.map(gx, gy);
    const [, by] = this.map(gx + 1, gy);
    const normal = this.map(gx, gy + 1);
    if (Math.abs(ay - by) < 1e-6) return normal[1] - ay > 0;
    return normal[0] - ax > 0;
  }

  override groundShadow(cx: number, cy: number, rx: number, ry: number, color = 'rgba(10,15,30,0.28)'): void {
    const [wx, wy] = this.map(cx, cy);
    super.groundShadow(wx, wy, this.swapAxes ? ry : rx, this.swapAxes ? rx : ry, color);
  }
}

/* ================================================================== */
/* MÓVEIS                                                              */
/* ================================================================== */

/* ----------------------------- Mesas ------------------------------ */

const MUG_COLORS = ['#e06c5a', '#e8b04b', '#4f9d9a', '#e8e1d2', '#7aa6e0', '#c97fb0', '#8fc27a', '#e58a4a', '#d9d3c7'];

function buildDeskSprite(desk: Desk): BuiltSprite {
  const idx = desk.index;
  const mugColor = MUG_COLORS[idx % MUG_COLORS.length];
  const map: LocalMap = (lx, ly) => deskLocalToWorld(desk.facing, lx, ly);
  const swap = desk.facing === 'left' || desk.facing === 'right';
  // Limites do sprite no espaço do mundo (após a rotação da estação).
  const corners: Array<[number, number]> = [
    map(-0.15, -0.25),
    map(2.15, -0.25),
    map(2.15, 1.9),
    map(-0.15, 1.9),
  ];
  const gx0 = Math.min(...corners.map((c) => c[0]));
  const gx1 = Math.max(...corners.map((c) => c[0]));
  const gy0 = Math.min(...corners.map((c) => c[1]));
  const gy1 = Math.max(...corners.map((c) => c[1]));
  return buildIsoSprite({ gx0, gy0, gx1, gy1, zMin: 0, zMax: 17, pad: 2 }, (gBase) => {
    const g = new MappedGridPen(gBase, map, swap);
    const { pen } = g;
    // Sombras no chão.
    g.groundShadow(1.0, 0.62, 1.18, 0.66, 'rgba(10,15,30,0.24)');
    g.groundShadow(1.0, 1.24, 0.36, 0.3, 'rgba(10,15,30,0.26)');

    const legColors = { top: '#8a5c3a', left: '#77502f', right: '#5d3d26' };
    // Pernas de trás.
    g.box(0.06, 0.08, 0.14, 0.14, 0, 11, legColors);
    g.box(1.8, 0.08, 0.14, 0.14, 0, 11, legColors);
    // Gaveteiro à direita.
    g.box(1.34, 0.16, 0.54, 0.68, 0.5, 10.6, { top: '#c08a58', left: '#b07a49', right: '#96653b' }, { outline: OUT });
    // Frentes das gavetas (face +gy, quando voltada para a câmera).
    if (g.faceGyVisible(1.39, 0.84)) {
      for (const [z0, z1] of [
        [6.0, 9.7],
        [2.2, 5.6],
      ] as Array<[number, number]>) {
        g.faceGy(1.39, 0.84, 0.44, z0, z1, '#c99563');
        const a = g.xy(1.39, 0.84, z1);
        const b = g.xy(1.83, 0.84, z1);
        pen.line(a[0], a[1], b[0], b[1], 'rgba(90,58,30,0.6)');
        const c = g.xy(1.39, 0.84, z0);
        const d = g.xy(1.83, 0.84, z0);
        pen.line(c[0], c[1], d[0], d[1], 'rgba(60,38,20,0.55)');
        const k = g.xy(1.61, 0.84, (z0 + z1) / 2 + 0.4);
        pen.rect(k[0] - 1, k[1] - 1, 3, 2, '#f1dcae');
        pen.px(k[0], k[1] + 1, '#8a6a3c');
      }
    }
    // Pernas da frente.
    g.box(0.06, 0.78, 0.14, 0.14, 0, 11, legColors);
    g.box(1.8, 0.78, 0.14, 0.14, 0, 11, legColors);
    // Tampo.
    g.box(0, 0, 2, 1, 11, 13, { top: '#dba469', left: '#b97e4c', right: '#a1693f' }, { outline: OUT, highlight: '#f3c890' });
    // Borda inferior mais escura do tampo.
    const e0 = g.xy(0, 1, 11);
    const e1 = g.xy(2, 1, 11);
    const e2 = g.xy(2, 0, 11);
    pen.line(e0[0], e0[1], e1[0], e1[1], 'rgba(80,48,24,0.55)');
    pen.line(e1[0], e1[1], e2[0], e2[1], 'rgba(60,36,18,0.55)');

    // Detalhes do tampo (z = 13).
    // Papéis.
    g.diamond(0.22, 0.42, 0.36, 0.42, 13, '#eef1f5');
    g.diamond(0.26, 0.76, 0.34, 0.38, 13, '#e2e7ee');
    for (let k = 0; k < 3; k += 1) {
      const a = g.xy(0.26, 0.5 + k * 0.09, 13);
      const b = g.xy(0.52, 0.5 + k * 0.09, 13);
      pen.line(a[0], a[1], b[0], b[1], withAlpha('#8b97a8', 0.75));
    }
    // Teclado.
    g.box(0.66, 0.7, 0.68, 0.2, 13, 13.8, { top: '#3a4354', left: '#2a3240', right: '#242b37' }, { outline: 'rgba(8,12,24,0.5)' });
    for (let row = 0; row < 2; row += 1) {
      for (let col = 0; col < 6; col += 1) {
        const k = g.xy(0.72 + col * 0.1 + (row % 2) * 0.03, 0.75 + row * 0.08, 13.8);
        pen.px(k[0] - 1, k[1], '#8492ab');
        pen.px(k[0], k[1] - 1, '#6f7d96');
      }
    }
    // Mouse.
    g.diamond(1.46, 0.78, 0.14, 0.14, 13.6, '#d9dfe8');
    const mc = g.xy(1.53, 0.85, 13.6);
    pen.px(mc[0], mc[1], '#8c98ab');

    // Caneca.
    const mugG = new MappedGridPen(gBase, map, swap);
    mugG.box(1.62, 0.28, 0.14, 0.14, 13, 14.6, { top: '#f2ead8', left: shade(mugColor, -0.15), right: shade(mugColor, -0.3) }, { outline: 'rgba(8,12,24,0.55)' });
    g.pen.poly(mugG.quad(1.65, 0.31, 0.08, 0.08, 14.6), '#3b2416');
    const hA = g.xy(1.76, 0.35, 14.2);
    pen.rect(hA[0], hA[1], 2, 1, shade(mugColor, -0.1));

    // Variação por mesa.
    const variant = idx % 3;
    if (variant === 0) {
      // Vasinho de suculenta.
      g.box(0.2, 0.16, 0.18, 0.18, 13, 14, { top: '#4a3222', left: '#c46a46', right: '#a35437' }, { outline: OUT });
      const c = g.xy(0.29, 0.25, 14);
      pen.rect(c[0] - 3, c[1] - 4, 3, 4, '#3f9b5f');
      pen.rect(c[0], c[1] - 5, 3, 5, '#56b56e');
      pen.rect(c[0] - 1, c[1] - 7, 3, 3, '#7fd48d');
      pen.px(c[0] - 4, c[1] - 3, '#2f7d4f');
      pen.px(c[0] + 3, c[1] - 4, '#2f7d4f');
    } else if (variant === 1) {
      // Livros empilhados.
      g.box(0.16, 0.2, 0.3, 0.46, 13, 14.4, { top: '#e8e1d3', left: '#4f7fb5', right: '#3c6593' }, { outline: OUT });
      g.box(0.2, 0.26, 0.26, 0.42, 14.4, 15.6, { top: '#f3ead9', left: '#d97757', right: '#b85f43' }, { outline: OUT });
      g.box(0.23, 0.3, 0.22, 0.38, 15.6, 16.6, { top: '#efe6d2', left: '#5c9c8a', right: '#477d6d' }, { outline: OUT });
    } else {
      // Bloco de notas + canetas.
      g.diamond(0.24, 0.22, 0.34, 0.34, 13, '#f6dc6b');
      const a = g.xy(0.3, 0.32, 13);
      const b = g.xy(0.5, 0.32, 13);
      pen.line(a[0], a[1], b[0], b[1], 'rgba(160,120,30,0.7)');
      const a2 = g.xy(0.3, 0.41, 13);
      const b2 = g.xy(0.46, 0.41, 13);
      pen.line(a2[0], a2[1], b2[0], b2[1], 'rgba(160,120,30,0.7)');
      const p0 = g.xy(0.62, 0.2, 13);
      pen.rect(p0[0], p0[1] - 1, 1, 6, '#e06c5a');
      pen.rect(p0[0] + 3, p0[1], 1, 6, '#4f9d9a');
      pen.rect(p0[0] + 6, p0[1] - 1, 1, 6, '#3a4354');
    }

    // Cadeira de escritório (de frente para a mesa,Encosto ao sul).
    const cx = 1.0;
    const cy = 1.24;
    // Base estrela + rodinhas.
    g.diamond(cx - 0.22, cy - 0.2, 0.44, 0.4, 0.4, '#242c3b');
    const casts: Array<[number, number]> = [
      [cx - 0.2, cy - 0.14],
      [cx + 0.2, cy - 0.14],
      [cx - 0.16, cy + 0.2],
      [cx + 0.16, cy + 0.2],
    ];
    for (const [px, py] of casts) {
      const p = g.xy(px, py, 0.4);
      pen.rect(p[0] - 1, p[1] - 1, 2, 2, '#161c28');
    }
    // Coluna.
    g.box(cx - 0.05, cy - 0.05, 0.1, 0.1, 0.6, 6, { top: '#3a4354', left: '#2f3746', right: '#252c39' }, { outline: null });
    // Assento.
    g.box(cx - 0.26, cy - 0.26, 0.52, 0.52, 6, 8, { top: '#4d5f80', left: '#3b4a66', right: '#2f3c55' }, { outline: OUT, highlight: '#6d82a8' });
    // Encosto (fica atrás do agente quando sentado).
    g.box(cx - 0.27, cy + 0.2, 0.54, 0.1, 8, 15, { top: '#6a7fa6', left: '#3c4a66', right: '#313d56' }, { outline: OUT });
    const b0 = g.xy(cx - 0.24, cy + 0.3, 13.5);
    const b1 = g.xy(cx + 0.24, cy + 0.3, 13.5);
    pen.line(b0[0], b0[1], b1[0], b1[1], withAlpha('#9fb3d6', 0.55));
  });
}

/** Esteira/teclado extra: nada além da mesa. */

/* --------------------------- Monitores ---------------------------- */

export type MonitorState = 'off' | 'working' | 'ready' | 'blocked';

export interface MonitorTextures {
  textures: Record<MonitorState, Texture[]>;
  anchorX: number;
  anchorY: number;
  width: number;
  height: number;
}

const MON_W = 18;
const MON_H = 12;

function buildMonitorScreen(state: MonitorState, frame: number): HTMLCanvasElement {
  const { canvas, ctx } = createCanvas(MON_W, MON_H);
  const pen = new PixelPen(ctx, MON_W, MON_H);
  const rect = (x: number, y: number, w: number, h: number, c: string) => pen.rect(x, y, w, h, c);

  if (state === 'off') {
    rect(0, 0, MON_W, MON_H, '#222b3a');
    // Reflexo diagonal discreto.
    for (let y = 0; y < MON_H; y += 1) {
      for (let x = 0; x < MON_W; x += 1) {
        if ((x + y * 2) % 17 < 3 && x < 12) pen.px(x, y, '#2b3648');
      }
    }
    rect(0, 0, MON_W, 1, '#1a2230');
    return canvas;
  }
  if (state === 'ready') {
    for (let y = 0; y < MON_H; y += 1) {
      const c = y < 4 ? '#3f86d8' : y < 8 ? '#4f9be6' : '#62aef0';
      rect(0, y, MON_W, 1, c);
    }
    // Ícones de aplicativos.
    const icons = ['#f6c453', '#f28b66', '#8fd3c1', '#ffffff'];
    icons.forEach((c, i) => rect(2, 2 + i * 2, 2, 1, c));
    // Janela aberta.
    rect(6, 2, 9, 6, '#dbeafe');
    rect(6, 2, 9, 1, '#2563eb');
    rect(7, 4, 5, 1, '#93c5fd');
    rect(7, 6, 7, 1, '#bfdbfe');
    rect(15, 2, 1, 1, '#f87171');
    // Barra de tarefas.
    rect(0, MON_H - 2, MON_W, 2, '#1e3a8a');
    rect(1, MON_H - 1, 2, 1, '#93c5fd');
    rect(5, MON_H - 1, 2, 1, '#f6c453');
    rect(9, MON_H - 1, 2, 1, '#f28b66');
    rect(MON_W - 4, MON_H - 1, 2, 1, '#bfdbfe');
    return canvas;
  }
  if (state === 'blocked') {
    rect(0, 0, MON_W, MON_H, '#5c6779');
    for (let y = 0; y < MON_H; y += 1) {
      if (y % 2 === 0) rect(0, y, MON_W, 1, '#667286');
    }
    // Faixas de "carregando" estagnadas.
    rect(2, 2, 8, 1, '#7c899e');
    rect(2, 3, 5, 1, '#4c5666');
    // Barras de pausa âmbar.
    rect(6, 4, 2, 6, '#e89b2c');
    rect(10, 4, 2, 6, '#e89b2c');
    rect(6, 4, 1, 6, '#fbd27a');
    rect(10, 4, 1, 6, '#fbd27a');
    rect(0, MON_H - 1, MON_W, 1, '#414a59');
    return canvas;
  }
  // working: editor de código com linhas colorindo e rolando.
  rect(0, 0, MON_W, MON_H, '#0e1626');
  rect(0, 0, 3, MON_H, '#111c31');
  rect(0, 0, 3, 1, '#1c2b46');
  for (let i = 0; i < 5; i += 1) pen.px(1, 2 + i * 2, i === frame % 5 ? '#7dd3fc' : '#3b4c69');
  rect(3, 0, 1, MON_H, '#1a2842');
  // Linhas de código (a janela rola conforme o frame).
  type Seg = [number, string, number];
  const code: Seg[] = [
    [0, '#c084fc', 4],
    [1, '#4ade80', 5],
    [1, '#fbbf24', 3],
    [2, '#7dd3fc', 6],
    [2, '#f472b6', 4],
    [1, '#94a3b8', 5],
    [0, '#cbd5e1', 3],
    [0, '#4ade80', 4],
    [1, '#fbbf24', 6],
    [2, '#7dd3fc', 5],
    [2, '#c084fc', 4],
    [1, '#94a3b8', 3],
    [0, '#f472b6', 5],
    [1, '#cbd5e1', 6],
  ];
  for (let row = 0; row < 5; row += 1) {
    const [indent, color, len] = code[(row + frame * 2) % code.length];
    const y = 1 + row * 2;
    if (row > 0) pen.px(4 + (row % 3), y, '#64748b');
    const x = 5 + indent;
    if (x + len <= MON_W) {
      rect(x, y, len, 1, color);
      // Um "token" extra mais claro na mesma linha.
      if (len > 4 && x + len + 2 < MON_W) rect(x + len + 1, y, 2, 1, '#64748b');
    }
    if (row === 4) {
      const cx = Math.min(MON_W - 3, x + len + 2);
      pen.px(cx, y, '#e2e8f0');
    }
  }
  // Barra de status.
  rect(4, MON_H - 1, 3, 1, '#22c55e');
  rect(8, MON_H - 1, 4, 1, '#334155');
  return canvas;
}

/** Coordenadas locais do monitor (centro do móvel em 0,0). */
function monitorMap(facing: Facing): { map: LocalMap; swap: boolean } {
  switch (facing) {
    case 'front':
      return { map: (x, y) => [-x, -y], swap: false };
    case 'left':
      return { map: (x, y) => [y, x], swap: true };
    case 'right':
      return { map: (x, y) => [-y, x], swap: true };
    default:
      return { map: (x, y) => [x, y], swap: false };
  }
}

/**
 * Gera as texturas do monitor para uma orientação. A tela fica voltada para
 * quem está sentado; quando isso aponta para longe da câmera (mesas front/
 * right), vê-se a traseira da carcaça, com a mesma silhueta isométrica.
 */
export function buildMonitorTextures(facing: Facing = 'back'): MonitorTextures {
  // Gera cada frame em um pequeno canvas e compõe com a moldura isométrica.
  const states: MonitorState[] = ['off', 'working', 'ready', 'blocked'];
  const framesByState: Record<MonitorState, number> = { off: 1, working: 3, ready: 1, blocked: 1 };
  const textures: Record<MonitorState, Texture[]> = { off: [], working: [], ready: [], blocked: [] };
  let anchorX = 0;
  let anchorY = 0;
  let width = 0;
  let height = 0;
  const { map, swap } = monitorMap(facing);
  const corners: Array<[number, number]> = [
    map(-0.75, -0.25),
    map(0.75, -0.25),
    map(0.75, 0.25),
    map(-0.75, 0.25),
  ];
  const gx0 = Math.min(...corners.map((c) => c[0]));
  const gx1 = Math.max(...corners.map((c) => c[0]));
  const gy0 = Math.min(...corners.map((c) => c[1]));
  const gy1 = Math.max(...corners.map((c) => c[1]));

  for (const state of states) {
    for (let f = 0; f < framesByState[state]; f += 1) {
      const screen = buildMonitorScreen(state, f);
      const sc = screen.getContext('2d')?.getImageData(0, 0, MON_W, MON_H).data;
      const built = buildIsoSprite(
        { gx0, gy0, gx1, gy1, zMin: 13, zMax: 32, zBase: 13, pad: 2 },
        (gBase) => {
          const g = new MappedGridPen(gBase, map, swap);
          const { pen } = g;
          // Base e pescoço.
          g.box(-0.24, -0.2, 0.48, 0.28, 13, 14, { top: '#3a4456', left: '#2a3242', right: '#222937' }, { outline: OUT });
          g.box(-0.06, -0.14, 0.12, 0.12, 14, 17.5, { top: '#394354', left: '#2b3342', right: '#232a37' }, { outline: null });
          // Corpo do monitor (faces de trás e lateral).
          g.box(-0.66, -0.16, 1.32, 0.1, 17, 32, { top: '#2a3345', left: '#1d2534', right: '#1a2130' }, { outline: OUT });
          if (g.faceGyVisible(-0.66, -0.06)) {
            // Moldura frontal (face +gy em gy = -0.06).
            const gyFace = -0.06;
            g.faceGy(-0.66, gyFace, 1.32, 17, 32, '#232c3c');
            // Moldura interna mais clara.
            g.faceGy(-0.6, gyFace, 1.2, 17.6, 31.4, '#111827');
            // Tela: mapeia o bitmap 18×12 na face +gy (paralela a gx).
            const tl = g.xy(-0.56, gyFace, 30.68);
            const tlX = Math.round(tl[0]);
            const tlY = Math.round(tl[1]);
            if (sc) {
              for (let u = 0; u < MON_W; u += 1) {
                const shift = Math.round(u * 0.5);
                for (let v = 0; v < MON_H; v += 1) {
                  const i = (v * MON_W + u) * 4;
                  pen.px(tlX + u, tlY + shift + v, `rgb(${sc[i]},${sc[i + 1]},${sc[i + 2]})`);
                }
              }
            }
            // Brilho superior da carcaça e LED.
            const top = g.xy(-0.66, gyFace, 32);
            const topR = g.xy(0.66, gyFace, 32);
            pen.line(top[0], top[1], topR[0], topR[1] - 1, withAlpha('#93a6c4', 0.45));
            const led = g.xy(0.5, gyFace, 17.9);
            pen.px(led[0], led[1], state === 'off' ? '#475569' : state === 'blocked' ? '#fbbf24' : '#4ade80');
          } else {
            // Traseira visível: painel de ventilação e LED de energia.
            const vents = [22, 24, 26, 28];
            for (const z of vents) {
              const a = g.xy(-0.4, -0.06, z);
              const b = g.xy(0.4, -0.06, z);
              pen.line(a[0], a[1], b[0], b[1], withAlpha('#3b465c', 0.75));
            }
            const led = g.xy(0.46, -0.06, 19.2);
            pen.px(led[0], led[1], state === 'off' ? '#475569' : state === 'blocked' ? '#fbbf24' : '#4ade80');
          }
        },
      );
      anchorX = built.anchorX;
      anchorY = built.anchorY;
      width = built.canvas.width;
      height = built.canvas.height;
      textures[state].push(built.texture);
    }
  }
  return { textures, anchorX, anchorY, width, height };
}

/* ------------------------- Painéis de vidro ----------------------- */

export interface GlassPiece {
  sprite: BuiltSprite;
  x: number;
  y: number;
  depth: number;
}

const GLASS_H = 30;

function buildGlassSprite(spec: GlassPanelSpec): BuiltSprite {
  const isGy = spec.axis === 'gy';
  const space = isGy
    ? { gx0: -0.05, gy0: -0.05, gx1: 0.05, gy1: 1.05, zMin: 0, zMax: GLASS_H + 1, pad: 2 }
    : { gx0: -0.05, gy0: -0.05, gx1: 1.05, gy1: 0.05, zMin: 0, zMax: GLASS_H + 1, pad: 2 };
  return buildIsoSprite(space, (g) => {
    const { pen } = g;
    const face = isGy
      ? (s0: number, s1: number, z0: number, z1: number, c: string) => {
          pen.poly([g.xy(0, s0, z1), g.xy(0, s1, z1), g.xy(0, s1, z0), g.xy(0, s0, z0)], c);
        }
      : (s0: number, s1: number, z0: number, z1: number, c: string) => {
          pen.poly([g.xy(s0, 0, z1), g.xy(s1, 0, z1), g.xy(s1, 0, z0), g.xy(s0, 0, z0)], c);
        };

    // Vidro translúcido.
    face(0, 1, 2, GLASS_H - 2, 'rgba(140,205,245,0.34)');
    // Reflexos diagonais.
    for (const [a, w] of [
      [0.12, 0.18],
      [0.62, 0.1],
    ] as Array<[number, number]>) {
      pen.poly(
        isGy
          ? [g.xy(0, a, 3), g.xy(0, a + w, 3), g.xy(0, a + w + 0.3, GLASS_H - 4), g.xy(0, a + 0.3, GLASS_H - 4)]
          : [g.xy(a, 0, 3), g.xy(a + w, 0, 3), g.xy(a + w + 0.3, 0, GLASS_H - 4), g.xy(a + 0.3, 0, GLASS_H - 4)],
        'rgba(255,255,255,0.24)',
      );
    }
    // Faixa inferior mais azulada.
    face(0, 1, 2, 6, 'rgba(86,160,214,0.28)');

    // Montantes (postes) nas extremidades.
    face(0, 0.06, 0, GLASS_H, '#d7e3f0');
    face(0.94, 1, 0, GLASS_H, '#d7e3f0');
    face(0.06, 0.15, 0, GLASS_H, 'rgba(255,255,255,0.28)');
    // Travessas inferior e superior.
    face(0, 1, 0, 3, '#b9c9da');
    face(0, 1, 0, 1, '#8fa3ba');
    face(0, 1, GLASS_H - 3, GLASS_H, '#e9f1f9');
    face(0, 1, GLASS_H - 3, GLASS_H - 2, '#ffffff');
    face(0, 0.06, GLASS_H - 3, GLASS_H, '#f6fafd');
    face(0.94, 1, GLASS_H - 3, GLASS_H, '#c3d2e2');

    // Contornos.
    const outline = 'rgba(30,52,84,0.55)';
    const o = isGy
      ? [g.xy(0, 0, 0), g.xy(0, 1, 0), g.xy(0, 1, GLASS_H), g.xy(0, 0, GLASS_H)]
      : [g.xy(0, 0, 0), g.xy(1, 0, 0), g.xy(1, 0, GLASS_H), g.xy(0, 0, GLASS_H)];
    pen.stroke(o, outline, true);
    const top0 = isGy ? g.xy(0, 0.06, GLASS_H - 1.5) : g.xy(0.06, 0, GLASS_H - 1.5);
    const top1 = isGy ? g.xy(0, 0.94, GLASS_H - 1.5) : g.xy(0.94, 0, GLASS_H - 1.5);
    pen.line(top0[0], top0[1], top1[0], top1[1], 'rgba(255,255,255,0.75)');
  });
}

export function buildGlassPieces(): GlassPiece[] {
  return GLASS_PANELS.map((spec) => {
    const sprite = buildGlassSprite(spec);
    const p = project(spec.x, spec.y);
    const depth = spec.axis === 'gy' ? spec.x + spec.y + 0.5 : spec.x + 0.5 + spec.y;
    return { sprite, x: p.x, y: p.y, depth };
  });
}

/* ------------------------ Sala de reunião ------------------------- */

function buildMeetingTableSprite(): BuiltSprite {
  return buildIsoSprite({ gx0: -0.15, gy0: -0.15, gx1: 4.15, gy1: 2.15, zMin: 0, zMax: 19, pad: 2 }, (g) => {
    const { pen } = g;
    g.groundShadow(2.0, 1.0, 2.25, 1.2, 'rgba(10,15,30,0.26)');
    const legC = { top: '#8a5c3a', left: '#77502f', right: '#5d3d26' };
    // Pernas.
    for (const [lx, ly] of [
      [0.14, 0.18],
      [3.62, 0.18],
      [0.14, 1.62],
      [3.62, 1.62],
    ] as Array<[number, number]>) {
      g.box(lx, ly, 0.24, 0.2, 0, 10, legC, { outline: OUT });
    }
    // Travessa central.
    g.box(0.4, 0.9, 3.2, 0.2, 3, 5, { top: '#6b472c', left: '#5d3d26', right: '#4b301d' }, { outline: OUT_SOFT });
    // Tampo.
    g.box(0, 0, 4, 2, 10, 12, { top: '#c18a56', left: '#9f6d40', right: '#845835' }, { outline: OUT, highlight: '#edc08a' });
    // Frisos do tampo (tábuas ao longo de gx).
    for (const gy of [0.5, 1.0, 1.5]) {
      const a = g.xy(0.08, gy, 12);
      const b = g.xy(3.92, gy, 12);
      pen.line(a[0], a[1], b[0], b[1], withAlpha('#7c522e', 0.3));
      const a2 = g.xy(0.08, gy + 0.04, 12);
      pen.line(a2[0], a2[1], g.xy(3.92, gy + 0.04, 12)[0], g.xy(3.92, gy + 0.04, 12)[1], withAlpha('#f5d0a0', 0.25));
    }

    // Itens sobre a mesa (z = 12).
    // Laptop.
    g.box(1.55, 0.34, 0.62, 0.34, 12, 12.7, { top: '#9aa6b8', left: '#7b8799', right: '#667284' }, { outline: OUT });
    const scr: [number, number][] = [
      g.xy(1.58, 0.34, 12.7),
      g.xy(2.14, 0.34, 12.7),
      g.xy(2.14, 0.34, 16.6),
      g.xy(1.58, 0.34, 16.6),
    ];
    // face +gy do laptop (tela): em gx de 1.58..2.14, gy=0.36
    pen.poly(
      [g.xy(1.58, 0.36, 16.6), g.xy(2.14, 0.36, 16.6), g.xy(2.14, 0.36, 12.7), g.xy(1.58, 0.36, 12.7)],
      '#2f3a4d',
    );
    pen.poly(
      [g.xy(1.64, 0.36, 16.0), g.xy(2.08, 0.36, 16.0), g.xy(2.08, 0.36, 13.3), g.xy(1.64, 0.36, 13.3)],
      '#3f7fd6',
    );
    pen.poly(
      [g.xy(1.68, 0.36, 15.4), g.xy(1.9, 0.36, 15.4), g.xy(1.9, 0.36, 14.8), g.xy(1.68, 0.36, 14.8)],
      '#bfe0ff',
    );
    pen.poly(
      [g.xy(1.68, 0.36, 14.2), g.xy(2.0, 0.36, 14.2), g.xy(2.0, 0.36, 13.7), g.xy(1.68, 0.36, 13.7)],
      '#9cc6f5',
    );
    void scr;

    // Papéis.
    for (const [px, py, rot] of [
      [0.55, 1.1, 0.34],
      [2.95, 0.55, 0.3],
      [3.25, 1.25, 0.28],
    ] as Array<[number, number, number]>) {
      g.diamond(px, py, rot, 0.4, 12, '#eef1f5');
      g.diamond(px + 0.03, py + 0.05, rot - 0.06, 0.3, 12, '#e3e8ef');
      for (let k = 0; k < 3; k += 1) {
        const a = g.xy(px + 0.06, py + 0.1 + k * 0.08, 12);
        const b = g.xy(px + rot - 0.08, py + 0.1 + k * 0.08, 12);
        pen.line(a[0], a[1], b[0], b[1], withAlpha('#8b97a8', 0.7));
      }
    }
    // Canecas.
    for (const [mx, my, col] of [
      [0.85, 0.42, '#e06c5a'],
      [3.3, 0.68, '#e8b04b'],
      [1.25, 1.5, '#4f9d9a'],
      [2.6, 1.5, '#e8e1d2'],
    ] as Array<[number, number, string]>) {
      g.box(mx, my, 0.14, 0.14, 12, 13.6, { top: '#f2ead8', left: shade(col, -0.12), right: shade(col, -0.28) }, { outline: 'rgba(8,12,24,0.55)' });
      const top = g.xy(mx + 0.07, my + 0.07, 13.6);
      pen.rect(top[0] - 1, top[1] - 1, 3, 2, '#3b2416');
    }
    // Vaso central com plantinha.
    g.box(1.86, 0.96, 0.26, 0.24, 12, 13.8, { top: '#4a3222', left: '#d9d2c4', right: '#b3ab9c' }, { outline: OUT });
    const c = g.xy(1.99, 1.08, 13.8);
    pen.rect(c[0] - 1, c[1] - 6, 3, 6, '#3f9b5f');
    pen.rect(c[0] - 5, c[1] - 5, 4, 2, '#57b56e');
    pen.rect(c[0] + 2, c[1] - 7, 4, 2, '#6cc47f');
    pen.rect(c[0] - 4, c[1] - 8, 3, 2, '#3f9b5f');
    pen.rect(c[0] + 1, c[1] - 10, 3, 3, '#7fd48d');
    pen.px(c[0], c[1] - 11, '#57b56e');
    pen.px(c[0] - 6, c[1] - 4, '#2f7d4f');
  });
}

function buildMeetingChairSprite(facing: Facing): BuiltSprite {
  const backOffsets: Record<Facing, [number, number, number, number]> = {
    front: [-0.26, -0.36, 0.52, 0.1],
    back: [-0.26, 0.26, 0.52, 0.1],
    left: [0.22, -0.3, 0.1, 0.6],
    right: [-0.32, -0.3, 0.1, 0.6],
  };
  return buildIsoSprite({ gx0: -0.5, gy0: -0.5, gx1: 0.5, gy1: 0.5, zMin: 0, zMax: 16, pad: 2 }, (g) => {
    g.groundShadow(0, 0, 0.36, 0.32, 'rgba(10,15,30,0.25)');
    const metal = { top: '#5b6577', left: '#414b5d', right: '#343d4d' };
    // Base em cruz.
    g.box(-0.22, -0.04, 0.44, 0.08, 0.3, 1.4, metal, { outline: OUT_SOFT });
    g.box(-0.04, -0.22, 0.08, 0.44, 0.3, 1.4, metal, { outline: OUT_SOFT });
    g.box(-0.05, -0.05, 0.1, 0.1, 1.4, 6.4, metal, { outline: null });
    // Assento acolchoado.
    g.box(-0.28, -0.28, 0.56, 0.56, 6.4, 8.2, { top: '#587296', left: '#425a7c', right: '#344a68' }, { outline: OUT, highlight: '#7c98bd' });
    // Encosto.
    const [bx, by, bw, bd] = backOffsets[facing];
    g.box(bx, by, bw, bd, 8.2, 13.6, { top: '#6f8bb3', left: '#425a7c', right: '#344a68' }, { outline: OUT, highlight: '#9fb8da' });
  });
}

/* ------------------------------ Lounge ---------------------------- */

function buildSofaSprite(sofaColor: SofaColor = 'teal'): BuiltSprite {
  const pal = getSofaPalette(sofaColor);
  return buildIsoSprite({ gx0: -0.15, gy0: -0.15, gx1: 3.15, gy1: 1.15, zMin: 0, zMax: 19, pad: 2 }, (g) => {
    const { pen } = g;
    g.groundShadow(1.5, 0.55, 1.75, 0.7, 'rgba(10,15,30,0.28)');
    // Base.
    g.box(0.05, 0.05, 2.9, 0.93, 1, 6, pal.dark, { outline: OUT });
    // Encosto.
    g.box(0.08, 0.02, 2.84, 0.28, 6, 17.5, pal.main, { outline: OUT, highlight: pal.backHighlight });
    // Almofadas do encosto (3).
    for (let i = 0; i < 3; i += 1) {
      const gx = 0.22 + i * 0.9;
      g.faceGy(gx, 0.3, 0.72, 8.8, 15.8, pal.backCushionFace);
      const a = g.xy(gx, 0.3, 15.8);
      const b = g.xy(gx + 0.72, 0.3, 15.8);
      pen.line(a[0], a[1], b[0], b[1], pal.backCushionLine);
      const c0 = g.xy(gx, 0.3, 8.8);
      const c1 = g.xy(gx + 0.72, 0.3, 8.8);
      pen.line(c0[0], c0[1], c1[0], c1[1], pal.backCushionShade);
    }
    // Assentos (3 almofadas).
    for (let i = 0; i < 3; i += 1) {
      const gx = 0.3 + i * 0.815;
      g.box(gx, 0.3, 0.78, 0.66, 6, 8.6, { top: i === 1 ? pal.seatTopAlt : pal.seatTop, left: pal.seatLeft, right: pal.seatRight }, { outline: OUT, highlight: pal.seatHighlight });
      const a = g.xy(gx + 0.04, 0.94, 7.2);
      const b = g.xy(gx + 0.74, 0.94, 7.2);
      pen.line(a[0], a[1], b[0], b[1], pal.seatCrease);
    }
    // Braços.
    g.box(0.01, 0.06, 0.26, 0.93, 6, 13.2, pal.light, { outline: OUT, highlight: pal.armHighlight });
    g.box(2.73, 0.06, 0.26, 0.93, 6, 13.2, pal.light, { outline: OUT, highlight: pal.armHighlight });
    // Almofadas decorativas.
    g.box(0.36, 0.34, 0.32, 0.2, 8.6, 12.2, { top: '#f0c15f', left: '#d99f3e', right: '#b9832e' }, { outline: OUT });
    g.box(2.28, 0.34, 0.32, 0.2, 8.6, 12.0, { top: '#f3ead9', left: '#d9cdb8', right: '#b9ad98' }, { outline: OUT });
    // Manta dobrada no braço esquerdo.
    g.box(0.02, 0.3, 0.25, 0.4, 13.2, 14.2, { top: '#e8d9bd', left: '#cdb996', right: '#b09d7c' }, { outline: OUT });
  });
}

function buildLoungeArmchairSprite(): BuiltSprite {
  return buildIsoSprite({ gx0: -0.12, gy0: -0.12, gx1: 1.12, gy1: 1.12, zMin: 0, zMax: 18, pad: 2 }, (g) => {
    const { pen } = g;
    g.groundShadow(0.5, 0.55, 0.68, 0.55, 'rgba(10,15,30,0.28)');
    const rust = { top: '#dd8064', left: '#c2654c', right: '#a4513c' };
    // Base e encosto.
    g.box(0.1, 0.08, 0.8, 0.84, 1, 6, { top: '#b95e46', left: '#a4513c', right: '#8c4332' }, { outline: OUT });
    g.box(0.1, 0.04, 0.8, 0.24, 6, 17, rust, { outline: OUT, highlight: '#f2a98f' });
    // Assento.
    g.box(0.26, 0.28, 0.5, 0.64, 6, 8.6, { top: '#e08a6e', left: '#c96a50', right: '#ab5741' }, { outline: OUT, highlight: '#f4b39a' });
    // Braços.
    g.box(0.04, 0.08, 0.2, 0.84, 6, 13, rust, { outline: OUT, highlight: '#f2a98f' });
    g.box(0.76, 0.08, 0.2, 0.84, 6, 13, rust, { outline: OUT, highlight: '#f2a98f' });
    // Almofada.
    g.box(0.34, 0.32, 0.3, 0.16, 8.6, 11.4, { top: '#3f8b86', left: '#31706c', right: '#275a57' }, { outline: OUT });
    // Puxador de crochê na frente.
    const a = g.xy(0.28, 0.92, 6.4);
    const b = g.xy(0.72, 0.92, 6.4);
    pen.line(a[0], a[1], b[0], b[1], withAlpha('#f7d9a0', 0.55));
  });
}

function buildCoffeeTableSprite(): BuiltSprite {
  return buildIsoSprite({ gx0: -0.1, gy0: -0.1, gx1: 2.1, gy1: 1.1, zMin: 0, zMax: 13, pad: 2 }, (g) => {
    const { pen } = g;
    g.groundShadow(1.0, 0.55, 1.15, 0.6, 'rgba(10,15,30,0.26)');
    const leg = { top: '#7c5434', left: '#6b472c', right: '#553822' };
    for (const [lx, ly] of [
      [0.1, 0.1],
      [1.78, 0.1],
      [0.1, 0.76],
      [1.78, 0.76],
    ] as Array<[number, number]>) {
      g.box(lx, ly, 0.12, 0.14, 0, 5.6, leg, { outline: OUT_SOFT });
    }
    // Prateleira inferior.
    g.box(0.18, 0.16, 1.64, 0.68, 1.6, 2.6, { top: '#a8764a', left: '#8a5c3a', right: '#744c30' }, { outline: OUT_SOFT });
    // Tampo.
    g.box(0, 0, 2, 1, 5.6, 7.6, { top: '#d6a06a', left: '#b47e4d', right: '#986842' }, { outline: OUT, highlight: '#f2c793' });
    // Revista.
    g.diamond(0.26, 0.3, 0.5, 0.42, 7.6, '#e9e2d2');
    g.diamond(0.31, 0.35, 0.4, 0.24, 7.6, '#d97757');
    const l1 = g.xy(0.36, 0.46, 7.6);
    const l2 = g.xy(0.62, 0.46, 7.6);
    pen.line(l1[0], l1[1], l2[0], l2[1], '#f8ecd8');
    // Tigela com frutas.
    const bowl = g.xy(1.3, 0.55, 7.6);
    pen.ellipse(bowl[0], bowl[1], 6, 3, '#e8dcc8');
    pen.ellipse(bowl[0], bowl[1] - 1, 5, 2, '#f6efe2');
    pen.rect(bowl[0] - 3, bowl[1] - 4, 3, 3, '#e2794f');
    pen.rect(bowl[0] + 1, bowl[1] - 4, 3, 3, '#e8b04b');
    pen.px(bowl[0] - 2, bowl[1] - 5, '#7fb069');
    pen.px(bowl[0] + 2, bowl[1] - 5, '#3f9b5f');
    // Caneca.
    g.box(1.55, 0.24, 0.14, 0.14, 7.6, 9.2, { top: '#f2ead8', left: '#4f9d9a', right: '#3a7a77' }, { outline: 'rgba(8,12,24,0.55)' });
  });
}

const BOOK_COLORS = ['#d97757', '#e0b04a', '#4f9d9a', '#6fa3d8', '#c76b8f', '#e8dcc5', '#7fb069', '#a8744f', '#8e7cc3', '#e58a4a'];

function drawBookRow(g: GridPen, face: 'gx' | 'gy', fixed: number, start: number, length: number, z0: number, z1: number, seed: number): void {
  const { pen } = g;
  const rand = mulberry32(seed);
  let s = start;
  while (s < start + length - 0.08) {
    const bw = 0.08 + Math.floor(rand() * 3) * 0.04;
    if (s + bw > start + length) break;
    const bh = (z1 - z0) * (0.62 + rand() * 0.34);
    const color = BOOK_COLORS[Math.floor(rand() * BOOK_COLORS.length)];
    if (rand() > 0.86) {
      s += bw * 0.7;
      continue;
    }
    const top = z0 + bh;
    if (face === 'gx') {
      pen.poly([g.xy(fixed, s, top), g.xy(fixed, s + bw * 0.86, top), g.xy(fixed, s + bw * 0.86, z0), g.xy(fixed, s, z0)], color);
      pen.line(g.xy(fixed, s, top)[0], g.xy(fixed, s, top)[1], g.xy(fixed, s + bw * 0.86, top)[0], g.xy(fixed, s + bw * 0.86, top)[1], withAlpha('#ffffff', 0.25));
    } else {
      pen.poly([g.xy(s, fixed, top), g.xy(s + bw * 0.86, fixed, top), g.xy(s + bw * 0.86, fixed, z0), g.xy(s, fixed, z0)], color);
    }
    s += bw;
  }
}

function buildLoungeBookshelfSprite(): BuiltSprite {
  // Origem local em (1,17); ocupa gx 0..1, gy 0..2; face principal +gx.
  return buildIsoSprite({ gx0: -0.1, gy0: -0.1, gx1: 1.15, gy1: 2.15, zMin: 0, zMax: 36, pad: 2 }, (g) => {
    const { pen } = g;
    g.groundShadow(0.5, 1.0, 0.62, 0.95, 'rgba(10,15,30,0.26)');
    // Carcaça.
    g.box(0.05, 0.05, 0.82, 1.9, 0, 30, { top: '#a8764a', left: '#8a5c3a', right: '#6b4529' }, { outline: OUT, highlight: '#c79466' });
    // Fundo escuro das prateleiras na face +gx (gx = 0.87).
    const fx = 0.872;
    const shelves: Array<[number, number]> = [
      [2.4, 9.2],
      [11.4, 18.2],
      [20.4, 27.2],
    ];
    for (const [z0, z1] of shelves) {
      pen.poly([g.xy(fx, 0.14, z1), g.xy(fx, 1.86, z1), g.xy(fx, 1.86, z0), g.xy(fx, 0.14, z0)], '#3d2b1f');
    }
    // Livros.
    drawBookRow(g, 'gx', fx + 0.005, 0.16, 0.86, 2.4, 9.2, 11);
    drawBookRow(g, 'gx', fx + 0.005, 1.04, 0.82, 2.4, 9.2, 23);
    drawBookRow(g, 'gx', fx + 0.005, 0.16, 1.7, 11.4, 18.2, 37);
    drawBookRow(g, 'gx', fx + 0.005, 0.16, 0.7, 20.4, 27.2, 41);
    drawBookRow(g, 'gx', fx + 0.005, 1.12, 0.74, 20.4, 27.2, 53);
    // Tábuas das prateleiras (frente).
    for (const z of [2.4, 10.3, 19.3, 28.6]) {
      pen.poly([g.xy(fx + 0.02, 0.06, z + 1), g.xy(fx + 0.02, 1.94, z + 1), g.xy(fx + 0.02, 1.94, z), g.xy(fx + 0.02, 0.06, z)], '#b3814f');
      const a = g.xy(fx + 0.03, 0.06, z + 1);
      const b = g.xy(fx + 0.03, 1.94, z + 1);
      pen.line(a[0], a[1], b[0], b[1], withAlpha('#f0c794', 0.55));
    }
    // Face frontal estreita (+gy) com almofadinha.
    pen.poly([g.xy(0.12, 1.952, 29.4), g.xy(0.8, 1.952, 29.4), g.xy(0.8, 1.952, 1), g.xy(0.12, 1.952, 1)], '#7a5132');
    pen.line(g.xy(0.12, 1.952, 29.4)[0], g.xy(0.12, 1.952, 29.4)[1], g.xy(0.8, 1.952, 29.4)[0], g.xy(0.8, 1.952, 29.4)[1], withAlpha('#f0c794', 0.35));
    // Plantinha trepadeira no topo.
    const t = g.xy(0.55, 1.5, 30);
    const greens = ['#2f7d4f', '#3f9b5f', '#57b56e', '#7fd48d'];
    const pts: Array<[number, number, number, number]> = [
      [t[0] - 10, t[1] + 4, 5, 3],
      [t[0] - 3, t[1], 6, 3],
      [t[0] + 5, t[1] + 2, 5, 3],
      [t[0] - 14, t[1] + 12, 3, 4],
      [t[0] - 8, t[1] + 18, 3, 5],
      [t[0] + 8, t[1] - 2, 4, 3],
      [t[0] - 2, t[1] - 4, 4, 3],
    ];
    pts.forEach(([px, py, rx, ry], i) => {
      pen.ellipse(px, py, rx, ry, greens[i % greens.length]);
      pen.ellipse(px - 1, py - 1, rx * 0.55, ry * 0.5, withAlpha('#a7e6ad', 0.6));
    });
  });
}

function drawFoliage(pen: PixelPen, x: number, y: number, rand: () => number, style: 0 | 1 | 2): void {
  const greens: Array<[string, string, string]> = [
    ['#1f5c3a', '#2f7d4f', '#4aa568'],
    ['#246b43', '#3a9160', '#62bb7c'],
    ['#1b5234', '#2a7249', '#459c65'],
    ['#2b7a4b', '#44a067', '#7bd28d'],
  ];
  if (style === 2) {
    // Espada-de-são-jorge: folhas pontudas verticais.
    const blades = 7;
    for (let i = 0; i < blades; i += 1) {
      const off = (i - (blades - 1) / 2) * 3.2 + (rand() - 0.5) * 1.5;
      const h = 18 + Math.floor(rand() * 13);
      const lean = off * 0.55 + (rand() - 0.5) * 3;
      const baseX = Math.round(x + off);
      const topX = Math.round(x + off + lean);
      const top = Math.round(y - h);
      const col = greens[i % 2 === 0 ? 1 : 0];
      // Corpo da folha.
      pen.poly(
        [
          [baseX - 2, y],
          [baseX + 2, y],
          [topX + 1.6, top + 4],
          [topX, top],
          [topX - 1.6, top + 4],
        ],
        col[1],
      );
      pen.poly(
        [
          [baseX - 2, y],
          [baseX - 0.6, y],
          [topX - 0.8, top + 3],
          [topX, top],
          [topX - 1.6, top + 4],
        ],
        withAlpha(col[0], 0.85),
      );
      pen.line(topX, top + 2, topX + lean * 0.25, y - 4, withAlpha(col[2], 0.85));
      // Faixas.
      for (let k = 0; k < 3; k += 1) {
        const yy = top + 4 + Math.floor((h - 6) * (0.22 + k * 0.28));
        pen.rect(baseX - 1 + (lean * (y - yy)) / h, yy, 2, 1, withAlpha(col[2], 0.7));
      }
      // Ponta mais clara.
      pen.px(topX, top, col[2]);
    }
    return;
  }
  // Ficus / folhagem densa.
  const scale = style === 0 ? 1.08 : 0.94;
  // Caule.
  pen.line(Math.round(x), y, Math.round(x + (rand() - 0.5) * 3), Math.round(y - 20 * scale), '#5b4028');
  pen.line(Math.round(x) + 1, y, Math.round(x + (rand() - 0.5) * 3) + 1, Math.round(y - 20 * scale), '#6d4c30');
  const count = style === 0 ? 13 : 15;
  interface Leaf {
    px: number;
    py: number;
    rx: number;
    ry: number;
    tone: number;
  }
  const leaves: Leaf[] = [];
  for (let i = 0; i < count; i += 1) {
    const a = -Math.PI / 2 + (rand() - 0.5) * 3.0;
    const dist = (7 + rand() * 15) * scale;
    const spread = style === 0 ? 0.82 : 1.08;
    const px = x + Math.cos(a) * dist * spread;
    const py = y - 13 * scale - Math.abs(Math.sin(a)) * dist * 0.55 - rand() * 5;
    const tone = Math.min(3, Math.floor(rand() * 4));
    const rx = (3.8 + rand() * 2.6) * scale;
    const ry = (2.1 + rand() * 1.2) * scale;
    leaves.push({ px, py, rx, ry, tone });
  }
  // Folhas mais altas desenhadas por último.
  leaves.sort((l, k) => l.py - k.py);
  for (const leaf of leaves) {
    const [dark, mid, light] = greens[leaf.tone];
    // Cabinha.
    pen.line(Math.round(x), Math.round(y - 9 * scale), Math.round(leaf.px), Math.round(leaf.py + 2), '#3d5a30');
    pen.ellipse(leaf.px, leaf.py + 1, leaf.rx, leaf.ry, dark);
    pen.ellipse(leaf.px, leaf.py, leaf.rx, leaf.ry, mid);
    pen.ellipse(leaf.px - leaf.rx * 0.15, leaf.py - leaf.ry * 0.2, leaf.rx * 0.62, leaf.ry * 0.52, light);
    // Nervura.
    pen.line(Math.round(leaf.px - leaf.rx + 1), Math.round(leaf.py + 0.5), Math.round(leaf.px + leaf.rx - 1), Math.round(leaf.py), withAlpha(dark, 0.6));
  }
}

export function buildBigPlantSprite(seed: string, style: 0 | 1 | 2, pot: 'terracotta' | 'white' = 'terracotta'): BuiltSprite {
  return buildIsoSprite({ gx0: -0.15, gy0: -0.15, gx1: 1.15, gy1: 1.15, zMin: 0, zMax: 44, pad: 2 }, (g) => {
    const { pen } = g;
    g.groundShadow(0.5, 0.52, 0.55, 0.42, 'rgba(10,15,30,0.28)');
    const potCols =
      pot === 'white'
        ? { top: '#4a3222', left: '#ece6da', right: '#cdc5b5', rimL: '#f6f1e7', rimR: '#d8d0c0' }
        : { top: '#4a3222', left: '#d2764f', right: '#b35d3c', rimL: '#e08a61', rimR: '#bf6a46' };
    // Vaso (ligeiramente cônico: base menor, boca maior).
    g.box(0.34, 0.34, 0.34, 0.34, 0, 4, { top: potCols.top, left: potCols.left, right: potCols.right }, { outline: OUT });
    g.box(0.28, 0.28, 0.46, 0.46, 4, 9, { top: potCols.top, left: potCols.rimL, right: potCols.rimR }, { outline: OUT, highlight: withAlpha('#ffffff', 0.25) });
    // Terra.
    g.diamond(0.32, 0.32, 0.38, 0.38, 9, '#4a3222');
    g.diamond(0.35, 0.35, 0.26, 0.26, 9, '#5a3d29');
    const top = g.xy(0.5, 0.52, 9);
    const rand = seededRandom(seed);
    drawFoliage(pen, Math.round(top[0]), Math.round(top[1]) + 1, rand, style);
  });
}

function buildFloorLampSprite(): BuiltSprite {
  return buildPixelSprite(30, 54, 15, 50, (pen) => {
    pen.ellipse(15, 49, 7, 3, 'rgba(10,15,30,0.3)');
    pen.ellipse(15, 48, 5, 2.2, '#2b3342');
    pen.ellipse(15, 48, 3.5, 1.4, '#3c4658');
    // Haste.
    pen.rect(14, 22, 2, 26, '#3a4456');
    pen.rect(14, 22, 1, 26, '#647189');
    pen.rect(13, 44, 4, 2, '#4a5568');
    // Cúpula.
    pen.poly(
      [
        [7, 25],
        [23, 25],
        [20, 9],
        [10, 9],
      ],
      '#e3a94f',
    );
    pen.poly(
      [
        [9, 24],
        [14, 24],
        [13, 10],
        [11, 10],
      ],
      '#f6cf82',
    );
    pen.poly(
      [
        [17, 24],
        [22, 24],
        [20, 10],
        [17, 10],
      ],
      '#c98f3f',
    );
    for (let x = 9; x <= 21; x += 3) pen.rect(x, 12, 1, 12, withAlpha('#fff0c4', 0.35));
    pen.rect(10, 8, 10, 1, '#b9832e');
    pen.rect(9, 9, 12, 1, '#f6cf82');
    pen.rect(7, 25, 16, 1, '#8f6528');
    // Luzinha inferior.
    pen.rect(13, 26, 4, 1, '#fff3c9');
    // Puxador.
    pen.rect(15, 29, 1, 3, '#c9a15a');
  });
}

/* ------------------------------ Copa ------------------------------ */

function buildCafeCounterSprite(): BuiltSprite {
  return buildIsoSprite({ gx0: -0.15, gy0: -0.15, gx1: 4.15, gy1: 1.85, zMin: 0, zMax: 25, pad: 2 }, (g) => {
    const { pen } = g;
    g.groundShadow(2.0, 0.55, 2.15, 0.66, 'rgba(10,15,30,0.26)');
    // Armários.
    g.box(0.08, 0.1, 3.84, 0.8, 0, 12, { top: '#486c87', left: '#41637e', right: '#36536c' }, { outline: OUT });
    // Portas na face +gy (gy = 0.9).
    const fy = 0.9;
    const doors: Array<[number, number]> = [
      [0.14, 0.98],
      [1.04, 1.96],
      [2.02, 2.94],
      [3.0, 3.86],
    ];
    for (const [a, b] of doors) {
      g.faceGy(a + 0.04, fy, b - a - 0.08, 2.4, 11.2, '#4a708c');
      const tl = g.xy(a + 0.06, fy, 11.0);
      const tr = g.xy(b - 0.06, fy, 11.0);
      pen.line(tl[0], tl[1], tr[0], tr[1], withAlpha('#a9c6dc', 0.4));
      const bl = g.xy(a + 0.06, fy, 2.6);
      const br = g.xy(b - 0.06, fy, 2.6);
      pen.line(bl[0], bl[1], br[0], br[1], 'rgba(20,40,58,0.5)');
      // Puxador.
      const hx = (a + b) / 2 + 0.18;
      const hTop = g.xy(hx, fy, 9.6);
      const hBot = g.xy(hx, fy, 7.6);
      pen.line(hTop[0], hTop[1], hBot[0], hBot[1], '#e6d3a3', 2);
    }
    // Faixa de rodapé escura.
    g.faceGy(0.08, fy, 3.84, 0, 2.2, '#2b4054');
    // Tampo do balcão.
    g.box(0, 0.04, 4, 0.98, 12, 14, { top: '#e8c594', left: '#cf9f6c', right: '#b38559' }, { outline: OUT, highlight: '#f7ddb6' });
    // Borda frontal do tampo.
    const e0 = g.xy(0, 1.02, 12);
    const e1 = g.xy(4, 1.02, 12);
    pen.line(e0[0], e0[1], e1[0], e1[1], 'rgba(96,60,32,0.55)');

    // Máquina de café expresso (z = 14).
    g.box(0.42, 0.2, 0.66, 0.5, 14, 21, { top: '#4b5565', left: '#343c4a', right: '#252c37' }, { outline: OUT });
    // Painel frontal metálico.
    g.faceGy(0.47, 0.7, 0.56, 15.2, 19.2, '#b3bfcd');
    const bTop = g.xy(0.5, 0.7, 19.0);
    const bTop2 = g.xy(1.0, 0.7, 19.0);
    pen.line(bTop[0], bTop[1], bTop2[0], bTop2[1], '#e8eef5');
    const bBot = g.xy(0.5, 0.7, 15.4);
    const bBot2 = g.xy(1.0, 0.7, 15.4);
    pen.line(bBot[0], bBot[1], bBot2[0], bBot2[1], '#7c8896');
    // Botões / LEDs.
    const led1 = g.xy(0.62, 0.7, 17.4);
    const led2 = g.xy(0.76, 0.7, 17.4);
    pen.rect(led1[0] - 1, led1[1] - 1, 2, 2, '#ef6a5a');
    pen.rect(led2[0] - 1, led2[1] - 1, 2, 2, '#7fd48d');
    // Grupo e bicos.
    const spout = g.xy(0.82, 0.7, 16.8);
    pen.rect(spout[0] - 2, spout[1], 5, 2, '#2b323d');
    pen.rect(spout[0] - 1, spout[1] + 2, 1, 2, '#1c222b');
    pen.rect(spout[0] + 2, spout[1] + 2, 1, 2, '#1c222b');
    // Xícara sob o bico.
    g.box(0.72, 0.78, 0.16, 0.14, 14, 15.4, { top: '#f5efe2', left: '#ece4d4', right: '#cfc6b4' }, { outline: 'rgba(8,12,24,0.55)' });
    const cupTop = g.xy(0.8, 0.85, 15.4);
    pen.rect(cupTop[0] - 1, cupTop[1] - 1, 3, 1, '#6b4226');
    // Vapor.
    pen.px(spout[0], spout[1] - 5, withAlpha('#ffffff', 0.5));
    pen.px(spout[0] + 1, spout[1] - 7, withAlpha('#ffffff', 0.35));
    // Tampa superior metálica.
    const lid = g.xy(0.5, 0.3, 21);
    pen.rect(lid[0], lid[1] + 2, 5, 1, '#9aa8b8');
    pen.rect(lid[0] + 2, lid[1] + 1, 2, 1, '#cbd5e1');

    // Pia (z = 14).
    g.diamond(1.46, 0.26, 0.68, 0.46, 14, '#cfd9e3');
    g.diamond(1.5, 0.29, 0.6, 0.4, 14, '#5a738d');
    g.diamond(1.55, 0.33, 0.5, 0.32, 14, '#425a73');
    // Torneira.
    const fBase = g.xy(2.05, 0.3, 14);
    pen.rect(fBase[0] - 1, fBase[1] - 7, 2, 7, '#cbd5e1');
    pen.rect(fBase[0] - 4, fBase[1] - 8, 5, 2, '#9fb0c4');
    pen.rect(fBase[0] - 4, fBase[1] - 6, 1, 2, '#cbd5e1');
    pen.px(fBase[0] - 3, fBase[1] - 5, withAlpha('#bfe3fb', 0.8));

    // Canecas e potes.
    const mugs: Array<[number, number, string]> = [
      [2.5, 0.28, '#f1ebe0'],
      [2.7, 0.46, '#e8b04b'],
      [2.5, 0.58, '#4f9d9a'],
      [2.9, 0.3, '#e06c5a'],
    ];
    for (const [mx, my, col] of mugs) {
      g.box(mx, my, 0.15, 0.15, 14, 15.5, { top: '#3b2416', left: col, right: shade(col, -0.25) }, { outline: 'rgba(8,12,24,0.55)' });
    }
    // Pote de biscoitos de vidro.
    g.box(3.18, 0.26, 0.34, 0.34, 14, 19.4, { top: '#d8b98a', left: 'rgba(186,226,248,0.72)', right: 'rgba(140,190,226,0.72)' }, { outline: 'rgba(30,52,84,0.5)' });
    const jar = g.xy(3.35, 0.43, 15.5);
    pen.rect(jar[0] - 3, jar[1], 2, 2, '#b06a3a');
    pen.rect(jar[0], jar[1] + 1, 2, 2, '#d18a52');
    pen.rect(jar[0] + 2, jar[1] - 2, 2, 2, '#8f5430');
    const jarTop = g.xy(3.35, 0.43, 19.4);
    pen.rect(jarTop[0] - 4, jarTop[1] - 1, 7, 2, '#c08a56');
    pen.rect(jarTop[0] - 3, jarTop[1] - 2, 5, 1, '#e0b07a');

    // Banquetas (locais aos assentos 0.8 e 2.3, gy 1.38).
    for (const sx of [0.8, 2.3]) {
      const sy = 1.38;
      g.groundShadow(sx, sy + 0.02, 0.3, 0.22, 'rgba(10,15,30,0.28)');
      g.diamond(sx - 0.22, sy - 0.16, 0.44, 0.32, 1.4, '#2a3241');
      const c1 = g.xy(sx - 0.2, sy, 1.4);
      const c2 = g.xy(sx + 0.2, sy, 1.4);
      pen.rect(c1[0], c1[1] - 1, 2, 2, '#141a25');
      pen.rect(c2[0] - 2, c2[1] - 1, 2, 2, '#141a25');
      g.box(sx - 0.05, sy - 0.05, 0.1, 0.1, 1.4, 6.8, { top: '#3d4759', left: '#2f3847', right: '#262e3b' }, { outline: null });
      // Aro de apoio para os pés.
      g.diamond(sx - 0.2, sy - 0.17, 0.4, 0.34, 3.2, '#b98a55');
      g.box(sx - 0.27, sy - 0.27, 0.54, 0.54, 6.8, 9.2, { top: '#dd9062', left: '#c0764c', right: '#9e5d3a' }, { outline: OUT, highlight: '#f2b68c' });
    }
  });
}

function buildFridgeSprite(): BuiltSprite {
  return buildIsoSprite({ gx0: -0.1, gy0: -0.1, gx1: 1.1, gy1: 1.1, zMin: 0, zMax: 38, pad: 2 }, (g) => {
    const { pen } = g;
    g.groundShadow(0.5, 0.52, 0.6, 0.45, 'rgba(10,15,30,0.28)');
    g.box(0.08, 0.08, 0.84, 0.84, 0, 36, { top: '#eef3f8', left: '#d7e0ea', right: '#c1ceda' }, { outline: OUT, highlight: '#ffffff' });
    // Divisão freezer/geladeira nas faces visíveis.
    for (const z of [24.5, 25.5]) {
      g.faceGy(0.08, 0.92, 0.84, z, z + 1, z < 25 ? '#a9b8c9' : '#f4f8fb');
      g.faceGx(0.92, 0.08, 0.84, z, z + 1, z < 25 ? '#93a4b8' : '#dbe5ee');
    }
    // Puxadores.
    for (const [z0, z1] of [
      [15, 22.5],
      [27.5, 33],
    ] as Array<[number, number]>) {
      g.faceGy(0.78, 0.925, 0.07, z0, z1, '#7387a0');
      g.faceGy(0.8, 0.93, 0.03, z0 + 0.6, z1 - 0.6, '#e8eef5');
    }
    // Ímãs e recadinhos.
    const magnets: Array<[number, number, number, number, string]> = [
      [0.22, 20, 0.14, 0.1, '#f2b45c'],
      [0.42, 18.2, 0.16, 0.18, '#e6eef7'],
      [0.26, 13.4, 0.12, 0.1, '#e06c5a'],
      [0.52, 12.2, 0.14, 0.14, '#7fb069'],
    ];
    for (const [gx, z, w, h, color] of magnets) {
      g.faceGy(gx, 0.925, w, z, z + h, color);
    }
    // Luzinha.
    const led = g.xy(0.2, 0.925, 34.5);
    pen.px(led[0], led[1], '#7fd48d');
  });
}

/* --------------------------- Recepção ----------------------------- */

function buildReceptionBenchSprite(): BuiltSprite {
  return buildIsoSprite({ gx0: -0.12, gy0: -0.12, gx1: 3.12, gy1: 1.12, zMin: 0, zMax: 19, pad: 2 }, (g) => {
    g.groundShadow(1.5, 0.55, 1.7, 0.68, 'rgba(10,15,30,0.26)');
    const wood = { top: '#b98a5c', left: '#986b45', right: '#7d5637' };
    // Pés.
    for (const [lx, ly] of [
      [0.12, 0.14],
      [2.74, 0.14],
      [0.12, 0.74],
      [2.74, 0.74],
    ] as Array<[number, number]>) {
      g.box(lx, ly, 0.14, 0.14, 0, 6, { top: '#8a623e', left: '#6f4c30', right: '#5b3d26' }, { outline: OUT_SOFT });
    }
    // Estrutura.
    g.box(0.06, 0.1, 2.88, 0.86, 4.4, 6.4, wood, { outline: OUT });
    // Encosto de ripas.
    g.box(0.08, 0.04, 2.84, 0.2, 6.4, 17.6, wood, { outline: OUT, highlight: '#d9ad7f' });
    // Almofadas (3 lugares).
    for (let i = 0; i < 3; i += 1) {
      const gx = 0.14 + i * 0.94;
      g.box(gx, 0.24, 0.84, 0.68, 6.4, 9.2, { top: i === 1 ? '#6f8fb3' : '#5d7ea3', left: '#496688', right: '#3d5878' }, { outline: OUT, highlight: '#9bb7d6' });
    }
    // Almofada decorativa.
    g.box(0.18, 0.32, 0.3, 0.18, 9.2, 12.4, { top: '#e8b04b', left: '#cf963a', right: '#ae7c2c' }, { outline: OUT });
    // Apoio de braço direito.
    g.box(2.78, 0.1, 0.14, 0.86, 6.4, 12.8, wood, { outline: OUT, highlight: '#d9ad7f' });
  });
}

function buildReceptionShelfSprite(): BuiltSprite {
  // Origem local em (26,13); ocupa gx 0..1, gy 0..3; face principal +gx.
  return buildIsoSprite({ gx0: -0.1, gy0: -0.1, gx1: 1.15, gy1: 3.15, zMin: 0, zMax: 38, pad: 2 }, (g) => {
    const { pen } = g;
    g.groundShadow(0.55, 1.5, 0.7, 1.4, 'rgba(10,15,30,0.24)');
    g.box(0.05, 0.05, 0.86, 2.9, 0, 30, { top: '#c59a6b', left: '#b3885a', right: '#93704a' }, { outline: OUT, highlight: '#e3bd92' });
    // Nichos na face +gx (gx = 0.912).
    const fx = 0.912;
    const cols: Array<[number, number]> = [
      [0.16, 1.0],
      [1.08, 1.92],
      [2.0, 2.84],
    ];
    const rows: Array<[number, number]> = [
      [2.6, 10.2],
      [12.4, 20.0],
      [22.2, 28.4],
    ];
    for (const [a, b] of cols) {
      for (const [z0, z1] of rows) {
        pen.poly([g.xy(fx, a, z1), g.xy(fx, b, z1), g.xy(fx, b, z0), g.xy(fx, a, z0)], '#3f2f25');
        // Borda inferior iluminada.
        pen.line(g.xy(fx, a, z0)[0], g.xy(fx, a, z0)[1], g.xy(fx, b, z0)[0], g.xy(fx, b, z0)[1], '#e0b787');
      }
    }
    // Conteúdo dos nichos.
    // Coluna 1.
    drawBookRow(g, 'gx', fx + 0.004, 0.2, 0.76, 2.6, 10.2, 5);
    drawBookRow(g, 'gx', fx + 0.004, 0.2, 0.5, 12.4, 20.0, 9);
    // Caixa organizadora.
    pen.poly([g.xy(fx + 0.004, 1.42, 17.4), g.xy(fx + 0.004, 1.86, 17.4), g.xy(fx + 0.004, 1.86, 12.4), g.xy(fx + 0.004, 1.42, 12.4)], '#d9cdb8');
    pen.poly([g.xy(fx + 0.004, 1.58, 16.2), g.xy(fx + 0.004, 1.7, 16.2), g.xy(fx + 0.004, 1.7, 15.6), g.xy(fx + 0.004, 1.58, 15.6)], '#8a7a62');
    // Troféu.
    const tb = g.xy(fx + 0.005, 0.42, 22.2);
    pen.rect(tb[0] - 2, tb[1], 4, 2, '#5b3d26');
    pen.rect(tb[0] - 3, tb[1] - 5, 6, 5, '#f0c15f');
    pen.rect(tb[0] - 4, tb[1] - 7, 8, 2, '#f7d988');
    pen.rect(tb[0] - 2, tb[1] - 5, 1, 3, '#fff0c0');
    pen.px(tb[0] + 2, tb[1] - 3, '#c9963a');
    pen.rect(tb[0] + 3, tb[1] - 6, 2, 3, '#e8b04b');
    // Coluna 2: vasinho + livros.
    drawBookRow(g, 'gx', fx + 0.004, 1.12, 0.8, 2.6, 8.6, 17);
    drawBookRow(g, 'gx', fx + 0.004, 1.12, 0.82, 12.4, 20.0, 29);
    // Rádio/relógio.
    pen.poly([g.xy(fx + 0.004, 2.0, 16.6), g.xy(fx + 0.004, 2.74, 16.6), g.xy(fx + 0.004, 2.74, 12.4), g.xy(fx + 0.004, 2.0, 12.4)], '#5b7f9e');
    pen.poly([g.xy(fx + 0.004, 2.08, 15.8), g.xy(fx + 0.004, 2.42, 15.8), g.xy(fx + 0.004, 2.42, 13.2), g.xy(fx + 0.004, 2.08, 13.2)], '#bfe0f5');
    pen.poly([g.xy(fx + 0.004, 2.5, 15.6), g.xy(fx + 0.004, 2.66, 15.6), g.xy(fx + 0.004, 2.66, 13.4), g.xy(fx + 0.004, 2.5, 13.4)], '#3d4b5c');
    // Coluna 3: plantas e cestas.
    // Cesta.
    drawBookRow(g, 'gx', fx + 0.004, 2.04, 0.76, 2.6, 9.4, 33);
    pen.poly([g.xy(fx + 0.004, 2.2, 19.4), g.xy(fx + 0.004, 2.8, 19.4), g.xy(fx + 0.004, 2.8, 12.4), g.xy(fx + 0.004, 2.2, 12.4)], '#c99a5f');
    pen.poly([g.xy(fx + 0.004, 2.2, 19.4), g.xy(fx + 0.004, 2.8, 19.4), g.xy(fx + 0.004, 2.8, 18.6), g.xy(fx + 0.004, 2.2, 18.6)], '#a97c46');
    for (let k = 0; k < 4; k += 1) {
      const a = g.xy(fx + 0.006, 2.24 + k * 0.14, 18.2);
      pen.rect(a[0], a[1], 1, 5, 'rgba(90,60,30,0.4)');
    }
    // Planta no nicho superior direito.
    const p = g.xy(fx + 0.005, 2.42, 22.6);
    pen.rect(p[0] - 3, p[1] - 4, 6, 4, '#e8e1d4');
    pen.rect(p[0] - 2, p[1] - 8, 4, 4, '#3f9b5f');
    pen.rect(p[0] - 5, p[1] - 7, 3, 2, '#57b56e');
    pen.rect(p[0] + 2, p[1] - 9, 3, 3, '#7fd48d');
    pen.rect(p[0] - 1, p[1] - 11, 3, 3, '#62bb7c');
    // Face frontal (+gy) com detalhe.
    pen.poly([g.xy(0.12, 2.952, 29.6), g.xy(0.84, 2.952, 29.6), g.xy(0.84, 2.952, 0.8), g.xy(0.12, 2.952, 0.8)], '#a17a52');
    // Objetos no topo.
    const topBooks = g.xy(0.5, 0.7, 30);
    pen.rect(topBooks[0] - 6, topBooks[1] - 2, 12, 3, '#4f7fb5');
    pen.rect(topBooks[0] - 5, topBooks[1] - 5, 11, 3, '#d97757');
    pen.rect(topBooks[0] - 4, topBooks[1] - 4, 9, 1, '#f3e4d4');
    const tp = g.xy(0.5, 2.2, 30);
    pen.rect(tp[0] - 4, tp[1] - 5, 8, 5, '#e8e1d4');
    pen.rect(tp[0] - 3, tp[1] - 10, 6, 5, '#2f7d4f');
    pen.rect(tp[0] - 6, tp[1] - 9, 3, 3, '#57b56e');
    pen.rect(tp[0] + 3, tp[1] - 11, 3, 4, '#7fd48d');
    pen.rect(tp[0] - 1, tp[1] - 14, 3, 4, '#62bb7c');
    pen.rect(tp[0] - 2, tp[1] - 12, 1, 2, '#a7e6ad');
  });
}

function buildWaterCoolerSprite(): BuiltSprite {
  return buildIsoSprite({ gx0: -0.1, gy0: -0.1, gx1: 1.1, gy1: 1.1, zMin: 0, zMax: 32, pad: 2 }, (g) => {
    const { pen } = g;
    g.groundShadow(0.5, 0.52, 0.55, 0.42, 'rgba(10,15,30,0.28)');
    // Gabinete.
    g.box(0.24, 0.24, 0.52, 0.5, 0, 16, { top: '#f1f5f9', left: '#e3e9f0', right: '#c4d0dc' }, { outline: OUT, highlight: '#ffffff' });
    // Painel frontal (face +gy em gy = 0.74).
    const fy = 0.745;
    g.faceGy(0.3, fy, 0.4, 9.2, 14.6, '#d3dce6');
    // Torneirinhas azul e vermelha.
    const t1 = g.xy(0.42, fy, 12.4);
    const t2 = g.xy(0.58, fy, 12.4);
    pen.rect(t1[0] - 1, t1[1] - 1, 3, 2, '#4f9be6');
    pen.rect(t1[0], t1[1] + 1, 1, 2, '#3f7fd0');
    pen.rect(t2[0] - 1, t2[1] - 1, 3, 2, '#e06c5a');
    pen.rect(t2[0], t2[1] + 1, 1, 2, '#c0503f');
    // Bandeja.
    g.faceGy(0.36, fy, 0.28, 9.6, 10.6, '#9fb0c2');
    // Garrafão azul.
    g.box(0.3, 0.3, 0.4, 0.4, 16, 21, { top: '#c9e8fb', left: 'rgba(126,196,240,0.9)', right: 'rgba(92,162,220,0.9)' }, { outline: 'rgba(30,52,84,0.55)' });
    g.box(0.34, 0.34, 0.32, 0.32, 21, 27, { top: '#d6effc', left: 'rgba(140,208,246,0.9)', right: 'rgba(102,172,226,0.9)' }, { outline: 'rgba(30,52,84,0.55)' });
    // Brilho.
    g.faceGy(0.4, 0.66, 0.07, 22, 26.2, 'rgba(255,255,255,0.5)');
    g.faceGy(0.42, 0.7, 0.05, 17, 20.2, 'rgba(255,255,255,0.4)');
    // Tampa.
    g.diamond(0.42, 0.42, 0.16, 0.16, 28.4, '#4f9be6');
  });
}

function buildEntryMatSprite(): BuiltSprite {
  return buildIsoSprite({ gx0: -0.1, gy0: -0.1, gx1: 1.7, gy1: 0.8, zMin: 0, zMax: 0.5, pad: 2 }, (g) => {
    const { pen } = g;
    g.diamond(0.02, 0.02, 1.56, 0.66, 0.2, 'rgba(8,12,24,0.3)');
    g.diamond(0, 0, 1.56, 0.66, 0.4, '#2c5866');
    g.diamond(0.08, 0.08, 1.4, 0.5, 0.4, '#3a6e7c');
    g.diamond(0.14, 0.13, 1.28, 0.4, 0.4, '#2c5866');
    // Setas apontando para dentro do escritório.
    for (let i = 0; i < 3; i += 1) {
      const cx = 0.36 + i * 0.42;
      const cy = 0.33;
      const a = g.xy(cx, cy, 0.4);
      const left = g.xy(cx - 0.12, cy - 0.1, 0.4);
      const right = g.xy(cx - 0.12, cy + 0.1, 0.4);
      pen.line(left[0], left[1], a[0], a[1], '#dcb86a');
      pen.line(right[0], right[1], a[0], a[1], '#dcb86a');
    }
  });
}

/* -------------------- Peças decorativas extras -------------------- */

function buildCorridorPlantSmall(seed: string): BuiltSprite {
  return buildIsoSprite({ gx0: -0.1, gy0: -0.1, gx1: 0.9, gy1: 0.9, zMin: 0, zMax: 34, pad: 2 }, (g) => {
    g.groundShadow(0.45, 0.5, 0.42, 0.34, 'rgba(10,15,30,0.26)');
    g.box(0.28, 0.28, 0.36, 0.36, 0, 8, { top: '#4a3222', left: '#e9e2d6', right: '#c7beae' }, { outline: OUT, highlight: '#ffffff' });
    g.diamond(0.3, 0.3, 0.32, 0.32, 8, '#4a3222');
    const top = g.xy(0.46, 0.48, 8);
    drawFoliage(g.pen, Math.round(top[0]), Math.round(top[1]) + 1, seededRandom(seed), 1);
  });
}

/* ================================================================== */
/* PERSONAGENS                                                         */
/* ================================================================== */

export const CHAR_CELL_W = 20;
export const CHAR_CELL_H = 28;
const CHAR_FEET_X = 10;
const CHAR_TOP = 3;

export type CharView = 'front' | 'back' | 'left';
export type CharPose = 'idle' | 'walk' | 'sit';
export type SitKind = 'back' | 'front' | 'left';

export interface AvatarSpec {
  skin: string;
  skinShade: string;
  skinLight: string;
  hair: string;
  hairShade: string;
  hairLight: string;
  shirt: string;
  shirtShade: string;
  shirtLight: string;
  sleeve: string;
  pants: string;
  pantsShade: string;
  shoe: string;
  shoeShade: string;
  hairStyle: 0 | 1 | 2 | 3 | 4 | 5;
  glasses: boolean;
  beard: boolean;
  pattern: 0 | 1 | 2;
  accent: string;
}

const SKINS: Array<[string, string, string]> = [
  ['#f8d7be', '#e6b99b', '#fde9d8'],
  ['#f0c19b', '#d9a178', '#f9dcc2'],
  ['#dca277', '#bd8157', '#edbf99'],
  ['#b97f55', '#996241', '#cf9870'],
  ['#8d5c3e', '#6f452d', '#a87556'],
  ['#6b4631', '#513222', '#845c44'],
];

const HAIRS: Array<[string, string, string]> = [
  ['#2a2220', '#171211', '#4a3d38'],
  ['#4a3123', '#302018', '#6b4a36'],
  ['#7a4a28', '#573219', '#a06a42'],
  ['#b56b38', '#8c4c22', '#d48f5c'],
  ['#d6b06c', '#b08a4a', '#efd49c'],
  ['#c7c2bc', '#9d9894', '#e9e5e0'],
  ['#3a3f5e', '#252946', '#5a6190'],
  ['#9c3a2c', '#76251b', '#c6573f'],
];

const PANTS: Array<[string, string]> = [
  ['#394867', '#28344d'],
  ['#2f3a4d', '#1f2836'],
  ['#5a4a3f', '#40342c'],
  ['#46564a', '#303d34'],
  ['#4b3f63', '#342b47'],
  ['#3d4c5c', '#2a3542'],
];

const SHOES: Array<[string, string]> = [
  ['#f0f0ee', '#b9bcc2'],
  ['#2d3140', '#15171f'],
  ['#8a5a3c', '#5f3b25'],
  ['#d9534f', '#a83a37'],
  ['#4f7fb5', '#355d8a'],
];

export function buildAvatarSpec(agent: Pick<AgentSnapshot, 'id' | 'avatarSeed' | 'hue'>): AvatarSpec {
  const rand = seededRandom(`${agent.avatarSeed}|${agent.id}|v2`);
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length) % arr.length];
  const skin = pick(SKINS);
  const hair = pick(HAIRS);
  const pants = pick(PANTS);
  const shoe = pick(SHOES);
  const hue = ((agent.hue % 360) + 360) % 360;
  // Saturação/leveza levemente variáveis para a camiseta não ficar monótona.
  const sat = 54 + Math.floor(rand() * 14);
  const lig = 48 + Math.floor(rand() * 10);
  const shirt = hsl(hue, sat, lig);
  const shirtShade = hsl(hue, sat - 6, lig - 14);
  const shirtLight = hsl(hue, sat - 4, Math.min(varLig(lig + 16), 86));
  const hairStyle = Math.floor(rand() * 6) as AvatarSpec['hairStyle'];
  const glasses = rand() < 0.34;
  const beard = rand() < 0.28;
  const pattern = Math.floor(rand() * 3) as AvatarSpec['pattern'];
  const accent = pick(['#f6e27a', '#ffffff', '#1f2937', '#f8b4a0', '#a7e6ad']);
  return {
    skin: skin[0],
    skinShade: skin[1],
    skinLight: skin[2],
    hair: hair[0],
    hairShade: hair[1],
    hairLight: hair[2],
    shirt,
    shirtShade,
    shirtLight,
    sleeve: shirt,
    pants: pants[0],
    pantsShade: pants[1],
    shoe: shoe[0],
    shoeShade: shoe[1],
    hairStyle,
    glasses,
    beard,
    pattern,
    accent,
  };
}

function varLig(v: number): number {
  return Math.max(0, Math.min(100, v));
}

/** Pincel de personagem: coordenadas locais 12×24 (x 0..11, y 0..23). */
class CharPen {
  readonly pen: PixelPen;
  readonly ox: number;
  readonly oy: number;

  constructor(pen: PixelPen, ox: number, oy: number) {
    this.pen = pen;
    this.ox = ox;
    this.oy = oy;
  }

  r(x: number, y: number, w: number, h: number, c: string): void {
    this.pen.rect(this.ox + x, this.oy + y, w, h, c);
  }

  p(x: number, y: number, c: string): void {
    this.pen.px(this.ox + x, this.oy + y, c);
  }
}

function drawHeadFront(c: CharPen, s: AvatarSpec, bob: number, blink = false): void {
  const y = bob;
  // Pescoço.
  c.r(5, 8 + y, 2, 2, s.skinShade);
  // Rosto.
  c.r(3, 3 + y, 6, 6, s.skin);
  c.r(2, 4 + y, 1, 3, s.skin); // orelhas
  c.r(9, 4 + y, 1, 3, s.skin);
  c.p(2, 6 + y, s.skinShade);
  c.p(9, 6 + y, s.skinShade);
  // Queixo/sombra.
  c.r(4, 8 + y, 4, 1, s.skinShade);
  // Bochechas.
  c.p(3, 6 + y, s.skinLight);
  c.p(8, 6 + y, s.skinLight);
  // Olhos.
  if (blink) {
    c.p(4, 6 + y, '#1f2430');
    c.p(7, 6 + y, '#1f2430');
  } else {
    c.r(4, 5 + y, 1, 2, '#1f2430');
    c.r(7, 5 + y, 1, 2, '#1f2430');
    c.p(4, 5 + y, '#ffffff');
    c.p(7, 5 + y, '#ffffff');
  }
  // Sobrancelhas.
  c.p(4, 4 + y, s.hairShade);
  c.p(7, 4 + y, s.hairShade);
  // Nariz.
  c.p(5, 6 + y, s.skinShade);
  c.p(6, 6 + y, s.skinShade);
  // Boca.
  if (s.beard) {
    c.r(4, 7 + y, 4, 2, s.hairShade);
    c.p(5, 8 + y, s.skin);
    c.p(6, 8 + y, s.skin);
    c.r(5, 7 + y, 2, 1, '#5b2f2a');
  } else {
    c.r(5, 7 + y, 2, 1, '#8c4a3c');
  }
  // Óculos.
  if (s.glasses) {
    c.p(3, 5 + y, '#1f2430');
    c.p(5, 5 + y, '#1f2430');
    c.p(6, 5 + y, '#1f2430');
    c.p(8, 5 + y, '#1f2430');
    c.p(3, 6 + y, '#1f2430');
    c.p(8, 6 + y, '#1f2430');
    c.p(4, 5 + y, '#9bd0f5');
    c.p(7, 5 + y, '#9bd0f5');
  }
  // Cabelo por estilo (frente).
  drawHairFront(c, s, y);
}

function drawHairFront(c: CharPen, s: AvatarSpec, y: number): void {
  const h = s.hair;
  const hd = s.hairShade;
  const hl = s.hairLight;
  switch (s.hairStyle) {
    case 0: // curto
      c.r(3, 1 + y, 6, 2, h);
      c.r(2, 2 + y, 8, 2, h);
      c.r(2, 4 + y, 1, 1, h);
      c.r(9, 4 + y, 1, 1, h);
      c.r(4, 1 + y, 3, 1, hl);
      c.p(3, 3 + y, hd);
      c.p(8, 3 + y, hd);
      break;
    case 1: // longo
      c.r(3, 1 + y, 6, 2, h);
      c.r(2, 2 + y, 8, 2, h);
      c.r(1, 3 + y, 2, 9, h);
      c.r(9, 3 + y, 2, 9, h);
      c.p(4, 1 + y, hl);
      c.p(5, 1 + y, hl);
      c.r(1, 10 + y, 1, 2, hd);
      c.r(10, 10 + y, 1, 2, hd);
      c.p(3, 3 + y, hd);
      break;
    case 2: // coque
      c.r(4, 0 + y, 4, 2, h);
      c.r(3, 2 + y, 6, 2, h);
      c.r(2, 3 + y, 1, 2, h);
      c.r(9, 3 + y, 1, 2, h);
      c.p(5, 0 + y, hl);
      c.p(6, 0 + y, hl);
      c.p(3, 3 + y, hd);
      break;
    case 3: // cacheado / volumoso
      c.r(2, 0 + y, 8, 3, h);
      c.r(1, 2 + y, 1, 4, h);
      c.r(10, 2 + y, 1, 4, h);
      c.r(2, 3 + y, 1, 2, h);
      c.r(9, 3 + y, 1, 2, h);
      c.p(3, 0 + y, hd);
      c.p(7, 0 + y, hl);
      c.p(4, 1 + y, hl);
      c.p(8, 1 + y, hd);
      c.p(1, 4 + y, hd);
      c.p(10, 4 + y, hd);
      break;
    case 4: // franja lateral / rabo de cavalo
      c.r(3, 1 + y, 6, 2, h);
      c.r(2, 2 + y, 8, 2, h);
      c.r(2, 4 + y, 2, 2, h);
      c.r(9, 4 + y, 1, 5, h);
      c.r(10, 5 + y, 2, 4, h);
      c.p(4, 1 + y, hl);
      c.p(10, 4 + y, hd);
      break;
    default: // capacete / boné
      c.r(3, 1 + y, 6, 2, h);
      c.r(2, 2 + y, 8, 2, h);
      c.r(1, 3 + y, 10, 1, s.accent);
      c.r(8, 4 + y, 4, 1, s.accent);
      c.p(4, 1 + y, hl);
      c.p(2, 3 + y, hd);
      break;
  }
}

function drawHeadBack(c: CharPen, s: AvatarSpec, bob: number): void {
  const y = bob;
  // Pescoço.
  c.r(5, 8 + y, 2, 2, s.skinShade);
  // Nuca (quase toda coberta pelo cabelo).
  c.r(3, 3 + y, 6, 6, s.skin);
  c.r(2, 4 + y, 1, 3, s.skinShade);
  c.r(9, 4 + y, 1, 3, s.skinShade);
  c.r(4, 8 + y, 4, 1, s.skinShade);
  drawHairBack(c, s, y);
}

function drawHairBack(c: CharPen, s: AvatarSpec, y: number): void {
  const h = s.hair;
  const hd = s.hairShade;
  const hl = s.hairLight;
  switch (s.hairStyle) {
    case 0:
      c.r(3, 1 + y, 6, 2, h);
      c.r(2, 2 + y, 8, 5, h);
      c.r(3, 7 + y, 6, 1, h);
      c.r(4, 8 + y, 4, 1, hd);
      c.r(4, 1 + y, 3, 1, hl);
      c.r(2, 6 + y, 1, 1, hd);
      c.r(9, 6 + y, 1, 1, hd);
      break;
    case 1:
      c.r(3, 1 + y, 6, 2, h);
      c.r(2, 2 + y, 8, 4, h);
      c.r(1, 3 + y, 10, 7, h);
      c.r(2, 10 + y, 8, 2, h);
      c.r(4, 1 + y, 3, 1, hl);
      c.r(2, 8 + y, 2, 3, hd);
      c.r(8, 8 + y, 2, 3, hd);
      c.r(5, 12 + y, 2, 1, hd);
      break;
    case 2:
      c.r(4, 0 + y, 4, 2, h);
      c.r(3, 2 + y, 6, 2, h);
      c.r(2, 3 + y, 8, 4, h);
      c.r(3, 7 + y, 6, 1, hd);
      c.p(5, 0 + y, hl);
      c.p(6, 0 + y, hl);
      break;
    case 3:
      c.r(2, 0 + y, 8, 3, h);
      c.r(1, 2 + y, 10, 5, h);
      c.r(2, 7 + y, 8, 1, h);
      c.p(3, 0 + y, hd);
      c.p(7, 0 + y, hl);
      c.p(4, 1 + y, hl);
      c.p(2, 3 + y, hd);
      c.p(9, 3 + y, hd);
      c.p(8, 2 + y, hl);
      break;
    case 4:
      c.r(3, 1 + y, 6, 2, h);
      c.r(2, 2 + y, 8, 5, h);
      c.r(3, 7 + y, 6, 1, hd);
      c.r(4, 7 + y, 4, 5, h);
      c.r(5, 11 + y, 2, 2, hd);
      c.p(4, 1 + y, hl);
      c.p(8, 5 + y, hd);
      break;
    default:
      c.r(3, 1 + y, 6, 2, h);
      c.r(2, 2 + y, 8, 5, h);
      c.r(1, 3 + y, 10, 1, s.accent);
      c.r(3, 7 + y, 6, 1, hd);
      c.p(4, 1 + y, hl);
      c.p(9, 5 + y, hd);
      break;
  }
}

function drawHeadLeft(c: CharPen, s: AvatarSpec, bob: number): void {
  const y = bob;
  c.r(5, 8 + y, 2, 2, s.skinShade);
  // Rosto de perfil (olhando para a esquerda).
  c.r(3, 3 + y, 6, 6, s.skin);
  c.r(2, 5 + y, 1, 2, s.skin); // nariz
  c.r(3, 8 + y, 5, 1, s.skinShade);
  c.p(4, 6 + y, s.skinLight);
  // Olho.
  c.r(4, 5 + y, 1, 2, '#1f2430');
  c.p(4, 5 + y, '#ffffff');
  c.p(4, 4 + y, s.hairShade);
  if (s.glasses) {
    c.p(3, 5 + y, '#1f2430');
    c.p(5, 5 + y, '#1f2430');
    c.p(5, 6 + y, '#1f2430');
    c.p(6, 5 + y, '#1f2430');
    c.r(4, 5 + y, 1, 1, '#9bd0f5');
  }
  if (s.beard) {
    c.r(3, 7 + y, 4, 2, s.hairShade);
    c.p(3, 8 + y, s.skinShade);
    c.r(2, 7 + y, 1, 1, '#5b2f2a');
  } else {
    c.r(3, 7 + y, 2, 1, '#8c4a3c');
  }
  // Orelha.
  c.r(7, 5 + y, 1, 2, s.skinShade);
  // Cabelo (perfil).
  const h = s.hair;
  const hd = s.hairShade;
  const hl = s.hairLight;
  switch (s.hairStyle) {
    case 0:
      c.r(3, 1 + y, 6, 2, h);
      c.r(3, 2 + y, 7, 2, h);
      c.r(7, 4 + y, 3, 2, h);
      c.r(4, 1 + y, 3, 1, hl);
      c.r(9, 5 + y, 1, 1, hd);
      break;
    case 1:
      c.r(3, 1 + y, 6, 2, h);
      c.r(2, 2 + y, 8, 3, h);
      c.r(7, 4 + y, 4, 8, h);
      c.r(8, 9 + y, 3, 3, hd);
      c.p(4, 1 + y, hl);
      c.p(5, 1 + y, hl);
      break;
    case 2:
      c.r(4, 0 + y, 4, 2, h);
      c.r(3, 2 + y, 7, 2, h);
      c.r(7, 4 + y, 3, 2, h);
      c.p(5, 0 + y, hl);
      c.p(8, 5 + y, hd);
      break;
    case 3:
      c.r(2, 0 + y, 8, 3, h);
      c.r(2, 2 + y, 9, 4, h);
      c.r(8, 5 + y, 3, 2, hd);
      c.p(4, 0 + y, hl);
      c.p(3, 2 + y, hd);
      break;
    case 4:
      c.r(3, 1 + y, 6, 2, h);
      c.r(2, 2 + y, 8, 3, h);
      c.r(8, 4 + y, 3, 2, h);
      c.r(9, 5 + y, 2, 4, h);
      c.p(4, 1 + y, hl);
      break;
    default:
      c.r(3, 1 + y, 6, 2, h);
      c.r(2, 2 + y, 8, 2, h);
      c.r(2, 3 + y, 9, 1, s.accent);
      c.r(1, 4 + y, 4, 1, s.accent);
      c.p(4, 1 + y, hl);
      break;
  }
  if (s.hairStyle === 2) c.r(4, 0 + y, 4, 1, h);
}

function drawTorsoFront(c: CharPen, s: AvatarSpec, armL: number, armR: number, bob: number): void {
  const y = 9 + bob;
  // Pescoço.
  c.r(5, y, 2, 1, s.skinShade);
  // Camiseta.
  c.r(2, y + 1, 8, 6, s.shirt);
  c.r(3, y, 6, 1, s.shirt);
  c.r(2, y + 1, 1, 6, s.shirtLight);
  c.r(9, y + 1, 1, 6, s.shirtShade);
  c.r(2, y + 7, 8, 1, s.shirtShade);
  // Gola.
  c.r(4, y, 4, 1, s.shirtLight);
  c.p(5, y + 1, s.skinShade);
  c.p(6, y + 1, s.skinShade);
  // Estampa.
  if (s.pattern === 0) {
    c.r(5, y + 3, 2, 2, s.accent);
  } else if (s.pattern === 1) {
    c.r(4, y + 3, 4, 1, s.accent);
    c.r(4, y + 5, 4, 1, withAlpha(s.accent, 0.85));
  } else {
    c.p(5, y + 2, s.accent);
    c.p(6, y + 3, s.accent);
    c.p(5, y + 4, s.accent);
  }
  // Braços (mangas + antebraços).
  // Braço esquerdo (lado esquerdo da tela, x 0..1) e direito (x 10..11).
  for (const side of [0, 1] as const) {
    const ax = side === 0 ? 0 : 10;
    const swing = side === 0 ? armL : armR;
    const shoulderY = y + 1;
    c.r(ax, shoulderY + Math.max(0, swing), 2, 2, s.shirt); // manga
    const sleeveEnd = shoulderY + 2 + Math.max(0, swing);
    if (swing < 0) {
      // Braço erguido/dobrado: desenha deslocado para cima.
      c.r(ax, shoulderY + swing, 2, 2, s.shirt);
      c.r(ax, sleeveEnd + swing, 2, 2, s.skin);
      c.p(ax + (side === 0 ? 0 : 1), sleeveEnd + swing + 2, s.skinShade);
    } else {
      c.r(ax, sleeveEnd, 2, 3, s.skin);
      c.p(ax + (side === 0 ? 0 : 1), sleeveEnd + 2, s.skinShade);
    }
  }
}

function drawTorsoBack(c: CharPen, s: AvatarSpec, armL: number, armR: number, bob: number): void {
  const y = 9 + bob;
  c.r(5, y, 2, 1, s.skinShade);
  c.r(2, y + 1, 8, 6, s.shirt);
  c.r(3, y, 6, 1, s.shirt);
  c.r(2, y + 1, 1, 6, s.shirtLight);
  c.r(9, y + 1, 1, 6, s.shirtShade);
  c.r(2, y + 7, 8, 1, s.shirtShade);
  c.r(4, y, 4, 1, s.shirtShade);
  // Costas: detalhe sutil (costura / estampa).
  if (s.pattern === 1) {
    c.r(5, y + 2, 2, 3, withAlpha(s.accent, 0.85));
  } else {
    c.r(5, y + 1, 1, 5, withAlpha(s.shirtLight, 0.5));
  }
  for (const side of [0, 1] as const) {
    const ax = side === 0 ? 0 : 10;
    const swing = side === 0 ? armL : armR;
    const shoulderY = y + 1;
    c.r(ax, shoulderY + Math.max(0, swing), 2, 2, s.shirt);
    const sleeveEnd = shoulderY + 2 + Math.max(0, swing);
    if (swing < 0) {
      c.r(ax, shoulderY + swing, 2, 2, s.shirt);
      c.r(ax, sleeveEnd + swing, 2, 2, s.skin);
    } else {
      c.r(ax, sleeveEnd, 2, 3, s.skin);
      c.p(ax + (side === 0 ? 0 : 1), sleeveEnd + 2, s.skinShade);
    }
  }
}

function drawTorsoLeft(c: CharPen, s: AvatarSpec, armSwing: number, bob: number): void {
  const y = 9 + bob;
  c.r(5, y, 2, 1, s.skinShade);
  // Tronco de perfil (mais estreito).
  c.r(3, y + 1, 6, 6, s.shirt);
  c.r(4, y, 4, 1, s.shirt);
  c.r(3, y + 1, 1, 6, s.shirtLight);
  c.r(8, y + 1, 1, 6, s.shirtShade);
  c.r(3, y + 7, 6, 1, s.shirtShade);
  if (s.pattern === 0) c.p(4, y + 4, s.accent);
  else if (s.pattern === 1) c.r(4, y + 4, 1, 2, s.accent);
  // Braço visível (à frente do tronco).
  const sx = 5 + armSwing;
  c.r(sx, y + 1, 2, 2, s.shirt);
  c.r(sx, y + 3, 2, 2, s.shirtShade);
  c.r(sx, y + 5, 2, 2, s.skin);
  c.p(sx, y + 6, s.skinShade);
}

function drawLegsFront(c: CharPen, s: AvatarSpec, pose: 'stand' | number, bob: number): void {
  const hipY = 16 + bob;
  let lLift = 0;
  let rLift = 0;
  let lShift = 0;
  let rShift = 0;
  if (pose === 0) {
    lLift = 1;
    lShift = -1;
    rLift = 0;
  } else if (pose === 2) {
    rLift = 1;
    rShift = 1;
    lLift = 0;
  } else if (pose === 1 || pose === 3) {
    lLift = 0;
    rLift = 0;
  }
  // Quadril.
  c.r(3, hipY, 6, 2, s.pants);
  c.r(3, hipY, 1, 2, s.pantsShade);
  c.r(8, hipY, 1, 2, s.pantsShade);
  // Pernas.
  const legLen = pose === 1 || pose === 3 ? 4 : 5;
  c.r(3 + lShift, hipY + 2, 2, legLen - lLift, s.pants);
  c.r(7 + rShift, hipY + 2, 2, legLen - rLift, s.pants);
  c.p(3 + lShift, hipY + 3, s.pantsShade);
  c.p(8 + rShift, hipY + 3, s.pantsShade);
  // Sapatos.
  const shoeY = hipY + 2 + legLen;
  c.r(2 + lShift, shoeY - lLift, 3, 2, s.shoe);
  c.r(7 + rShift, shoeY - rLift, 3, 2, s.shoe);
  c.r(2 + lShift, shoeY + 1 - lLift, 3, 1, s.shoeShade);
  c.r(7 + rShift, shoeY + 1 - rLift, 3, 1, s.shoeShade);
  // Se perna erguida, o sapato sobe 1px.
  if (lLift > 0) c.r(2 + lShift, shoeY - 1, 3, 2, s.shoe);
  if (rLift > 0) c.r(7 + rShift, shoeY - 1, 3, 2, s.shoe);
}

function drawLegsBack(c: CharPen, s: AvatarSpec, pose: 'stand' | number, bob: number): void {
  // Semelhante à frente, com sapatos vistos por trás (calcanhar).
  const hipY = 16 + bob;
  let lLift = 0;
  let rLift = 0;
  let lShift = 0;
  let rShift = 0;
  if (pose === 0) {
    lLift = 1;
    lShift = -1;
  } else if (pose === 2) {
    rLift = 1;
    rShift = 1;
  }
  c.r(3, hipY, 6, 2, s.pants);
  c.r(3, hipY, 1, 2, s.pantsShade);
  c.r(8, hipY, 1, 2, s.pantsShade);
  const legLen = pose === 1 || pose === 3 ? 4 : 5;
  c.r(3 + lShift, hipY + 2, 2, legLen - lLift, s.pants);
  c.r(7 + rShift, hipY + 2, 2, legLen - rLift, s.pants);
  const shoeY = hipY + 2 + legLen;
  c.r(3 + lShift, shoeY - lLift, 2, 2, s.shoeShade);
  c.r(7 + rShift, shoeY - rLift, 2, 2, s.shoeShade);
  c.r(3 + lShift, shoeY - lLift, 2, 1, s.shoe);
  c.r(7 + rShift, shoeY - rLift, 2, 1, s.shoe);
}

function drawLegsLeft(c: CharPen, s: AvatarSpec, pose: 'stand' | number, bob: number): void {
  const hipY = 16 + bob;
  // Quadril de perfil.
  c.r(4, hipY, 4, 2, s.pants);
  let aShift = 0;
  let bShift = 0;
  let aLift = 0;
  let bLift = 0;
  if (pose === 0) {
    aShift = -2;
    bShift = 2;
  } else if (pose === 2) {
    aShift = 2;
    bShift = -2;
  }
  let aLen = 5;
  let bLen = 5;
  if (pose === 1) {
    aLen = 4;
    bShift = 1;
    bLift = 1;
  }
  if (pose === 3) {
    bLen = 4;
    aShift = -1;
    aLift = 1;
  }
  // Perna de trás primeiro.
  const backX = 5 + bShift;
  const frontX = 4 + aShift;
  c.r(backX, hipY + 2, 2, bLen - bLift, s.pantsShade);
  c.r(backX - 1, hipY + 2 + bLen - bLift, 3, 2, s.shoeShade);
  c.r(frontX, hipY + 2, 2, aLen - aLift, s.pants);
  c.r(frontX - 1, hipY + 2 + aLen - aLift, 3, 2, s.shoe);
  c.r(frontX - 1, hipY + 3 + aLen - aLift, 3, 1, s.shoeShade);
}

/** Desenha um frame de personagem em pé (idle/walk) na posição (ox, oy) do canvas. */
function drawStandingFrame(pen: PixelPen, ox: number, oy: number, s: AvatarSpec, view: CharView, pose: 'idle' | 'walk', frame: number): void {
  const c = new CharPen(pen, ox, oy);
  if (view === 'front') {
    if (pose === 'idle') {
      const bob = frame === 1 ? 1 : 0;
      drawLegsFront(c, s, 'stand', 0);
      drawTorsoFront(c, s, 0, 0, bob);
      drawHeadFront(c, s, bob);
    } else {
      const bob = frame === 1 || frame === 3 ? -1 : 0;
      const legPose = frame;
      const armL = frame === 0 ? 1 : frame === 2 ? -1 : 0;
      const armR = frame === 0 ? -1 : frame === 2 ? 1 : 0;
      drawLegsFront(c, s, legPose, 0);
      drawTorsoFront(c, s, armL, armR, bob);
      drawHeadFront(c, s, bob);
    }
  } else if (view === 'back') {
    if (pose === 'idle') {
      const bob = frame === 1 ? 1 : 0;
      drawLegsBack(c, s, 'stand', 0);
      drawTorsoBack(c, s, 0, 0, bob);
      drawHeadBack(c, s, bob);
    } else {
      const bob = frame === 1 || frame === 3 ? -1 : 0;
      const legPose = frame;
      const armL = frame === 0 ? 1 : frame === 2 ? -1 : 0;
      const armR = frame === 0 ? -1 : frame === 2 ? 1 : 0;
      drawLegsBack(c, s, legPose, 0);
      drawTorsoBack(c, s, armL, armR, bob);
      drawHeadBack(c, s, bob);
    }
  } else {
    if (pose === 'idle') {
      const bob = frame === 1 ? 1 : 0;
      drawLegsLeft(c, s, 'stand', 0);
      drawTorsoLeft(c, s, 0, bob);
      drawHeadLeft(c, s, bob);
    } else {
      const bob = frame === 1 || frame === 3 ? -1 : 0;
      const legPose = frame;
      const armSwing = frame === 0 ? 1 : frame === 2 ? -1 : 0;
      drawLegsLeft(c, s, legPose, 0);
      drawTorsoLeft(c, s, armSwing, bob);
      drawHeadLeft(c, s, bob);
    }
  }
}

/** Frame sentado (corpo elevado ~6px, pernas dobradas). */
function drawSittingFrame(pen: PixelPen, ox: number, oy: number, s: AvatarSpec, kind: SitKind, frame: number): void {
  const c = new CharPen(pen, ox, oy);
  // Elevação do assento: o quadril fica ~6px acima do chão.
  const lift = 6;
  if (kind === 'back') {
    const typeFrame = frame === 1;
    const bob = typeFrame ? 1 : 0;
    const baseY = -lift + 2; // topo do tronco ~ y=5
    // Pernas/quadril aparecem pouco (atrás do encosto/da mesa).
    c.r(3, baseY + 16, 6, 2, s.pantsShade);
    c.r(2, baseY + 17, 8, 1, s.pantsShade);
    // Tronco de costas.
    const y = baseY + 9;
    c.r(5, y, 2, 1, s.skinShade);
    c.r(2, y + 1, 8, 6, s.shirt);
    c.r(3, y, 6, 1, s.shirt);
    c.r(2, y + 1, 1, 6, s.shirtLight);
    c.r(9, y + 1, 1, 6, s.shirtShade);
    c.r(2, y + 7, 8, 1, s.shirtShade);
    c.r(4, y, 4, 1, s.shirtShade);
    if (s.pattern === 1) c.r(5, y + 2, 2, 3, withAlpha(s.accent, 0.85));
    else c.r(5, y + 1, 1, 5, withAlpha(s.shirtLight, 0.5));
    // Braços: digitando (alternando) ou parados.
    for (const side of [0, 1] as const) {
      const ax = side === 0 ? 0 : 10;
      const typing = typeFrame && side === 0 ? -1 : typeFrame && side === 1 ? 0 : 0;
      if (typeFrame) {
        c.r(ax, y + 2, 2, 3, s.shirt);
        if (side === 0) {
          c.r(ax, y + 4 + typing, 2, 2, s.skin);
        } else {
          c.r(ax, y + 4, 2, 2, s.skin);
        }
        c.p(side === 0 ? 1 : 11, y + 8, s.skin);
      } else {
        c.r(ax, y + 1, 2, 3, s.shirt);
        c.r(ax, y + 4, 2, 3, s.skin);
        c.r(ax, y + 7, 2, 1, s.skinShade);
      }
    }
    drawHeadBack(c, s, baseY + bob);
  } else if (kind === 'front') {
    const bob = frame === 1 ? 1 : 0;
    const baseY = -lift + 1;
    // Coxas (à frente do sofá).
    c.r(2, baseY + 16, 8, 2, s.pants);
    c.r(3, baseY + 18, 2, 2, s.pantsShade);
    c.r(7, baseY + 18, 2, 2, s.pantsShade);
    c.r(2, baseY + 20, 3, 2, s.shoe);
    c.r(7, baseY + 20, 3, 2, s.shoe);
    drawTorsoFront(c, s, 0, 0, baseY);
    // Braços descansando no colo.
    drawHeadFront(c, s, baseY + bob);
  } else {
    const bob = frame === 1 ? 1 : 0;
    const baseY = -lift + 1;
    // Sentado de perfil (olhando para a esquerda): coxas para a esquerda, pés para baixo.
    c.r(1, baseY + 16, 6, 2, s.pants);
    c.r(0, baseY + 18, 2, 3, s.pantsShade);
    c.r(0, baseY + 21, 3, 2, s.shoe);
    c.r(3, baseY + 18, 3, 2, s.pantsShade);
    // Tronco.
    const y = baseY + 9;
    c.r(5, y, 2, 1, s.skinShade);
    c.r(4, y + 1, 6, 6, s.shirt);
    c.r(5, y, 4, 1, s.shirt);
    c.r(4, y + 1, 1, 6, s.shirtLight);
    c.r(9, y + 1, 1, 6, s.shirtShade);
    c.r(4, y + 7, 6, 1, s.shirtShade);
    if (s.pattern === 0) c.p(5, y + 4, s.accent);
    // Braço apoiado à frente.
    c.r(3, y + 2, 2, 2, s.shirt);
    c.r(2, y + 4, 3, 3, s.skin);
    c.p(2, y + 5, s.skinShade);
    drawHeadLeft(c, s, baseY + bob);
  }
}

export type CharAnimKey =
  | 'idle_front'
  | 'idle_back'
  | 'idle_left'
  | 'walk_front'
  | 'walk_back'
  | 'walk_left'
  | 'sit_back'
  | 'sit_front'
  | 'sit_left';

export interface AvatarSheet {
  textures: Record<CharAnimKey, Texture[]>;
  frames: Record<CharAnimKey, number>;
  source: Texture;
  cellW: number;
  cellH: number;
  anchorX: number;
  anchorY: number;
}

const SHEET_ROWS: Array<{ key: CharAnimKey; count: number }> = [
  { key: 'idle_front', count: 2 },
  { key: 'idle_back', count: 2 },
  { key: 'idle_left', count: 2 },
  { key: 'walk_front', count: 4 },
  { key: 'walk_back', count: 4 },
  { key: 'walk_left', count: 4 },
  { key: 'sit_back', count: 2 },
  { key: 'sit_front', count: 2 },
  { key: 'sit_left', count: 2 },
];

/** Gera todos os frames do agente em uma única folha de sprites (uma textura-fonte). */
export function buildAvatarSheet(spec: AvatarSpec): AvatarSheet {
  const cols = 4;
  const { canvas, ctx } = createCanvas(CHAR_CELL_W * cols, CHAR_CELL_H * SHEET_ROWS.length);
  const pen = new PixelPen(ctx, canvas.width, canvas.height);
  const frames: Record<CharAnimKey, number> = {} as Record<CharAnimKey, number>;
  SHEET_ROWS.forEach((row, rowIndex) => {
    frames[row.key] = row.count;
    for (let f = 0; f < row.count; f += 1) {
      const ox = f * CHAR_CELL_W + 4;
      const oy = rowIndex * CHAR_CELL_H + CHAR_TOP;
      if (row.key === 'idle_front' || row.key === 'idle_back' || row.key === 'idle_left') {
        const view = row.key.replace('idle_', '') as CharView;
        drawStandingFrame(pen, ox, oy, spec, view, 'idle', f);
      } else if (row.key === 'walk_front' || row.key === 'walk_back' || row.key === 'walk_left') {
        const view = row.key.replace('walk_', '') as CharView;
        drawStandingFrame(pen, ox, oy, spec, view, 'walk', f);
      } else {
        const kind = row.key.replace('sit_', '') as SitKind;
        drawSittingFrame(pen, ox, oy, spec, kind, f);
      }
    }
  });
  const source = textureFromCanvas(canvas);
  const textures = {} as Record<CharAnimKey, Texture[]>;
  for (let rowIndex = 0; rowIndex < SHEET_ROWS.length; rowIndex += 1) {
    const row = SHEET_ROWS[rowIndex];
    const list: Texture[] = [];
    for (let f = 0; f < row.count; f += 1) {
      const tex = new Texture({
        source: source.source,
        frame: new Rectangle(f * CHAR_CELL_W, rowIndex * CHAR_CELL_H, CHAR_CELL_W, CHAR_CELL_H),
        defaultAnchor: { x: CHAR_FEET_X / CHAR_CELL_W, y: (CHAR_TOP + 24) / CHAR_CELL_H },
      });
      tex.source.scaleMode = 'nearest';
      tex.label = `${row.key}:${f}`;
      list.push(tex);
    }
    textures[row.key] = list;
  }
  return {
    textures,
    frames,
    source,
    cellW: CHAR_CELL_W,
    cellH: CHAR_CELL_H,
    anchorX: CHAR_FEET_X,
    anchorY: CHAR_TOP + 24,
  };
}

/* ---------------------- Sombra, balões e nomes -------------------- */

export interface ShadowTexture {
  texture: Texture;
  width: number;
  height: number;
}

export function buildShadowTexture(): ShadowTexture {
  const w = 18;
  const h = 8;
  const { canvas, ctx } = createCanvas(w, h);
  const pen = new PixelPen(ctx, w, h);
  pen.ellipse(w / 2, h / 2, w / 2 - 0.5, h / 2 - 0.5, 'rgba(10,15,30,0.42)');
  pen.ellipse(w / 2, h / 2, w / 2 - 2.5, h / 2 - 1.8, 'rgba(10,15,30,0.5)');
  return { texture: textureFromCanvas(canvas), width: w, height: h };
}

export interface BubbleTextures {
  textures: Record<BubbleKind, Texture[]>;
  anchorX: number;
  anchorY: number;
  width: number;
  height: number;
}

const BUBBLE_W = 19;
const BUBBLE_H = 18;

function drawBubbleBase(pen: PixelPen, bg: string, border: string, tail = true): void {
  // Bolha 15×13 no topo (x 2..16, y 1..13), rabicho embaixo.
  const x = 2;
  const y = 1;
  const w = 15;
  const h = 12;
  // Sombra.
  pen.rect(x + 1, y + 1, w, h, 'rgba(8,12,24,0.28)');
  pen.rect(x + 3, y + h, w - 6, 1, 'rgba(8,12,24,0.28)');
  // Corpo com cantos chanfrados.
  pen.rect(x + 1, y, w - 2, h, bg);
  pen.rect(x, y + 1, w, h - 2, bg);
  // Rabicho.
  if (tail) {
    pen.rect(x + 6, y + h, 3, 1, bg);
    pen.rect(x + 7, y + h + 1, 2, 1, bg);
    pen.rect(x + 8, y + h + 2, 1, 1, bg);
  }
  // Contorno.
  pen.hline(x + 1, x + w - 2, y, border);
  pen.hline(x + 1, x + w - 2, y + h - 1, border);
  pen.vline(x, y + 1, y + h - 2, border);
  pen.vline(x + w - 1, y + 1, y + h - 2, border);
  if (tail) {
    pen.hline(x + 6, x + 8, y + h, border);
    pen.px(x + 9, y + h, border);
    pen.px(x + 8, y + h + 2, border);
    pen.px(x + 9, y + h + 1, border);
    pen.px(x + 10, y + h + 2, border);
    pen.px(x + 7, y + h + 1, border);
    pen.px(x + 6, y + h + 2, border);
    pen.px(x + 9, y + h + 2, border);
  }
  // Brilho superior.
  pen.hline(x + 2, x + w - 3, y + 1, 'rgba(255,255,255,0.65)');
}

function drawBubbleContent(pen: PixelPen, kind: BubbleKind, frame: number): void {
  const cx = 9;
  const cy = 7;
  if (kind === 'typing' || kind === 'dots') {
    const base = kind === 'typing' ? '#60a5fa' : '#94a3b8';
    const hi = kind === 'typing' ? '#bfdbfe' : '#cbd5e1';
    const active = kind === 'typing' ? frame % 3 : frame % 2;
    for (let i = 0; i < 3; i += 1) {
      const x = cx - 5 + i * 4;
      const on = i === active;
      pen.rect(x, cy - 1, 2, 2, on ? hi : base);
      if (on) pen.px(x, cy - 1, '#ffffff');
    }
    return;
  }
  if (kind === 'question') {
    // Ponto de interrogação âmbar em bitmap 5×7.
    const glyph = ['01110', '10001', '00001', '00010', '00100', '00000', '00100'];
    const gx = cx - 2;
    const gy = cy - 4;
    for (let r = 0; r < glyph.length; r += 1) {
      for (let c = 0; c < 5; c += 1) {
        if (glyph[r][c] === '1') pen.px(gx + c, gy + r, '#b45309');
      }
    }
    // Sombra clara inferior para dar volume.
    for (let r = 0; r < glyph.length; r += 1) {
      for (let c = 0; c < 5; c += 1) {
        if (glyph[r][c] === '1' && r < 6 && glyph[r + 1][c] === '0') pen.px(gx + c, gy + r, '#f59e0b');
      }
    }
    pen.px(gx + 2, gy + 1, '#fbbf24');
    return;
  }
  if (kind === 'check') {
    const pts: Array<[number, number]> = [
      [4, 7],
      [5, 7],
      [6, 8],
      [7, 8],
      [8, 8],
      [9, 7],
      [10, 6],
      [11, 5],
      [12, 4],
    ];
    for (const [x, y] of pts) {
      pen.rect(x, y, 2, 2, '#16a34a');
      pen.px(x, y, '#4ade80');
    }
    return;
  }
  if (kind === 'warning') {
    // Triângulo âmbar com exclamação.
    for (let r = 0; r < 8; r += 1) {
      const half = Math.ceil(r * 0.72);
      pen.hline(cx - half, cx + half - 1, cy - 4 + r, '#f59e0b');
    }
    pen.hline(cx - 1, cx, cy - 4, '#b45309');
    pen.hline(cx - 4, cx + 3, cy + 3, '#b45309');
    for (let r = 1; r < 8; r += 1) {
      const half = Math.ceil(r * 0.72);
      pen.px(cx + half - 1, cy - 4 + r, '#b45309');
      pen.px(cx - half, cy - 4 + r, '#b45309');
    }
    pen.rect(cx - 1 <= cx ? cx - 1 : cx, cy - 2, 1, 3, '#ffffff');
    pen.rect(cx, cy - 2, 1, 3, '#7c2d12');
    pen.px(cx, cy + 2, '#7c2d12');
    return;
  }
  if (kind === 'coffee') {
    // Xícara com vapor.
    pen.rect(cx - 4, cy - 1, 8, 1, '#f8fafc');
    pen.rect(cx - 4, cy, 8, 4, '#e2e8f0');
    pen.rect(cx - 3, cy, 6, 3, '#f8fafc');
    pen.rect(cx - 2, cy, 4, 1, '#8b5a3c');
    pen.rect(cx + 4, cy, 2, 1, '#cbd5e1');
    pen.rect(cx + 5, cy + 1, 1, 2, '#cbd5e1');
    pen.rect(cx + 4, cy + 2, 2, 1, '#e2e8f0');
    pen.rect(cx - 5, cy + 4, 10, 1, '#94a3b8');
    // Vapor.
    const steam = frame === 0 ? [0, 0, 1, 1, 0, 0] : [1, 0, 0, 1, 0, 1];
    for (let i = 0; i < 3; i += 1) {
      const sx = cx - 3 + i * 3 + (steam[i] === 1 ? 1 : 0);
      pen.px(sx, cy - 3, 'rgba(148,163,184,0.85)');
      pen.px(sx + (steam[i + 3] === 1 ? 1 : 0), cy - 4, 'rgba(148,163,184,0.6)');
    }
    return;
  }
  // zzz: três "z" de tamanhos diferentes flutuando.
  const drawZ = (x: number, y: number, size: number, color: string) => {
    pen.hline(x, x + size - 1, y, color);
    pen.hline(x, x + size - 1, y + size - 1, color);
    for (let i = 0; i < size; i += 1) {
      pen.px(x + size - 1 - i, y + i, color);
    }
  };
  drawZ(cx - 2, cy - 5, 5, '#475569');
  drawZ(cx - 5, cy - 1, 3, '#64748b');
  drawZ(cx + 3, cy + 1, 3, '#94a3b8');
  // Brilho no Z grande.
  pen.px(cx - 2, cy - 5, '#94a3b8');
  pen.px(cx - 1, cy - 5, '#94a3b8');
}

export function buildBubbleTextures(): BubbleTextures {
  const kinds: Array<{ kind: BubbleKind; frames: number }> = [
    { kind: 'typing', frames: 4 },
    { kind: 'question', frames: 2 },
    { kind: 'dots', frames: 2 },
    { kind: 'zzz', frames: 2 },
    { kind: 'coffee', frames: 2 },
    { kind: 'warning', frames: 2 },
    { kind: 'check', frames: 1 },
  ];
  const textures = {} as Record<BubbleKind, Texture[]>;
  for (const { kind, frames } of kinds) {
    const list: Texture[] = [];
    for (let f = 0; f < frames; f += 1) {
      const { canvas, ctx } = createCanvas(BUBBLE_W, BUBBLE_H);
      const pen = new PixelPen(ctx, BUBBLE_W, BUBBLE_H);
      if (kind === 'question') {
        drawBubbleBase(pen, '#fff7e6', '#b45309');
        // Brilho âmbar no topo.
        pen.rect(4, 2, 4, 1, 'rgba(251,191,36,0.55)');
      } else if (kind === 'warning') {
        drawBubbleBase(pen, '#fff4e0', '#c2410c');
      } else {
        drawBubbleBase(pen, '#fbfaf5', '#1f2937');
      }
      drawBubbleContent(pen, kind, f);
      list.push(textureFromCanvas(canvas));
    }
    textures[kind] = list;
  }
  return { textures, anchorX: 10, anchorY: 18, width: BUBBLE_W, height: BUBBLE_H };
}

export interface ChatBubbleTextures {
  frames: Texture[];
  anchorX: number;
  anchorY: number;
  width: number;
  height: number;
}

/** Balão de conversa (camada ambiente: chat entre agentes pareados). */
export function buildChatBubbleTextures(): ChatBubbleTextures {
  const frames: Texture[] = [];
  for (let f = 0; f < 3; f += 1) {
    const { canvas, ctx } = createCanvas(BUBBLE_W, BUBBLE_H);
    const pen = new PixelPen(ctx, BUBBLE_W, BUBBLE_H);
    drawBubbleBase(pen, '#f0fdf4', '#15803d');
    const cx = 9;
    const cy = 7;
    // Balão maior (esquerda) e balão menor (direita), alternando o rabicho.
    pen.rect(cx - 6, cy - 4, 8, 5, '#dcfce7');
    pen.hline(cx - 6, cx + 1, cy - 4, '#16a34a');
    pen.hline(cx - 6, cx + 1, cy, '#16a34a');
    pen.vline(cx - 6, cy - 4, cy, '#16a34a');
    pen.vline(cx + 1, cy - 4, cy, '#16a34a');
    pen.px(cx - 4, cy + 1, '#16a34a');
    pen.px(cx - 3, cy + 1, '#dcfce7');
    pen.rect(cx - 4, cy - 2, 4, 1, '#15803d');
    pen.rect(cx, cy - 2, 6, 4, '#bbf7d0');
    pen.hline(cx, cx + 5, cy - 2, '#16a34a');
    pen.hline(cx, cx + 5, cy + 1, '#16a34a');
    pen.vline(cx, cy - 2, cy + 1, '#16a34a');
    pen.vline(cx + 5, cy - 2, cy + 1, '#16a34a');
    const dotShift = f % 3;
    pen.px(cx + 2 + dotShift, cy, '#15803d');
    pen.px(cx + 4, cy - 1 + (f % 2), '#15803d');
    frames.push(textureFromCanvas(canvas));
  }
  return { frames, anchorX: 10, anchorY: 18, width: BUBBLE_W, height: BUBBLE_H };
}

/* Plaquinha de nome (hover/seleção). */

export interface NameTagTexture {
  texture: Texture;
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
}

export function buildNameTagTexture(name: string): NameTagTexture {
  const fontSize = 8;
  const font = `700 ${fontSize}px Silkscreen, "Courier New", monospace`;
  const measure = createCanvas(240, 24);
  measure.ctx.font = font;
  const text = name.length > 22 ? `${name.slice(0, 21)}…` : name;
  const textW = Math.min(200, Math.ceil(measure.ctx.measureText(text).width));
  const w = Math.max(18, textW + 12);
  const h = 13;
  const { canvas, ctx } = createCanvas(w, h);
  const pen = new PixelPen(ctx, w, h);
  pen.rect(0, 0, w, h, 'rgba(15,23,42,0.88)');
  pen.hline(1, w - 2, 0, 'rgba(203,213,225,0.6)');
  pen.hline(1, w - 2, h - 1, 'rgba(203,213,225,0.5)');
  pen.vline(0, 1, h - 2, 'rgba(203,213,225,0.5)');
  pen.vline(w - 1, 1, h - 2, 'rgba(203,213,225,0.5)');
  // Texto em silkscreen recortado (sem AA).
  const tc = createCanvas(textW + 6, 14);
  tc.ctx.font = font;
  tc.ctx.textBaseline = 'top';
  tc.ctx.fillStyle = '#fff';
  tc.ctx.fillText(text, 0, 0);
  const data = tc.ctx.getImageData(0, 0, textW + 6, 14).data;
  const [r, g, b] = hexToRgb('#f8fafc');
  const ty = 2;
  for (let py = 0; py < 12; py += 1) {
    for (let px = 0; px < textW + 4; px += 1) {
      const a = data[(py * (textW + 6) + px) * 4 + 3];
      if (a > 96 && px + 6 < w - 1) pen.px(px + 6, ty + py, `rgb(${r},${g},${b})`);
    }
  }
  return { texture: textureFromCanvas(canvas), width: w, height: h, anchorX: w / 2, anchorY: h + 2 };
}

/* ================================================================== */
/* CONJUNTO DE MÓVEIS                                                 */
/* ================================================================== */

export interface FurniturePiece {
  id: string;
  sprite: BuiltSprite;
  /** Posição no mundo (âncora do sprite). */
  x: number;
  y: number;
  /** Profundidade em unidades de grade (gx+gy). */
  depth: number;
  bias?: number;
}

export function buildFurnitureSet(options: Partial<FurnitureOptions> = {}): FurniturePiece[] {
  const sofaColor: SofaColor = options.sofaColor ?? 'teal';
  const plants: PlantStyle = options.plants ?? 'lush';
  const showFloorLamp = options.floorLamp ?? true;
  const showBookshelves = options.bookshelves ?? true;
  const showWaterCooler = options.waterCooler ?? true;
  const showFridge = options.fridge ?? true;

  const pieces: FurniturePiece[] = [];
  const add = (id: string, sprite: BuiltSprite, gx: number, gy: number, depth: number, bias?: number) => {
    const p = project(gx, gy);
    pieces.push({ id, sprite, x: p.x, y: p.y, depth, bias });
  };

  // Mesas de trabalho.
  for (const desk of DESKS) {
    add(desk.id, buildDeskSprite(desk), desk.dx, desk.dy, desk.dx + desk.dy + 1.5);
  }
  // Mesa de reunião + cadeiras.
  add('meeting-table', buildMeetingTableSprite(), 21, 4, 23 + 5);
  MEETING_SPOTS.forEach((spot, i) => {
    const facing = spot.facing;
    const isLeftEnd = spot.id === 'meeting-6';
    const depth = spot.seat.gx + spot.seat.gy + (isLeftEnd ? 2.95 : -0.06);
    add(`meeting-chair-${i}`, buildMeetingChairSprite(facing), spot.seat.gx, spot.seat.gy, depth);
  });
  // Lounge.
  add('sofa', buildSofaSprite(sofaColor), 2, 14, 18.0);
  add('armchair', buildLoungeArmchairSprite(), 8, 15, 8.5 + 15.5);
  add('coffee-table', buildCoffeeTableSprite(), 4, 17, 22.5);
  if (showBookshelves) add('lounge-bookshelf', buildLoungeBookshelfSprite(), 1, 17, 19.5);
  if (plants !== 'none') {
    add('plant-lounge-a', buildBigPlantSprite('lounge-plant-a', 0, 'terracotta'), 1, 13, 15.0);
  }
  if (plants === 'lush') {
    add('plant-lounge-b', buildBigPlantSprite('lounge-plant-b', 1, 'white'), 9, 13, 23.0);
  }
  if (showFloorLamp) add('floor-lamp', buildFloorLampSprite(), 9.5, 18.95, 28.4);
  // Copa.
  add('cafe-counter', buildCafeCounterSprite(), 13, 14, 28.6);
  if (showFridge) add('fridge', buildFridgeSprite(), 17, 14, 32.0);
  // Recepção.
  add('reception-bench', buildReceptionBenchSprite(), 21, 17, 40.0);
  if (showBookshelves) add('reception-shelf', buildReceptionShelfSprite(), 26, 13, 41.0);
  if (plants !== 'none') {
    add('plant-reception-a', buildBigPlantSprite('reception-plant-a', 2, 'white'), 20, 11, 32.0);
  }
  if (plants === 'lush') {
    add('plant-reception-b', buildBigPlantSprite('reception-plant-b', 0, 'terracotta'), 25, 18, 44.0);
  }
  if (showWaterCooler) add('water-cooler', buildWaterCoolerSprite(), 20, 18, 39.0);
  add('entry-mat', buildEntryMatSprite(), 24.35, 18.95, 43.5);
  // Cantos do corredor.
  if (plants === 'lush') {
    add('plant-corner-a', buildCorridorPlantSmall('corner-plant-a'), 27.05, 0.05, 27.1);
    add('plant-corner-b', buildCorridorPlantSmall('corner-plant-b'), 0.02, 19.02, 19.1);
  }

  return pieces;
}

/** Locais de café usados para os ajustes de profundidade das banquetas. */
