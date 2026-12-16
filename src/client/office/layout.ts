/**
 * Planta do escritório: grade isométrica 28×20, salas, móveis, pontos de
 * trabalho e pathfinding. Módulo puro (sem Pixi/DOM) para poder ser testado.
 *
 * Coordenadas de grade: gx cresce para baixo-direita na tela; gy cresce para
 * baixo-esquerda. O centro de um tile (tx, ty) é (tx + 0.5, ty + 0.5).
 */

export const TILE_W = 32;
export const TILE_H = 16;
export const HALF_W = TILE_W / 2;
export const HALF_H = TILE_H / 2;

export const GRID_W = 28;
export const GRID_H = 20;

/** Margens do "diorama" em pixels lógicos. */
export const MARGIN_X = 48;
export const OX = GRID_H * HALF_W + MARGIN_X;
export const OY = 92;
export const WALL_H = 58;
export const WORLD_W = (GRID_W + GRID_H) * HALF_W + MARGIN_X * 2;
export const WORLD_H = OY + (GRID_W + GRID_H) * HALF_H + 24;

export type RoomId = 'work' | 'meeting' | 'lounge' | 'cafe' | 'reception' | 'corridor';

export interface Room {
  id: RoomId;
  name: string;
  /** Limites inclusivos em células. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Posição do letreiro no piso. */
  label: { gx: number; gy: number };
}

export const ROOMS: Room[] = [
  { id: 'work', name: 'MESAS', x1: 1, y1: 1, x2: 17, y2: 11, label: { gx: 9, gy: 12.45 } },
  { id: 'meeting', name: 'REUNIÃO', x1: 19, y1: 1, x2: 26, y2: 8, label: { gx: 23, gy: 7.85 } },
  { id: 'lounge', name: 'LOUNGE', x1: 1, y1: 13, x2: 10, y2: 19, label: { gx: 5.6, gy: 12.45 } },
  { id: 'cafe', name: 'COPA', x1: 12, y1: 13, x2: 17, y2: 19, label: { gx: 14.9, gy: 12.45 } },
  { id: 'reception', name: 'RECEPÇÃO', x1: 19, y1: 10, x2: 26, y2: 19, label: { gx: 23, gy: 11.3 } },
];

export function roomAt(gx: number, gy: number): Room {
  const tx = Math.floor(gx);
  const ty = Math.floor(gy);
  for (const room of ROOMS) {
    if (tx >= room.x1 && tx <= room.x2 && ty >= room.y1 && ty <= room.y2) return room;
  }
  return { id: 'corridor', name: 'CIRCULAÇÃO', x1: 0, y1: 0, x2: GRID_W - 1, y2: GRID_H - 1, label: { gx: 0, gy: 0 } };
}

/** Projeta coordenadas de grade contínuas em pixels lógicos do mundo. */
export function project(gx: number, gy: number): { x: number; y: number } {
  return {
    x: (gx - gy) * HALF_W + OX,
    y: (gx + gy) * HALF_H + OY,
  };
}

export interface Point {
  gx: number;
  gy: number;
}

export type Facing = 'front' | 'back' | 'left' | 'right';
export type SpotGroup = 'desk' | 'lounge' | 'meeting' | 'cafe';

export interface Spot {
  id: string;
  group: SpotGroup;
  /** Onde o personagem fica de fato (coordenadas contínuas). */
  seat: Point;
  /** Tile caminhável usado para chegar até o ponto. */
  stand: [number, number];
  facing: Facing;
  sit: boolean;
  /** Variação de comportamento no local (ex.: pegar café na copa). */
  flavor?: 'coffee';
}

export interface Desk {
  id: string;
  index: number;
  /**
   * Célula mínima do móvel (canto superior/esquerdo). O tampo ocupa 2×1 tiles
   * (dx,dy)/(dx+1,dy) quando `facing` é front/back, ou 1×2 tiles
   * (dx,dy)/(dx,dy+1) quando é left/right. As células entram em BLOCKED_CELLS.
   */
  dx: number;
  dy: number;
  /** Orientação da estação (direção para onde o ocupante olha). */
  facing: Facing;
  center: Point;
  monitor: Point;
  spot: Spot;
}

/** Células ocupadas pelo tampo de uma mesa, segundo a orientação. */
export function deskCells(desk: Pick<Desk, 'dx' | 'dy' | 'facing'>): Array<[number, number]> {
  if (desk.facing === 'left' || desk.facing === 'right') {
    return [
      [desk.dx, desk.dy],
      [desk.dx, desk.dy + 1],
    ];
  }
  return [
    [desk.dx, desk.dy],
    [desk.dx + 1, desk.dy],
  ];
}

/** Dimensões do tampo em tiles (largura em gx, profundidade em gy). */
export function deskSize(facing: Facing): [number, number] {
  return facing === 'left' || facing === 'right' ? [1, 2] : [2, 1];
}

/**
 * Converte coordenadas locais da estação (tampo 2×1 em gx 0..2 / gy 0..1,
 * cadeira em gy ≈ 1.24) para deslocamento em relação à âncora (dx, dy).
 */
export function deskLocalToWorld(facing: Facing, lx: number, ly: number): [number, number] {
  switch (facing) {
    case 'front':
      return [2 - lx, 1 - ly];
    case 'left':
      return [ly, lx];
    case 'right':
      return [1 - ly, lx];
    default:
      return [lx, ly];
  }
}

/** Coordenadas locais do monitor (tela voltada para quem está sentado). */
export const DESK_MONITOR_LOCAL = { gx: 1, gy: 0.42 } as const;

/** Coordenadas locais do assento da cadeira. */
export const DESK_SEAT_LOCAL = { gx: 1, gy: 1.22 } as const;

interface DeskSpec {
  dx: number;
  dy: number;
  facing: Facing;
}

/**
 * Planta em 4 ilhas/pods de 4 mesas, separadas por corredores:
 * - A (janela, topo): 4 mesas em bancada voltadas para as janelas da parede.
 * - B (duas estações duplas verticais, canto superior direito): mesas frente a
 *   frente ao longo de gx, com corredor central em x 13..15.
 * - C (duas estações duplas horizontais, canto inferior esquerdo): mesas frente
 *   a frente com corredor central na linha y = 8.
 * - D (ilha em L/canto, canto inferior direito): bancada no topo descendo em
 *   coluna pela direita.
 */
const DESK_SPECS: DeskSpec[] = [
  // Pod A — conjunto voltado para as janelas (parede gy = 0).
  { dx: 1, dy: 1, facing: 'back' },
  { dx: 3, dy: 1, facing: 'back' },
  { dx: 5, dy: 1, facing: 'back' },
  { dx: 7, dy: 1, facing: 'back' },

  // Pod B — duas estações duplas verticais frente a frente (corredor x 13..15).
  { dx: 12, dy: 1, facing: 'right' },
  { dx: 16, dy: 1, facing: 'left' },
  { dx: 12, dy: 4, facing: 'right' },
  { dx: 16, dy: 4, facing: 'left' },

  // Pod C — duas estações duplas horizontais frente a frente (corredor y = 8).
  { dx: 1, dy: 7, facing: 'front' },
  { dx: 4, dy: 7, facing: 'front' },
  { dx: 1, dy: 9, facing: 'back' },
  { dx: 4, dy: 9, facing: 'back' },

  // Pod D — ilha em L/canto: bancada no topo + perna vertical à direita.
  { dx: 10, dy: 7, facing: 'back' },
  { dx: 12, dy: 7, facing: 'back' },
  { dx: 14, dy: 8, facing: 'left' },
  { dx: 14, dy: 10, facing: 'left' },
];

function buildDesk(index: number, spec: DeskSpec): Desk {
  const { dx, dy, facing } = spec;
  const [w, d] = deskSize(facing);
  const [seatX, seatY] = deskLocalToWorld(facing, DESK_SEAT_LOCAL.gx, DESK_SEAT_LOCAL.gy);
  const [monX, monY] = deskLocalToWorld(facing, DESK_MONITOR_LOCAL.gx, DESK_MONITOR_LOCAL.gy);
  const seat = { gx: dx + seatX, gy: dy + seatY };
  const stand: [number, number] = [Math.floor(seat.gx), Math.floor(seat.gy)];
  return {
    id: `desk-${index + 1}`,
    index,
    dx,
    dy,
    facing,
    center: { gx: dx + w / 2, gy: dy + d / 2 },
    monitor: { gx: dx + monX, gy: dy + monY },
    spot: {
      id: `desk-spot-${index + 1}`,
      group: 'desk',
      seat,
      stand,
      facing,
      sit: true,
    },
  };
}

export const DESKS: Desk[] = DESK_SPECS.map((spec, index) => buildDesk(index, spec));

export interface DeskPod {
  id: 'janela' | 'duplas-verticais' | 'duplas-horizontais' | 'ilha-l';
  name: string;
  deskIndices: number[];
}

/** As 4 ilhas/pods de 4 mesas que organizam a sala de trabalho. */
export const DESK_PODS: DeskPod[] = [
  { id: 'janela', name: 'Conjunto voltado para a janela', deskIndices: [0, 1, 2, 3] },
  { id: 'duplas-verticais', name: 'Estações duplas frente a frente (vertical)', deskIndices: [4, 5, 6, 7] },
  { id: 'duplas-horizontais', name: 'Estações duplas frente a frente (horizontal)', deskIndices: [8, 9, 10, 11] },
  { id: 'ilha-l', name: 'Ilha em L / canto', deskIndices: [12, 13, 14, 15] },
];

/**
 * Spots de apoio para trabalho excedente quando há mais agentes precisando de
 * mesa do que DESKS (16). Ficam de pé em células livres da sala de trabalho,
 * sem monitor/cadeira próprios; cada agente excedente ocupa um spot único.
 */
export const DESK_OVERFLOW_SPOTS: Spot[] = [
  { id: 'desk-overflow-0', group: 'desk', seat: { gx: 1.5, gy: 3.5 }, stand: [1, 3], facing: 'right', sit: false },
  { id: 'desk-overflow-1', group: 'desk', seat: { gx: 9.5, gy: 3.5 }, stand: [9, 3], facing: 'left', sit: false },
  { id: 'desk-overflow-2', group: 'desk', seat: { gx: 17.5, gy: 7.5 }, stand: [17, 7], facing: 'left', sit: false },
  { id: 'desk-overflow-3', group: 'desk', seat: { gx: 17.5, gy: 10.5 }, stand: [17, 10], facing: 'left', sit: false },
  { id: 'desk-overflow-4', group: 'desk', seat: { gx: 7.5, gy: 11.5 }, stand: [7, 11], facing: 'front', sit: false },
  { id: 'desk-overflow-5', group: 'desk', seat: { gx: 3.5, gy: 11.5 }, stand: [3, 11], facing: 'back', sit: false },
];

export interface DeskAllocation {
  /** Agentes com mesa real: id → índice em DESKS (0..DESKS.length-1). */
  desks: Map<string, number>;
  /** Agentes excedentes: id → índice em DESK_OVERFLOW_SPOTS (pode repetir além da capacidade). */
  overflow: Map<string, number>;
  /** Mapa persistido saneado: só mesas reais, sem índices de overflow. */
  persisted: Map<string, number>;
}

/**
 * Distribui mesas reais (persistidas/estáveis) e spots de apoio (overflow)
 * entre os agentes que precisam de mesa. Função pura e determinística: a
 * ordenação por id garante que o mesmo elenco sempre caia nos mesmos spots.
 */
export function allocateDesks(
  neederIds: readonly string[],
  stored: ReadonlyMap<string, number>,
  preferredDesk: (id: string) => number,
): DeskAllocation {
  const ids = [...new Set(neederIds)].sort();
  const persisted = new Map<string, number>();
  for (const [id, idx] of stored) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= DESKS.length) continue;
    if ([...persisted.values()].includes(idx)) continue;
    persisted.set(id, idx);
  }

  const desks = new Map<string, number>();
  const used = new Set<number>();

  // 1. Mantém mesas persistidas de quem está precisando de mesa agora.
  for (const id of ids) {
    const idx = persisted.get(id);
    if (idx === undefined) continue;
    if (!used.has(idx)) {
      desks.set(id, idx);
      used.add(idx);
    } else {
      persisted.delete(id);
    }
  }
  // 2. Descarta persistências antigas que colidem com mesas em uso.
  for (const [id, idx] of [...persisted]) {
    if (!desks.has(id) && used.has(idx)) persisted.delete(id);
  }
  // 3. Novos agentes recebem a mesa livre preferida (hash + sondagem linear).
  for (const id of ids) {
    if (desks.has(id)) continue;
    const rawPreferred = preferredDesk(id);
    const safePreferred = Number.isFinite(rawPreferred) ? Math.trunc(rawPreferred) : 0;
    const preferred = ((safePreferred % DESKS.length) + DESKS.length) % DESKS.length;
    let free = -1;
    for (let k = 0; k < DESKS.length; k += 1) {
      const cand = (preferred + k) % DESKS.length;
      if (!used.has(cand)) {
        free = cand;
        break;
      }
    }
    if (free < 0) continue;
    for (const [otherId, otherIdx] of [...persisted]) {
      if (otherIdx === free) persisted.delete(otherId);
    }
    desks.set(id, free);
    used.add(free);
    persisted.set(id, free);
  }

  // 4. Excedentes vão a spots de apoio determinísticos (ordem por id).
  const overflow = new Map<string, number>();
  let rank = 0;
  for (const id of ids) {
    if (desks.has(id)) continue;
    overflow.set(id, rank % DESK_OVERFLOW_SPOTS.length);
    rank += 1;
  }

  return { desks, overflow, persisted };
}

export const MEETING_TABLE = {
  x1: 21,
  y1: 4,
  x2: 24,
  y2: 5,
  center: { gx: 23, gy: 5 },
} as const;

/**
 * Oito lugares ao redor da mesa de reunião: três de cada lado longo e um em
 * cada cabeceira. (O time da demonstração leva 7 agentes para a reunião.)
 */
export const MEETING_SPOTS: Spot[] = [
  { id: 'meeting-0', group: 'meeting', seat: { gx: 21.8, gy: 3.35 }, stand: [22, 3], facing: 'front', sit: true },
  { id: 'meeting-1', group: 'meeting', seat: { gx: 23.0, gy: 3.35 }, stand: [23, 3], facing: 'front', sit: true },
  { id: 'meeting-2', group: 'meeting', seat: { gx: 24.2, gy: 3.35 }, stand: [24, 3], facing: 'front', sit: true },
  { id: 'meeting-3', group: 'meeting', seat: { gx: 21.8, gy: 6.65 }, stand: [22, 7], facing: 'back', sit: true },
  { id: 'meeting-4', group: 'meeting', seat: { gx: 23.0, gy: 6.65 }, stand: [23, 7], facing: 'back', sit: true },
  { id: 'meeting-5', group: 'meeting', seat: { gx: 24.2, gy: 6.65 }, stand: [24, 7], facing: 'back', sit: true },
  { id: 'meeting-6', group: 'meeting', seat: { gx: 20.3, gy: 5.0 }, stand: [20, 5], facing: 'right', sit: true },
  { id: 'meeting-7', group: 'meeting', seat: { gx: 25.7, gy: 5.0 }, stand: [25, 5], facing: 'left', sit: true },
];

export const LOUNGE_SPOTS: Spot[] = [
  // Sofá (cells 2..4, 14)
  { id: 'sofa-0', group: 'lounge', seat: { gx: 2.5, gy: 15.22 }, stand: [2, 15], facing: 'front', sit: true },
  { id: 'sofa-1', group: 'lounge', seat: { gx: 3.5, gy: 15.22 }, stand: [3, 15], facing: 'front', sit: true },
  { id: 'sofa-2', group: 'lounge', seat: { gx: 4.5, gy: 15.22 }, stand: [4, 15], facing: 'front', sit: true },
  // De pé, perto da estante e da janela
  { id: 'lounge-books', group: 'lounge', seat: { gx: 2.5, gy: 16.5 }, stand: [2, 16], facing: 'right', sit: false },
  { id: 'lounge-window', group: 'lounge', seat: { gx: 7.7, gy: 18.3 }, stand: [7, 18], facing: 'left', sit: false },
  { id: 'lounge-plant', group: 'lounge', seat: { gx: 7.3, gy: 16.3 }, stand: [7, 16], facing: 'front', sit: false },
];

export const CAFE_SPOTS: Spot[] = [
  {
    id: 'cafe-stool-0',
    group: 'cafe',
    seat: { gx: 13.8, gy: 15.38 },
    stand: [13, 15],
    facing: 'back',
    sit: true,
    flavor: 'coffee',
  },
  {
    id: 'cafe-stool-1',
    group: 'cafe',
    seat: { gx: 15.3, gy: 15.38 },
    stand: [15, 15],
    facing: 'back',
    sit: true,
    flavor: 'coffee',
  },
];

/** Locais usados quando o agente está ocioso (lounge + banquetas da copa). */
export const LOUNGE_POOL: Spot[] = [...LOUNGE_SPOTS, ...CAFE_SPOTS];

/** Células ocupadas por móveis (não caminháveis). */
export const BLOCKED_CELLS: ReadonlySet<string> = (() => {
  const blocked = new Set<string>();
  const block = (x: number, y: number) => blocked.add(`${x},${y}`);
  const blockRect = (x1: number, y1: number, x2: number, y2: number) => {
    for (let x = x1; x <= x2; x += 1) for (let y = y1; y <= y2; y += 1) block(x, y);
  };

  // Moldura externa do prédio (coluna 0, linha 0 e coluna 27): é só a borda do
  // diorama, não faz parte da circulação. Sem isso daria para "sair" da sala de
  // reunião pelas laterais, contornando as paredes de vidro.
  for (let x = 0; x < GRID_W; x += 1) block(x, 0);
  for (let y = 0; y < GRID_H; y += 1) {
    block(0, y);
    block(GRID_W - 1, y);
  }

  // Mesas de trabalho (2×1 ou 1×2 conforme a orientação)
  for (const desk of DESKS) {
    for (const [x, y] of deskCells(desk)) block(x, y);
  }

  // Sala de reunião: mesa central
  blockRect(MEETING_TABLE.x1, MEETING_TABLE.y1, MEETING_TABLE.x2, MEETING_TABLE.y2);

  // Lounge: sofá, mesa de centro, estante, poltrona e plantas
  blockRect(2, 14, 4, 14);
  blockRect(4, 17, 5, 17);
  blockRect(1, 17, 1, 18);
  block(8, 15);
  block(9, 13);
  block(1, 13);

  // Copa: balcão + geladeira
  blockRect(13, 14, 16, 14);
  block(17, 14);

  // Recepção: banco, estantes, planta e bebedouro
  blockRect(21, 17, 23, 17);
  blockRect(26, 13, 26, 15);
  block(20, 11);
  block(25, 18);
  block(20, 18);
  return blocked;
})();

/** Painéis de vidro da sala de reunião (segmentos de 1 tile). */
export interface GlassPanelSpec {
  id: string;
  /** Ponto inicial do segmento no piso. */
  x: number;
  y: number;
  /** 'gx' = segmento ao longo de gx; 'gy' = ao longo de gy. */
  axis: 'gx' | 'gy';
}

export const GLASS_PANELS: GlassPanelSpec[] = (() => {
  const panels: GlassPanelSpec[] = [];
  // Parede voltada para o corredor (gx = 18.55, ao longo de gy 1..9)
  for (let y = 1; y < 9; y += 1) {
    panels.push({ id: `glass-gy-${y}`, x: 18.55, y, axis: 'gy' });
  }
  // Parede frontal (gy = 8.55, ao longo de gx), com vão de porta em gx 19..21
  for (let x = 21; x < 27; x += 1) {
    panels.push({ id: `glass-gx-${x}`, x, y: 8.55, axis: 'gx' });
  }
  return panels;
})();

const KEY = (x: number, y: number) => `${x},${y}`;

function edgeKey(ax: number, ay: number, bx: number, by: number): string {
  return ax < bx || (ax === bx && ay < by) ? `${ax},${ay}|${bx},${by}` : `${bx},${by}|${ax},${ay}`;
}

/**
 * Arestas entre tiles bloqueadas pelos painéis de vidro da sala de reunião.
 * O vidro ocupa uma linha contínua; caminhar só é permitido pelo vão da porta.
 */
export const BLOCKED_EDGES: ReadonlySet<string> = (() => {
  const edges = new Set<string>();
  for (const panel of GLASS_PANELS) {
    if (panel.axis === 'gy') {
      // Painel em gx = 18.55, ao longo de gy: separa as colunas 18 e 19.
      const gx = Math.floor(panel.x);
      const gy = panel.y;
      edges.add(edgeKey(gx, gy, gx + 1, gy));
    } else {
      // Painel em gy = 8.55, ao longo de gx: separa as linhas 8 e 9.
      const gx = panel.x;
      const gy = Math.floor(panel.y);
      edges.add(edgeKey(gx, gy, gx, gy + 1));
    }
  }
  return edges;
})();

/** Um passo ortogonal entre dois tiles é permitido? (células livres e sem vidro no meio) */
export function canStep(fromX: number, fromY: number, toX: number, toY: number): boolean {
  if (!isWalkable(fromX, fromY) || !isWalkable(toX, toY)) return false;
  if (Math.abs(fromX - toX) + Math.abs(fromY - toY) !== 1) return false;
  return !BLOCKED_EDGES.has(edgeKey(fromX, fromY, toX, toY));
}

export function inBounds(x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < GRID_W && y < GRID_H;
}

export function isBlocked(x: number, y: number): boolean {
  return BLOCKED_CELLS.has(KEY(x, y));
}

export function isWalkable(x: number, y: number): boolean {
  return inBounds(x, y) && !isBlocked(x, y);
}

/** Centro de um tile em coordenadas de grade. */
export function tileCenter(tx: number, ty: number): Point {
  return { gx: tx + 0.5, gy: ty + 0.5 };
}

/** Tile mais próximo (em espiral) que pode ser caminhado a partir de um ponto contínuo. */
export function nearestWalkable(gx: number, gy: number): [number, number] {
  const bx = Math.min(GRID_W - 1, Math.max(0, Math.floor(gx)));
  const by = Math.min(GRID_H - 1, Math.max(0, Math.floor(gy)));
  if (isWalkable(bx, by)) return [bx, by];
  for (let radius = 1; radius <= 4; radius += 1) {
    let best: [number, number] | null = null;
    let bestDistance = Infinity;
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dy = -radius; dy <= radius; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const x = bx + dx;
        const y = by + dy;
        if (!isWalkable(x, y)) continue;
        const distance = Math.hypot(x + 0.5 - gx, y + 0.5 - gy);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = [x, y];
        }
      }
    }
    if (best) return best;
  }
  return [bx, by];
}

/**
 * A* em grade 4-direções. Devolve a lista de tiles do início ao destino
 * (incluindo ambos) ou null se não houver caminho.
 */
export function findPath(from: [number, number], to: [number, number]): Array<[number, number]> | null {
  const [sx, sy] = from;
  const [tx, ty] = to;
  if (!isWalkable(sx, sy) || !isWalkable(tx, ty)) return null;
  if (sx === tx && sy === ty) return [[sx, sy]];

  const width = GRID_W;
  const startIndex = sy * width + sx;
  const goalIndex = ty * width + tx;
  const size = GRID_W * GRID_H;

  const gScore = new Float64Array(size).fill(Infinity);
  const fScore = new Float64Array(size).fill(Infinity);
  const cameFrom = new Int32Array(size).fill(-1);
  const closed = new Uint8Array(size);
  const open: number[] = [startIndex];
  const inOpen = new Uint8Array(size);
  inOpen[startIndex] = 1;

  const heuristic = (index: number) => {
    const x = index % width;
    const y = (index - x) / width;
    return Math.abs(x - tx) + Math.abs(y - ty);
  };

  gScore[startIndex] = 0;
  fScore[startIndex] = heuristic(startIndex);

  const neighbors: Array<[number, number]> = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];

  while (open.length > 0) {
    // Seleção linear é suficiente para uma grade de 560 tiles.
    let bestPos = 0;
    let bestF = fScore[open[0]];
    for (let i = 1; i < open.length; i += 1) {
      const f = fScore[open[i]];
      if (f < bestF) {
        bestF = f;
        bestPos = i;
      }
    }
    const current = open[bestPos];
    if (current === goalIndex) return reconstruct(cameFrom, current, width);
    open[bestPos] = open[open.length - 1];
    open.pop();
    inOpen[current] = 0;
    closed[current] = 1;

    const cx = current % width;
    const cy = (current - cx) / width;
    for (const [dx, dy] of neighbors) {
      const nx = cx + dx;
      const ny = cy + dy;
      // Não basta a célula estar livre: o passo não pode atravessar vidro.
      if (!canStep(cx, cy, nx, ny)) continue;
      const neighbor = ny * width + nx;
      if (closed[neighbor]) continue;
      const tentative = gScore[current] + 1;
      if (tentative < gScore[neighbor]) {
        cameFrom[neighbor] = current;
        gScore[neighbor] = tentative;
        fScore[neighbor] = tentative + heuristic(neighbor);
        if (!inOpen[neighbor]) {
          open.push(neighbor);
          inOpen[neighbor] = 1;
        }
      }
    }
  }
  return null;
}

function reconstruct(cameFrom: Int32Array, current: number, width: number): Array<[number, number]> {
  const path: Array<[number, number]> = [];
  let index = current;
  while (index !== -1) {
    const x = index % width;
    const y = (index - x) / width;
    path.push([x, y]);
    index = cameFrom[index];
  }
  path.reverse();
  return path;
}

export type { Point as GridPoint };
