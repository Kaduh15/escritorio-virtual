import { DatabaseSync } from 'node:sqlite';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ActivityKind, AgentActivity, AgentSnapshot, OfficePhase } from '../shared/types';
import { cleanText } from '../domain/behavior';
import { measureWorkspaceFootprint } from './workspace';

/**
 * Leitor do banco local do OpenBot (SQLite).
 *
 * O schema do OpenBot não é uma API pública: ele muda com o passar das versões.
 * Por isso cada tabela/coluna opcional é detectada antes do uso e qualquer
 * ausência degrada com elegância, em vez de derrubar a leitura inteira.
 * O banco é aberto SEMPRE em modo somente-leitura.
 */

export const STATUS_WINDOW_MS = 90_000;
export const RESTART_WINDOW_MS = 5 * 60_000;
export const READY_WINDOW_MS = 10 * 60_000;
export const SESSION_STALE_MS = 30 * 60_000;

export type OpenBotPhase = 'working' | 'ready' | 'blocked' | 'restarting' | 'idle' | 'stopped';
export type OpenBotActivityKind = 'waiting' | 'limited' | 'unread' | 'responded' | 'routine' | 'working';

const ACTIVITY_WEIGHT: Record<OpenBotActivityKind, number> = {
  waiting: 100,
  limited: 90,
  unread: 80,
  responded: 60,
  routine: 40,
  working: 20,
};

const ACTIVITY_LABEL: Record<OpenBotActivityKind, string> = {
  waiting: 'Aguardando sua resposta',
  limited: 'Limite de uso atingido',
  unread: 'Mensagens não lidas',
  responded: 'Respondeu recentemente',
  routine: 'Rotina em andamento',
  working: 'Trabalhando',
};

export function defaultOpenBotDbPath(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  const configured = env.OPENBOT_DB_PATH?.trim();
  if (configured) return configured;
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'OpenBot', 'openbot.db');
  if (platform === 'win32') {
    return join(env.APPDATA?.trim() || join(home, 'AppData', 'Roaming'), 'OpenBot', 'openbot.db');
  }
  return join(env.XDG_CONFIG_HOME?.trim() || join(home, '.config'), 'OpenBot', 'openbot.db');
}

/** Abre o banco em modo somente-leitura. Lança se o arquivo não existir ou não for um SQLite válido. */
export function openOpenBotDb(dbPath: string): DatabaseSync {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    // Espera curta se o OpenBot estiver escrevendo no exato momento da leitura.
    try {
      db.exec('PRAGMA busy_timeout = 1500');
    } catch {
      // pragma é opcional
    }
    // O SQLite só valida o cabeçalho do arquivo na primeira leitura.
    db.prepare('SELECT COUNT(1) AS n FROM sqlite_master').get();
  } catch {
    try {
      db.close();
    } catch {
      // ignora
    }
    throw new Error('o arquivo não parece ser um banco SQLite válido');
  }
  return db;
}

type Statement = ReturnType<DatabaseSync['prepare']>;
type Row = Record<string, unknown>;

function columnsOf(db: DatabaseSync, table: string): Set<string> | null {
  try {
    const rows = db.prepare(`PRAGMA table_info("${table.replace(/"/g, '""')}")`).all() as Row[];
    if (!rows.length) return null;
    return new Set(rows.map((row) => String(row.name)));
  } catch {
    return null;
  }
}

function hasAll(columns: Set<string> | null, required: string[]): columns is Set<string> {
  return columns !== null && required.every((name) => columns.has(name));
}

function tryPrepare(db: DatabaseSync, sql: string): Statement | null {
  try {
    return db.prepare(sql);
  } catch {
    return null;
  }
}

function parseTime(value: unknown): number | null {
  if (typeof value !== 'string' || !value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function num(row: Row | undefined, key: string): number {
  const value = row?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function str(value: unknown, maxLength = 120): string | null {
  return typeof value === 'string' ? cleanText(value, maxLength) : null;
}

export interface PhaseEvidence {
  wait: boolean;
  restart: boolean;
  activeTurn: boolean;
  recentlyActive: boolean;
  sessionActive: boolean;
  sessionFresh: boolean;
  warmActive: boolean;
  hasSession: boolean;
}

/** Mesma ordem de prioridade do OpenBot; a primeira condição verdadeira vence. */
export function derivePhase(input: PhaseEvidence): OpenBotPhase {
  if (input.wait) return 'blocked';
  if (input.restart) return 'restarting';
  if (input.activeTurn || input.recentlyActive) return 'working';
  if (input.sessionActive && (input.sessionFresh || input.warmActive)) return 'ready';
  if (input.hasSession) return 'idle';
  return 'stopped';
}

export interface ReadOptions {
  now?: number;
  /** Injetável em testes; por padrão mede o workspace em ~/OpenBot/Agents. */
  measureWorkspace?: (path: string | null | undefined) => number | null;
}

interface RosterRow {
  agent_id: string;
  thread_id: string | null;
  agent_json: string;
}

interface OptionalStatements {
  usage: Statement | null;
  session: Statement | null;
  wait: Statement | null;
  restart: Statement | null;
  recentActivity: Statement | null;
  activeTurn: Statement | null;
  delivery: Statement | null;
  read: Statement | null;
  cursorOrdinal: Statement | null;
  threadMessages: Statement | null;
  task: Statement | null;
}

function prepareOptional(db: DatabaseSync): OptionalStatements {
  const table = (name: string) => columnsOf(db, name);

  const waits = table('agent_waits');
  const usage = table('agent_usage_activity');
  const sessions = table('projection_provider_sessions');
  const threads = table('projection_threads');
  const activities = table('projection_thread_activities');
  const deliveries = table('projection_deliveries');
  const reads = table('projection_thread_reads');
  const messages = table('projection_thread_messages');
  const agentThreads = table('projection_agent_threads');

  const sessionsOrder = hasAll(sessions, ['last_event_sequence']) ? 's.last_event_sequence DESC' : 's.updated_at DESC';

  return {
    usage:
      hasAll(usage, ['agent_id', 'occurred_at'])
        ? tryPrepare(
            db,
            `SELECT MAX(occurred_at) AS at FROM agent_usage_activity WHERE agent_id = ?`,
          )
        : null,
    session:
      hasAll(sessions, ['thread_id', 'state', 'updated_at']) && hasAll(threads, ['thread_id', 'agent_id'])
        ? tryPrepare(
            db,
            `SELECT s.state AS state, s.updated_at AS updated_at
               FROM projection_provider_sessions s
               JOIN projection_threads t ON t.thread_id = s.thread_id
              WHERE t.agent_id = ?
              ORDER BY ${sessionsOrder}
              LIMIT 1`,
          )
        : null,
    wait:
      hasAll(waits, ['agent_id', 'woken_at'])
        ? tryPrepare(db, `SELECT COUNT(1) AS n FROM agent_waits WHERE agent_id = ? AND woken_at IS NULL`)
        : null,
    restart:
      hasAll(activities, ['thread_id', 'activity_type', 'created_at']) && hasAll(threads, ['thread_id', 'agent_id'])
        ? tryPrepare(
            db,
            `SELECT MAX(a.created_at) AS at
               FROM projection_thread_activities a
               JOIN projection_threads t ON t.thread_id = a.thread_id
              WHERE t.agent_id = ? AND a.activity_type LIKE '%restart%'`,
          )
        : null,
    recentActivity:
      hasAll(activities, ['thread_id', 'activity_type', 'created_at']) && hasAll(threads, ['thread_id', 'agent_id'])
        ? tryPrepare(
            db,
            `SELECT MAX(a.created_at) AS at
               FROM projection_thread_activities a
               JOIN projection_threads t ON t.thread_id = a.thread_id
              WHERE t.agent_id = ? AND a.activity_type IN ('turn.completed', 'delivery.completed')`,
          )
        : null,
    activeTurn:
      hasAll(threads, ['agent_id', 'active_turn_id'])
        ? tryPrepare(db, `SELECT COUNT(1) AS n FROM projection_threads WHERE agent_id = ? AND active_turn_id IS NOT NULL`)
        : null,
    delivery:
      hasAll(deliveries, ['recipient_agent_id', 'status', 'created_at'])
        ? tryPrepare(
            db,
            `SELECT MAX(created_at) AS at FROM projection_deliveries
              WHERE recipient_agent_id = ? AND status = 'completed'`,
          )
        : null,
    read:
      hasAll(reads, ['thread_id', 'member_id', 'through_message_id'])
        ? tryPrepare(
            db,
            `SELECT through_message_id FROM projection_thread_reads WHERE thread_id = ? AND member_id = ?`,
          )
        : null,
    cursorOrdinal:
      hasAll(messages, ['thread_id', 'message_id', 'ordinal'])
        ? tryPrepare(
            db,
            `SELECT ordinal FROM projection_thread_messages WHERE thread_id = ? AND message_id = ?`,
          )
        : null,
    threadMessages:
      hasAll(messages, ['thread_id', 'ordinal'])
        ? tryPrepare(db, `SELECT ordinal FROM projection_thread_messages WHERE thread_id = ?`)
        : null,
    task:
      hasAll(agentThreads, ['agent_id', 'title', 'updated_at'])
        ? tryPrepare(
            db,
            `SELECT title FROM projection_agent_threads
              WHERE agent_id = ?${hasAll(agentThreads, ['archived_at']) ? ' AND archived_at IS NULL' : ''}
              ORDER BY updated_at DESC LIMIT 1`,
          )
        : null,
  };
}

function readRoster(db: DatabaseSync): RosterRow[] {
  const rosterCols = columnsOf(db, 'projection_agents');
  if (!hasAll(rosterCols, ['agent_id', 'agent_json'])) return [];
  const threadExpr = rosterCols.has('thread_id') ? 'thread_id' : 'NULL AS thread_id';
  const orderExpr = rosterCols.has('sort_order') ? 'ORDER BY sort_order ASC' : '';
  try {
    return db
      .prepare(`SELECT agent_id, ${threadExpr}, agent_json FROM projection_agents ${orderExpr}`)
      .all() as unknown as RosterRow[];
  } catch {
    return [];
  }
}

function hashHue(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  return hash % 360;
}

function sanitizeSeed(raw: unknown, fallback: string): string {
  return typeof raw === 'string' && /^[a-z0-9:_-]{1,128}$/i.test(raw) ? raw : fallback;
}

/**
 * Lê o elenco do OpenBot e devolve os agentes já normalizados no contrato do
 * escritório. Linhas corrompidas são ignoradas individualmente.
 */
export function readOpenBotAgents(
  db: DatabaseSync,
  options: ReadOptions = {},
): AgentSnapshot[] {
  const now = options.now ?? Date.now();
  const measure = options.measureWorkspace ?? ((path) => measureWorkspaceFootprint(path));
  const rows = readRoster(db);
  if (rows.length === 0) return [];

  const stmt = prepareOptional(db);
  const profiles: AgentSnapshot[] = [];

  for (const row of rows) {
    let json: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(row.agent_json);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      json = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    const agentId = str(row.agent_id, 160);
    if (!agentId) continue;
    const name = str(json.name, 80) ?? 'Agente';
    const threadId = typeof row.thread_id === 'string' && row.thread_id ? row.thread_id : null;

    // ---- evidências -------------------------------------------------------
    let usageAt: number | null = null;
    let session: Row | undefined;
    let waitCount = 0;
    let restartAt: number | null = null;
    let recentTurnAt: number | null = null;
    let deliveryAt: number | null = null;
    let activeTurns = 0;
    let unreadCount = 0;
    let taskTitle: string | null = null;

    try {
      if (stmt.usage) usageAt = parseTime((stmt.usage.get(agentId) as Row | undefined)?.at);
      if (stmt.session) session = stmt.session.get(agentId) as Row | undefined;
      if (stmt.wait) waitCount = num(stmt.wait.get(agentId) as Row | undefined, 'n');
      if (stmt.restart) restartAt = parseTime((stmt.restart.get(agentId) as Row | undefined)?.at);
      if (stmt.recentActivity) recentTurnAt = parseTime((stmt.recentActivity.get(agentId) as Row | undefined)?.at);
      if (stmt.delivery) deliveryAt = parseTime((stmt.delivery.get(agentId) as Row | undefined)?.at);
      if (stmt.activeTurn) activeTurns = num(stmt.activeTurn.get(agentId) as Row | undefined, 'n');

      if (threadId && stmt.read && stmt.cursorOrdinal && stmt.threadMessages) {
        const cursor = stmt.read.get(threadId, agentId) as Row | undefined;
        const through = typeof cursor?.through_message_id === 'string' ? cursor.through_message_id : null;
        if (through) {
          const ordinalRow = stmt.cursorOrdinal.get(threadId, through) as Row | undefined;
          const cursorOrdinal = typeof ordinalRow?.ordinal === 'number' ? ordinalRow.ordinal : null;
          if (cursorOrdinal !== null) {
            const all = stmt.threadMessages.all(threadId) as Row[];
            unreadCount = all.filter((m) => typeof m.ordinal === 'number' && m.ordinal > cursorOrdinal).length;
          }
        }
      }

      if (stmt.task) {
        const taskRow = stmt.task.get(agentId) as Row | undefined;
        taskTitle = str(taskRow?.title, 140);
      }
    } catch {
      // Uma consulta opcional que falhou não invalida o agente inteiro.
    }

    const isRecent = (at: number | null, windowMs: number) => at !== null && now - at >= 0 && now - at < windowMs;
    const sessionUpdatedAt = parseTime(session?.updated_at);
    const restart = restartAt !== null && now - restartAt >= 0 && now - restartAt < RESTART_WINDOW_MS;
    const recentlyActive =
      isRecent(usageAt, STATUS_WINDOW_MS) ||
      isRecent(recentTurnAt, STATUS_WINDOW_MS) ||
      isRecent(deliveryAt, STATUS_WINDOW_MS);
    const recentlyResponded = isRecent(usageAt, STATUS_WINDOW_MS);
    const sessionActive = session?.state === 'active';
    const sessionFresh = sessionActive && sessionUpdatedAt !== null && now - sessionUpdatedAt <= READY_WINDOW_MS;
    const warmActive =
      isRecent(usageAt, SESSION_STALE_MS) ||
      isRecent(recentTurnAt, SESSION_STALE_MS) ||
      isRecent(deliveryAt, SESSION_STALE_MS);

    const rawPhase = derivePhase({
      wait: waitCount > 0,
      restart,
      activeTurn: activeTurns > 0,
      recentlyActive,
      sessionActive,
      sessionFresh,
      warmActive,
      hasSession: Boolean(session),
    });
    const phase: OfficePhase = rawPhase;

    // ---- atividade (maior peso vence) --------------------------------------
    const candidates: Array<{ kind: OpenBotActivityKind; priority: number }> = [];
    if (waitCount > 0) candidates.push({ kind: 'waiting', priority: ACTIVITY_WEIGHT.waiting });
    if (unreadCount > 0) candidates.push({ kind: 'unread', priority: ACTIVITY_WEIGHT.unread });
    if (recentlyResponded) candidates.push({ kind: 'responded', priority: ACTIVITY_WEIGHT.responded });
    if (activeTurns > 0) candidates.push({ kind: 'working', priority: ACTIVITY_WEIGHT.working });
    candidates.sort((a, b) => b.priority - a.priority || a.kind.localeCompare(b.kind));

    let activity: AgentActivity | null = null;
    const best = candidates[0];
    if (best) {
      const kind: ActivityKind =
        best.kind === 'waiting'
          ? 'waiting'
          : best.kind === 'unread'
            ? 'unread'
            : best.kind === 'responded'
              ? 'responded'
              : 'working';
      activity = {
        kind,
        label:
          best.kind === 'unread'
            ? `${unreadCount} ${unreadCount === 1 ? 'mensagem não lida' : 'mensagens não lidas'}`
            : ACTIVITY_LABEL[best.kind],
        detail: taskTitle,
      };
    }

    const hueRaw = json.avatarHue;
    const hue =
      typeof hueRaw === 'number' && Number.isFinite(hueRaw)
        ? ((Math.round(hueRaw) % 360) + 360) % 360
        : typeof hueRaw === 'string' && /^\d+$/.test(hueRaw)
          ? Number(hueRaw) % 360
          : hashHue(agentId);

    let workspaceBytes: number | null = null;
    try {
      workspaceBytes = measure(typeof json.workspacePath === 'string' ? json.workspacePath : null);
    } catch {
      workspaceBytes = null;
    }

    // O fallback também precisa respeitar o formato seguro de semente.
    const seedFallbackId = agentId.replace(/[^a-z0-9_-]/gi, '').slice(0, 80) || 'agent';

    profiles.push({
      id: `agent-${agentId}`,
      name,
      role: str(json.title, 80) ?? '',
      avatarSeed: sanitizeSeed(json.avatarSeed, `${seedFallbackId}:seed`),
      hue,
      phase,
      activity,
      unreadCount,
      workspaceBytes,
      currentTask: taskTitle,
      provider: str(json.provider, 40),
      model: str(json.model, 80),
      updatedAt: new Date(now).toISOString(),
    });
  }

  return profiles;
}
