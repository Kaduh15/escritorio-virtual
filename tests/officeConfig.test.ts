import { describe, expect, it } from 'vitest';
import {
  OFFICE_CONFIG_VERSION,
  OFFICE_THEME_IDS,
  PLANT_STYLES,
  RUG_STYLES,
  SOFA_COLORS,
  ROOM_KEYS,
  createDefaultOfficeConfig,
  validateOfficeConfig,
  type OfficeConfig,
} from '../src/shared/officeConfig';

function validFullConfig(): OfficeConfig {
  return {
    version: 1,
    identity: { name: 'Escritório do Time', subtitle: 'plantão ao vivo' },
    appearance: { theme: 'night' },
    decor: {
      plants: 'simple',
      rugs: 'modern',
      sofaColor: 'terracotta',
      wallArt: false,
      clock: false,
      floorLamp: false,
      bookshelves: false,
      waterCooler: false,
      fridge: false,
    },
    rooms: {
      work: 'TRABALHO',
      meeting: 'SALA 1',
      lounge: 'DESCANSO',
      cafe: 'CAFÉ',
      reception: 'ENTRADA',
    },
    agents: {
      'agent-1': { alias: 'Ana', hue: 120 },
      'agent-2': { hue: 0 },
      'agent-3': { alias: 'Bia' },
    },
  };
}

describe('createDefaultOfficeConfig', () => {
  it('retorna os padrões completos', () => {
    expect(OFFICE_CONFIG_VERSION).toBe(1);
    expect(OFFICE_THEME_IDS).toEqual(['classic', 'dusk', 'night', 'pastel']);
    expect(PLANT_STYLES).toEqual(['none', 'simple', 'lush']);
    expect(RUG_STYLES).toEqual(['classic', 'modern', 'none']);
    expect(SOFA_COLORS).toEqual(['teal', 'terracotta', 'navy', 'sand']);
    expect(ROOM_KEYS).toEqual(['work', 'meeting', 'lounge', 'cafe', 'reception']);
    expect(createDefaultOfficeConfig()).toEqual({
      version: 1,
      identity: { name: 'Escritório Virtual', subtitle: 'agentes do OpenBot ao vivo' },
      appearance: { theme: 'classic' },
      decor: {
        plants: 'lush',
        rugs: 'classic',
        sofaColor: 'teal',
        wallArt: true,
        clock: true,
        floorLamp: true,
        bookshelves: true,
        waterCooler: true,
        fridge: true,
      },
      rooms: {
        work: 'MESAS',
        meeting: 'REUNIÃO',
        lounge: 'LOUNGE',
        cafe: 'COPA',
        reception: 'RECEPÇÃO',
      },
      agents: {},
    });
  });

  it('cria objetos novos e independentes a cada chamada', () => {
    const a = createDefaultOfficeConfig();
    const b = createDefaultOfficeConfig();
    expect(a).not.toBe(b);
    expect(a.identity).not.toBe(b.identity);
    expect(a.appearance).not.toBe(b.appearance);
    expect(a.decor).not.toBe(b.decor);
    expect(a.rooms).not.toBe(b.rooms);
    expect(a.agents).not.toBe(b.agents);

    a.identity.name = 'Outro';
    a.decor.plants = 'none';
    a.rooms.work = 'X';
    a.agents['x'] = { alias: 'X' };

    expect(b).toEqual(createDefaultOfficeConfig());
  });
});

describe('validateOfficeConfig', () => {
  it('aceita objeto vazio e usa os padrões', () => {
    const result = validateOfficeConfig({});
    expect(result).toEqual({ ok: true, config: createDefaultOfficeConfig() });
  });

  it('aceita uma configuração válida completa', () => {
    const config = validFullConfig();
    const result = validateOfficeConfig(config);
    expect(result).toEqual({ ok: true, config });
  });

  it('aceita configuração parcial preenchendo o resto com padrões', () => {
    const result = validateOfficeConfig({
      appearance: { theme: 'dusk' },
      rooms: { work: 'MESAS 2' },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.appearance.theme).toBe('dusk');
    expect(result.config.rooms.work).toBe('MESAS 2');
    expect(result.config.rooms.meeting).toBe('REUNIÃO');
    expect(result.config.decor.plants).toBe('lush');
    expect(result.config.identity.name).toBe('Escritório Virtual');
  });

  it('rejeita entradas que não são objeto', () => {
    for (const input of [null, undefined, [], 'texto', 42, true]) {
      const result = validateOfficeConfig(input);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.issues).toHaveLength(1);
      expect(result.issues[0]).toMatch(/objeto/i);
    }
  });

  it('aceita version ausente, mas rejeita qualquer versão diferente de 1', () => {
    expect(validateOfficeConfig({ version: 1 }).ok).toBe(true);
    expect(validateOfficeConfig({}).ok).toBe(true);
    for (const version of [2, 0, '1', null]) {
      const result = validateOfficeConfig({ version });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.issues.some((issue) => issue.includes('version'))).toBe(true);
    }
  });

  it('rejeita tema inválido', () => {
    for (const theme of ['neon', 3, null, '']) {
      const result = validateOfficeConfig({ appearance: { theme } });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.issues.some((issue) => issue.includes('appearance.theme'))).toBe(true);
    }
  });

  it('rejeita enums inválidos de decoração', () => {
    const cases: Array<[string, unknown, RegExp]> = [
      ['plants', 'artificial', /decor\.plants/],
      ['rugs', 'persian', /decor\.rugs/],
      ['sofaColor', 'pink', /decor\.sofaColor/],
    ];
    for (const [field, value, pattern] of cases) {
      const result = validateOfficeConfig({ decor: { [field]: value } });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.issues.some((issue) => pattern.test(issue))).toBe(true);
    }
  });

  it('rejeita booleanos inválidos em cada campo de decor', () => {
    const booleanFields = [
      'wallArt',
      'clock',
      'floorLamp',
      'bookshelves',
      'waterCooler',
      'fridge',
    ] as const;
    for (const field of booleanFields) {
      for (const value of ['true', 1, 0, null]) {
        const result = validateOfficeConfig({ decor: { [field]: value } });
        expect(result.ok).toBe(false);
        if (result.ok) continue;
        expect(result.issues.some((issue) => issue.includes(`decor.${field}`))).toBe(true);
      }
    }
  });

  it('rejeita seções com tipo errado', () => {
    for (const input of [
      { identity: 'x' },
      { appearance: [] },
      { decor: null },
      { rooms: 'x' },
      { agents: [] },
    ]) {
      const result = validateOfficeConfig(input);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues.length).toBeGreaterThan(0);
    }
  });

  it('valida identity.name (máx. 40, não vazio, texto)', () => {
    expect(validateOfficeConfig({ identity: { name: 'a'.repeat(40) } }).ok).toBe(true);
    for (const value of ['a'.repeat(41), '', '   ', 123, null]) {
      const result = validateOfficeConfig({ identity: { name: value } });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.issues.some((issue) => issue.includes('identity.name'))).toBe(true);
    }
  });

  it('valida identity.subtitle (máx. 60, texto)', () => {
    expect(validateOfficeConfig({ identity: { subtitle: 'a'.repeat(60) } }).ok).toBe(true);
    expect(validateOfficeConfig({ identity: { subtitle: '' } }).ok).toBe(true);
    for (const value of ['a'.repeat(61), 12, null]) {
      const result = validateOfficeConfig({ identity: { subtitle: value } });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.issues.some((issue) => issue.includes('identity.subtitle'))).toBe(true);
    }
  });

  it('valida nomes de sala: 1..18 caracteres após trim', () => {
    expect(validateOfficeConfig({ rooms: { work: 'a'.repeat(18) } }).ok).toBe(true);
    for (const key of ROOM_KEYS) {
      for (const value of ['', '   ', 'a'.repeat(19)]) {
        const result = validateOfficeConfig({ rooms: { [key]: value } });
        expect(result.ok).toBe(false);
        if (result.ok) continue;
        expect(result.issues.some((issue) => issue.includes(`rooms.${key}`))).toBe(true);
      }
      const result = validateOfficeConfig({ rooms: { [key]: 42 } });
      expect(result.ok).toBe(false);
    }
  });

  it('valida hue: inteiro 0..359', () => {
    for (const hue of [0, 180, 359]) {
      const result = validateOfficeConfig({ agents: { a: { hue } } });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.config.agents.a.hue).toBe(hue);
    }
    for (const hue of [-1, 360, 1.5, 'x', null, Number.NaN, Number.POSITIVE_INFINITY]) {
      const result = validateOfficeConfig({ agents: { a: { hue } } });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.issues.some((issue) => issue.includes('agents.a.hue'))).toBe(true);
    }
  });

  it('valida alias: texto até 24 caracteres', () => {
    expect(validateOfficeConfig({ agents: { a: { alias: 'a'.repeat(24) } } }).ok).toBe(true);
    for (const alias of ['a'.repeat(25), 12, null]) {
      const result = validateOfficeConfig({ agents: { a: { alias } } });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.issues.some((issue) => issue.includes('agents.a.alias'))).toBe(true);
    }
  });

  it('valida ids de agentes (trim, não vazio, até 160)', () => {
    const spaced = validateOfficeConfig({ agents: { '   ': { hue: 10 } } });
    expect(spaced.ok).toBe(false);
    if (!spaced.ok) expect(spaced.issues.some((issue) => issue.includes('id do agente'))).toBe(true);

    const tooLong = validateOfficeConfig({ agents: { ['a'.repeat(161)]: { hue: 10 } } });
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.issues.some((issue) => issue.includes('id do agente'))).toBe(true);

    const max = validateOfficeConfig({ agents: { ['a'.repeat(160)]: { hue: 10 } } });
    expect(max.ok).toBe(true);
    if (max.ok) expect(Object.keys(max.config.agents)[0]).toHaveLength(160);

    const trimmed = validateOfficeConfig({ agents: { ' agent-1 ': { hue: 10 } } });
    expect(trimmed.ok).toBe(true);
    if (trimmed.ok) expect(trimmed.config.agents).toEqual({ 'agent-1': { hue: 10 } });
  });

  it('limita a 300 agentes', () => {
    const agents: Record<string, { hue: number }> = {};
    for (let i = 0; i < 300; i += 1) agents[`agent-${i}`] = { hue: i % 360 };
    expect(validateOfficeConfig({ agents }).ok).toBe(true);

    agents['agent-300'] = { hue: 10 };
    const result = validateOfficeConfig({ agents });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.some((issue) => issue.includes('300'))).toBe(true);
  });

  it('rejeita override de agente que não é objeto', () => {
    const result = validateOfficeConfig({ agents: { a: 'Ana' as never } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.some((issue) => issue.includes('agents.a'))).toBe(true);
  });

  it('sanitiza controle, bidi e zero-width em strings', () => {
    const result = validateOfficeConfig({
      identity: {
        name: '\u200b  Meu\u0000 Escritório\u202e  ',
        subtitle: '\ufeffagentes\u200e ao\u0007 vivo',
      },
      rooms: { work: '  \u2066MESAS\u2069  ', cafe: '\u200bCOPA\u0001' },
      agents: { ' \u200eagent-1\u200b ': { alias: '  \u2066Ana\u2069  ' } },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.identity).toEqual({
      name: 'Meu Escritório',
      subtitle: 'agentes ao vivo',
    });
    expect(result.config.rooms.work).toBe('MESAS');
    expect(result.config.rooms.cafe).toBe('COPA');
    expect(result.config.agents).toEqual({ 'agent-1': { alias: 'Ana' } });
  });

  it('omite alias vazio após trim e entradas sem dados', () => {
    const result = validateOfficeConfig({
      agents: {
        'a': { alias: '   ' },
        'b': { alias: '  Bia  ', hue: 12 },
        'c': { alias: '', hue: 200 },
        'd': {},
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.agents).toEqual({
      b: { alias: 'Bia', hue: 12 },
      c: { hue: 200 },
    });
    expect(result.config.agents.a).toBeUndefined();
    expect(result.config.agents.d).toBeUndefined();
  });

  it('descarta campos desconhecidos em todos os níveis', () => {
    const result = validateOfficeConfig({
      ...validFullConfig(),
      extra: 'ignorado',
      identity: { name: 'Casa', subtitle: 'sub', extra: true },
      appearance: { theme: 'pastel', extra: 1 },
      decor: { ...validFullConfig().decor, extra: 'x' },
      rooms: { ...validFullConfig().rooms, extra: 'x' },
      agents: {
        'a': { alias: 'Ana', hue: 10, extra: 'x' } as never,
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config).not.toHaveProperty('extra');
    expect(result.config.identity).toEqual({ name: 'Casa', subtitle: 'sub' });
    expect(result.config.appearance).toEqual({ theme: 'pastel' });
    expect(result.config.decor).not.toHaveProperty('extra');
    expect(result.config.rooms).not.toHaveProperty('extra');
    expect(result.config.agents).toEqual({ a: { alias: 'Ana', hue: 10 } });
  });

  it('acumula uma issue por problema encontrado', () => {
    const result = validateOfficeConfig({
      version: 2,
      identity: { name: '' },
      appearance: { theme: 'neon' },
      decor: { plants: 'x', wallArt: 'sim' },
      rooms: { work: '' },
      agents: { a: { hue: 400, alias: 'a'.repeat(25) } },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.length).toBeGreaterThanOrEqual(8);
  });
});
