/**
 * Backdrop do escritório: piso em losangos por sala, tapetes, letreiros,
 * paredes azul-ardósia com janelas (céu, nuvens, silhueta de prédios),
 * relógio e quadro. Tudo procedural em um canvas WORLD_W × WORLD_H.
 */
import {
  GRID_H,
  GRID_W,
  OX,
  OY,
  ROOMS,
  WALL_H,
  WORLD_H,
  WORLD_W,
  roomAt,
  type RoomId,
} from './layout';
import {
  GridPen,
  PixelPen,
  createCanvas,
  hashString,
  hexToRgb,
  mix,
  mulberry32,
  seededRandom,
  withAlpha,
} from './pixel';
import { createDefaultOfficeConfig, type OfficeConfig } from '../../shared/officeConfig';
import {
  getThemePalette,
  resolveRoomLabel,
  type ThemePalette,
  type WindowTheme,
} from './visualConfig';
import type { RoomKey } from '../../shared/officeConfig';

const SLAB = 10;

const ROOM_ACCENT: Record<string, string> = {
  work: '#f2b45c',
  meeting: '#7fb2f2',
  lounge: '#ee9473',
  cafe: '#a9d3a0',
  reception: '#67cbc4',
  corridor: '#cbd5e1',
};

function roomKind(x: number, y: number): RoomId {
  return roomAt(x + 0.5, y + 0.5).id;
}

/* ------------------------------------------------------------------ */
/* Piso                                                                */
/* ------------------------------------------------------------------ */

function drawSlab(pen: PixelPen, g: GridPen, colors: ThemePalette['slab']): void {
  const leftCorner = g.xy(0, GRID_H, 0);
  const rightCorner = g.xy(GRID_W, 0, 0);
  const bottomCorner = g.xy(GRID_W, GRID_H, 0);

  // Faces frontais da laje (espessura do piso).
  g.faceGy(0, GRID_H, GRID_W, -SLAB, -3, colors.faceBottom);
  g.faceGy(0, GRID_H, GRID_W, -3, 0, colors.faceTop);
  g.faceGx(GRID_W, 0, GRID_H, -SLAB, -3, colors.sideBottom);
  g.faceGx(GRID_W, 0, GRID_H, -3, 0, colors.sideTop);

  // Faixa de luz sutil e contorno inferior.
  pen.line(leftCorner[0], leftCorner[1] + SLAB, bottomCorner[0], bottomCorner[1] + SLAB, colors.edge);
  pen.line(bottomCorner[0], bottomCorner[1] + SLAB, rightCorner[0], rightCorner[1] + SLAB, colors.edge);
  pen.line(bottomCorner[0], bottomCorner[1] + 1, bottomCorner[0], bottomCorner[1] + SLAB, colors.edge);
  // Brilho fino na quina superior da laje.
  pen.line(leftCorner[0], leftCorner[1] + 1, bottomCorner[0], bottomCorner[1] + 1, withAlpha(colors.highlight, 0.28));
  pen.line(bottomCorner[0], bottomCorner[1] + 1, rightCorner[0], rightCorner[1] + 1, withAlpha(colors.highlight, 0.18));
}

function drawStoneFloor(pen: PixelPen, g: GridPen, x: number, y: number, stone: ThemePalette['stone']): void {
  const rand = seededRandom(`stone:${x}:${y}`);
  const tones = stone.tones;
  const base = tones[Math.floor(rand() * tones.length)];
  g.diamond(x, y, 1, 1, 0, base);
  // Luz na borda superior (dá a impressão de placa de pedra).
  const top = g.xy(x, y, 0);
  const right = g.xy(x + 1, y, 0);
  const left = g.xy(x, y + 1, 0);
  pen.line(top[0], top[1], right[0], right[1] - 1, withAlpha(stone.topLight, 0.22));
  pen.line(top[0], top[1] + 1, left[0] + 1, left[1], withAlpha(stone.topLight, 0.1));
  // Junta inferior.
  const bottom = g.xy(x + 1, y + 1, 0);
  pen.line(left[0], left[1], bottom[0], bottom[1], withAlpha(stone.joint, 0.32));
  pen.line(right[0], right[1], bottom[0], bottom[1], withAlpha(stone.joint, 0.32));
  if (rand() > 0.6) {
    const sx = top[0] + 16;
    const sy = top[1] + 8;
    pen.px(sx - 2, sy, withAlpha(stone.speck, 0.45));
    pen.px(sx, sy + 1, withAlpha(stone.speck, 0.35));
  }
}

function drawWorkFloor(pen: PixelPen, g: GridPen, wood: ThemePalette['wood']): void {
  const x1 = 1;
  const x2 = 18;
  const y1 = 1;
  const y2 = 12;
  const rowH = 0.5;
  const palette = wood.palette;
  const rows = Math.round((y2 - y1) / rowH);
  for (let r = 0; r < rows; r += 1) {
    const gy0 = y1 + r * rowH;
    let cursor = x1 - (((r * 7) % 5) * 0.4);
    let plank = 0;
    while (cursor < x2) {
      const next = cursor + 3;
      const a = Math.max(x1, cursor);
      const b = Math.min(x2, next);
      if (b > a) {
        const h = hashString(`plank:${r}:${plank}`);
        const color = palette[h % palette.length];
        g.diamond(a, gy0, b - a, rowH, 0, color);
        // Veio da madeira: risquinhos mais claros ao longo de gx.
        const rand = mulberry32(h);
        const grains = 2 + Math.floor(rand() * 3);
        for (let k = 0; k < grains; k += 1) {
          const gx = a + 0.12 + rand() * Math.max(0.05, b - a - 0.4);
          const gy = gy0 + 0.12 + rand() * 0.2;
          const p0 = g.xy(gx, gy, 0);
          const p1 = g.xy(gx + 0.18 + rand() * 0.22, gy, 0);
          pen.line(p0[0], p0[1], p1[0], p1[1], withAlpha(rand() > 0.5 ? wood.grainLight : wood.grainDark, 0.42));
        }
        // Brilho na borda superior da tábua.
        const p0 = g.xy(a, gy0, 0);
        const p1 = g.xy(b, gy0, 0);
        pen.line(p0[0], p0[1], p1[0], p1[1], withAlpha(wood.edgeLight, 0.28));
      }
      cursor = next;
      plank += 1;
    }
    // Junta entre fileiras de tábuas.
    if (r > 0) {
      const p0 = g.xy(x1, gy0, 0);
      const p1 = g.xy(x2, gy0, 0);
      pen.line(p0[0], p0[1], p1[0], p1[1], withAlpha(wood.seam, 0.5));
    }
  }
  // Juntas verticais (topo das tábuas) e contorno da sala.
  for (let r = 0; r < rows; r += 1) {
    const gy0 = y1 + r * rowH;
    let cursor = x1 - (((r * 7) % 5) * 0.4);
    while (cursor < x2) {
      const next = cursor + 3;
      if (cursor > x1 && cursor < x2) {
        const a = g.xy(cursor, gy0, 0);
        const b = g.xy(cursor, Math.min(y2, gy0 + rowH), 0);
        pen.line(a[0], a[1], b[0], b[1], withAlpha(wood.seam, 0.5));
      }
      cursor = next;
    }
  }
}

function drawCarpetTile(
  pen: PixelPen,
  g: GridPen,
  x: number,
  y: number,
  base: string,
  speckColors: [string, string],
): void {
  g.diamond(x, y, 1, 1, 0, base);
  const rand = seededRandom(`carpet:${base}:${x}:${y}`);
  const top = g.xy(x, y, 0);
  // Textura de carpete: pontinhos de 1px espalhados.
  for (let i = 0; i < 7; i += 1) {
    const px = top[0] + 2 + Math.floor(rand() * 28);
    const py = top[1] + 1 + Math.floor(rand() * 14);
    pen.px(px, py, withAlpha(rand() > 0.5 ? speckColors[0] : speckColors[1], 0.5));
  }
}

function rugRect(
  g: GridPen,
  x: number,
  y: number,
  w: number,
  d: number,
  layers: Array<{ inset: number; color: string }>,
): void {
  for (const layer of layers) {
    g.diamond(x + layer.inset, y + layer.inset, w - layer.inset * 2, d - layer.inset * 2, 0, layer.color);
  }
}

function drawMeetingRug(pen: PixelPen, g: GridPen): void {
  const x = 19.9;
  const y = 2.35;
  const w = 6.2;
  const d = 5.3;
  // Sombra leve da borda.
  g.diamond(x + 0.08, y + 0.08, w, d, 0, 'rgba(15,23,42,0.22)');
  rugRect(g, x, y, w, d, [
    { inset: 0, color: '#d9c9a5' },
    { inset: 0.16, color: '#3d5278' },
    { inset: 0.34, color: '#2f4266' },
  ]);
  // Padrão: losangos claros e dourados em grade.
  for (let ix = 0; ix < 7; ix += 1) {
    for (let iy = 0; iy < 6; iy += 1) {
      const cx = x + 0.75 + ix * 0.78;
      const cy = y + 0.72 + iy * 0.8;
      if (cx > x + w - 0.6 || cy > y + d - 0.6) continue;
      if ((ix + iy) % 2 === 0) {
        g.diamond(cx - 0.14, cy - 0.14, 0.28, 0.28, 0, '#5b78a6');
        const c = g.xy(cx, cy, 0);
        pen.px(c[0], c[1], '#89a8d6');
      } else {
        g.diamond(cx - 0.1, cy - 0.1, 0.2, 0.2, 0, '#c8a45e');
      }
    }
  }
  // Linha interna dourada.
  const inner = 0.34;
  const corners: [number, number][] = [
    g.xy(x + inner, y + inner, 0),
    g.xy(x + w - inner, y + inner, 0),
    g.xy(x + w - inner, y + d - inner, 0),
    g.xy(x + inner, y + d - inner, 0),
  ];
  pen.stroke(corners, withAlpha('#e2c27c', 0.55), true);
}

function drawLoungeRug(pen: PixelPen, g: GridPen): void {
  const x = 1.65;
  const y = 14.45;
  const w = 7.5;
  const d = 4.3;
  g.diamond(x + 0.08, y + 0.08, w, d, 0, 'rgba(15,23,42,0.22)');
  rugRect(g, x, y, w, d, [
    { inset: 0, color: '#b2543f' },
    { inset: 0.16, color: '#ecd9b0' },
    { inset: 0.28, color: '#8c3d33' },
    { inset: 0.44, color: '#7c352d' },
  ]);
  // Faixas kilim ao longo de gy (listras finas nas pontas).
  for (const off of [0.55, 0.72, w - 0.72, w - 0.55]) {
    const a = g.xy(x + off, y + 0.3, 0);
    const b = g.xy(x + off, y + d - 0.3, 0);
    pen.line(a[0], a[1], b[0], b[1], withAlpha('#e2b25a', 0.75));
  }
  // Losangos em duas fileiras.
  for (let i = 0; i < 6; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      const cx = x + 1.35 + i * 1.0;
      const cy = y + 1.2 + j * 1.0;
      if (cx > x + w - 0.9) continue;
      const big = (i + j) % 2 === 0;
      if (big) {
        g.diamond(cx - 0.3, cy - 0.3, 0.6, 0.6, 0, '#e2b25a');
        g.diamond(cx - 0.15, cy - 0.15, 0.3, 0.3, 0, '#3f8b86');
        const c = g.xy(cx, cy, 0);
        pen.px(c[0], c[1], '#ecd9b0');
      } else {
        g.diamond(cx - 0.2, cy - 0.2, 0.4, 0.4, 0, '#3f8b86');
        const c = g.xy(cx, cy, 0);
        pen.px(c[0], c[1], '#e2b25a');
      }
    }
  }
}

function drawReceptionRug(g: GridPen): void {
  const x = 20.65;
  const y = 15.55;
  const w = 4.4;
  const d = 2.6;
  g.diamond(x + 0.07, y + 0.07, w, d, 0, 'rgba(15,23,42,0.2)');
  rugRect(g, x, y, w, d, [
    { inset: 0, color: '#2c5866' },
    { inset: 0.13, color: '#dcb86a' },
    { inset: 0.24, color: '#3a6e7c' },
    { inset: 0.38, color: '#336473' },
  ]);
  // Losangos claros.
  for (let ix = 0; ix < 6; ix += 1) {
    for (let iy = 0; iy < 4; iy += 1) {
      const cx = x + 0.8 + ix * 0.72;
      const cy = y + 0.65 + iy * 0.62;
      if (cx > x + w - 0.6 || cy > y + d - 0.5) continue;
      g.diamond(cx - 0.12, cy - 0.12, 0.24, 0.24, 0, '#4c8794');
    }
  }
  // Medalhão central.
  const cx = x + w / 2;
  const cy = y + d / 2;
  g.diamond(cx - 0.62, cy - 0.56, 1.24, 1.12, 0, '#dcb86a');
  g.diamond(cx - 0.48, cy - 0.44, 0.96, 0.88, 0, '#2c5866');
  g.diamond(cx - 0.3, cy - 0.28, 0.6, 0.56, 0, '#67b8bd');
  g.diamond(cx - 0.14, cy - 0.14, 0.28, 0.28, 0, '#f0d9a0');
}

/* -------------------------- Tapetes modernos ---------------------- */

function drawMeetingRugModern(g: GridPen): void {
  const x = 19.9;
  const y = 2.35;
  const w = 6.2;
  const d = 5.3;
  g.diamond(x + 0.08, y + 0.08, w, d, 0, 'rgba(15,23,42,0.22)');
  rugRect(g, x, y, w, d, [
    { inset: 0, color: '#e8e3d8' },
    { inset: 0.14, color: '#2f3b4c' },
    { inset: 0.28, color: '#d9d3c6' },
  ]);
  // Blocos geométricos assimétricos.
  g.diamond(x + 0.5, y + 0.7, 2.1, 1.5, 0, '#d97757');
  g.diamond(x + 2.9, y + 0.9, 1.5, 0.7, 0, '#4f9d9a');
  g.diamond(x + 1.5, y + 2.7, 1.2, 1.3, 0, '#2f3b4c');
  g.diamond(x + 3.4, y + 2.2, 1.9, 1.9, 0, '#e0b04a');
  g.diamond(x + 4.2, y + 3.4, 0.9, 0.8, 0, '#e8e3d8');
  g.diamond(x + 0.6, y + 4.0, 1.4, 0.6, 0, '#4f9d9a');
}

function drawLoungeRugModern(g: GridPen): void {
  const x = 1.65;
  const y = 14.45;
  const w = 7.5;
  const d = 4.3;
  g.diamond(x + 0.08, y + 0.08, w, d, 0, 'rgba(15,23,42,0.22)');
  rugRect(g, x, y, w, d, [
    { inset: 0, color: '#cfc8ba' },
    { inset: 0.15, color: '#3d4a5c' },
    { inset: 0.28, color: '#d9d2c5' },
  ]);
  // Arcos/blocos modernos.
  g.diamond(x + 0.6, y + 0.7, 2.2, 0.9, 0, '#e0a94f');
  g.diamond(x + 3.1, y + 0.8, 1.7, 1.6, 0, '#3d4a5c');
  g.diamond(x + 5.1, y + 0.9, 1.4, 0.8, 0, '#d97757');
  g.diamond(x + 1.0, y + 2.5, 1.5, 1.0, 0, '#67b8bd');
  g.diamond(x + 2.9, y + 2.7, 2.4, 0.8, 0, '#3d4a5c');
  g.diamond(x + 5.6, y + 2.4, 0.9, 1.2, 0, '#e0a94f');
}

function drawReceptionRugModern(g: GridPen): void {
  const x = 20.65;
  const y = 15.55;
  const w = 4.4;
  const d = 2.6;
  g.diamond(x + 0.07, y + 0.07, w, d, 0, 'rgba(15,23,42,0.2)');
  rugRect(g, x, y, w, d, [
    { inset: 0, color: '#2f3b4c' },
    { inset: 0.12, color: '#e6dccb' },
    { inset: 0.22, color: '#3d4a5c' },
  ]);
  // Faixas diagonais modernas.
  g.diamond(x + 0.5, y + 0.5, 1.3, 0.6, 0, '#e2b25a');
  g.diamond(x + 1.9, y + 0.6, 1.0, 0.5, 0, '#67b8bd');
  g.diamond(x + 2.9, y + 0.7, 0.8, 0.5, 0, '#d97757');
  g.diamond(x + 0.8, y + 1.4, 2.0, 0.5, 0, '#e6dccb');
  g.diamond(x + 2.4, y + 1.7, 1.4, 0.4, 0, '#e2b25a');
}

function drawRugs(pen: PixelPen, g: GridPen, style: string): void {
  if (style === 'none') return;
  if (style === 'modern') {
    drawMeetingRugModern(g);
    drawLoungeRugModern(g);
    drawReceptionRugModern(g);
    return;
  }
  drawMeetingRug(pen, g);
  drawLoungeRug(pen, g);
  drawReceptionRug(g);
}

/* ------------------------------------------------------------------ */
/* Paredes                                                             */
/* ------------------------------------------------------------------ */

type WallAxis = 'gx' | 'gy';

/** Ponto (t ao longo da parede, z de altura) em pixels do mundo. */
function wallPoint(axis: WallAxis, t: number, z: number): [number, number] {
  if (axis === 'gx') return [OX + t * 16, OY + t * 8 - z];
  return [OX - t * 16, OY + t * 8 - z];
}

function drawWall(
  pen: PixelPen,
  axis: WallAxis,
  length: number,
  face: string,
  faceDark: string,
  cap: string,
  capEdge: string,
  walls: ThemePalette['walls'],
): void {
  const a = wallPoint(axis, 0, 0);
  const b = wallPoint(axis, length, 0);
  // Face principal.
  pen.poly(
    [
      [a[0], a[1] - WALL_H],
      [b[0], b[1] - WALL_H],
      [b[0], b[1]],
      [a[0], a[1]],
    ],
    face,
  );
  // Painéis verticais sutis a cada 2 tiles.
  for (let t = 2; t < length; t += 2) {
    const top = wallPoint(axis, t, 51);
    const bottom = wallPoint(axis, t, 7);
    pen.line(top[0], top[1], bottom[0], bottom[1], withAlpha(faceDark, 0.55));
  }
  // Friso horizontal no meio da parede.
  for (const z of [26, 27]) {
    const p0 = wallPoint(axis, 0, z);
    const p1 = wallPoint(axis, length, z);
    pen.line(p0[0], p0[1], p1[0], p1[1], withAlpha(z === 26 ? faceDark : walls.panelLight, z === 26 ? 0.5 : 0.16));
  }
  // Rodapé.
  const bb0 = wallPoint(axis, 0, 7);
  const bb1 = wallPoint(axis, length, 7);
  pen.poly(
    [
      [bb0[0], bb0[1] - 7],
      [bb1[0], bb1[1] - 7],
      [bb1[0], bb1[1]],
      [bb0[0], bb0[1]],
    ],
    walls.baseboard,
  );
  pen.line(bb0[0], bb0[1] - 7, bb1[0], bb1[1] - 7, withAlpha(walls.baseboardEdge, 0.35));
  // Cap superior mais claro.
  pen.poly(
    [
      [a[0], a[1] - WALL_H],
      [b[0], b[1] - WALL_H],
      [b[0], b[1] - WALL_H + 5],
      [a[0], a[1] - WALL_H + 5],
    ],
    cap,
  );
  const capB0 = wallPoint(axis, 0, WALL_H - 5);
  const capB1 = wallPoint(axis, length, WALL_H - 5);
  pen.line(capB0[0], capB0[1], capB1[0], capB1[1], capEdge);
  const capT0 = wallPoint(axis, 0, WALL_H);
  const capT1 = wallPoint(axis, length, WALL_H);
  pen.line(capT0[0], capT0[1], capT1[0], capT1[1], walls.capTop);
  pen.line(capT0[0], capT0[1] + 1, capT1[0], capT1[1] + 1, withAlpha(walls.capLine, 0.35));
  // Contorno inferior.
  pen.line(a[0], a[1], b[0], b[1], walls.bottom);
}

interface WindowContent {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

function buildWindowContent(w: number, h: number, seed: string, win: WindowTheme): WindowContent {
  const { canvas, ctx } = createCanvas(w, h);
  const rand = seededRandom(seed);
  // Céu em degradê.
  for (let y = 0; y < h; y += 1) {
    const t = y / Math.max(1, h - 1);
    const color = t < 0.55 ? mix(win.skyTop, win.skyMid, t / 0.55) : mix(win.skyMid, win.skyBottom, (t - 0.55) / 0.45);
    ctx.fillStyle = color;
    ctx.fillRect(0, y, w, 1);
  }
  // Estrelas (apenas temas noturnos).
  if (win.stars) {
    for (let i = 0; i < 22; i += 1) {
      const sx = Math.floor(rand() * w);
      const sy = Math.floor(rand() * Math.max(4, h * 0.5));
      ctx.fillStyle = i % 4 === 0 ? 'rgba(255,255,255,0.9)' : 'rgba(200,220,255,0.55)';
      ctx.fillRect(sx, sy, 1, 1);
    }
  }
  // Sol / lua.
  const sunX = w - 10 - Math.floor(rand() * 6);
  const sunY = 6;
  const r = win.orbSize;
  ctx.fillStyle = win.orbHalo;
  ctx.fillRect(sunX - (r + 2), sunY - (r + 2), (r + 2) * 2, (r + 2) * 2);
  ctx.fillStyle = win.orb;
  ctx.fillRect(sunX - r, sunY - r, r * 2, r * 2);
  ctx.fillStyle = win.orbCore;
  ctx.fillRect(sunX - 2, sunY - 2, 3, 3);

  // Nuvens (blocos fofos).
  const cloudCount = 2 + Math.floor(rand() * 2);
  for (let c = 0; c < cloudCount; c += 1) {
    const cx = Math.floor(rand() * (w - 14)) + 4;
    const cy = 6 + Math.floor(rand() * Math.max(4, h * 0.34));
    const cw = 7 + Math.floor(rand() * 7);
    ctx.fillStyle = win.cloudA;
    ctx.fillRect(cx, cy + 2, cw, 2);
    ctx.fillStyle = win.cloudB;
    ctx.fillRect(cx + 2, cy, cw - 5, 2);
    ctx.fillRect(cx + Math.floor(cw / 2) - 2, cy - 1, 4, 2);
    ctx.fillStyle = win.cloudShade;
    ctx.fillRect(cx + 1, cy + 4, cw - 2, 1);
  }

  // Silhueta de prédios ao fundo.
  const horizon = h - 3;
  // Camada distante.
  for (let x = -2; x < w; ) {
    const bw = 4 + Math.floor(rand() * 6);
    const bh = 4 + Math.floor(rand() * 7);
    ctx.fillStyle = rand() > 0.5 ? win.farA : win.farB;
    ctx.fillRect(x, horizon - bh, bw, bh + 3);
    x += bw + Math.floor(rand() * 2);
  }
  // Camada próxima.
  for (let x = -1; x < w; ) {
    const bw = 5 + Math.floor(rand() * 7);
    const bh = 5 + Math.floor(rand() * 10);
    const tones = win.near;
    ctx.fillStyle = tones[Math.floor(rand() * tones.length)];
    ctx.fillRect(x, horizon - bh, bw, bh + 3);
    // Topo iluminado.
    ctx.fillStyle = win.buildingTop;
    ctx.fillRect(x, horizon - bh, bw, 1);
    // Janelinhas acesas.
    for (let wy = horizon - bh + 2; wy < horizon - 1; wy += 3) {
      for (let wx = x + 1; wx < x + bw - 1; wx += 2) {
        const roll = rand();
        if (roll > win.litThreshold) {
          ctx.fillStyle = roll > 0.86 ? win.litWarm : win.litCool;
          ctx.fillRect(wx, wy, 1, 1);
        }
      }
    }
    x += bw + Math.floor(rand() * 2);
  }
  // Brilho diagonal no vidro.
  ctx.fillStyle = win.shine;
  const shineA = Math.floor(w * 0.18);
  const band = Math.max(4, Math.floor(w * 0.09));
  for (let y = 0; y < h; y += 1) {
    const x0 = shineA + Math.floor(y * 0.55);
    ctx.fillRect(x0, y, band, 1);
    ctx.fillRect(x0 + band + 3, y, Math.max(1, Math.floor(band / 3)), 1);
  }
  return { canvas, width: w, height: h };
}

function drawWindow(
  pen: PixelPen,
  axis: WallAxis,
  t0: number,
  t1: number,
  z0: number,
  z1: number,
  seed: string,
  win: WindowTheme,
): void {
  const frame = 0.16;
  const padZ = 2;
  const wt0 = t0 - frame;
  const wt1 = t1 + frame;
  const wz0 = z0 - padZ;
  const wz1 = z1 + padZ;

  // Sombra projetada da janela na parede.
  const shadowOff = 3;
  const outer: [number, number][] = [
    wallPoint(axis, wt0, wz1),
    wallPoint(axis, wt1, wz1),
    wallPoint(axis, wt1, wz0),
    wallPoint(axis, wt0, wz0),
  ];
  pen.poly(
    outer.map(([x, y]) => [x + shadowOff * 0.5, y + shadowOff] as [number, number]),
    'rgba(8,12,24,0.28)',
  );

  // Moldura externa clara.
  pen.poly(outer, '#dde6f1');
  // Sombra inferior/chanfro da moldura.
  const lowerL = wallPoint(axis, wt0, wz0);
  const lowerR = wallPoint(axis, wt1, wz0);
  pen.line(lowerL[0], lowerL[1], lowerR[0], lowerR[1], '#a7b7cc', 2);
  const upperL = wallPoint(axis, wt0, wz1);
  pen.line(upperL[0], upperL[1], lowerL[0], lowerL[1], '#b6c4d7');
  pen.line(upperL[0], upperL[1], wallPoint(axis, wt1, wz1)[0], wallPoint(axis, wt1, wz1)[1], '#f3f7fc');

  // Vidro com céu/paisagem.
  const widthPx = Math.round((t1 - t0) * 16);
  const heightPx = Math.round(z1 - z0);
  const content = buildWindowContent(widthPx, heightPx, seed, win);
  const data = content.canvas.getContext('2d')?.getImageData(0, 0, widthPx, heightPx);
  // Canto superior esquerdo do vidro na tela.
  const leftT = axis === 'gx' ? t0 : t1;
  const slope = axis === 'gx' ? 0.5 : -0.5;
  const topLeft = wallPoint(axis, leftT, z1);
  if (data) {
    const src = data.data;
    const ax = Math.round(topLeft[0]);
    const ay = Math.round(topLeft[1]);
    for (let u = 0; u < widthPx; u += 1) {
      const columnShift = Math.floor((u + 1) * 0.5);
      for (let v = 0; v < heightPx; v += 1) {
        const idx = (v * widthPx + u) * 4;
        const a = src[idx + 3];
        if (a === 0) continue;
        const sx = ax + u;
        const sy = slope > 0 ? ay + columnShift + v : ay - columnShift + v;
        if (a === 255) {
          pen.px(sx, sy, `rgb(${src[idx]},${src[idx + 1]},${src[idx + 2]})`);
        } else {
          pen.ctx.fillStyle = `rgba(${src[idx]},${src[idx + 1]},${src[idx + 2]},${(a / 255).toFixed(3)})`;
          pen.ctx.fillRect(sx, sy, 1, 1);
        }
      }
    }
  }

  // Caixilhos (divisórias) na cor da moldura.
  const midT = (t0 + t1) / 2;
  const midZ = (z0 + z1) / 2;
  const barHalf = 0.035;
  // Vertical central.
  const vBot = wallPoint(axis, midT + barHalf, z0);
  const vTop2 = wallPoint(axis, midT + barHalf, z1);
  pen.poly(
    [wallPoint(axis, midT - barHalf, z1), wallPoint(axis, midT + barHalf, z1), wallPoint(axis, midT + barHalf, z0), wallPoint(axis, midT - barHalf, z0)],
    '#e9eff7',
  );
  pen.line(vTop2[0], vTop2[1], vBot[0], vBot[1], '#a9b9ce');
  // Horizontais (superior, meio, inferior).
  for (const [z, thick] of [
    [z1 - 1, 2],
    [midZ, 1],
    [z0 + 1, 2],
  ] as Array<[number, number]>) {
    const a = wallPoint(axis, t0, z);
    const b = wallPoint(axis, t1, z);
    pen.line(a[0], a[1], b[0], b[1], '#e6edf6', thick);
    pen.line(a[0], a[1] + 1, b[0], b[1] + 1, withAlpha('#9fb0c7', 0.6));
  }
  // Contorno da moldura.
  pen.stroke(outer, 'rgba(15,23,42,0.65)', true);
  // Peitoril.
  const sillL = wallPoint(axis, wt0 - 0.08, wz0);
  const sillR = wallPoint(axis, wt1 + 0.08, wz0);
  pen.line(sillL[0], sillL[1] + 1, sillR[0], sillR[1] + 1, '#f4f8fc', 2);
  pen.line(sillL[0], sillL[1] + 3, sillR[0], sillR[1] + 3, 'rgba(8,12,24,0.35)');
}

function drawWallClock(pen: PixelPen, axis: WallAxis, t: number, z: number): void {
  const [cx, cy] = wallPoint(axis, t, z);
  // Halo escuro atrás.
  pen.ellipse(cx + 1, cy + 2, 10, 10, 'rgba(8,12,24,0.35)');
  pen.ellipse(cx, cy, 10, 10, '#172032');
  pen.ellipse(cx, cy, 8, 8, '#e9dfc6');
  pen.ellipse(cx - 1, cy - 1, 5.5, 5.5, '#f7efd9');
  pen.ellipse(cx, cy, 7, 7, '#e9dfc6');
  pen.ellipse(cx, cy, 6, 6, '#f6eed8');
  // Marcações.
  pen.px(cx, cy - 5, '#334155');
  pen.px(cx, cy + 4, '#334155');
  pen.px(cx - 5, cy, '#334155');
  pen.px(cx + 4, cy, '#334155');
  // Ponteiros (10:10).
  pen.line(cx, cy, cx - 3, cy - 3, '#1f2937', 2);
  pen.line(cx, cy, cx + 4, cy - 2, '#1f2937', 1);
  pen.px(cx, cy, '#d9534f');
  pen.px(cx, cy - 7, '#c9a15a');
}

function drawPoster(pen: PixelPen, axis: WallAxis, t0: number, t1: number, z0: number, z1: number): void {
  const shape = (inset: number, dz: number): [number, number][] => [
    wallPoint(axis, t0 + inset, z1 - dz),
    wallPoint(axis, t1 - inset, z1 - dz),
    wallPoint(axis, t1 - inset, z0 + dz),
    wallPoint(axis, t0 + inset, z0 + dz),
  ];
  pen.poly(
    shape(0, 0).map(([x, y]) => [x + 2, y + 2] as [number, number]),
    'rgba(8,12,24,0.3)',
  );
  pen.poly(shape(0, 0), '#8a6845');
  pen.poly(shape(0.07, 2), '#1b2a44');
  // Conteúdo: pôster "pôr do sol no mar".
  const leftT = axis === 'gx' ? t0 + 0.1 : t1 - 0.1;
  const topLeft = wallPoint(axis, leftT, z1 - 4);
  const widthPx = Math.round((t1 - t0 - 0.2) * 16);
  const heightPx = Math.round(z1 - z0 - 8);
  const { ctx } = createCanvas(widthPx, heightPx);
  const rand = seededRandom('poster');
  for (let y = 0; y < heightPx; y += 1) {
    const t = y / Math.max(1, heightPx - 1);
    ctx.fillStyle = t < 0.55 ? mix('#2b2a5e', '#d8617a', t / 0.55) : mix('#f39a5b', '#ffd58a', (t - 0.55) / 0.45);
    ctx.fillRect(0, y, widthPx, 1);
  }
  // Sol.
  ctx.fillStyle = '#ffe9a8';
  ctx.fillRect(Math.floor(widthPx / 2) - 2, Math.floor(heightPx * 0.42), 5, 5);
  // Montanhas.
  for (let x = 0; x < widthPx; x += 1) {
    const h1 = Math.floor(heightPx * 0.62 + Math.sin((x + 3) * 0.42) * 3 + rand() * 1.2);
    const h2 = Math.floor(heightPx * 0.72 + Math.cos(x * 0.3) * 2);
    ctx.fillStyle = '#3b2c5c';
    ctx.fillRect(x, h1, 1, heightPx - h1);
    ctx.fillStyle = '#7b3f6d';
    ctx.fillRect(x, h2, 1, heightPx - h2);
  }
  // Reflexos no mar.
  for (let y = Math.floor(heightPx * 0.8); y < heightPx; y += 2) {
    ctx.fillStyle = 'rgba(255,220,150,0.55)';
    ctx.fillRect(Math.floor(widthPx / 2) - 3 + (y % 3), y, 6, 1);
    ctx.fillStyle = 'rgba(40,30,80,0.3)';
    ctx.fillRect(0, y + 1, widthPx, 1);
  }
  const data = ctx.getImageData(0, 0, widthPx, heightPx).data;
  const ax = Math.round(topLeft[0]);
  const ay = Math.round(topLeft[1]);
  for (let u = 0; u < widthPx; u += 1) {
    const columnShift = Math.floor((u + 1) * 0.5);
    for (let v = 0; v < heightPx; v += 1) {
      const idx = (v * widthPx + u) * 4;
      const sx = ax + u;
      const sy = axis === 'gx' ? ay + columnShift + v : ay - columnShift + v;
      pen.px(sx, sy, `rgb(${data[idx]},${data[idx + 1]},${data[idx + 2]})`);
    }
  }
  pen.stroke(shape(0, 0), 'rgba(15,23,42,0.7)', true);
  pen.stroke(shape(0.07, 2), 'rgba(15,23,42,0.55)', true);
  // Suporte.
  pen.line(wallPoint(axis, (t0 + t1) / 2, z1)[0], wallPoint(axis, (t0 + t1) / 2, z1)[1], wallPoint(axis, (t0 + t1) / 2, z1 + 3)[0], wallPoint(axis, (t0 + t1) / 2, z1 + 3)[1], '#334155', 2);
}

/* ------------------------------------------------------------------ */
/* Letreiros                                                           */
/* ------------------------------------------------------------------ */

/** Desenha texto com a fonte Silkscreen, removendo o anti-aliasing. */
export function drawCrispText(
  pen: PixelPen,
  text: string,
  x: number,
  y: number,
  color: string,
  fontSize = 8,
  weight: 400 | 700 = 700,
): { width: number; height: number } {
  const scratchW = 320;
  const { ctx } = createCanvas(scratchW, 32);
  ctx.font = `${weight} ${fontSize}px Silkscreen, "Courier New", monospace`;
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, 1, 1);
  const textWidth = Math.ceil(ctx.measureText(text).width);
  const textHeight = fontSize + 2;
  const stride = Math.min(scratchW, textWidth + 4);
  const data = ctx.getImageData(0, 0, stride, textHeight + 3).data;
  const [r, g, b] = hexToRgb(color);
  for (let py = 0; py < textHeight + 3; py += 1) {
    for (let px = 0; px < stride; px += 1) {
      if (data[(py * stride + px) * 4 + 3] > 96) pen.px(x + px, y + py, `rgb(${r},${g},${b})`);
    }
  }
  return { width: textWidth, height: textHeight };
}

function drawRoomLabel(pen: PixelPen, g: GridPen, label: string, gx: number, gy: number, accent: string): void {
  const [cx, cy] = g.xy(gx, gy, 0);
  const font = '700 8px Silkscreen, "Courier New", monospace';
  // Mede e rasteriza o texto em um canvas auxiliar para recortar o AA.
  const scratchW = 240;
  const { ctx } = createCanvas(scratchW, 20);
  ctx.font = font;
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(label, 0, 0);
  const textW = Math.ceil(ctx.measureText(label).width);
  const alpha = ctx.getImageData(0, 0, Math.min(scratchW, textW + 3), 12).data;
  const stride = Math.min(scratchW, textW + 3);

  const w = textW + 18;
  const h = 13;
  const x = Math.round(cx - w / 2);
  const y = Math.round(cy - h / 2);
  // Sombra.
  pen.rect(x + 1, y + 2, w, h, 'rgba(8,12,24,0.35)');
  // Placa.
  pen.rect(x, y, w, h, 'rgba(15,23,42,0.86)');
  pen.rect(x + 1, y + 1, w - 2, 1, 'rgba(255,255,255,0.1)');
  pen.hline(x, x + w - 1, y, 'rgba(203,213,225,0.6)');
  pen.hline(x, x + w - 1, y + h - 1, 'rgba(203,213,225,0.5)');
  pen.vline(x, y + 1, y + h - 2, 'rgba(203,213,225,0.5)');
  pen.vline(x + w - 1, y + 1, y + h - 2, 'rgba(203,213,225,0.5)');
  // Marcador colorido da sala.
  pen.rect(x + 4, y + 4, 3, 5, accent);
  pen.px(x + 5, y + 3, accent);
  pen.px(x + 5, y + 9, accent);
  // Texto.
  const tx = x + 11;
  const ty = y + 2;
  const [r, gg, b] = hexToRgb('#eef2f8');
  for (let py = 0; py < 12; py += 1) {
    for (let px = 0; px < textW + 2 && px + 11 < w - 1; px += 1) {
      const a = alpha[(py * stride + px) * 4 + 3];
      if (a > 96) pen.px(tx + px, ty + py, `rgb(${r},${gg},${b})`);
    }
  }
  // Rabicho central apontando para o piso.
  pen.rect(x + Math.floor(w / 2) - 2, y + h, 4, 1, 'rgba(15,23,42,0.86)');
  pen.rect(x + Math.floor(w / 2) - 1, y + h + 1, 2, 1, 'rgba(15,23,42,0.86)');
}

/** Pequenos desvios para os letreiros não ficarem escondidos por móveis/divisórias. */
const LABEL_NUDGE: Partial<Record<string, { dx: number; dy: number }>> = {
  meeting: { dx: -0.8, dy: 0.05 },
  cafe: { dx: 0.2, dy: 4.65 },
};

/* ------------------------------------------------------------------ */
/* Backdrop completo                                                   */
/* ------------------------------------------------------------------ */

export function buildBackdrop(config: OfficeConfig = createDefaultOfficeConfig()): HTMLCanvasElement {
  const theme = getThemePalette(config.appearance.theme);
  const decor = config.decor;
  const walls = theme.walls;
  const { canvas, ctx } = createCanvas(WORLD_W, WORLD_H);
  const pen = new PixelPen(ctx, WORLD_W, WORLD_H);
  const g = new GridPen(pen, OX, OY, 0);

  // 1. Laje frontal.
  drawSlab(pen, g, theme.slab);

  // 2. Piso por sala.
  for (let y = 0; y < GRID_H; y += 1) {
    for (let x = 0; x < GRID_W; x += 1) {
      const kind = roomKind(x, y);
      if (kind === 'corridor') drawStoneFloor(pen, g, x, y, theme.stone);
      else if (kind === 'meeting') {
        const c = theme.carpets.meeting;
        drawCarpetTile(pen, g, x, y, (x + y) % 2 === 0 ? c.even : c.odd, c.specks);
      } else if (kind === 'lounge') {
        const c = theme.carpets.lounge;
        drawCarpetTile(pen, g, x, y, (x + y) % 2 === 0 ? c.even : c.odd, c.specks);
      } else if (kind === 'cafe') {
        const cream = (x + y) % 2 === 0;
        g.diamond(x, y, 1, 1, 0, cream ? theme.cafe.cream : theme.cafe.green);
        const top = g.xy(x, y, 0);
        pen.line(top[0], top[1], top[0] + 16, top[1] + 8, withAlpha(cream ? theme.cafe.topCream : theme.cafe.topGreen, cream ? 0.35 : 0.2));
        const left = g.xy(x, y + 1, 0);
        pen.line(top[0], top[1], left[0], left[1], withAlpha(theme.cafe.topGreen, 0.12));
        const right = g.xy(x + 1, y, 0);
        const bottom = g.xy(x + 1, y + 1, 0);
        pen.line(right[0], right[1], bottom[0], bottom[1], withAlpha(cream ? theme.cafe.jointCream : theme.cafe.jointGreen, 0.4));
        pen.line(left[0], left[1], bottom[0], bottom[1], withAlpha(cream ? theme.cafe.jointCream : theme.cafe.jointGreen, 0.4));
      } else if (kind === 'reception') {
        const even = (x + y) % 2 === 0;
        const r = theme.reception;
        g.diamond(x, y, 1, 1, 0, even ? r.even : r.odd);
        const top = g.xy(x, y, 0);
        const right = g.xy(x + 1, y, 0);
        const left = g.xy(x, y + 1, 0);
        const bottom = g.xy(x + 1, y + 1, 0);
        pen.line(top[0], top[1], right[0], right[1], withAlpha(r.tileLight, 0.4));
        pen.line(top[0], top[1], left[0], left[1], withAlpha(r.tileLight, 0.22));
        pen.line(left[0], left[1], bottom[0], bottom[1], r.joint);
        pen.line(right[0], right[1], bottom[0], bottom[1], r.joint);
        if (even) {
          const c = g.xy(x + 0.5, y + 0.5, 0);
          pen.line(c[0] - 5, c[1] - 1, c[0] + 3, c[1] - 5, r.diagonal);
        }
      }
    }
  }

  // 3. Piso de madeira da área de trabalho (desenhado por cima das células base).
  drawWorkFloor(pen, g, theme.wood);

  // 4. Tapetes.
  drawRugs(pen, g, decor.rugs);

  // 5. Transições suaves entre salas (faixa fina mais escura nas bordas das salas).
  const roomEdges: Array<[number, number, number, number]> = [
    [1, 1, 18, 12],
    [19, 1, 27, 9],
    [1, 13, 11, 20],
    [12, 13, 18, 20],
    [19, 10, 27, 20],
  ];
  for (const [x1, y1, x2, y2] of roomEdges) {
    const c: [number, number][] = [g.xy(x1, y1, 0), g.xy(x2, y1, 0), g.xy(x2, y2, 0), g.xy(x1, y2, 0)];
    pen.stroke(c, theme.roomEdge, true);
  }

  // 6. Sombra ambiente projetada pelas paredes sobre o piso.
  const shadowRgb = theme.ambientShadow;
  for (let i = 0; i < 4; i += 1) {
    const w = 0.2 * (i + 1);
    const a = 0.11 - i * 0.025;
    g.diamond(0, 0, GRID_W, w, 0, `rgba(${shadowRgb},${a.toFixed(3)})`);
    g.diamond(0, 0, w, GRID_H, 0, `rgba(${shadowRgb},${a.toFixed(3)})`);
  }

  // 7. Paredes de fundo.
  drawWall(pen, 'gx', GRID_W, walls.gxFace, walls.gxDark, walls.gxCap, walls.gxEdge, walls);
  drawWall(pen, 'gy', GRID_H, walls.gyFace, walls.gyDark, walls.gyCap, walls.gyEdge, walls);

  // 8. Janelas da parede superior direita (gy = 0, ao longo de gx).
  const win = theme.window;
  drawWindow(pen, 'gx', 2.1, 5.9, 15, 47, 'win-gx-1', win);
  drawWindow(pen, 'gx', 7.1, 10.9, 15, 47, 'win-gx-2', win);
  drawWindow(pen, 'gx', 12.1, 15.9, 15, 47, 'win-gx-3', win);
  drawWindow(pen, 'gx', 20.2, 22.7, 15, 47, 'win-gx-4', win);
  drawWindow(pen, 'gx', 23.4, 25.8, 15, 47, 'win-gx-5', win);

  // 9. Janelas da parede superior esquerda (gx = 0, ao longo de gy).
  drawWindow(pen, 'gy', 2.2, 5.4, 15, 47, 'win-gy-1', win);
  drawWindow(pen, 'gy', 6.4, 9.6, 15, 47, 'win-gy-2', win);
  drawWindow(pen, 'gy', 13.9, 16.3, 15, 47, 'win-gy-3', win);
  drawWindow(pen, 'gy', 17.0, 19.1, 15, 47, 'win-gy-4', win);

  // 10. Relógio e quadro (opcionais via decoração).
  if (decor.clock) drawWallClock(pen, 'gx', 17.95, 36);
  if (decor.wallArt) drawPoster(pen, 'gy', 11.45, 12.55, 18, 46);

  // 11. Borda superior do piso (linha de contato com paredes) e contorno frontal.
  const leftCorner = g.xy(0, GRID_H, 0);
  const rightCorner = g.xy(GRID_W, 0, 0);
  const bottomCorner = g.xy(GRID_W, GRID_H, 0);
  pen.line(leftCorner[0], leftCorner[1], bottomCorner[0], bottomCorner[1], '#1a2233');
  pen.line(bottomCorner[0], bottomCorner[1], rightCorner[0], rightCorner[1], '#1a2233');
  // Brilho interno nas bordas frontais.
  pen.line(leftCorner[0] + 1, leftCorner[1] - 1, bottomCorner[0] - 1, bottomCorner[1] - 1, 'rgba(255,255,255,0.16)');
  pen.line(bottomCorner[0] + 1, bottomCorner[1] - 1, rightCorner[0] - 1, rightCorner[1] - 1, 'rgba(255,255,255,0.1)');

  // 12. Luz/overlay do tema (0 no classic para preservar o visual original).
  if (theme.overlay.alpha > 0) {
    pen.rect(0, 0, WORLD_W, WORLD_H, withAlpha(theme.overlay.color, theme.overlay.alpha));
  }

  return canvas;
}

/**
 * Camada separada com os letreiros das salas. É desenhada por cima do piso,
 * dos móveis e dos painéis de vidro (mas é estática, gerada uma única vez)
 * para que os nomes fiquem sempre legíveis, mesmo atrás de vidro/estantes.
 */
export function buildLabelLayer(config: OfficeConfig = createDefaultOfficeConfig()): HTMLCanvasElement {
  const { canvas, ctx } = createCanvas(WORLD_W, WORLD_H);
  const pen = new PixelPen(ctx, WORLD_W, WORLD_H);
  const g = new GridPen(pen, OX, OY, 0);
  for (const room of ROOMS) {
    const nudge = LABEL_NUDGE[room.id];
    const lx = room.label.gx + (nudge?.dx ?? 0);
    const ly = room.label.gy + (nudge?.dy ?? 0);
    const label = resolveRoomLabel(config, room.id as RoomKey);
    drawRoomLabel(pen, g, label, lx, ly, ROOM_ACCENT[room.id] ?? '#cbd5e1');
  }
  return canvas;
}
