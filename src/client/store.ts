import { create } from 'zustand';
import {
  createDefaultOfficeConfig,
  getAgentOverride,
  validateOfficeConfig,
  type AgentOverride,
  type OfficeConfig,
  type OfficeThemeId,
  type RoomKey,
} from '../shared/officeConfig';
import type {
  AgentSnapshot,
  OfficeEvent,
  ServerMessage,
  SnapshotPayload,
  SourceId,
  SourceInfo,
} from '../shared/types';
import {
  detectAgentNotifications,
  notificationSnapshot,
  type AgentNotification,
  type AgentNotificationSnapshot,
} from './components/hudLogic';

/** Máximo de eventos mantidos na memória do cliente. */
export const MAX_EVENTS = 40;
export const SOURCE_STORAGE_KEY = 'escritorio-virtual:source';
export const NOTIFICATIONS_STORAGE_KEY = 'escritorio-virtual:notifications';

export type ConnectionStatus = 'loading' | 'connecting' | 'open' | 'error';

const RECONNECT_MESSAGE = 'Conexão com o servidor interrompida. Tentando reconectar…';
const BOOT_ERROR_MESSAGE =
  'Não foi possível carregar as fontes de dados. Verifique se o servidor está em execução e tente novamente.';

const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

function sortAgents(agents: AgentSnapshot[]): AgentSnapshot[] {
  return [...agents].sort((a, b) => collator.compare(a.name, b.name));
}

function eventTime(event: OfficeEvent): number {
  const parsed = Date.parse(event.at);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Remove duplicatas por id, mantém a ordem mais recente primeiro e corta em MAX_EVENTS. */
function normalizeEvents(events: OfficeEvent[]): OfficeEvent[] {
  const seen = new Set<string>();
  const result: OfficeEvent[] = [];
  for (const event of [...events].sort((a, b) => eventTime(b) - eventTime(a))) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    result.push(event);
    if (result.length >= MAX_EVENTS) break;
  }
  return result;
}

function upsertSource(sources: SourceInfo[], info: SourceInfo): SourceInfo[] {
  if (!sources.some((source) => source.id === info.id)) return [...sources, info];
  return sources.map((source) => (source.id === info.id ? info : source));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isSourceId(value: unknown): value is SourceId {
  return value === 'openbot' || value === 'demo';
}

function isSourceInfo(value: unknown): value is SourceInfo {
  if (!isRecord(value)) return false;
  return (
    isSourceId(value.id) &&
    typeof value.label === 'string' &&
    (value.mode === 'live' || value.mode === 'demo') &&
    typeof value.available === 'boolean' &&
    (value.detail === null || value.detail === undefined || typeof value.detail === 'string')
  );
}

function isSourcesResponse(value: unknown): value is { sources: SourceInfo[]; defaultSource: SourceId } {
  if (!isRecord(value)) return false;
  return (
    Array.isArray(value.sources) &&
    value.sources.every(isSourceInfo) &&
    isSourceId(value.defaultSource)
  );
}

function isOfficeEvent(value: unknown): value is OfficeEvent {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.at === 'string' &&
    typeof value.agentId === 'string' &&
    typeof value.agentName === 'string' &&
    typeof value.text === 'string'
  );
}

function isAgentSnapshot(value: unknown): value is AgentSnapshot {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.role === 'string' &&
    typeof value.phase === 'string'
  );
}

/** Converte o payload bruto do SSE em ServerMessage, descartando lixo sem lançar. */
export function parseServerMessage(raw: string): ServerMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data) || typeof data.kind !== 'string') return null;
  switch (data.kind) {
    case 'snapshot': {
      const payload = data.payload;
      if (!isRecord(payload) || !isSourceInfo(payload.source)) return null;
      if (!Array.isArray(payload.agents) || !payload.agents.every(isAgentSnapshot)) return null;
      if (!Array.isArray(payload.events) || !payload.events.every(isOfficeEvent)) return null;
      return { kind: 'snapshot', payload: payload as unknown as SnapshotPayload };
    }
    case 'agent':
      return isAgentSnapshot(data.agent) ? { kind: 'agent', agent: data.agent } : null;
    case 'remove':
      return typeof data.agentId === 'string' ? { kind: 'remove', agentId: data.agentId } : null;
    case 'event':
      return isOfficeEvent(data.event) ? { kind: 'event', event: data.event } : null;
    case 'error':
      if (typeof data.message !== 'string') return null;
      return { kind: 'error', message: data.message, fatal: data.fatal === true };
    default:
      return null;
  }
}

function readInitialSource(defaultSource: SourceId): SourceId {
  if (typeof window === 'undefined') return defaultSource;
  const fromUrl = new URLSearchParams(window.location.search).get('source');
  if (isSourceId(fromUrl)) return fromUrl;
  try {
    const stored = window.localStorage.getItem(SOURCE_STORAGE_KEY);
    if (isSourceId(stored)) return stored;
  } catch {
    // armazenamento local indisponível (modo privado, por exemplo)
  }
  return defaultSource;
}

function persistSource(id: SourceId): void {
  try {
    window.localStorage.setItem(SOURCE_STORAGE_KEY, id);
  } catch {
    // ignora
  }
}

/** Mantém o parâmetro ?source=... coerente quando ele já estava na URL. */
function syncSourceParam(id: SourceId): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('source')) return;
    if (url.searchParams.get('source') === id) return;
    url.searchParams.set('source', id);
    window.history.replaceState(null, '', url);
  } catch {
    // ignora
  }
}

// ---------------------------------------------------------------------------
// Configuração do escritório (personalização do HUD)
// ---------------------------------------------------------------------------

export type ConfigSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export type ConfigImportResult =
  | { ok: true; config: OfficeConfig }
  | { ok: false; message: string; issues: string[] };

const CONFIG_FILE_BASE = 'escritorio-virtual-config';

function withConfig(
  config: OfficeConfig,
  patch: Partial<OfficeConfig>,
): OfficeConfig {
  return { ...config, ...patch };
}

/** Extrai uma OfficeConfig válida da resposta de /api/config (direta ou `{config}`). */
export function extractConfigFromResponse(data: unknown): OfficeConfig | null {
  const candidate = isRecord(data) && 'config' in data ? data.config : data;
  const result = validateOfficeConfig(candidate);
  return result.ok ? result.config : null;
}

/** Serializa a configuração para exportação (JSON legível com quebra de linha final). */
export function serializeConfig(config: OfficeConfig): string {
  return `${JSON.stringify(config, null, 2)}\n`;
}

/** Nome de arquivo de exportação derivado da identidade (slug seguro). */
export function configFilename(config: OfficeConfig): string {
  const slug = config.identity.name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 40);
  return slug ? `${slug}-config.json` : `${CONFIG_FILE_BASE}.json`;
}

/** Lê e valida o texto de um arquivo JSON importado, com mensagens claras. */
export function parseConfigFileText(text: string): ConfigImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      message: 'O arquivo selecionado não contém um JSON válido.',
      issues: ['Verifique se o arquivo foi exportado pelo Escritório Virtual e tente novamente.'],
    };
  }
  const result = validateOfficeConfig(parsed);
  if (!result.ok) {
    return {
      ok: false,
      message: 'O arquivo não contém uma configuração válida do escritório.',
      issues: result.issues,
    };
  }
  return { ok: true, config: result.config };
}

export function withIdentity(
  config: OfficeConfig,
  patch: Partial<OfficeConfig['identity']>,
): OfficeConfig {
  return withConfig(config, { identity: { ...config.identity, ...patch } });
}

export function withTheme(config: OfficeConfig, theme: OfficeThemeId): OfficeConfig {
  return withConfig(config, { appearance: { ...config.appearance, theme } });
}

export function withDecor(
  config: OfficeConfig,
  patch: Partial<OfficeConfig['decor']>,
): OfficeConfig {
  return withConfig(config, { decor: { ...config.decor, ...patch } });
}

export function withRoom(config: OfficeConfig, key: RoomKey, value: string): OfficeConfig {
  return withConfig(config, { rooms: { ...config.rooms, [key]: value } });
}

/** Atualiza (ou remove) o override de um agente de forma imutável. */
export function withAgentOverride(
  config: OfficeConfig,
  agentId: string,
  patch: { alias?: string | null; hue?: number | null },
): OfficeConfig {
  const id = agentId.trim();
  if (!id) return config;
  const existing: AgentOverride = { ...(config.agents[id] ?? {}) };

  if (patch.alias !== undefined) {
    if (patch.alias === null || patch.alias.trim() === '') delete existing.alias;
    else existing.alias = patch.alias;
  }
  if (patch.hue !== undefined) {
    if (patch.hue === null || !Number.isFinite(patch.hue)) delete existing.hue;
    else existing.hue = Math.min(359, Math.max(0, Math.round(patch.hue)));
  }

  const agents = { ...config.agents };
  if (existing.alias === undefined && existing.hue === undefined) delete agents[id];
  else agents[id] = existing;
  return withConfig(config, { agents });
}

export function withoutAgentOverride(config: OfficeConfig, agentId: string): OfficeConfig {
  const id = agentId.trim();
  if (!id || !(id in config.agents)) return config;
  const agents = { ...config.agents };
  delete agents[id];
  return withConfig(config, { agents });
}

/** Nome e matiz efetivos de um agente considerando o override (via getAgentOverride). */
export function resolveAgentDisplay(
  config: OfficeConfig,
  agent: Pick<AgentSnapshot, 'id' | 'name' | 'hue'>,
): { name: string; hue: number; customized: boolean } {
  const override = getAgentOverride(config, agent.id);
  const alias = override?.alias?.trim();
  return {
    name: alias ? alias : agent.name,
    hue: typeof override?.hue === 'number' ? override.hue : agent.hue,
    customized: Boolean(alias || typeof override?.hue === 'number'),
  };
}

function configErrorMessage(data: unknown, status: number): string {
  const base =
    isRecord(data) && typeof data.error === 'string' && data.error.trim()
      ? data.error.trim()
      : `Não foi possível salvar a configuração (HTTP ${status}).`;
  const issues =
    isRecord(data) && Array.isArray(data.issues)
      ? data.issues.filter((issue): issue is string => typeof issue === 'string')
      : [];
  return issues.length > 0 ? `${base} ${issues.join(' ')}` : base;
}

export interface OfficeStore {
  /** Buscando a lista de fontes em /api/sources. */
  booting: boolean;
  connection: ConnectionStatus;
  source: SourceInfo | null;
  /** Fonte escolhida pelo usuário (pode diferir de `source` até o primeiro snapshot). */
  sourceId: SourceId | null;
  sources: SourceInfo[];
  defaultSource: SourceId;
  /** Ordenados por nome (pt-BR). */
  agents: AgentSnapshot[];
  /** Mais recentes primeiro, sem duplicatas, no máximo MAX_EVENTS. */
  events: OfficeEvent[];
  selectedAgentId: string | null;
  followSelected: boolean;
  connectionError: string | null;
  fatalError: boolean;
  hasSnapshot: boolean;
  /** Notificações do navegador (opt-in persistido em localStorage). */
  notificationsEnabled: boolean;
  notificationsError: string | null;

  /** Configuração aplicada no HUD (inclui edições locais ainda não salvas). */
  config: OfficeConfig;
  configLoaded: boolean;
  configDirty: boolean;
  saveStatus: ConfigSaveStatus;
  configError: string | null;

  init: () => Promise<void>;
  loadConfig: () => Promise<void>;
  saveConfig: () => Promise<void>;
  restoreDefaultConfig: () => Promise<void>;
  importConfigText: (text: string) => ConfigImportResult;
  updateIdentity: (patch: Partial<OfficeConfig['identity']>) => void;
  updateTheme: (theme: OfficeThemeId) => void;
  updateDecor: (patch: Partial<OfficeConfig['decor']>) => void;
  updateRoom: (key: RoomKey, value: string) => void;
  setAgentOverride: (
    agentId: string,
    patch: { alias?: string | null; hue?: number | null },
  ) => void;
  clearAgentOverride: (agentId: string) => void;
  setSource: (id: SourceId) => void;
  retry: () => void;
  selectAgent: (id: string | null) => void;
  /** Seleciona o agente e liga o follow (usado pela atenção, busca e timeline). */
  focusAgent: (id: string) => void;
  toggleFollow: () => void;
  toggleNotifications: () => Promise<void>;
  dismissError: () => void;
}

let stream: EventSource | null = null;
let generation = 0;
let initStarted = false;
/** Último estado conhecido de cada agente; nulo até o primeiro snapshot (sem notificar na carga). */
let notificationBaseline: AgentNotificationSnapshot | null = null;

function readNotificationsPreference(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(NOTIFICATIONS_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function persistNotificationsPreference(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(NOTIFICATIONS_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // armazenamento local indisponível
  }
}

function dispatchNotifications(notifications: AgentNotification[]): void {
  if (notifications.length === 0) return;
  const state = useOfficeStore.getState();
  if (!state.notificationsEnabled) return;
  if (typeof window === 'undefined' || typeof window.Notification === 'undefined') return;
  if (window.Notification.permission !== 'granted') return;
  for (const item of notifications) {
    try {
      // Título e corpo são genéricos: nunca incluem tarefa, thread ou conteúdo de mensagem.
      new window.Notification(item.title, {
        body: item.body,
        tag: `escritorio-virtual:${item.agentId}:${item.kind}`,
      });
    } catch {
      // alguns navegadores bloqueiam o construtor (ex.: exigem service worker)
    }
  }
}

function closeStream(): void {
  generation += 1;
  if (!stream) return;
  stream.onopen = null;
  stream.onmessage = null;
  stream.onerror = null;
  stream.close();
  stream = null;
}

function applyMessage(message: ServerMessage, myGeneration: number): void {
  if (myGeneration !== generation) return;
  const set = useOfficeStore.setState;
  switch (message.kind) {
    case 'snapshot': {
      const { payload } = message;
      const previous = notificationBaseline;
      notificationBaseline = notificationSnapshot(payload.agents);
      if (previous) {
        const config = useOfficeStore.getState().config;
        dispatchNotifications(
          detectAgentNotifications(previous, payload.agents, (agent) =>
            resolveAgentDisplay(config, agent).name,
          ),
        );
      }
      set((state) => ({
        agents: sortAgents(payload.agents),
        events: normalizeEvents(payload.events),
        source: payload.source,
        sourceId: payload.source.id,
        sources: upsertSource(state.sources, payload.source),
        connection: 'open',
        connectionError: null,
        fatalError: false,
        hasSnapshot: true,
        selectedAgentId:
          state.selectedAgentId && payload.agents.some((agent) => agent.id === state.selectedAgentId)
            ? state.selectedAgentId
            : null,
      }));
      break;
    }
    case 'agent': {
      const incoming = message.agent;
      if (notificationBaseline) {
        const before = notificationBaseline[incoming.id];
        notificationBaseline = {
          ...notificationBaseline,
          [incoming.id]: {
            phase: incoming.phase,
            unreadCount:
              Number.isFinite(incoming.unreadCount) && incoming.unreadCount > 0
                ? incoming.unreadCount
                : 0,
          },
        };
        if (before) {
          const config = useOfficeStore.getState().config;
          dispatchNotifications(
            detectAgentNotifications({ [incoming.id]: before }, [incoming], (agent) =>
              resolveAgentDisplay(config, agent).name,
            ),
          );
        }
      }
      set((state) => {
        const index = state.agents.findIndex((agent) => agent.id === incoming.id);
        if (index < 0) return { agents: sortAgents([...state.agents, incoming]) };
        const next = state.agents.slice();
        next[index] = incoming;
        return { agents: sortAgents(next) };
      });
      break;
    }
    case 'remove': {
      if (notificationBaseline) {
        const nextBaseline = { ...notificationBaseline };
        delete nextBaseline[message.agentId];
        notificationBaseline = nextBaseline;
      }
      set((state) => ({
        agents: state.agents.filter((agent) => agent.id !== message.agentId),
        selectedAgentId: state.selectedAgentId === message.agentId ? null : state.selectedAgentId,
      }));
      break;
    }
    case 'event': {
      const incoming = message.event;
      set((state) => {
        if (state.events.some((event) => event.id === incoming.id)) return {};
        return { events: [incoming, ...state.events].slice(0, MAX_EVENTS) };
      });
      break;
    }
    case 'error': {
      set({
        connectionError: message.message.trim() || 'O servidor relatou um erro inesperado.',
        fatalError: message.fatal === true,
      });
      break;
    }
  }
}

function openStream(id: SourceId, info: SourceInfo | null, clearData: boolean): void {
  closeStream();
  const myGeneration = generation;
  const set = useOfficeStore.setState;
  if (clearData) notificationBaseline = null;

  set((state) => ({
    sourceId: id,
    source: info ?? state.sources.find((source) => source.id === id) ?? state.source,
    connection: 'connecting',
    connectionError: null,
    fatalError: false,
    ...(clearData ? { agents: [], events: [], selectedAgentId: null, hasSnapshot: false } : {}),
  }));

  let events: EventSource;
  try {
    events = new EventSource(`/api/stream?source=${encodeURIComponent(id)}`);
  } catch {
    set({ connection: 'error', connectionError: RECONNECT_MESSAGE });
    return;
  }
  stream = events;

  events.onopen = () => {
    if (myGeneration !== generation) return;
    set({ connection: 'open', connectionError: null });
  };

  events.onmessage = (event: MessageEvent<string>) => {
    if (myGeneration !== generation) return;
    const message = parseServerMessage(event.data);
    if (!message) return;
    applyMessage(message, myGeneration);
  };

  events.onerror = () => {
    if (myGeneration !== generation) return;
    // O EventSource reconecta sozinho; mantemos o stream aberto.
    set({ connection: 'error', connectionError: RECONNECT_MESSAGE });
  };
}

export const useOfficeStore = create<OfficeStore>()((set, get) => ({
  booting: true,
  connection: 'loading',
  source: null,
  sourceId: null,
  sources: [],
  defaultSource: 'openbot',
  agents: [],
  events: [],
  selectedAgentId: null,
  followSelected: false,
  connectionError: null,
  fatalError: false,
  hasSnapshot: false,
  notificationsEnabled: readNotificationsPreference(),
  notificationsError: null,

  config: createDefaultOfficeConfig(),
  configLoaded: false,
  configDirty: false,
  saveStatus: 'idle',
  configError: null,

  loadConfig: async () => {
    try {
      const response = await fetch('/api/config', {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data: unknown = await response.json();
      const config = extractConfigFromResponse(data);
      if (!config) throw new Error('Resposta inesperada de /api/config');
      if (get().configDirty) set({ configLoaded: true });
      else set({ config, configLoaded: true });
    } catch {
      // Fallback silencioso para os padrões; edições locais já feitas são preservadas.
      if (get().configDirty) set({ configLoaded: true });
      else set({ config: createDefaultOfficeConfig(), configLoaded: true });
    }
  },

  saveConfig: async () => {
    const submitted = get().config;
    const local = validateOfficeConfig(submitted);
    if (!local.ok) {
      set({
        saveStatus: 'error',
        configError: `Corrija a configuração antes de salvar: ${local.issues.join(' ')}`,
      });
      return;
    }
    set({ saveStatus: 'saving', configError: null });
    try {
      const response = await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(local.config),
      });
      let data: unknown = null;
      try {
        data = await response.json();
      } catch {
        // resposta sem JSON; tratada abaixo
      }
      if (!response.ok) throw new Error(configErrorMessage(data, response.status));
      const normalized = extractConfigFromResponse(data) ?? local.config;
      if (get().config === submitted) {
        set({
          config: normalized,
          configDirty: false,
          saveStatus: 'saved',
          configError: null,
        });
      } else {
        // O usuário editou durante o salvamento: mantém as edições locais como rascunho.
        set({ saveStatus: 'idle', configError: null });
      }
    } catch (error) {
      set({
        saveStatus: 'error',
        configError:
          error instanceof Error && error.message
            ? error.message
            : 'Não foi possível salvar a configuração. Tente novamente.',
      });
    }
  },

  restoreDefaultConfig: async () => {
    set({
      config: createDefaultOfficeConfig(),
      configDirty: true,
      saveStatus: 'idle',
      configError: null,
    });
    await get().saveConfig();
  },

  importConfigText: (text) => {
    const result = parseConfigFileText(text);
    if (!result.ok) return result;
    set({
      config: result.config,
      configDirty: true,
      saveStatus: 'idle',
      configError: null,
    });
    return result;
  },

  updateIdentity: (patch) => {
    set((state) => ({
      config: withIdentity(state.config, patch),
      configDirty: true,
      saveStatus: 'idle',
      configError: null,
    }));
  },

  updateTheme: (theme) => {
    set((state) => ({
      config: withTheme(state.config, theme),
      configDirty: true,
      saveStatus: 'idle',
      configError: null,
    }));
  },

  updateDecor: (patch) => {
    set((state) => ({
      config: withDecor(state.config, patch),
      configDirty: true,
      saveStatus: 'idle',
      configError: null,
    }));
  },

  updateRoom: (key, value) => {
    set((state) => ({
      config: withRoom(state.config, key, value),
      configDirty: true,
      saveStatus: 'idle',
      configError: null,
    }));
  },

  setAgentOverride: (agentId, patch) => {
    set((state) => ({
      config: withAgentOverride(state.config, agentId, patch),
      configDirty: true,
      saveStatus: 'idle',
      configError: null,
    }));
  },

  clearAgentOverride: (agentId) => {
    set((state) => ({
      config: withoutAgentOverride(state.config, agentId),
      configDirty: true,
      saveStatus: 'idle',
      configError: null,
    }));
  },

  init: async () => {
    if (initStarted) return;
    initStarted = true;
    set({ booting: true, connection: 'loading', connectionError: null, fatalError: false });
    try {
      const response = await fetch('/api/sources', {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data: unknown = await response.json();
      if (!isSourcesResponse(data)) throw new Error('Resposta inesperada de /api/sources');
      const initial = readInitialSource(data.defaultSource);
      set({
        booting: false,
        sources: data.sources,
        defaultSource: data.defaultSource,
      });
      const info = data.sources.find((source) => source.id === initial) ?? null;
      openStream(initial, info, true);
    } catch {
      initStarted = false;
      set({
        booting: false,
        connection: 'error',
        connectionError: BOOT_ERROR_MESSAGE,
        fatalError: true,
      });
    }
  },

  setSource: (id) => {
    const state = get();
    if (
      state.sourceId === id &&
      state.connection !== 'error' &&
      !state.fatalError &&
      (state.source?.available ?? true)
    ) {
      return;
    }
    persistSource(id);
    syncSourceParam(id);
    const info = state.sources.find((source) => source.id === id) ?? null;
    if (!info) {
      initStarted = false;
      void get().init();
      return;
    }
    openStream(id, info, true);
  },

  retry: () => {
    const state = get();
    const targetId = state.sourceId ?? state.source?.id ?? state.defaultSource;
    const info = state.sources.find((source) => source.id === targetId) ?? null;
    if (!info) {
      initStarted = false;
      void get().init();
      return;
    }
    openStream(targetId, info, false);
  },

  selectAgent: (id) => {
    if (id !== null && !get().agents.some((agent) => agent.id === id)) return;
    set({ selectedAgentId: id });
  },

  focusAgent: (id) => {
    if (!get().agents.some((agent) => agent.id === id)) return;
    set({ selectedAgentId: id, followSelected: true });
  },

  toggleFollow: () => {
    set((state) => ({ followSelected: !state.followSelected }));
  },

  toggleNotifications: async () => {
    if (get().notificationsEnabled) {
      persistNotificationsPreference(false);
      set({ notificationsEnabled: false, notificationsError: null });
      return;
    }
    if (typeof window === 'undefined' || typeof window.Notification === 'undefined') {
      persistNotificationsPreference(false);
      set({
        notificationsEnabled: false,
        notificationsError: 'Notificações não são suportadas neste navegador.',
      });
      return;
    }
    try {
      let permission = window.Notification.permission;
      if (permission === 'default') {
        permission = await window.Notification.requestPermission();
      }
      if (permission === 'granted') {
        persistNotificationsPreference(true);
        set({ notificationsEnabled: true, notificationsError: null });
      } else {
        persistNotificationsPreference(false);
        set({
          notificationsEnabled: false,
          notificationsError:
            permission === 'denied'
              ? 'Permissão de notificações negada pelo navegador.'
              : 'Permissão de notificações não concedida.',
        });
      }
    } catch {
      persistNotificationsPreference(false);
      set({
        notificationsEnabled: false,
        notificationsError: 'Não foi possível ativar as notificações.',
      });
    }
  },

  dismissError: () => {
    set({ connectionError: null, fatalError: false });
  },
}));

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    closeStream();
    initStarted = false;
  });
}
