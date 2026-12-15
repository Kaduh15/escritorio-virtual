import { statSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { AgentSnapshot, EventTone, OfficeEventType, OfficePhase, SourceId, SourceInfo } from '../shared/types';
import { BaseSource, agentSignature, type EventInput } from './source';
import { defaultOpenBotDbPath, openOpenBotDb, readOpenBotAgents } from './openbotReader';

export interface OpenBotSourceOptions {
  dbPath?: string;
  pollMs?: number;
  measureWorkspace?: (path: string | null | undefined) => number | null;
}

const PHASE_EVENT: Record<OfficePhase, { type: OfficeEventType; tone: EventTone; verb: (task: string | null) => string }> = {
  working: { type: 'phase', tone: 'info', verb: (task) => (task ? `está trabalhando em “${task}”` : 'está trabalhando') },
  ready: { type: 'phase', tone: 'good', verb: () => 'está disponível' },
  blocked: {
    type: 'approval',
    tone: 'warn',
    verb: (task) => (task ? `pediu sua aprovação em “${task}”` : 'está aguardando sua resposta'),
  },
  restarting: { type: 'phase', tone: 'warn', verb: () => 'está reiniciando a sessão' },
  idle: { type: 'phase', tone: 'info', verb: () => 'ficou ocioso' },
  stopped: { type: 'left', tone: 'info', verb: () => 'saiu do escritório' },
  meeting: { type: 'meeting', tone: 'info', verb: () => 'entrou em uma reunião' },
};

/**
 * Fonte "ao vivo": lê o banco local do OpenBot em intervalos curtos,
 * normaliza o elenco e transforma diferenças de estado em eventos.
 * Nunca escreve no banco e nunca envia caminhos/credenciais ao navegador.
 */
export class OpenBotSource extends BaseSource {
  readonly id: SourceId = 'openbot';

  private readonly dbPath: string;
  private readonly pollMs: number;
  private readonly measure?: (path: string | null | undefined) => number | null;
  private db: DatabaseSync | null = null;
  private dbIdentity: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private started = false;
  private loadedOnce = false;
  private available = false;
  private detail: string | null = null;
  private lastError: string | null = null;
  private probeCache: { at: number; info: SourceInfo } | null = null;

  constructor(options: OpenBotSourceOptions = {}) {
    super();
    this.dbPath = options.dbPath ?? defaultOpenBotDbPath();
    this.pollMs = options.pollMs ?? 1000;
    this.measure = options.measureWorkspace;
  }

  info(): SourceInfo {
    return {
      id: 'openbot',
      label: 'OpenBot',
      mode: 'live',
      available: this.available,
      detail: this.detail,
    };
  }

  /** Verificação leve para a tela inicial (não inicia o polling). */
  probeInfo(): SourceInfo {
    const now = Date.now();
    if (this.probeCache && now - this.probeCache.at < 4000) return this.probeCache.info;
    if (this.identityOf(this.dbPath) === null) {
      const info: SourceInfo = {
        id: 'openbot',
        label: 'OpenBot',
        mode: 'live',
        available: false,
        detail: 'Banco local do OpenBot não encontrado. Abra o OpenBot ou use a demonstração.',
      };
      this.probeCache = { at: now, info };
      return info;
    }
    let db: DatabaseSync | null = null;
    try {
      db = openOpenBotDb(this.dbPath);
      const agents = readOpenBotAgents(db, { now, measureWorkspace: () => null });
      const info: SourceInfo = {
        id: 'openbot',
        label: 'OpenBot',
        mode: 'live',
        available: true,
        detail:
          agents.length > 0
            ? `${agents.length} ${agents.length === 1 ? 'agente encontrado' : 'agentes encontrados'} no banco local do OpenBot.`
            : 'OpenBot conectado, mas nenhum agente foi criado ainda.',
      };
      this.probeCache = { at: now, info };
      return info;
    } catch (error) {
      const info: SourceInfo = {
        id: 'openbot',
        label: 'OpenBot',
        mode: 'live',
        available: false,
        detail: `Não foi possível ler o banco local do OpenBot: ${errorMessage(error)}`,
      };
      this.probeCache = { at: now, info };
      return info;
    } finally {
      try {
        db?.close();
      } catch {
        // ignora
      }
    }
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.refresh();
    if (this.pollMs > 0) {
      this.timer = setInterval(() => this.refresh(), this.pollMs);
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.started = false;
    this.closeDb();
  }

  /** Identidade do arquivo (dispositivo + inode) para detectar banco substituído. */
  private identityOf(path: string): string | null {
    try {
      const stat = statSync(path);
      if (!stat.isFile()) return null;
      return `${stat.dev}:${stat.ino}`;
    } catch {
      return null;
    }
  }

  private closeDb(): void {
    try {
      this.db?.close();
    } catch {
      // ignora
    }
    this.db = null;
    this.dbIdentity = null;
  }

  /** Esquece os agentes atuais avisando os assinantes (sem inventar eventos). */
  private clearAgents(): void {
    for (const id of [...this.agents.keys()]) this.removeAgent(id);
  }

  private fail(message: string): void {
    this.available = false;
    this.detail = message;
    if (this.lastError !== message) {
      this.lastError = message;
      this.emitError(message);
    }
  }

  /** Lê o banco agora e aplica as diferenças. Público para testes. */
  refresh(): void {
    try {
      const identity = this.identityOf(this.dbPath);
      if (identity === null) {
        this.closeDb();
        this.clearAgents();
        this.fail('Banco local do OpenBot não encontrado. Abra o OpenBot ou use a demonstração.');
        return;
      }
      if (this.db && this.dbIdentity !== identity) {
        // O arquivo foi substituído (novo inode): fecha o handle antigo e reabre.
        this.closeDb();
      }
      if (!this.db) {
        this.db = openOpenBotDb(this.dbPath);
        this.dbIdentity = identity;
      }
      const agents = readOpenBotAgents(this.db, { now: Date.now(), measureWorkspace: this.measure });
      this.available = true;
      this.lastError = null;
      this.detail =
        agents.length > 0
          ? `${agents.length} ${agents.length === 1 ? 'agente' : 'agentes'} no banco local do OpenBot.`
          : 'OpenBot conectado, mas nenhum agente foi criado ainda.';
      this.apply(agents);
    } catch (error) {
      this.closeDb();
      this.clearAgents();
      this.fail(`Não foi possível ler o banco local do OpenBot: ${errorMessage(error)}`);
    }
  }

  private apply(agents: AgentSnapshot[]): void {
    const now = new Date().toISOString();
    const nextIds = new Set(agents.map((agent) => agent.id));

    if (!this.loadedOnce) {
      // Primeira leitura: apenas preenche o elenco, sem enxurrada de eventos.
      for (const agent of agents) {
        this.agents.set(agent.id, { ...agent, updatedAt: now });
      }
      this.loadedOnce = true;
      return;
    }

    for (const agent of agents) {
      const previous = this.agents.get(agent.id) ?? null;
      if (!previous) {
        const stored: AgentSnapshot = { ...agent, updatedAt: now };
        this.storeAgent(stored);
        this.pushEvent({
          type: 'joined',
          agentId: stored.id,
          agentName: stored.name,
          text: 'entrou no escritório',
          tone: 'info',
          at: now,
        });
        continue;
      }

      if (agentSignature(previous) === agentSignature(agent)) {
        // Nada mudou de verdade; mantém o início do estado atual.
        this.agents.set(agent.id, { ...agent, updatedAt: previous.updatedAt });
        continue;
      }

      const stored: AgentSnapshot = { ...agent, updatedAt: now };
      this.storeAgent(stored);
      this.emitTransition(previous, stored, now);
    }

    for (const [id, previous] of [...this.agents.entries()]) {
      if (nextIds.has(id)) continue;
      this.removeAgent(id);
      this.pushEvent({
        type: 'left',
        agentId: id,
        agentName: previous.name,
        text: 'saiu do escritório',
        tone: 'info',
        at: now,
      });
    }
  }

  private emitTransition(previous: AgentSnapshot, next: AgentSnapshot, now: string): void {
    const base = { agentId: next.id, agentName: next.name, at: now };
    const phaseChanged = previous.phase !== next.phase;
    const prevTask = previous.currentTask;
    const nextTask = next.currentTask;

    if (
      phaseChanged &&
      previous.phase === 'working' &&
      next.phase !== 'blocked' &&
      next.phase !== 'stopped' &&
      prevTask
    ) {
      this.pushEvent({
        ...base,
        type: 'completed',
        text: `concluiu “${prevTask}”`,
        tone: 'good',
      });
    }

    if (phaseChanged) {
      const entry = PHASE_EVENT[next.phase];
      this.pushEvent({ ...base, type: entry.type, text: entry.verb(nextTask), tone: entry.tone });
    } else if (next.phase === 'working' && prevTask !== nextTask && nextTask) {
      this.pushEvent({ ...base, type: 'phase', text: `está trabalhando em “${nextTask}”`, tone: 'info' });
    } else if (next.phase === 'blocked' && prevTask !== nextTask && nextTask) {
      this.pushEvent({ ...base, type: 'approval', text: `pediu sua aprovação em “${nextTask}”`, tone: 'warn' });
    }

    if (next.unreadCount > previous.unreadCount) {
      const count = next.unreadCount;
      this.pushEvent({
        ...base,
        type: 'message',
        text: count === 1 ? 'recebeu uma mensagem nova' : `recebeu ${count} mensagens novas`,
        tone: 'info',
      });
    }
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'erro desconhecido';
}

export type { EventInput };
