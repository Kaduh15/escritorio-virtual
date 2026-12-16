import { describe, expect, it } from 'vitest';
import { DESK_OVERFLOW_SPOTS, DESKS, allocateDesks } from '../src/client/office/layout';

const ids = (count: number, prefix = 'agent'): string[] =>
  Array.from({ length: count }, (_, i) => `${prefix}-${String(i + 1).padStart(2, '0')}`);

/** Preferência determinística simples (não depende de DOM/Pixi). */
function preferred(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i += 1) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % DESKS.length;
}

describe('allocateDesks', () => {
  it('dá uma mesa real distinta para cada um dos 16 agentes', () => {
    const roster = ids(16);
    const allocation = allocateDesks(roster, new Map(), preferred);
    expect(allocation.desks.size).toBe(16);
    expect(new Set(allocation.desks.values())).toEqual(new Set(DESKS.map((d) => d.index)));
    expect(allocation.overflow.size).toBe(0);
    expect(allocation.persisted.size).toBe(16);
  });

  it('acima de 16 agentes manda os excedentes para spots de apoio sem gravar índice de overflow como mesa', () => {
    const roster = ids(19);
    const allocation = allocateDesks(roster, new Map(), preferred);
    expect(allocation.desks.size).toBe(16);
    expect(new Set(allocation.desks.values()).size).toBe(16);
    expect(allocation.overflow.size).toBe(3);
    expect(new Set(allocation.overflow.values()).size).toBe(3);
    for (const idx of allocation.overflow.values()) {
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(DESK_OVERFLOW_SPOTS.length);
    }
    // Apenas mesas reais (0..15) são persistidas; nenhum overflow entra no mapa persistido.
    expect(allocation.persisted.size).toBe(16);
    for (const [id, idx] of allocation.persisted) {
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(DESKS.length);
      expect(allocation.desks.has(id)).toBe(true);
    }
    for (const id of allocation.overflow.keys()) {
      expect(allocation.persisted.has(id)).toBe(false);
    }
  });

  it('é determinístico independente da ordem de entrada e estável entre reconciliações', () => {
    const roster = ids(18);
    const a = allocateDesks(roster, new Map(), preferred);
    const b = allocateDesks([...roster].reverse(), new Map(), preferred);
    expect([...a.desks.entries()].sort()).toEqual([...b.desks.entries()].sort());
    expect([...a.overflow.entries()].sort()).toEqual([...b.overflow.entries()].sort());

    // Reconciliação seguinte com o mapa persistido devolve os mesmos spots.
    const c = allocateDesks(roster, a.persisted, preferred);
    expect([...c.desks.entries()].sort()).toEqual([...a.desks.entries()].sort());
    expect([...c.overflow.entries()].sort()).toEqual([...a.overflow.entries()].sort());
    expect([...c.persisted.entries()].sort()).toEqual([...a.persisted.entries()].sort());
  });

  it('libera o spot de apoio quando um agente sai ou deixa de precisar de mesa e promove outro', () => {
    const roster = ids(18);
    const first = allocateDesks(roster, new Map(), preferred);
    const overflowIds = [...first.overflow.keys()].sort();
    expect(overflowIds).toHaveLength(2);

    // Um agente de mesa vira ocioso/sai: o primeiro excedente (em ordem de id) ganha a mesa livre.
    const deskAgent = [...first.desks.keys()].sort()[0];
    const remaining = roster.filter((id) => id !== deskAgent);
    const second = allocateDesks(remaining, first.persisted, preferred);
    expect(second.desks.size).toBe(16);
    expect(second.overflow.size).toBe(1);
    expect(second.overflow.has(overflowIds[0])).toBe(false);
    expect(second.overflow.has(overflowIds[1])).toBe(true);
    expect(second.desks.get(overflowIds[0])).toBe(first.desks.get(deskAgent));
    expect(second.persisted.has(overflowIds[0])).toBe(true);
  });

  it('descarta persistência antiga inválida (ex.: índices do layout de 9 mesas) e duplicatas', () => {
    const roster = ids(17);
    const stale = new Map<string, number>([
      [roster[0], 9], // fora do novo intervalo 0..15
      [roster[1], -1],
      [roster[2], 3],
      [roster[3], 3], // duplicata
    ]);
    const allocation = allocateDesks(roster, stale, preferred);
    expect(allocation.desks.size).toBe(16);
    expect(new Set(allocation.desks.values()).size).toBe(16);
    expect(allocation.overflow.size).toBe(1);
    for (const idx of allocation.persisted.values()) {
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(DESKS.length);
    }
    expect(allocation.persisted.size).toBe(16);
  });

  it('com mais excedentes do que spots de apoio ainda distribui de forma determinística', () => {
    const roster = ids(DESKS.length + DESK_OVERFLOW_SPOTS.length + 2);
    const allocation = allocateDesks(roster, new Map(), preferred);
    expect(allocation.desks.size).toBe(DESKS.length);
    expect(allocation.overflow.size).toBe(DESK_OVERFLOW_SPOTS.length + 2);
    const sortedIds = [...allocation.overflow.keys()].sort();
    sortedIds.forEach((id, rank) => {
      expect(allocation.overflow.get(id)).toBe(rank % DESK_OVERFLOW_SPOTS.length);
    });
  });
});
