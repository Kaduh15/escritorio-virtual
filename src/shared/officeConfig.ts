/**
 * Contrato de personalização do escritório (versão 1).
 *
 * Módulo puro: sem dependências de Node nem do DOM — pode ser importado tanto
 * pelo servidor (validação/persistência) quanto pelo navegador (motor visual e HUD).
 */

export const OFFICE_CONFIG_VERSION = 1 as const;

export const OFFICE_THEME_IDS = ['classic', 'dusk', 'night', 'pastel'] as const;
export type OfficeThemeId = (typeof OFFICE_THEME_IDS)[number];

export const PLANT_STYLES = ['none', 'simple', 'lush'] as const;
export type PlantStyle = (typeof PLANT_STYLES)[number];

export const RUG_STYLES = ['classic', 'modern', 'none'] as const;
export type RugStyle = (typeof RUG_STYLES)[number];

export const SOFA_COLORS = ['teal', 'terracotta', 'navy', 'sand'] as const;
export type SofaColor = (typeof SOFA_COLORS)[number];

export const ROOM_KEYS = ['work', 'meeting', 'lounge', 'cafe', 'reception'] as const;
export type RoomKey = (typeof ROOM_KEYS)[number];

/** Personalização opcional de um agente (chave = agentId). */
export interface AgentOverride {
  /** Apelido exibido no escritório/HUD (máx. 24 caracteres). */
  alias?: string;
  /** Matiz da camiseta: inteiro entre 0 e 359. */
  hue?: number;
}

export interface OfficeConfig {
  version: 1;
  identity: {
    name: string;
    subtitle: string;
  };
  appearance: {
    theme: OfficeThemeId;
  };
  decor: {
    plants: PlantStyle;
    rugs: RugStyle;
    sofaColor: SofaColor;
    wallArt: boolean;
    clock: boolean;
    floorLamp: boolean;
    bookshelves: boolean;
    waterCooler: boolean;
    fridge: boolean;
  };
  rooms: Record<RoomKey, string>;
  /** Chave = agentId (1..160 caracteres após sanitização/trim); máx. 300 entradas. */
  agents: Record<string, AgentOverride>;
}

const DEFAULT_IDENTITY_NAME = 'Escritório Virtual';
const DEFAULT_IDENTITY_SUBTITLE = 'agentes do OpenBot ao vivo';
const DEFAULT_ROOMS: Record<RoomKey, string> = {
  work: 'MESAS',
  meeting: 'REUNIÃO',
  lounge: 'LOUNGE',
  cafe: 'COPA',
  reception: 'RECEPÇÃO',
};

export const MAX_IDENTITY_NAME = 40;
export const MAX_IDENTITY_SUBTITLE = 60;
export const MAX_ROOM_NAME = 18;
export const MAX_AGENT_ID = 160;
export const MAX_AGENT_ALIAS = 24;
export const MAX_AGENTS = 300;

const BOOLEAN_DECOR_KEYS = [
  'wallArt',
  'clock',
  'floorLamp',
  'bookshelves',
  'waterCooler',
  'fridge',
] as const;

export function createDefaultOfficeConfig(): OfficeConfig {
  return {
    version: OFFICE_CONFIG_VERSION,
    identity: {
      name: DEFAULT_IDENTITY_NAME,
      subtitle: DEFAULT_IDENTITY_SUBTITLE,
    },
    appearance: {
      theme: 'classic',
    },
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
    rooms: { ...DEFAULT_ROOMS },
    agents: {},
  };
}

export type OfficeConfigValidation =
  | { ok: true; config: OfficeConfig }
  | { ok: false; issues: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Normaliza um texto de uma linha: remove caracteres de controle, bidirecionais
 * e de largura zero, colapsa espaços e faz trim. Mesma política do resto do app.
 */
function sanitizeText(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

/**
 * Valida e normaliza uma configuração (aceita objetos parciais).
 *
 * Regras:
 * - Entrada precisa ser um objeto (não nulo, não array); senão `ok: false`.
 * - Campos ausentes usam os padrões; campos desconhecidos são descartados.
 * - `version` pode estar ausente; se presente, precisa ser exatamente `1`
 *   (qualquer outro valor — inclusive `null` ou `"1"` — gera issue).
 * - Strings são sanitizadas (trim + remoção de controle/bidi/zero-width) antes
 *   de medir o tamanho e de serem guardadas.
 * - `agents`: ids são sanitizados/trim; alias vazio após trim é omitido (e uma
 *   entrada que fique sem alias nem hue é removida); hue precisa ser inteiro
 *   em 0..359; máximo de 300 entradas.
 * - Todos os problemas encontrados são acumulados em `issues` (pt-BR).
 */
export function validateOfficeConfig(input: unknown): OfficeConfigValidation {
  if (!isRecord(input)) {
    return { ok: false, issues: ['A configuração deve ser um objeto.'] };
  }

  const issues: string[] = [];
  const config = createDefaultOfficeConfig();

  if (input.version !== undefined && input.version !== OFFICE_CONFIG_VERSION) {
    issues.push(`version: versão não suportada (esperada: ${OFFICE_CONFIG_VERSION}).`);
  }

  // --- identity ---
  if (input.identity !== undefined) {
    if (!isRecord(input.identity)) {
      issues.push('identity: deve ser um objeto.');
    } else {
      const rawName = input.identity.name;
      if (rawName !== undefined) {
        if (typeof rawName !== 'string') {
          issues.push('identity.name: deve ser um texto.');
        } else {
          const name = sanitizeText(rawName);
          if (!name) {
            issues.push('identity.name: não pode ficar vazio.');
          } else if (name.length > MAX_IDENTITY_NAME) {
            issues.push(`identity.name: máximo de ${MAX_IDENTITY_NAME} caracteres.`);
          } else {
            config.identity.name = name;
          }
        }
      }

      const rawSubtitle = input.identity.subtitle;
      if (rawSubtitle !== undefined) {
        if (typeof rawSubtitle !== 'string') {
          issues.push('identity.subtitle: deve ser um texto.');
        } else {
          const subtitle = sanitizeText(rawSubtitle);
          if (subtitle.length > MAX_IDENTITY_SUBTITLE) {
            issues.push(`identity.subtitle: máximo de ${MAX_IDENTITY_SUBTITLE} caracteres.`);
          } else {
            config.identity.subtitle = subtitle;
          }
        }
      }
    }
  }

  // --- appearance ---
  if (input.appearance !== undefined) {
    if (!isRecord(input.appearance)) {
      issues.push('appearance: deve ser um objeto.');
    } else {
      const theme = input.appearance.theme;
      if (theme !== undefined) {
        if (!isOneOf(theme, OFFICE_THEME_IDS)) {
          issues.push(`appearance.theme: deve ser um dos temas: ${OFFICE_THEME_IDS.join(', ')}.`);
        } else {
          config.appearance.theme = theme;
        }
      }
    }
  }

  // --- decor ---
  if (input.decor !== undefined) {
    if (!isRecord(input.decor)) {
      issues.push('decor: deve ser um objeto.');
    } else {
      const plants = input.decor.plants;
      if (plants !== undefined) {
        if (!isOneOf(plants, PLANT_STYLES)) {
          issues.push(`decor.plants: deve ser um de: ${PLANT_STYLES.join(', ')}.`);
        } else {
          config.decor.plants = plants;
        }
      }

      const rugs = input.decor.rugs;
      if (rugs !== undefined) {
        if (!isOneOf(rugs, RUG_STYLES)) {
          issues.push(`decor.rugs: deve ser um de: ${RUG_STYLES.join(', ')}.`);
        } else {
          config.decor.rugs = rugs;
        }
      }

      const sofaColor = input.decor.sofaColor;
      if (sofaColor !== undefined) {
        if (!isOneOf(sofaColor, SOFA_COLORS)) {
          issues.push(`decor.sofaColor: deve ser um de: ${SOFA_COLORS.join(', ')}.`);
        } else {
          config.decor.sofaColor = sofaColor;
        }
      }

      for (const key of BOOLEAN_DECOR_KEYS) {
        const value = input.decor[key];
        if (value === undefined) continue;
        if (typeof value !== 'boolean') {
          issues.push(`decor.${key}: deve ser booleano.`);
        } else {
          config.decor[key] = value;
        }
      }
    }
  }

  // --- rooms ---
  if (input.rooms !== undefined) {
    if (!isRecord(input.rooms)) {
      issues.push('rooms: deve ser um objeto.');
    } else {
      for (const key of ROOM_KEYS) {
        const raw = input.rooms[key];
        if (raw === undefined) continue;
        if (typeof raw !== 'string') {
          issues.push(`rooms.${key}: deve ser um texto.`);
          continue;
        }
        const value = sanitizeText(raw);
        if (!value) {
          issues.push(`rooms.${key}: não pode ficar vazio.`);
        } else if (value.length > MAX_ROOM_NAME) {
          issues.push(`rooms.${key}: máximo de ${MAX_ROOM_NAME} caracteres.`);
        } else {
          config.rooms[key] = value;
        }
      }
    }
  }

  // --- agents ---
  if (input.agents !== undefined) {
    if (!isRecord(input.agents)) {
      issues.push('agents: deve ser um objeto.');
    } else {
      const entries = Object.entries(input.agents);
      if (entries.length > MAX_AGENTS) {
        issues.push(`agents: máximo de ${MAX_AGENTS} agentes.`);
      } else {
        const normalized: Array<[string, AgentOverride]> = [];
        for (const [rawId, rawOverride] of entries) {
          const id = sanitizeText(rawId);
          if (!id) {
            issues.push('agents: id do agente não pode ficar vazio.');
            continue;
          }
          if (id.length > MAX_AGENT_ID) {
            issues.push(`agents: id do agente máximo de ${MAX_AGENT_ID} caracteres.`);
            continue;
          }
          if (!isRecord(rawOverride)) {
            issues.push(`agents.${id}: deve ser um objeto.`);
            continue;
          }

          const override: AgentOverride = {};
          let valid = true;

          if (rawOverride.alias !== undefined) {
            if (typeof rawOverride.alias !== 'string') {
              issues.push(`agents.${id}.alias: deve ser um texto.`);
              valid = false;
            } else {
              const alias = sanitizeText(rawOverride.alias);
              if (alias.length > MAX_AGENT_ALIAS) {
                issues.push(`agents.${id}.alias: máximo de ${MAX_AGENT_ALIAS} caracteres.`);
                valid = false;
              } else if (alias) {
                override.alias = alias;
              }
            }
          }

          if (rawOverride.hue !== undefined) {
            const hue = rawOverride.hue;
            if (
              typeof hue !== 'number' ||
              !Number.isInteger(hue) ||
              hue < 0 ||
              hue > 359
            ) {
              issues.push(`agents.${id}.hue: deve ser um inteiro entre 0 e 359.`);
              valid = false;
            } else {
              override.hue = hue;
            }
          }

          if (!valid) continue;
          if (override.alias !== undefined || override.hue !== undefined) {
            normalized.push([id, override]);
          }
        }
        config.agents = Object.fromEntries(normalized);
      }
    }
  }

  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, config };
}

/** Atalho para ler a personalização de um agente (id sanitizado/trim). */
export function getAgentOverride(
  config: OfficeConfig,
  agentId: string,
): AgentOverride | undefined {
  const id = sanitizeText(agentId);
  if (!id) return undefined;
  return Object.prototype.hasOwnProperty.call(config.agents, id)
    ? config.agents[id]
    : undefined;
}
