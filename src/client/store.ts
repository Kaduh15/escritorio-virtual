import { create } from 'zustand';
import type {
  AgentSnapshot,
  OfficeEvent,
  ServerMessage,
  SnapshotPayload,
  SourceId,
  SourceInfo,
} from '../shared/types';

/** Máximo de eventos mantidos na memória do cliente. */
export const MAX_EVENTS = 40;
export const SOURCE_STORAGE_KEY = 'escritorio-virtual:source';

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

  init: () => Promise<void>;
  setSource: (id: SourceId) => void;
  retry: () => void;
  selectAgent: (id: string | null) => void;
  toggleFollow: () => void;
  dismissError: () => void;
}

let stream: EventSource | null = null;
let generation = 0;
let initStarted = false;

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

  toggleFollow: () => {
    set((state) => ({ followSelected: !state.followSelected }));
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
