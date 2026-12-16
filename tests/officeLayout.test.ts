import { describe, expect, it } from 'vitest';
import {
  DESKS,
  DESK_OVERFLOW_SPOTS,
  DESK_PODS,
  deskCells,
  deskLocalToWorld,
  findPath,
  isBlocked,
  isWalkable,
  roomAt,
  type Desk,
  type Facing,
} from '../src/client/office/layout';

const FACINGS: Facing[] = ['front', 'back', 'left', 'right'];

describe('nova planta do escritório (pods e orientações)', () => {
  it('organiza as 16 mesas em 4 pods de 4 sem sobreposição', () => {
    expect(DESKS).toHaveLength(16);
    expect(DESK_PODS).toHaveLength(4);
    const all = new Set<number>();
    for (const pod of DESK_PODS) {
      expect(pod.deskIndices, `pod ${pod.id} precisa de 4 mesas`).toHaveLength(4);
      for (const idx of pod.deskIndices) {
        expect(all.has(idx), `mesa ${idx} repetida em pods`).toBe(false);
        all.add(idx);
      }
      // As 4 mesas do pod ficam próximas (mesma ilha, não espalhadas pela sala).
      const desks = pod.deskIndices.map((i) => DESKS[i]);
      const xs = desks.flatMap((d) => deskCells(d).map((c) => c[0]));
      const ys = desks.flatMap((d) => deskCells(d).map((c) => c[1]));
      const spanX = Math.max(...xs) - Math.min(...xs);
      const spanY = Math.max(...ys) - Math.min(...ys);
      expect(Math.min(spanX, spanY), `pod ${pod.id} espalhado demais`).toBeLessThanOrEqual(4);
    }
    expect(all.size).toBe(16);

    // Todas as células de tampo são únicas, bloqueadas e dentro da sala work.
    const cells = new Set<string>();
    for (const desk of DESKS) {
      for (const [x, y] of deskCells(desk)) {
        const key = `${x},${y}`;
        expect(cells.has(key), `tampo sobreposto em ${key}`).toBe(false);
        cells.add(key);
        expect(isBlocked(x, y)).toBe(true);
        expect(roomAt(x + 0.5, y + 0.5).id).toBe('work');
      }
    }
    expect(cells.size).toBe(32);
  });

  it('varia a orientação: janela, estações duplas frente a frente e ilha em L', () => {
    expect(new Set(DESKS.map((d) => d.facing))).toEqual(new Set(FACINGS));
    const byPod = (id: string) => DESK_PODS.find((p) => p.id === id)!.deskIndices.map((i) => DESKS[i]);

    // Conjunto voltado para a janela: fileira no topo (dy=1) de costas para a câmera.
    const janela = byPod('janela');
    expect(janela.every((d) => d.dy === 1 && d.facing === 'back')).toBe(true);

    // Estações duplas frente a frente: pares de mesas com a mesma coluna/linha
    // e orientações opostas (left/right ou front/back).
    for (const id of ['duplas-verticais', 'duplas-horizontais']) {
      const pod = byPod(id);
      const orientations = new Set(pod.map((d) => d.facing));
      expect(orientations.size, `pod ${id} deveria ter orientações opostas`).toBe(2);
      for (const d of pod) {
        const opposite = d.facing === 'left' ? 'right' : d.facing === 'right' ? 'left' : d.facing === 'front' ? 'back' : 'front';
        const vertical = id === 'duplas-verticais';
        const hasPair = DESKS.some((o) =>
          o !== d &&
          o.facing === opposite &&
          (vertical ? o.dy === d.dy && Math.abs(o.dx - d.dx) === 4 : o.dx === d.dx && Math.abs(o.dy - d.dy) === 2),
        );
        expect(hasPair, `${d.id} sem par frente a frente`).toBe(true);
      }
    }

    // Ilha em L: mistura mesas horizontais e verticais formando um canto.
    const ilha = byPod('ilha-l');
    expect(new Set(ilha.map((d) => (d.facing === 'left' || d.facing === 'right' ? 'v' : 'h'))).size).toBe(2);
  });

  it('respeita a orientação no tampo, monitor, assento e stand', () => {
    for (const desk of DESKS) {
      const vertical = desk.facing === 'left' || desk.facing === 'right';
      const cells = deskCells(desk);
      expect(cells).toHaveLength(2);
      // Tampo 2×1 (front/back) ou 1×2 (left/right).
      expect(cells[0][1] === cells[1][1], `${desk.id} eixo do tampo`).toBe(!vertical);

      // Monitor dentro do tampo.
      const mx = Math.floor(desk.monitor.gx);
      const my = Math.floor(desk.monitor.gy);
      expect(cells.some(([x, y]) => x === mx && y === my), `monitor de ${desk.id} fora do tampo`).toBe(true);

      // Assento no tile do stand (livre) e voltado para o tampo.
      const [sx, sy] = desk.spot.stand;
      expect(Math.floor(desk.spot.seat.gx)).toBe(sx);
      expect(Math.floor(desk.spot.seat.gy)).toBe(sy);
      expect(isWalkable(sx, sy)).toBe(true);
      expect(isBlocked(sx, sy)).toBe(false);
      expect(roomAt(sx + 0.5, sy + 0.5).id).toBe('work');
      expect(desk.spot.facing).toBe(desk.facing);
      const towardX = desk.center.gx - desk.spot.seat.gx;
      const towardY = desk.center.gy - desk.spot.seat.gy;
      // A cadeira fica do lado oposto ao que o ocupante olha.
      if (desk.facing === 'front') expect(towardY).toBeGreaterThan(0);
      if (desk.facing === 'back') expect(towardY).toBeLessThan(0);
      if (desk.facing === 'left') expect(towardX).toBeLessThan(0);
      if (desk.facing === 'right') expect(towardX).toBeGreaterThan(0);
      // Nenhuma cadeira/stand cai em cima de outro móvel.
      expect(isBlocked(Math.floor(desk.center.gx), Math.floor(desk.center.gy))).toBe(true);
    }
    // Transformação local→mundo é bijetiva nos 4 cantos do tampo 2×1 local.
    for (const facing of FACINGS) {
      const pts = [
        deskLocalToWorld(facing, 0, 0),
        deskLocalToWorld(facing, 2, 0),
        deskLocalToWorld(facing, 2, 1),
        deskLocalToWorld(facing, 0, 1),
      ];
      const xs = new Set(pts.map((p) => Math.round(p[0] * 100) / 100));
      const ys = new Set(pts.map((p) => Math.round(p[1] * 100) / 100));
      expect(xs.size).toBe(2);
      expect(ys.size).toBe(2);
    }
  });

  it('mantém 6 spots de overflow de pé, livres, distintos e sem monitor próprio', () => {
    expect(DESK_OVERFLOW_SPOTS).toHaveLength(6);
    const deskCellsSet = new Set(DESKS.flatMap((d) => deskCells(d).map(([x, y]) => `${x},${y}`)));
    const deskStands = new Set(DESKS.map((d) => `${d.spot.stand[0]},${d.spot.stand[1]}`));
    const stands = new Set<string>();
    const seats = new Set<string>();
    for (const spot of DESK_OVERFLOW_SPOTS) {
      expect(spot.sit).toBe(false);
      expect(roomAt(spot.seat.gx, spot.seat.gy).id).toBe('work');
      const key = `${spot.stand[0]},${spot.stand[1]}`;
      expect(stands.has(key), `overflow duplicado em ${key}`).toBe(false);
      stands.add(key);
      expect(seats.has(`${spot.seat.gx},${spot.seat.gy}`)).toBe(false);
      seats.add(`${spot.seat.gx},${spot.seat.gy}`);
      expect(isWalkable(spot.stand[0], spot.stand[1])).toBe(true);
      expect(deskCellsSet.has(key)).toBe(false);
      expect(deskStands.has(key)).toBe(false);
      expect(Math.floor(spot.seat.gx), `${spot.id} assento fora do stand`).toBe(spot.stand[0]);
      expect(Math.floor(spot.seat.gy)).toBe(spot.stand[1]);
    }
    // Nenhum overflow tem monitor/cadeira: não existe Desk apontando para ele.
    for (const spot of DESK_OVERFLOW_SPOTS) {
      expect(DESKS.some((d) => d.spot.id === spot.id)).toBe(false);
    }
  });

  it('mantém corredores caminháveis entre todos os pods e spots', () => {
    const stops: Array<[number, number]> = [
      ...DESKS.map((d) => d.spot.stand),
      ...DESK_OVERFLOW_SPOTS.map((s) => s.stand),
    ];
    for (const from of stops) {
      for (const to of stops) {
        expect(findPath(from, to), `sem caminho de ${from.join(',')} a ${to.join(',')}`).not.toBeNull();
      }
    }
    // Corredores principais livres (linhas y=3, y=6, y=8, y=11 e coluna x=9).
    for (const y of [3, 6, 8, 11]) {
      for (let x = 1; x <= 17; x += 1) {
        const blockedByDesk = DESKS.some((d: Desk) =>
          deskCells(d).some(([cx, cy]) => cx === x && cy === y),
        );
        if (!blockedByDesk) expect(isWalkable(x, y), `corredor ${x},${y} bloqueado`).toBe(true);
      }
    }
  });
});
