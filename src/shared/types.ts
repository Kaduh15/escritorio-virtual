/**
 * Contrato de dados compartilhado entre o coletor (servidor) e o escritório (navegador).
 * É de propósito pequeno: nada de credenciais, caminhos de workspace ou conteúdo bruto
 * de conversas atravessa esta fronteira.
 */

export const OFFICE_PHASES = [
  'working',
  'ready',
  'blocked',
  'restarting',
  'idle',
  'stopped',
  'meeting',
] as const;

export type OfficePhase = (typeof OFFICE_PHASES)[number];

export type ActivityKind = 'waiting' | 'unread' | 'responded' | 'working' | 'meeting';

export interface AgentActivity {
  kind: ActivityKind;
  /** Texto curto e já sanitizado para exibição. */
  label: string;
  /** Detalhe opcional (por exemplo, o título da tarefa atual). */
  detail?: string | null;
}

export interface AgentSnapshot {
  id: string;
  name: string;
  role: string;
  /** Semente estável para gerar o rosto pixel-art do agente. */
  avatarSeed: string;
  /** Matiz (0–359) usada para a cor da camiseta. */
  hue: number;
  phase: OfficePhase;
  activity: AgentActivity | null;
  unreadCount: number;
  workspaceBytes: number | null;
  /** Título da thread/tarefa mais recente, quando disponível. */
  currentTask: string | null;
  provider: string | null;
  model: string | null;
  /** Quando a fonte observou este estado pela primeira vez. */
  updatedAt: string;
  /** Nome legível do workspace (sem caminho absoluto), quando disponível. */
  workspaceName?: string | null;
  /** Título da thread principal do agente, quando disponível. */
  threadTitle?: string | null;
  /** Última atividade observada (ISO), quando disponível. */
  lastActivityAt?: string | null;
  /** Estado da sessão do provedor (ex.: active), quando disponível. */
  sessionState?: string | null;
}

export type OfficeEventType =
  | 'joined'
  | 'left'
  | 'phase'
  | 'activity'
  | 'meeting'
  | 'approval'
  | 'completed'
  | 'message'
  | 'error';

export type EventTone = 'info' | 'good' | 'warn' | 'bad';

export interface OfficeEvent {
  id: string;
  at: string;
  type: OfficeEventType;
  agentId: string;
  agentName: string;
  targetAgentId?: string;
  text: string;
  tone: EventTone;
}

export type SourceId = 'openbot' | 'demo';

export interface SourceInfo {
  id: SourceId;
  label: string;
  mode: 'live' | 'demo';
  available: boolean;
  detail: string | null;
}

export interface SnapshotPayload {
  source: SourceInfo;
  agents: AgentSnapshot[];
  events: OfficeEvent[];
  now: string;
}

export type ServerMessage =
  | { kind: 'snapshot'; payload: SnapshotPayload }
  | { kind: 'agent'; agent: AgentSnapshot }
  | { kind: 'remove'; agentId: string }
  | { kind: 'event'; event: OfficeEvent }
  | { kind: 'error'; message: string; fatal?: boolean };

export function isOfficePhase(value: unknown): value is OfficePhase {
  return typeof value === 'string' && (OFFICE_PHASES as readonly string[]).includes(value);
}
