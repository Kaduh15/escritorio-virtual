/**
 * Configuração visual do escritório: paletas dos temas, paletas de móveis e
 * helpers puros para decidir o que precisa ser reconstruído quando a config
 * muda. Módulo sem DOM/Pixi para poder ser testado em Node.
 */
import {
  createDefaultOfficeConfig,
  getAgentOverride,
  ROOM_KEYS,
  type OfficeConfig,
  type OfficeThemeId,
  type PlantStyle,
  type RoomKey,
  type RugStyle,
  type SofaColor,
} from '../../shared/officeConfig';

/* ------------------------------------------------------------------ */
/* Temas                                                               */
/* ------------------------------------------------------------------ */

export interface WindowTheme {
  skyTop: string;
  skyMid: string;
  skyBottom: string;
  orbHalo: string;
  orb: string;
  orbCore: string;
  cloudA: string;
  cloudB: string;
  cloudShade: string;
  farA: string;
  farB: string;
  near: string[];
  buildingTop: string;
  litWarm: string;
  litCool: string;
  shine: string;
  stars: boolean;
  /** Probabilidade de uma janelinha estar acesa (rand > threshold). */
  litThreshold: number;
  /** Raio (meia-largura) do "sol/lua" desenhado. */
  orbSize: number;
}

export interface ThemePalette {
  id: OfficeThemeId;
  /** Tinta multiplicativa aplicada aos sprites de móveis (0xffffff = sem tinta). */
  tint: number;
  /** Camada de luz/overlay aplicada ao final do backdrop. */
  overlay: { color: string; alpha: number };
  slab: {
    faceTop: string;
    faceBottom: string;
    sideTop: string;
    sideBottom: string;
    edge: string;
    highlight: string;
  };
  stone: {
    tones: string[];
    topLight: string;
    joint: string;
    speck: string;
  };
  wood: {
    palette: string[];
    grainLight: string;
    grainDark: string;
    edgeLight: string;
    seam: string;
  };
  carpets: {
    meeting: { even: string; odd: string; specks: [string, string] };
    lounge: { even: string; odd: string; specks: [string, string] };
  };
  cafe: {
    cream: string;
    green: string;
    topCream: string;
    topGreen: string;
    jointCream: string;
    jointGreen: string;
  };
  reception: {
    even: string;
    odd: string;
    tileLight: string;
    joint: string;
    diagonal: string;
  };
  walls: {
    gxFace: string;
    gxDark: string;
    gxCap: string;
    gxEdge: string;
    gyFace: string;
    gyDark: string;
    gyCap: string;
    gyEdge: string;
    panelLight: string;
    baseboard: string;
    baseboardEdge: string;
    capTop: string;
    capLine: string;
    bottom: string;
  };
  window: WindowTheme;
  roomEdge: string;
  ambientShadow: string;
}

const CLASSIC_WINDOW: WindowTheme = {
  skyTop: '#3f8ce0',
  skyMid: '#77bbf2',
  skyBottom: '#c9ebff',
  orbHalo: 'rgba(255,244,200,0.28)',
  orb: '#fff2b8',
  orbCore: '#fffbe6',
  cloudA: '#eaf5ff',
  cloudB: '#ffffff',
  cloudShade: 'rgba(176,214,245,0.75)',
  farA: '#5f8cc0',
  farB: '#6a97c9',
  near: ['#2d4c7e', '#37609b', '#294470', '#3e6ba5'],
  buildingTop: 'rgba(160,200,240,0.35)',
  litWarm: '#ffe08a',
  litCool: '#a8d4ff',
  shine: 'rgba(255,255,255,0.16)',
  stars: false,
  litThreshold: 0.62,
  orbSize: 3,
};

const DUSK_WINDOW: WindowTheme = {
  skyTop: '#3a3b7a',
  skyMid: '#c0607c',
  skyBottom: '#ffc27a',
  orbHalo: 'rgba(255,214,150,0.32)',
  orb: '#ffd28a',
  orbCore: '#fff0c8',
  cloudA: '#e8a79a',
  cloudB: '#ffd0b0',
  cloudShade: 'rgba(150,84,102,0.65)',
  farA: '#6b5a8a',
  farB: '#7a6696',
  near: ['#3d3560', '#4a4069', '#352e53', '#514672'],
  buildingTop: 'rgba(255,196,150,0.35)',
  litWarm: '#ffe6a0',
  litCool: '#b8d4ff',
  shine: 'rgba(255,224,196,0.16)',
  stars: false,
  litThreshold: 0.5,
  orbSize: 4,
};

const NIGHT_WINDOW: WindowTheme = {
  skyTop: '#070d20',
  skyMid: '#0d1834',
  skyBottom: '#1b2b52',
  orbHalo: 'rgba(200,220,255,0.22)',
  orb: '#dfe8ff',
  orbCore: '#f6f9ff',
  cloudA: '#1e2a4a',
  cloudB: '#2a3a60',
  cloudShade: 'rgba(8,12,28,0.7)',
  farA: '#16213c',
  farB: '#1a2744',
  near: ['#0d1529', '#111d38', '#0a1120', '#14213f'],
  buildingTop: 'rgba(140,170,230,0.22)',
  litWarm: '#ffe6a0',
  litCool: '#9cc8ff',
  shine: 'rgba(180,205,255,0.10)',
  stars: true,
  litThreshold: 0.42,
  orbSize: 3,
};

const PASTEL_WINDOW: WindowTheme = {
  skyTop: '#9ec7ee',
  skyMid: '#cfe6fb',
  skyBottom: '#ffe6ef',
  orbHalo: 'rgba(255,250,220,0.35)',
  orb: '#fff4c8',
  orbCore: '#fffdf0',
  cloudA: '#f6ecf6',
  cloudB: '#ffffff',
  cloudShade: 'rgba(206,196,232,0.75)',
  farA: '#b3c6e6',
  farB: '#c0d0ec',
  near: ['#8fa6cf', '#9db3d8', '#849bc4', '#a8bce0'],
  buildingTop: 'rgba(255,255,255,0.4)',
  litWarm: '#fff1b8',
  litCool: '#d6ecff',
  shine: 'rgba(255,255,255,0.2)',
  stars: false,
  litThreshold: 0.66,
  orbSize: 3,
};

export const THEME_PALETTES: Record<OfficeThemeId, ThemePalette> = {
  classic: {
    id: 'classic',
    tint: 0xffffff,
    overlay: { color: '#000000', alpha: 0 },
    slab: {
      faceTop: '#3c4965',
      faceBottom: '#2f3b55',
      sideTop: '#2e3952',
      sideBottom: '#232d43',
      edge: '#182033',
      highlight: '#9fb4d8',
    },
    stone: {
      tones: ['#cdc6b9', '#c8c1b3', '#d2cbbf', '#c4bdaf'],
      topLight: '#ffffff',
      joint: '#6b6457',
      speck: '#8f887a',
    },
    wood: {
      palette: ['#c68d59', '#c08753', '#cc9460', '#ba8150', '#d09a66', '#c38a56'],
      grainLight: '#e7b782',
      grainDark: '#8d5a33',
      edgeLight: '#f0c290',
      seam: '#74492a',
    },
    carpets: {
      meeting: { even: '#62728e', odd: '#5d6d88', specks: ['#7b8dac', '#4c5a74'] },
      lounge: { even: '#a17f66', odd: '#9b7a62', specks: ['#b8947a', '#866750'] },
    },
    cafe: {
      cream: '#efe3c8',
      green: '#9db59b',
      topCream: '#ffffff',
      topGreen: '#ffffff',
      jointCream: '#a39a80',
      jointGreen: '#5f7a63',
    },
    reception: {
      even: '#e9e4d8',
      odd: '#e2ddd0',
      tileLight: '#ffffff',
      joint: 'rgba(120,112,98,0.42)',
      diagonal: 'rgba(255,255,255,0.35)',
    },
    walls: {
      gxFace: '#354662',
      gxDark: '#26344c',
      gxCap: '#728ab3',
      gxEdge: '#4d6389',
      gyFace: '#2c3b56',
      gyDark: '#202c42',
      gyCap: '#5f77a2',
      gyEdge: '#425879',
      panelLight: '#8ea4c8',
      baseboard: '#1d2840',
      baseboardEdge: '#8296ba',
      capTop: '#141c2c',
      capLine: '#a9bde0',
      bottom: '#151d2e',
    },
    window: CLASSIC_WINDOW,
    roomEdge: 'rgba(25,32,48,0.2)',
    ambientShadow: '8,12,24',
  },
  dusk: {
    id: 'dusk',
    tint: 0xffe6d5,
    overlay: { color: '#3a1f3a', alpha: 0.12 },
    slab: {
      faceTop: '#5a4358',
      faceBottom: '#483447',
      sideTop: '#463347',
      sideBottom: '#342634',
      edge: '#201726',
      highlight: '#e8b79c',
    },
    stone: {
      tones: ['#d8c3b2', '#d2bca9', '#dfcbb8', '#cab2a0'],
      topLight: '#fff3e4',
      joint: '#775a50',
      speck: '#9a7868',
    },
    wood: {
      palette: ['#c98b5a', '#c28252', '#d19461', '#b97a4c', '#d69e6b', '#c68f5c'],
      grainLight: '#f2c391',
      grainDark: '#8a4e2e',
      edgeLight: '#f7d0a0',
      seam: '#733f28',
    },
    carpets: {
      meeting: { even: '#6d647f', odd: '#665d77', specks: ['#9182a4', '#51475f'] },
      lounge: { even: '#a67a66', odd: '#9f7360', specks: ['#c08f78', '#82594a'] },
    },
    cafe: {
      cream: '#f1dcc2',
      green: '#a3a68a',
      topCream: '#fff1e0',
      topGreen: '#eef0d8',
      jointCream: '#a88a72',
      jointGreen: '#6c7256',
    },
    reception: {
      even: '#ead8c9',
      odd: '#e3d0c0',
      tileLight: '#fff4ea',
      joint: 'rgba(125,90,72,0.42)',
      diagonal: 'rgba(255,240,228,0.35)',
    },
    walls: {
      gxFace: '#4d3f5e',
      gxDark: '#382c46',
      gxCap: '#93759a',
      gxEdge: '#6a5375',
      gyFace: '#40334f',
      gyDark: '#2e243b',
      gyCap: '#7d6387',
      gyEdge: '#5b4666',
      panelLight: '#c9a8c0',
      baseboard: '#291f35',
      baseboardEdge: '#a487b0',
      capTop: '#1e1628',
      capLine: '#e2c4d8',
      bottom: '#241a2e',
    },
    window: DUSK_WINDOW,
    roomEdge: 'rgba(40,24,44,0.22)',
    ambientShadow: '18,10,26',
  },
  night: {
    id: 'night',
    tint: 0x8f9cc4,
    overlay: { color: '#060b22', alpha: 0.4 },
    slab: {
      faceTop: '#25304a',
      faceBottom: '#1b2438',
      sideTop: '#1d2740',
      sideBottom: '#131b2c',
      edge: '#0c1220',
      highlight: '#7d93c0',
    },
    stone: {
      tones: ['#8f95a8', '#888fa0', '#969cae', '#81889a'],
      topLight: '#c9d2ea',
      joint: '#454b5e',
      speck: '#5f667a',
    },
    wood: {
      palette: ['#7d6248', '#775c43', '#856a4e', '#70573f', '#8c7054', '#7a5f46'],
      grainLight: '#a88862',
      grainDark: '#4f3a28',
      edgeLight: '#b09068',
      seam: '#3e2c1e',
    },
    carpets: {
      meeting: { even: '#3c4863', odd: '#37415b', specks: ['#52617f', '#2a3349'] },
      lounge: { even: '#6b574a', odd: '#655146', specks: ['#836b59', '#4b3b33'] },
    },
    cafe: {
      cream: '#b9bba8',
      green: '#76887a',
      topCream: '#cfd0bc',
      topGreen: '#8fa18f',
      jointCream: '#6d7062',
      jointGreen: '#43544a',
    },
    reception: {
      even: '#b9b7b2',
      odd: '#b2b0aa',
      tileLight: '#d8d8d4',
      joint: 'rgba(62,66,84,0.5)',
      diagonal: 'rgba(224,228,240,0.22)',
    },
    walls: {
      gxFace: '#1d2740',
      gxDark: '#131b2e',
      gxCap: '#3e5378',
      gxEdge: '#2b3b58',
      gyFace: '#182036',
      gyDark: '#101729',
      gyCap: '#334666',
      gyEdge: '#24324c',
      panelLight: '#54709c',
      baseboard: '#0e1424',
      baseboardEdge: '#3e5274',
      capTop: '#080d19',
      capLine: '#5f76a0',
      bottom: '#0a0f1a',
    },
    window: NIGHT_WINDOW,
    roomEdge: 'rgba(4,8,22,0.32)',
    ambientShadow: '3,6,18',
  },
  pastel: {
    id: 'pastel',
    tint: 0xfff2f8,
    overlay: { color: '#ffe6f2', alpha: 0.1 },
    slab: {
      faceTop: '#a9b5d4',
      faceBottom: '#93a0c0',
      sideTop: '#95a2c2',
      sideBottom: '#7d8aab',
      edge: '#5e6a8a',
      highlight: '#eef3ff',
    },
    stone: {
      tones: ['#f2e9e4', '#eee4de', '#f6eee9', '#e9dfd8'],
      topLight: '#ffffff',
      joint: '#c4b4ac',
      speck: '#d6c7bf',
    },
    wood: {
      palette: ['#e3b48f', '#dfae88', '#e8bb96', '#d9a67f', '#ecc19d', '#e1b28c'],
      grainLight: '#fbe0c6',
      grainDark: '#b98864',
      edgeLight: '#ffe9d2',
      seam: '#a67656',
    },
    carpets: {
      meeting: { even: '#a9b9d8', odd: '#a3b3d2', specks: ['#c2d0e8', '#8d9ec0'] },
      lounge: { even: '#e0b8a8', odd: '#dbb2a2', specks: ['#efcfc0', '#c49a8a'] },
    },
    cafe: {
      cream: '#fff1e0',
      green: '#c3dcc4',
      topCream: '#fffaf0',
      topGreen: '#d9eed9',
      jointCream: '#d4bfa8',
      jointGreen: '#8faf94',
    },
    reception: {
      even: '#f7f1ec',
      odd: '#f1eae4',
      tileLight: '#ffffff',
      joint: 'rgba(160,144,136,0.4)',
      diagonal: 'rgba(255,255,255,0.45)',
    },
    walls: {
      gxFace: '#a9b9d8',
      gxDark: '#8f9fc2',
      gxCap: '#dbe4f5',
      gxEdge: '#b9c6e0',
      gyFace: '#9fafd0',
      gyDark: '#8696ba',
      gyCap: '#d0dbf0',
      gyEdge: '#aebbd8',
      panelLight: '#eef3ff',
      baseboard: '#7f8daf',
      baseboardEdge: '#c8d3ea',
      capTop: '#6f7c9c',
      capLine: '#ffffff',
      bottom: '#7683a2',
    },
    window: PASTEL_WINDOW,
    roomEdge: 'rgba(120,110,150,0.18)',
    ambientShadow: '90,84,120',
  },
};

export function getThemePalette(theme: OfficeThemeId): ThemePalette {
  return THEME_PALETTES[theme] ?? THEME_PALETTES.classic;
}

/* ------------------------------------------------------------------ */
/* Sofá                                                                */
/* ------------------------------------------------------------------ */

export interface SofaPalette {
  main: { top: string; left: string; right: string };
  light: { top: string; left: string; right: string };
  dark: { top: string; left: string; right: string };
  backHighlight: string;
  backCushionFace: string;
  backCushionLine: string;
  backCushionShade: string;
  seatTop: string;
  seatTopAlt: string;
  seatLeft: string;
  seatRight: string;
  seatHighlight: string;
  seatCrease: string;
  armHighlight: string;
}

export const SOFA_PALETTES: Record<SofaColor, SofaPalette> = {
  teal: {
    main: { top: '#4f9198', left: '#3c7a81', right: '#306269' },
    light: { top: '#63a8ad', left: '#4a8a91', right: '#3b7279' },
    dark: { top: '#457f86', left: '#356d74', right: '#2a5a61' },
    backHighlight: '#86c3c7',
    backCushionFace: '#4a8c93',
    backCushionLine: 'rgba(155,210,213,0.5)',
    backCushionShade: 'rgba(20,50,55,0.4)',
    seatTop: '#599ba1',
    seatTopAlt: '#63a8ad',
    seatLeft: '#44838a',
    seatRight: '#387077',
    seatHighlight: '#8ec9cd',
    seatCrease: 'rgba(20,55,60,0.42)',
    armHighlight: '#9ad3d6',
  },
  terracotta: {
    main: { top: '#c46b4e', left: '#ad5a40', right: '#8f4834' },
    light: { top: '#d8876a', left: '#c07258', right: '#a25b45' },
    dark: { top: '#a85a42', left: '#934c37', right: '#7a3d2c' },
    backHighlight: '#f0b39c',
    backCushionFace: '#b46147',
    backCushionLine: 'rgba(240,179,156,0.5)',
    backCushionShade: 'rgba(70,26,16,0.4)',
    seatTop: '#c87458',
    seatTopAlt: '#cf7c60',
    seatLeft: '#b56147',
    seatRight: '#9c4f3a',
    seatHighlight: '#eaa78f',
    seatCrease: 'rgba(74,28,18,0.42)',
    armHighlight: '#f2bba6',
  },
  navy: {
    main: { top: '#3d5a86', left: '#304a70', right: '#243a5a' },
    light: { top: '#5273a3', left: '#405d86', right: '#31496b' },
    dark: { top: '#34507a', left: '#283f62', right: '#1d304c' },
    backHighlight: '#8fb0d8',
    backCushionFace: '#37527a',
    backCushionLine: 'rgba(143,176,216,0.5)',
    backCushionShade: 'rgba(10,22,42,0.42)',
    seatTop: '#3f5c88',
    seatTopAlt: '#496896',
    seatLeft: '#324c72',
    seatRight: '#263c5c',
    seatHighlight: '#86a6d0',
    seatCrease: 'rgba(10,24,44,0.45)',
    armHighlight: '#9dbbe0',
  },
  sand: {
    main: { top: '#cdb08a', left: '#b89a74', right: '#9a7e5c' },
    light: { top: '#dcc29d', left: '#c7aa84', right: '#a98d69' },
    dark: { top: '#bd9f79', left: '#a98b65', right: '#8b7050' },
    backHighlight: '#f4e2c6',
    backCushionFace: '#bfa17b',
    backCushionLine: 'rgba(244,226,198,0.55)',
    backCushionShade: 'rgba(72,54,34,0.38)',
    seatTop: '#ceb28c',
    seatTopAlt: '#d7bc98',
    seatLeft: '#bb9e78',
    seatRight: '#9f8361',
    seatHighlight: '#f0dcbc',
    seatCrease: 'rgba(80,60,38,0.4)',
    armHighlight: '#f6e6cc',
  },
};

export function getSofaPalette(color: SofaColor): SofaPalette {
  return SOFA_PALETTES[color] ?? SOFA_PALETTES.teal;
}

/* ------------------------------------------------------------------ */
/* Helpers puros de configuração                                       */
/* ------------------------------------------------------------------ */

export interface FurnitureOptions {
  sofaColor: SofaColor;
  plants: PlantStyle;
  floorLamp: boolean;
  bookshelves: boolean;
  waterCooler: boolean;
  fridge: boolean;
}

export function furnitureOptionsFromConfig(config: OfficeConfig): FurnitureOptions {
  const d = config.decor;
  return {
    sofaColor: d.sofaColor,
    plants: d.plants,
    floorLamp: d.floorLamp,
    bookshelves: d.bookshelves,
    waterCooler: d.waterCooler,
    fridge: d.fridge,
  };
}

/** Identifica mudanças que exigem redesenhar o backdrop (piso/paredes/quadro/relógio/tapetes). */
export function backdropKey(config: OfficeConfig): string {
  const d = config.decor;
  return [config.appearance.theme, d.rugs, d.wallArt ? '1' : '0', d.clock ? '1' : '0'].join('|');
}

/** Identifica mudanças nos letreiros das salas. */
export function labelKey(config: OfficeConfig): string {
  return ROOM_KEYS.map((key) => config.rooms[key] ?? '').join('\u0001');
}

/** Identifica mudanças que exigem reconstruir o conjunto de móveis. */
export function furnitureKey(config: OfficeConfig): string {
  const d = config.decor;
  return [
    config.appearance.theme,
    d.sofaColor,
    d.plants,
    d.floorLamp ? '1' : '0',
    d.bookshelves ? '1' : '0',
    d.waterCooler ? '1' : '0',
    d.fridge ? '1' : '0',
  ].join('|');
}

/** Identifica mudanças de matiz efetiva dos agentes (somente overrides de hue). */
export function agentHueKey(config: OfficeConfig): string {
  return Object.keys(config.agents)
    .filter((id) => typeof config.agents[id]?.hue === 'number')
    .sort()
    .map((id) => `${id}=${config.agents[id]?.hue}`)
    .join('\u0001');
}

/** Nome exibido para uma sala: usa config.rooms com fallback para o padrão. */
export function resolveRoomLabel(config: OfficeConfig, room: RoomKey): string {
  const custom = config.rooms?.[room];
  if (typeof custom === 'string' && custom.trim()) return custom;
  const fallback = createDefaultOfficeConfig().rooms[room];
  return fallback;
}

/** Nome exibido do agente no escritório (alias do override, se houver). */
export function resolveAgentName(config: OfficeConfig, agentId: string, fallbackName: string): string {
  const override = getAgentOverride(config, agentId);
  const alias = override?.alias?.trim();
  return alias ? alias : fallbackName;
}

/** Matiz efetiva do agente: override de hue, senão a hue do snapshot. */
export function resolveAgentHue(config: OfficeConfig, agentId: string, fallbackHue: number): number {
  const override = getAgentOverride(config, agentId);
  const raw = typeof override?.hue === 'number' && Number.isFinite(override.hue) ? override.hue : fallbackHue;
  return ((raw % 360) + 360) % 360;
}

/** Estilos de tapete suportados pelo backdrop (para testes/consumo). */
export const VISUAL_RUG_STYLES: readonly RugStyle[] = ['classic', 'modern', 'none'];
