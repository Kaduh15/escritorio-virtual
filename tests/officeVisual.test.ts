import { describe, expect, it } from 'vitest';
import {
  OFFICE_THEME_IDS,
  ROOM_KEYS,
  SOFA_COLORS,
  createDefaultOfficeConfig,
  type OfficeConfig,
  type OfficeThemeId,
} from '../src/shared/officeConfig';
import {
  SOFA_PALETTES,
  THEME_PALETTES,
  agentHueKey,
  backdropKey,
  furnitureKey,
  furnitureOptionsFromConfig,
  getSofaPalette,
  getThemePalette,
  labelKey,
  resolveAgentHue,
  resolveAgentName,
  resolveRoomLabel,
} from '../src/client/office/visualConfig';

function cloneDefault(): OfficeConfig {
  return createDefaultOfficeConfig();
}

function luminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe('paletas de tema', () => {
  it('cobre todos os temas do contrato', () => {
    for (const id of OFFICE_THEME_IDS) {
      expect(THEME_PALETTES[id]).toBeDefined();
      expect(getThemePalette(id).id).toBe(id);
    }
  });

  it('classic mantém o visual original (sem overlay nem tinta)', () => {
    const classic = getThemePalette('classic');
    expect(classic.overlay.alpha).toBe(0);
    expect(classic.tint).toBe(0xffffff);
    expect(classic.walls.gxFace).toBe('#354662');
    expect(classic.walls.gyFace).toBe('#2c3b56');
    expect(classic.wood.palette[0]).toBe('#c68d59');
  });

  it('night é escuro o suficiente e claramente distinto de classic', () => {
    const classic = getThemePalette('classic');
    const night = getThemePalette('night');
    expect(night.overlay.alpha).toBeGreaterThan(0.25);
    expect(luminance(night.walls.gxFace)).toBeLessThan(luminance(classic.walls.gxFace) * 0.75);
    expect(luminance(night.walls.gyFace)).toBeLessThan(luminance(classic.walls.gyFace) * 0.75);
    expect(luminance(night.wood.palette[0])).toBeLessThan(luminance(classic.wood.palette[0]));
    expect(night.window.stars).toBe(true);
  });

  it('pastel é suave/claro e dusk tem tonalidade quente própria', () => {
    const classic = getThemePalette('classic');
    const pastel = getThemePalette('pastel');
    const dusk = getThemePalette('dusk');
    expect(luminance(pastel.walls.gxFace)).toBeGreaterThan(luminance(classic.walls.gxFace));
    expect(pastel.overlay.alpha).toBeGreaterThan(0);
    expect(dusk.overlay.alpha).toBeGreaterThan(0);
    expect(dusk.walls.gxFace).not.toBe(classic.walls.gxFace);
    expect(pastel.walls.gxFace).not.toBe(dusk.walls.gxFace);
    // Tintas de móveis distintas entre temas (classic = sem tinta).
    expect(new Set(OFFICE_THEME_IDS.map((id) => getThemePalette(id).tint)).size).toBe(4);
  });
});

describe('paletas de sofá', () => {
  it('tem as quatro cores e preserva o teal original', () => {
    expect(Object.keys(SOFA_PALETTES).sort()).toEqual([...SOFA_COLORS].sort());
    expect(getSofaPalette('teal').main.top).toBe('#4f9198');
    expect(getSofaPalette('teal').dark.right).toBe('#2a5a61');
    const tops = SOFA_COLORS.map((c) => getSofaPalette(c).main.top);
    expect(new Set(tops).size).toBe(4);
  });
});

describe('chaves de reconstrução seletiva', () => {
  it('defaults não disparam mudanças entre si e independem de identity/alias', () => {
    const a = cloneDefault();
    const b = cloneDefault();
    b.identity.name = 'Outro Nome';
    b.agents['ag-1'] = { alias: 'Ana' };
    expect(backdropKey(a)).toBe(backdropKey(b));
    expect(labelKey(a)).toBe(labelKey(b));
    expect(furnitureKey(a)).toBe(furnitureKey(b));
    expect(agentHueKey(a)).toBe(agentHueKey(b));
  });

  it('tema/rugs/wallArt/clock mudam o backdrop; rugs não mudam móveis', () => {
    const config = cloneDefault();
    const baseBackdrop = backdropKey(config);
    const baseFurniture = furnitureKey(config);
    config.decor.rugs = 'modern';
    expect(backdropKey(config)).not.toBe(baseBackdrop);
    expect(furnitureKey(config)).toBe(baseFurniture);

    config.decor.rugs = 'classic';
    config.decor.clock = false;
    expect(backdropKey(config)).not.toBe(baseBackdrop);
    config.decor.clock = true;
    config.decor.wallArt = false;
    expect(backdropKey(config)).not.toBe(baseBackdrop);
    config.decor.wallArt = true;
    config.appearance.theme = 'night';
    expect(backdropKey(config)).not.toBe(baseBackdrop);
    expect(furnitureKey(config)).not.toBe(baseFurniture);
  });

  it('sofa/plantas/toggles mudam móveis sem tocar backdrop nem letreiros', () => {
    const base = cloneDefault();
    const baseBackdrop = backdropKey(base);
    const baseFurniture = furnitureKey(base);
    const baseLabels = labelKey(base);

    const variants: Array<(c: OfficeConfig) => void> = [
      (c) => (c.decor.sofaColor = 'terracotta'),
      (c) => (c.decor.plants = 'simple'),
      (c) => (c.decor.plants = 'none'),
      (c) => (c.decor.floorLamp = false),
      (c) => (c.decor.bookshelves = false),
      (c) => (c.decor.waterCooler = false),
      (c) => (c.decor.fridge = false),
    ];
    for (const mutate of variants) {
      const c = cloneDefault();
      mutate(c);
      expect(furnitureKey(c)).not.toBe(baseFurniture);
      expect(backdropKey(c)).toBe(baseBackdrop);
      expect(labelKey(c)).toBe(baseLabels);
    }
  });

  it('nomes das salas mudam só a chave dos letreiros', () => {
    const base = cloneDefault();
    const custom = cloneDefault();
    custom.rooms.work = 'TRABALHO';
    expect(labelKey(custom)).not.toBe(labelKey(base));
    expect(backdropKey(custom)).toBe(backdropKey(base));
    expect(furnitureKey(custom)).toBe(furnitureKey(base));
  });

  it('hue de agente muda só a chave de matiz e é estável à ordem das chaves', () => {
    const base = cloneDefault();
    const c = cloneDefault();
    c.agents['b'] = { hue: 120 };
    c.agents['a'] = { alias: 'Ana' };
    expect(agentHueKey(c)).not.toBe(agentHueKey(base));
    expect(backdropKey(c)).toBe(backdropKey(base));
    expect(furnitureKey(c)).toBe(furnitureKey(base));

    const swapped = cloneDefault();
    swapped.agents['a'] = { alias: 'Ana' };
    swapped.agents['b'] = { hue: 120 };
    expect(agentHueKey(swapped)).toBe(agentHueKey(c));
  });
});

describe('resolução de labels e overrides', () => {
  it('letreiros usam config.rooms com fallback padrão', () => {
    const base = cloneDefault();
    expect(ROOM_KEYS.map((k) => resolveRoomLabel(base, k))).toEqual([
      'MESAS',
      'REUNIÃO',
      'LOUNGE',
      'COPA',
      'RECEPÇÃO',
    ]);
    const custom = cloneDefault();
    custom.rooms = {
      work: 'TRABALHO',
      meeting: 'SALA 1',
      lounge: 'DESCANSO',
      cafe: 'CAFÉ',
      reception: 'ENTRADA',
    };
    expect(ROOM_KEYS.map((k) => resolveRoomLabel(custom, k))).toEqual([
      'TRABALHO',
      'SALA 1',
      'DESCANSO',
      'CAFÉ',
      'ENTRADA',
    ]);
  });

  it('alias substitui o nome do agente; sem override mantém o nome original', () => {
    const config = cloneDefault();
    expect(resolveAgentName(config, 'a1', 'Agente Um')).toBe('Agente Um');
    config.agents['a1'] = { alias: 'Ana' };
    expect(resolveAgentName(config, 'a1', 'Agente Um')).toBe('Ana');
    expect(resolveAgentName(config, 'a2', 'Agente Dois')).toBe('Agente Dois');
  });

  it('hue do override prevalece sobre a do snapshot e normaliza 0..359', () => {
    const config = cloneDefault();
    expect(resolveAgentHue(config, 'a1', 210)).toBe(210);
    config.agents['a1'] = { hue: 120 };
    expect(resolveAgentHue(config, 'a1', 210)).toBe(120);
    expect(resolveAgentHue(config, 'a1', 400)).toBe(120);
    config.agents['a2'] = { hue: 0 };
    expect(resolveAgentHue(config, 'a2', 210)).toBe(0);
  });

  it('opções de móveis derivam da decoração', () => {
    const config = cloneDefault();
    expect(furnitureOptionsFromConfig(config)).toEqual({
      sofaColor: 'teal',
      plants: 'lush',
      floorLamp: true,
      bookshelves: true,
      waterCooler: true,
      fridge: true,
    });
    config.decor.sofaColor = 'navy';
    config.decor.plants = 'none';
    config.decor.fridge = false;
    expect(furnitureOptionsFromConfig(config)).toMatchObject({
      sofaColor: 'navy',
      plants: 'none',
      fridge: false,
    });
  });

  it('temas válidos não dependem de mutação da paleta', () => {
    const theme: OfficeThemeId = 'dusk';
    const p = getThemePalette(theme);
    const before = { ...p.walls };
    // apenas leitura: objeto de paleta permanece estável entre chamadas
    expect(getThemePalette('dusk').walls).toBe(p.walls);
    expect(p.walls).toEqual(before);
  });
});
