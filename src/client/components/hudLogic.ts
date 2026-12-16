import { cleanText, formatBytes, plural, resolveBehavior } from '../../domain/behavior';
import type {
  AgentSnapshot,
  EventTone,
  OfficeEvent,
  OfficeEventType,
  OfficePhase,
} from '../../shared/types';

/** Ordem alfabética estável em pt-BR usada como desempate nas filas. */
const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

export const STALE_THRESHOLD_MS = 15 * 60 * 1000;

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function parseTimestamp(value: string | null | undefined): number | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

// ---------------------------------------------------------------------------
// Formatação defensiva de campos opcionais (contrato pode omiti-los)
// ---------------------------------------------------------------------------

/** Número explícito de não lidas, inclusive zero ("0 (nenhuma)"). */
export function formatUnreadCount(count: number | null | undefined): string {
  const safe = typeof count === 'number' && Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  return safe === 0 ? '0 (nenhuma)' : String(safe);
}

export function formatUnreadHint(count: number | null | undefined): string {
  const safe = typeof count === 'number' && Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  if (safe === 0) return 'Nenhuma mensagem não lida';
  return plural(safe, 'não lida', 'não lidas');
}

/**
 * Remove qualquer caminho absoluto/relativo de um nome de workspace,
 * mantendo apenas o último segmento (defesa extra contra vazamento de caminho).
 */
export function sanitizeWorkspaceName(value: string | null | undefined): string | null {
  const cleaned = cleanText(value, 160);
  if (!cleaned) return null;
  const parts = cleaned.split(/[\\/]+/).filter(Boolean);
  const last = parts.length > 0 ? parts[parts.length - 1] : cleaned;
  return last && last !== '.' && last !== '..' ? last : null;
}

export function formatWorkspace(
  workspaceName: string | null | undefined,
  workspaceBytes: number | null | undefined,
): string {
  const name = sanitizeWorkspaceName(workspaceName);
  const hasBytes =
    typeof workspaceBytes === 'number' && Number.isFinite(workspaceBytes) && workspaceBytes >= 0;
  const size = hasBytes ? formatBytes(workspaceBytes) : 'Não informado';
  if (!name) return size;
  return `${name} · ${size}`;
}

export function formatThreadTitle(value: string | null | undefined): string {
  return cleanText(value, 180) ?? '—';
}

export function formatSessionState(value: string | null | undefined): string {
  return cleanText(value, 60) ?? '—';
}

export function formatDateTime(value: string | null | undefined): string {
  const parsed = parseTimestamp(value);
  if (parsed === null) return '—';
  try {
    return DATE_TIME_FORMATTER.format(new Date(parsed));
  } catch {
    return '—';
  }
}

export function agentLastActivity(agent: AgentSnapshot): string | null {
  if (parseTimestamp(agent.lastActivityAt) !== null) return agent.lastActivityAt ?? null;
  if (parseTimestamp(agent.updatedAt) !== null) return agent.updatedAt;
  return null;
}

export function agentActivities(
  events: OfficeEvent[],
  agentId: string,
  limit = 5,
): OfficeEvent[] {
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 5;
  return events
    .filter((event) => event.agentId === agentId)
    .sort((a, b) => (parseTimestamp(b.at) ?? 0) - (parseTimestamp(a.at) ?? 0))
    .slice(0, safeLimit);
}

// ---------------------------------------------------------------------------
// Central de atenção
// ---------------------------------------------------------------------------

export type AttentionReason = 'blocked' | 'unread' | 'stale';

export interface AttentionItem {
  agent: AgentSnapshot;
  name: string;
  reason: AttentionReason;
  reasonLabel: string;
  priority: number;
  /** ISO usado para medir há quanto tempo o agente está nessa situação. */
  since: string | null;
  elapsedMs: number | null;
}

export interface AttentionOptions {
  resolveName?: (agent: AgentSnapshot) => string;
  staleMs?: number;
}

export function isStaleAgent(
  agent: AgentSnapshot,
  nowMs: number,
  staleMs = STALE_THRESHOLD_MS,
): boolean {
  if (agent.phase !== 'idle' && agent.phase !== 'ready' && agent.phase !== 'stopped') return false;
  if (agent.unreadCount > 0) return false;
  const since =
    parseTimestamp(agent.lastActivityAt) ?? parseTimestamp(agent.updatedAt);
  if (since === null) return false;
  return nowMs - since >= staleMs;
}

function staleSince(agent: AgentSnapshot): string | null {
  return parseTimestamp(agent.lastActivityAt) !== null
    ? agent.lastActivityAt ?? null
    : parseTimestamp(agent.updatedAt) !== null
      ? agent.updatedAt
      : null;
}

export function buildAttentionQueue(
  agents: AgentSnapshot[],
  nowMs: number,
  options: AttentionOptions = {},
): AttentionItem[] {
  const resolveName = options.resolveName ?? ((agent: AgentSnapshot) => agent.name);
  const staleMs = options.staleMs ?? STALE_THRESHOLD_MS;
  const items: AttentionItem[] = [];

  for (const agent of agents) {
    let reason: AttentionReason | null = null;
    let priority = 3;
    let since: string | null = null;
    let reasonLabel = '';

    if (agent.phase === 'blocked') {
      reason = 'blocked';
      priority = 0;
      since = parseTimestamp(agent.updatedAt) !== null ? agent.updatedAt : staleSince(agent);
      reasonLabel = 'Aguardando resposta';
    } else if (agent.unreadCount > 0) {
      reason = 'unread';
      priority = 1;
      since = agent.lastActivityAt ?? (parseTimestamp(agent.updatedAt) !== null ? agent.updatedAt : null);
      reasonLabel = plural(agent.unreadCount, 'mensagem não lida', 'mensagens não lidas');
    } else if (isStaleAgent(agent, nowMs, staleMs)) {
      reason = 'stale';
      priority = 2;
      since = staleSince(agent);
      reasonLabel = 'Parado há muito tempo';
    }

    if (!reason) continue;
    const sinceMs = parseTimestamp(since);
    items.push({
      agent,
      name: cleanText(resolveName(agent), 80) ?? agent.name,
      reason,
      reasonLabel,
      priority,
      since,
      elapsedMs: sinceMs === null ? null : Math.max(0, nowMs - sinceMs),
    });
  }

  items.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    const aSince = parseTimestamp(a.since) ?? Number.POSITIVE_INFINITY;
    const bSince = parseTimestamp(b.since) ?? Number.POSITIVE_INFINITY;
    if (a.priority === 1) {
      const unreadDiff = b.agent.unreadCount - a.agent.unreadCount;
      if (unreadDiff !== 0) return unreadDiff;
    }
    if (aSince !== bSince) return aSince - bSince;
    return collator.compare(a.name, b.name);
  });

  return items;
}

/** Agentes que exigem ação agora (bloqueados ou com não lidas). */
export function countPendingAgents(agents: AgentSnapshot[]): number {
  return agents.filter((agent) => agent.phase === 'blocked' || agent.unreadCount > 0).length;
}

// ---------------------------------------------------------------------------
// Busca e filtros de agentes
// ---------------------------------------------------------------------------

export type AgentFilterChip = 'all' | 'working' | 'blocked' | 'unread' | 'idle';

export const AGENT_FILTER_CHIPS: { id: AgentFilterChip; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'working', label: 'Trabalhando' },
  { id: 'blocked', label: 'Bloqueados' },
  { id: 'unread', label: 'Não lidas' },
  { id: 'idle', label: 'Ociosos' },
];

export function normalizeForSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function matchesAgentChip(agent: AgentSnapshot, chip: AgentFilterChip): boolean {
  switch (chip) {
    case 'working':
      return agent.phase === 'working';
    case 'blocked':
      return agent.phase === 'blocked';
    case 'unread':
      return agent.unreadCount > 0;
    case 'idle':
      return agent.phase === 'idle';
    case 'all':
    default:
      return true;
  }
}

const PHASE_SEARCH_TERMS: Record<OfficePhase, string> = {
  working: 'trabalhando ativo',
  ready: 'disponível disponivel pronto',
  blocked: 'bloqueado bloqueada aguardando',
  restarting: 'reiniciando',
  idle: 'ocioso parado',
  stopped: 'ausente parado inativo',
  meeting: 'reunião reuniao',
};

export function agentSearchHaystack(agent: AgentSnapshot, alias?: string | null): string {
  const behavior = resolveBehavior(agent);
  return normalizeForSearch(
    [
      agent.name,
      alias ?? '',
      agent.role,
      agent.currentTask ?? '',
      agent.threadTitle ?? '',
      agent.phase,
      PHASE_SEARCH_TERMS[agent.phase] ?? '',
      behavior.label,
      behavior.note,
      agent.sessionState ?? '',
      agent.activity?.label ?? '',
    ].join(' '),
  );
}

export function matchesAgentQuery(
  agent: AgentSnapshot,
  query: string,
  alias?: string | null,
): boolean {
  const tokens = normalizeForSearch(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = agentSearchHaystack(agent, alias);
  return tokens.every((token) => haystack.includes(token));
}

export interface AgentFilterOptions {
  query?: string;
  chip?: AgentFilterChip;
  aliasFor?: (agentId: string) => string | null | undefined;
}

export function filterAgents(
  agents: AgentSnapshot[],
  options: AgentFilterOptions = {},
): AgentSnapshot[] {
  const { query = '', chip = 'all', aliasFor } = options;
  return agents.filter((agent) => {
    if (!matchesAgentChip(agent, chip)) return false;
    return matchesAgentQuery(agent, query, aliasFor?.(agent.id));
  });
}

// ---------------------------------------------------------------------------
// Timeline filtrável
// ---------------------------------------------------------------------------

export type TimelineScope = 'all' | 'selected';

export interface TimelineFilter {
  scope?: TimelineScope;
  selectedAgentId?: string | null;
  type?: OfficeEventType | 'all';
  tone?: EventTone | 'all';
}

export function filterTimelineEvents(
  events: OfficeEvent[],
  filter: TimelineFilter = {},
): OfficeEvent[] {
  const { scope = 'all', selectedAgentId = null, type = 'all', tone = 'all' } = filter;
  return events.filter((event) => {
    if (scope === 'selected') {
      if (!selectedAgentId || event.agentId !== selectedAgentId) return false;
    }
    if (type !== 'all' && event.type !== type) return false;
    if (tone !== 'all' && event.tone !== tone) return false;
    return true;
  });
}

// ---------------------------------------------------------------------------
// Resumo copiável
// ---------------------------------------------------------------------------

const SUMMARY_STATUS_ORDER = [
  'Trabalhando',
  'Aguardando você',
  'Disponível',
  'Em reunião',
  'Ocioso',
  'Reiniciando',
  'Ausente',
];

export interface SummaryInput {
  identity: { name: string; subtitle?: string };
  agents: AgentSnapshot[];
  names?: Record<string, string>;
  now?: Date;
}

export function buildSummaryText(input: SummaryInput): string {
  const name = cleanText(input.identity.name, 60) ?? 'Escritório Virtual';
  const subtitle = cleanText(input.identity.subtitle, 120);
  const names = input.names ?? {};
  const counts = new Map<string, number>();
  let unreadTotal = 0;
  let unreadAgents = 0;
  const blocked: string[] = [];

  for (const agent of input.agents) {
    const behavior = resolveBehavior(agent);
    counts.set(behavior.label, (counts.get(behavior.label) ?? 0) + 1);
    const unread = Number.isFinite(agent.unreadCount) && agent.unreadCount > 0 ? agent.unreadCount : 0;
    if (unread > 0) {
      unreadTotal += unread;
      unreadAgents += 1;
    }
    if (agent.phase === 'blocked') {
      blocked.push(cleanText(names[agent.id], 80) ?? cleanText(agent.name, 80) ?? agent.id);
    }
  }

  const statusParts: string[] = [];
  for (const label of SUMMARY_STATUS_ORDER) {
    const count = counts.get(label);
    if (count) {
      statusParts.push(`${label}: ${count}`);
      counts.delete(label);
    }
  }
  for (const [label, count] of counts) statusParts.push(`${label}: ${count}`);

  const now = input.now ?? new Date();
  const generatedAt = Number.isNaN(now.getTime()) ? '—' : DATE_TIME_FORMATTER.format(now);

  const lines = [
    `${name} — resumo`,
    ...(subtitle ? [subtitle] : []),
    `Atualizado em: ${generatedAt}`,
    `Agentes: ${input.agents.length}`,
    `Por status: ${statusParts.length > 0 ? statusParts.join(' · ') : 'nenhum agente'}`,
    `Bloqueados (${blocked.length}): ${blocked.length > 0 ? blocked.join(', ') : 'nenhum'}`,
    `Mensagens não lidas: ${unreadTotal} (em ${plural(unreadAgents, 'agente', 'agentes')})`,
  ];
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Notificações e título da aba
// ---------------------------------------------------------------------------

export interface AgentNotificationState {
  phase: OfficePhase;
  unreadCount: number;
}

export type AgentNotificationSnapshot = Record<string, AgentNotificationState>;

export interface AgentNotification {
  id: string;
  agentId: string;
  agentName: string;
  kind: 'blocked' | 'unread';
  title: string;
  body: string;
}

export function notificationSnapshot(agents: AgentSnapshot[]): AgentNotificationSnapshot {
  const snapshot: AgentNotificationSnapshot = {};
  for (const agent of agents) {
    snapshot[agent.id] = {
      phase: agent.phase,
      unreadCount: Number.isFinite(agent.unreadCount) && agent.unreadCount > 0 ? agent.unreadCount : 0,
    };
  }
  return snapshot;
}

/**
 * Compara o estado anterior com o novo e gera notificações apenas para
 * transições reais: entrar em `blocked` ou aumentar `unreadCount`.
 * `previous` nulo representa a carga inicial — nunca notifica.
 */
export function detectAgentNotifications(
  previous: AgentNotificationSnapshot | null | undefined,
  nextAgents: AgentSnapshot[],
  resolveName?: (agent: AgentSnapshot) => string,
): AgentNotification[] {
  if (!previous) return [];
  const notifications: AgentNotification[] = [];
  for (const agent of nextAgents) {
    const before = previous[agent.id];
    if (!before) continue; // agente novo não é uma transição observada
    const agentName = cleanText(resolveName?.(agent) ?? agent.name, 60) ?? 'Agente';
    const unread = Number.isFinite(agent.unreadCount) && agent.unreadCount > 0 ? agent.unreadCount : 0;

    if (before.phase !== 'blocked' && agent.phase === 'blocked') {
      notifications.push({
        id: `${agent.id}:blocked:${agent.updatedAt}`,
        agentId: agent.id,
        agentName,
        kind: 'blocked',
        title: 'Aguardando sua resposta',
        body: `${agentName} precisa da sua resposta ou aprovação.`,
      });
      continue;
    }
    if (unread > before.unreadCount) {
      notifications.push({
        id: `${agent.id}:unread:${before.unreadCount}->${unread}`,
        agentId: agent.id,
        agentName,
        kind: 'unread',
        title: 'Novas mensagens não lidas',
        body: `${agentName}: ${unread} ${unread === 1 ? 'mensagem não lida' : 'mensagens não lidas'}.`,
      });
    }
  }
  return notifications;
}

export function formatDocumentTitle(baseName: string, pendingCount: number): string {
  const name = cleanText(baseName, 60) ?? 'Escritório Virtual';
  const count =
    typeof pendingCount === 'number' && Number.isFinite(pendingCount) && pendingCount > 0
      ? Math.floor(pendingCount)
      : 0;
  return count > 0 ? `(${count}) ${name} — escritório virtual` : `${name} — escritório virtual`;
}
