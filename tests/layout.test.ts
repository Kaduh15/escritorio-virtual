import { describe, expect, it } from 'vitest';
import {
  BLOCKED_CELLS,
  CAFE_SPOTS,
  DESK_OVERFLOW_SPOTS,
  DESKS,
  GLASS_PANELS,
  GRID_H,
  GRID_W,
  LOUNGE_POOL,
  LOUNGE_SPOTS,
  MEETING_SPOTS,
  ROOMS,
  WORLD_H,
  WORLD_W,
  canStep,
  deskCells,
  deskSize,
  findPath,
  isBlocked,
  isWalkable,
  nearestWalkable,
  project,
  roomAt,
  tileCenter,
  type Spot,
} from '../src/client/office/layout';

const ENTRY_TILE: [number, number] = [25, 19];

function expectReachable(from: [number, number], to: [number, number], label: string): void {
  const path = findPath(from, to);
  expect(path, `sem caminho de ${from.join(',')} até ${to.join(',')} (${label})`).not.toBeNull();
  if (!path) return;
  // O caminho começa em `from`, termina em `to` e é 4-direcional por células caminháveis.
  expect(path[0]).toEqual(from);
  expect(path[path.length - 1]).toEqual(to);
  for (let i = 0; i < path.length; i += 1) {
    const [x, y] = path[i];
    expect(isWalkable(x, y), `célula bloqueada no caminho: ${x},${y}`).toBe(true);
    if (i > 0) {
      const [px, py] = path[i - 1];
      expect(Math.abs(x - px) + Math.abs(y - py), 'passo não é ortogonal').toBe(1);
      expect(canStep(px, py, x, y), `passo atravessa vidro/bloqueio: ${px},${py} → ${x},${y}`).toBe(true);
    }
  }
}

describe('layout do escritório', () => {
  it('tem as dimensões e salas esperadas', () => {
    expect(GRID_W).toBe(28);
    expect(GRID_H).toBe(20);
    expect(WORLD_W).toBe(864);
    expect(WORLD_H).toBe(500);
    expect(new Set(ROOMS.map((r) => r.id))).toEqual(new Set(['work', 'meeting', 'lounge', 'cafe', 'reception']));
    for (const room of ROOMS) {
      expect(room.x1).toBeGreaterThanOrEqual(0);
      expect(room.y1).toBeGreaterThanOrEqual(0);
      expect(room.x2).toBeLessThan(GRID_W);
      expect(room.y2).toBeLessThan(GRID_H);
      expect(room.x1).toBeLessThanOrEqual(room.x2);
      expect(room.y1).toBeLessThanOrEqual(room.y2);
      // O letreiro fica dentro da grade, junto da sala (alguns ficam logo acima da borda).
      expect(room.label.gx).toBeGreaterThanOrEqual(room.x1 - 1);
      expect(room.label.gx).toBeLessThanOrEqual(room.x2 + 1.5);
      expect(room.label.gy).toBeGreaterThanOrEqual(room.y1 - 1);
      expect(room.label.gy).toBeLessThanOrEqual(room.y2 + 1.5);
      const projected = project(room.label.gx, room.label.gy);
      expect(projected.x).toBeGreaterThan(0);
      expect(projected.x).toBeLessThan(WORLD_W);
      expect(projected.y).toBeGreaterThan(0);
      expect(projected.y).toBeLessThan(WORLD_H);
    }
  });

  it('conta as mesas, cadeiras e spots de descanso', () => {
    expect(DESKS).toHaveLength(16);
    expect(new Set(DESKS.map((d) => d.id)).size).toBe(16);
    expect(new Set(DESKS.map((d) => d.index)).size).toBe(16);
    expect(new Set(DESKS.map((d) => d.spot.id)).size).toBe(16);
    expect(new Set(DESKS.map((d) => d.spot.seat.gx + ',' + d.spot.seat.gy)).size).toBe(16);
    expect(DESK_OVERFLOW_SPOTS.length).toBeGreaterThanOrEqual(4);
    expect(DESK_OVERFLOW_SPOTS.length).toBeLessThanOrEqual(6);
    expect(new Set(DESK_OVERFLOW_SPOTS.map((s) => s.id)).size).toBe(DESK_OVERFLOW_SPOTS.length);
    expect(DESK_OVERFLOW_SPOTS.every((s) => s.group === 'desk' && s.sit === false)).toBe(true);
    expect(new Set(DESK_OVERFLOW_SPOTS.map((s) => `${s.stand[0]},${s.stand[1]}`)).size).toBe(
      DESK_OVERFLOW_SPOTS.length,
    );
    // 8 lugares para a mesa de reunião (o time da demo leva 7 agentes juntos).
    expect(MEETING_SPOTS).toHaveLength(8);
    expect(LOUNGE_SPOTS.length).toBeGreaterThanOrEqual(6);
    expect(CAFE_SPOTS).toHaveLength(2);
    expect(LOUNGE_POOL).toHaveLength(LOUNGE_SPOTS.length + CAFE_SPOTS.length);
    expect(MEETING_SPOTS.filter((s) => s.group === 'meeting')).toHaveLength(8);
    expect(new Set(MEETING_SPOTS.map((s) => `${s.stand[0]},${s.stand[1]}`)).size).toBe(8);
    expect(CAFE_SPOTS.every((s) => s.flavor === 'coffee')).toBe(true);
  });

  it('posiciona as mesas em células bloqueadas e livres de sobreposição', () => {
    const seen = new Set<string>();
    const cells = new Set<string>();
    for (const desk of DESKS) {
      const key = `${desk.dx},${desk.dy}`;
      expect(seen.has(key), `mesa duplicada em ${key}`).toBe(false);
      seen.add(key);
      expect(deskCells(desk)).toHaveLength(2);
      for (const [x, y] of deskCells(desk)) {
        const cellKey = `${x},${y}`;
        expect(cells.has(cellKey), `mesa sobreposta em ${cellKey}`).toBe(false);
        cells.add(cellKey);
        expect(roomAt(x + 0.5, y + 0.5).id, `célula ${cellKey} da ${desk.id} fora da sala work`).toBe('work');
        expect(isBlocked(x, y), `célula da mesa ${desk.id} deveria estar bloqueada`).toBe(true);
      }
      const [w, d] = deskSize(desk.facing);
      expect(desk.center.gx).toBeCloseTo(desk.dx + w / 2);
      expect(desk.center.gy).toBeCloseTo(desk.dy + d / 2);
      expect(roomAt(desk.center.gx, desk.center.gy).id).toBe('work');
      expect(roomAt(desk.spot.seat.gx, desk.spot.seat.gy).id).toBe('work');
      expect(roomAt(desk.spot.stand[0] + 0.5, desk.spot.stand[1] + 0.5).id).toBe('work');
    }
    // A sala de trabalho só tem células bloqueadas pelas 16 mesas (sem bloqueios órfãos).
    for (let y = 1; y <= 11; y += 1) {
      for (let x = 1; x <= 17; x += 1) {
        expect(isBlocked(x, y), `bloqueio inesperado em ${x},${y}`).toBe(cells.has(`${x},${y}`));
      }
    }
    // Spots de apoio ficam na sala de trabalho, em células livres e distintas das mesas.
    for (const spot of DESK_OVERFLOW_SPOTS) {
      expect(roomAt(spot.seat.gx, spot.seat.gy).id, `${spot.id} fora da sala work`).toBe('work');
      expect(roomAt(spot.stand[0] + 0.5, spot.stand[1] + 0.5).id).toBe('work');
      expect(isWalkable(spot.stand[0], spot.stand[1])).toBe(true);
      expect(cells.has(`${spot.stand[0]},${spot.stand[1]}`)).toBe(false);
    }
  });

  it('mantém todos os assentos fora de células bloqueadas e dentro da grade', () => {
    const allSpots: Spot[] = [
      ...DESKS.map((d) => d.spot),
      ...DESK_OVERFLOW_SPOTS,
      ...MEETING_SPOTS,
      ...LOUNGE_POOL,
    ];
    expect(allSpots.length).toBe(16 + DESK_OVERFLOW_SPOTS.length + 8 + LOUNGE_POOL.length);
    expect(new Set(allSpots.map((s) => s.id)).size).toBe(allSpots.length);
    for (const spot of allSpots) {
      const tx = Math.floor(spot.seat.gx);
      const ty = Math.floor(spot.seat.gy);
      expect(tx, `assento ${spot.id} fora da grade em x`).toBeGreaterThanOrEqual(0);
      expect(ty, `assento ${spot.id} fora da grade em y`).toBeGreaterThanOrEqual(0);
      expect(tx, `assento ${spot.id} fora da grade em x`).toBeLessThan(GRID_W);
      expect(ty, `assento ${spot.id} fora da grade em y`).toBeLessThan(GRID_H);
      expect(isBlocked(tx, ty), `assento ${spot.id} cai em célula bloqueada ${tx},${ty}`).toBe(false);
      expect(typeof spot.facing).toBe('string');
      expect(typeof spot.sit).toBe('boolean');
      expect(spot.seat.gx).toBeGreaterThanOrEqual(0);
      expect(spot.seat.gy).toBeGreaterThanOrEqual(0);
    }
  });

  it('tem todos os tiles de apoio (stand) caminháveis', () => {
    const allSpots: Spot[] = [
      ...DESKS.map((d) => d.spot),
      ...DESK_OVERFLOW_SPOTS,
      ...MEETING_SPOTS,
      ...LOUNGE_POOL,
    ];
    for (const spot of allSpots) {
      const [x, y] = spot.stand;
      expect(Number.isInteger(x) && Number.isInteger(y), `stand de ${spot.id} não é inteiro`).toBe(true);
      expect(isWalkable(x, y), `stand de ${spot.id} (${x},${y}) não é caminhável`).toBe(true);
    }
    // Nenhuma célula bloqueada fica fora da grade.
    for (const key of BLOCKED_CELLS) {
      const [x, y] = key.split(',').map(Number);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(GRID_W);
      expect(y).toBeLessThan(GRID_H);
    }
  });

  it('liga todas as mesas a todos os spots de reunião e a pelo menos 3 spots de lounge', () => {
    const loungeTargets = [
      LOUNGE_POOL.find((s) => s.id === 'sofa-0'),
      LOUNGE_POOL.find((s) => s.flavor === 'coffee'),
      LOUNGE_POOL.find((s) => !s.sit),
      LOUNGE_POOL[LOUNGE_POOL.length - 1],
    ].filter((s): s is Spot => Boolean(s));
    expect(loungeTargets.length).toBeGreaterThanOrEqual(3);

    for (const desk of DESKS) {
      for (const meeting of MEETING_SPOTS) {
        expectReachable(desk.spot.stand, meeting.stand, `${desk.id} → ${meeting.id}`);
        // Ida e volta: o A* é simétrico em grade 4-dir, mas garantimos os dois sentidos.
        expectReachable(meeting.stand, desk.spot.stand, `${meeting.id} → ${desk.id}`);
      }
      for (const lounge of loungeTargets) {
        expectReachable(desk.spot.stand, lounge.stand, `${desk.id} → ${lounge.id}`);
      }
    }
    for (const spot of DESK_OVERFLOW_SPOTS) {
      for (const meeting of MEETING_SPOTS) {
        expectReachable(spot.stand, meeting.stand, `${spot.id} → ${meeting.id}`);
      }
      for (const lounge of loungeTargets) {
        expectReachable(spot.stand, lounge.stand, `${spot.id} → ${lounge.id}`);
      }
      // Todo spot de apoio chega a todas as mesas e volta.
      for (const desk of DESKS) {
        expectReachable(spot.stand, desk.spot.stand, `${spot.id} → ${desk.id}`);
        expectReachable(desk.spot.stand, spot.stand, `${desk.id} → ${spot.id}`);
      }
    }
  });

  it('liga a entrada da recepção a todos os spots (mesas, reunião, lounge e copa)', () => {
    expect(isWalkable(ENTRY_TILE[0], ENTRY_TILE[1])).toBe(true);
    expect(roomAt(ENTRY_TILE[0] + 0.5, ENTRY_TILE[1] + 0.5).id).toBe('reception');
    const allSpots: Spot[] = [
      ...DESKS.map((d) => d.spot),
      ...DESK_OVERFLOW_SPOTS,
      ...MEETING_SPOTS,
      ...LOUNGE_POOL,
    ];
    for (const spot of allSpots) {
      expectReachable(ENTRY_TILE, spot.stand, `entrada → ${spot.id}`);
    }
  });

  it('conecta todos os spots de lounge/copa entre si', () => {
    for (let i = 0; i < LOUNGE_POOL.length; i += 1) {
      for (let j = i + 1; j < LOUNGE_POOL.length; j += 1) {
        expectReachable(LOUNGE_POOL[i].stand, LOUNGE_POOL[j].stand, `${LOUNGE_POOL[i].id} → ${LOUNGE_POOL[j].id}`);
      }
    }
  });

  it('mantém os painéis de vidro na sala de reunião e com vão de porta', () => {
    expect(GLASS_PANELS.length).toBeGreaterThanOrEqual(10);
    const ids = new Set(GLASS_PANELS.map((p) => p.id));
    expect(ids.size).toBe(GLASS_PANELS.length);
    for (const panel of GLASS_PANELS) {
      expect(['gx', 'gy']).toContain(panel.axis);
      if (panel.axis === 'gy') {
        // Parede voltada para o corredor (gx = 18.55), ao longo de gy 1..9.
        expect(panel.x).toBeCloseTo(18.55);
        expect(panel.y).toBeGreaterThanOrEqual(1);
        expect(panel.y).toBeLessThan(9);
      } else {
        // Parede frontal (gy = 8.55), com vão de porta em gx 19..21.
        expect(panel.y).toBeCloseTo(8.55);
        expect(panel.x).toBeGreaterThanOrEqual(21);
        expect(panel.x).toBeLessThan(27);
      }
    }
    // O vão da porta (gx 19..20, gy 8.55) não tem painel e é atravessável.
    const doorPanels = GLASS_PANELS.filter((p) => p.axis === 'gx' && p.x < 21);
    expect(doorPanels).toHaveLength(0);
    expectReachable([20, 9], [20, 8], 'porta da reunião');
    expectReachable([20, 8], [23, 7], 'interior da reunião');
  });

  it('não deixa o pathfinding atravessar as paredes de vidro da reunião', () => {
    // Parede frontal (gy = 8.55): barra as colunas 21..26…
    for (let x = 21; x <= 26; x += 1) {
      expect(canStep(x, 8, x, 9), `vidro frontal em x=${x}`).toBe(false);
      expect(canStep(x, 9, x, 8), `vidro frontal em x=${x} (volta)`).toBe(false);
    }
    // …e o vão da porta (colunas 19 e 20) continua livre.
    expect(canStep(19, 8, 19, 9)).toBe(true);
    expect(canStep(20, 8, 20, 9)).toBe(true);
    expect(canStep(20, 9, 20, 8)).toBe(true);

    // Parede lateral (gx = 18.55): barra a passagem direta corredor ↔ sala em gy 1..8.
    for (let y = 1; y <= 8; y += 1) {
      expect(canStep(18, y, 19, y), `vidro lateral em y=${y}`).toBe(false);
      expect(canStep(19, y, 18, y), `vidro lateral em y=${y} (volta)`).toBe(false);
    }

    // A moldura externa do prédio não é caminhável: não dá para contornar o vidro por fora.
    for (const [x, y] of [
      [27, 8],
      [27, 9],
      [27, 12],
      [22, 0],
      [0, 5],
    ] as const) {
      expect(isWalkable(x, y), `moldura ${x},${y} não deveria ser caminhável`).toBe(false);
    }

    // Do fundo da sala até o corredor, o caminho precisa sair pela porta (colunas 19/20).
    const path = findPath([24, 7], [24, 9]);
    expect(path).not.toBeNull();
    if (!path) return;
    expect(path[0]).toEqual([24, 7]);
    expect(path[path.length - 1]).toEqual([24, 9]);
    expect(path.some(([x, y]) => y === 8 && (x === 19 || x === 20))).toBe(true);
    for (let i = 1; i < path.length; i += 1) {
      const [px, py] = path[i - 1];
      const [x, y] = path[i];
      expect(canStep(px, py, x, y)).toBe(true);
    }
  });

  it('mapeia tiles para centros e pixels de forma consistente', () => {
    const c = tileCenter(3, 4);
    expect(c).toEqual({ gx: 3.5, gy: 4.5 });
    const p = project(3.5, 4.5);
    expect(p.x).toBe((3.5 - 4.5) * 16 + 20 * 16 + 48);
    expect(p.y).toBe((3.5 + 4.5) * 8 + 92);
    // nearestWalkable a partir de uma célula bloqueada cai em alguém caminhável e perto.
    const [nx, ny] = nearestWalkable(23.5, 4.5);
    expect(isWalkable(nx, ny)).toBe(true);
    expect(Math.hypot(nx + 0.5 - 23.5, ny + 0.5 - 4.5)).toBeLessThanOrEqual(1.5);
    // Ponto já caminhável permanece na mesma célula.
    expect(isWalkable(5, 3)).toBe(true);
    expect(nearestWalkable(5.5, 3.5)).toEqual([5, 3]);
  });
});
