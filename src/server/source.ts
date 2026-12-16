import type {
  AgentSnapshot,
  OfficeEvent,
  OfficeEventType,
  EventTone,
  SnapshotPayload,
  SourceId,
  SourceInfo,
} from '../shared/types';
import { cleanText } from '../domain/behavior';

export interface SourceListener {
  onAgent(agent: AgentSnapshot): void;
  onRemove(agentId: string): void;
  onEvent(event: OfficeEvent): void;
  onError(message: string, fatal?: boolean): void;
}

export interface OfficeSource {
  readonly id: SourceId;
  info(): SourceInfo;
  snapshot(): SnapshotPayload;
  subscribe(listener: SourceListener): () => void;
  start(): void;
  stop(): void;
}

export interface EventInput {
  type: OfficeEventType;
  agentId: string;
  agentName: string;
  text: string;
  tone?: EventTone;
  targetAgentId?: string;
  at?: string;
}

const MAX_EVENTS = 80;

/** Assinatura usada para detectar mudanças reais de estado de um agente. */
export function agentSignature(agent: AgentSnapshot): string {
  return JSON.stringify([
    agent.name,
    agent.role,
    agent.hue,
    agent.phase,
    agent.activity?.kind ?? null,
    agent.activity?.label ?? null,
    agent.activity?.detail ?? null,
    agent.unreadCount,
    agent.workspaceBytes,
    agent.currentTask,
    agent.provider,
    agent.model,
    agent.workspaceName ?? null,
    agent.threadTitle ?? null,
    agent.lastActivityAt ?? null,
    agent.sessionState ?? null,
  ]);
}

/**
 * Base comum das fontes: guarda o elenco atual, o histórico recente de eventos
 * e distribui atualizações incrementais para os assinantes (conexões SSE).
 */
export abstract class BaseSource implements OfficeSource {
  abstract readonly id: SourceId;

  protected agents = new Map<string, AgentSnapshot>();
  protected events: OfficeEvent[] = [];
  private listeners = new Set<SourceListener>();
  private eventCounter = 0;

  abstract info(): SourceInfo;
  abstract start(): void;
  abstract stop(): void;

  snapshot(): SnapshotPayload {
    return {
      source: this.info(),
      agents: [...this.agents.values()],
      events: [...this.events],
      now: new Date().toISOString(),
    };
  }

  subscribe(listener: SourceListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  protected makeEvent(input: EventInput): OfficeEvent {
    this.eventCounter += 1;
    return {
      id: `${this.id}-${this.eventCounter}`,
      at: input.at ?? new Date().toISOString(),
      type: input.type,
      agentId: input.agentId,
      agentName: input.agentName,
      targetAgentId: input.targetAgentId,
      text: input.text,
      tone: input.tone ?? 'info',
    };
  }

  protected pushEvent(input: EventInput): OfficeEvent {
    const event = this.makeEvent(input);
    this.events.unshift(event);
    if (this.events.length > MAX_EVENTS) this.events.length = MAX_EVENTS;
    for (const listener of this.listeners) listener.onEvent(event);
    return event;
  }

  /**
   * Insere ou atualiza um agente. Se a assinatura não mudou, preserva o
   * `updatedAt` (início do estado atual) e não emite nada.
   */
  protected upsertAgent(next: AgentSnapshot): { changed: boolean; previous: AgentSnapshot | null } {
    const previous = this.agents.get(next.id) ?? null;
    if (previous && agentSignature(previous) === agentSignature(next)) {
      this.agents.set(next.id, { ...next, updatedAt: previous.updatedAt });
      return { changed: false, previous };
    }
    const stored: AgentSnapshot = { ...next, updatedAt: next.updatedAt || new Date().toISOString() };
    this.storeAgent(stored);
    return { changed: true, previous };
  }

  /** Guarda o agente e avisa os assinantes, sem comparar assinaturas. */
  protected storeAgent(agent: AgentSnapshot): void {
    this.agents.set(agent.id, agent);
    for (const listener of this.listeners) listener.onAgent(agent);
  }

  protected removeAgent(agentId: string): AgentSnapshot | null {
    const previous = this.agents.get(agentId) ?? null;
    if (!previous) return null;
    this.agents.delete(agentId);
    for (const listener of this.listeners) listener.onRemove(agentId);
    return previous;
  }

  protected emitError(message: string, fatal = false): void {
    for (const listener of this.listeners) listener.onError(message, fatal);
  }
}

export function safeText(value: unknown, maxLength = 120): string | null {
  return typeof value === 'string' ? cleanText(value, maxLength) : null;
}
