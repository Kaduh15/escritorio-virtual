import type { AgentSnapshot } from '../shared/types';

/** Onde o personagem deve ficar no escritório. */
export type PlaceKind = 'desk' | 'lounge' | 'meeting' | 'away';

/** O que o personagem está fazendo (anima e define o balão). */
export type ActionKind =
  | 'typing'
  | 'reading'
  | 'waiting'
  | 'lounging'
  | 'coffee'
  | 'meeting'
  | 'away';

export type BubbleKind = 'typing' | 'question' | 'dots' | 'check' | 'zzz' | 'coffee' | 'warning';

export type Tone = 'green' | 'blue' | 'amber' | 'red' | 'violet' | 'slate';

export interface Behavior {
  place: PlaceKind;
  action: ActionKind;
  bubble: BubbleKind | null;
  /** Rótulo curto do estado (usado nos grupos da barra lateral). */
  label: string;
  /** Frase curta com o contexto do momento. */
  note: string;
  tone: Tone;
}

/**
 * Traduz o estado normalizado de um agente em comportamento visual.
 * É uma função pura e determinística — o mesmo agente sempre gera o mesmo
 * comportamento, o que torna o mapeamento fácil de testar.
 */
export function resolveBehavior(agent: AgentSnapshot): Behavior {
  const task = cleanText(agent.currentTask);
  const detail = cleanText(agent.activity?.detail);
  const context = detail ?? task;

  switch (agent.phase) {
    case 'blocked':
      return {
        place: 'desk',
        action: 'waiting',
        bubble: 'question',
        label: 'Aguardando você',
        note: context ? `Pergunta ou aprovação em “${context}”` : 'Pergunta ou aprovação pendente',
        tone: 'amber',
      };

    case 'working': {
      if (agent.activity?.kind === 'unread' && agent.unreadCount > 0) {
        return {
          place: 'desk',
          action: 'typing',
          bubble: 'dots',
          label: 'Trabalhando',
          note: `Revisando ${plural(agent.unreadCount, 'mensagem nova', 'mensagens novas')}`,
          tone: 'green',
        };
      }
      return {
        place: 'desk',
        action: 'typing',
        bubble: 'typing',
        label: 'Trabalhando',
        note: context ?? 'Em uma tarefa',
        tone: 'green',
      };
    }

    case 'ready': {
      if (agent.unreadCount > 0) {
        return {
          place: 'desk',
          action: 'reading',
          bubble: 'dots',
          label: 'Disponível',
          note: `Revisando ${plural(agent.unreadCount, 'mensagem nova', 'mensagens novas')}`,
          tone: 'blue',
        };
      }
      return {
        place: 'desk',
        action: 'reading',
        bubble: null,
        label: 'Disponível',
        note: context ?? 'Sessão ativa, aguardando a próxima tarefa',
        tone: 'blue',
      };
    }

    case 'idle': {
      if (agent.unreadCount > 0) {
        return {
          place: 'desk',
          action: 'reading',
          bubble: 'dots',
          label: 'Ocioso',
          note: `Revisando ${plural(agent.unreadCount, 'mensagem nova', 'mensagens novas')}`,
          tone: 'blue',
        };
      }
      return {
        place: 'lounge',
        action: 'lounging',
        bubble: 'zzz',
        label: 'Ocioso',
        note: 'Fazendo uma pausa',
        tone: 'slate',
      };
    }

    case 'restarting':
      return {
        place: 'lounge',
        action: 'lounging',
        bubble: 'warning',
        label: 'Reiniciando',
        note: 'O provedor está reiniciando a sessão',
        tone: 'amber',
      };

    case 'meeting':
      return {
        place: 'meeting',
        action: 'meeting',
        bubble: null,
        label: 'Em reunião',
        note: context ?? 'Reunião com o time',
        tone: 'violet',
      };

    case 'stopped':
    default:
      return {
        place: 'away',
        action: 'away',
        bubble: null,
        label: 'Ausente',
        note: 'Sem sessão ativa no OpenBot',
        tone: 'slate',
      };
  }
}

/** Texto de exibição seguro: uma linha, sem caracteres de controle, tamanho limitado. */
export function cleanText(value: string | null | undefined, maxLength = 120): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    // Remove controles bidirecionais e caracteres de largura zero (spoofing visual).
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}…` : cleaned;
}

export function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/** Ordem de exibição dos grupos na barra lateral. */
export const TONE_ORDER: Tone[] = ['green', 'amber', 'blue', 'violet', 'slate'];

/** Rótulo para o cabeçalho de cada grupo de comportamento. */
export function groupLabel(behavior: Behavior, agent: AgentSnapshot): string {
  if (agent.phase === 'stopped') return 'Ausentes';
  switch (behavior.label) {
    case 'Trabalhando':
      return 'Trabalhando';
    case 'Aguardando você':
      return 'Aguardando você';
    case 'Disponível':
      return 'Disponíveis';
    case 'Em reunião':
      return 'Em reunião';
    case 'Reiniciando':
      return 'Reiniciando';
    case 'Ocioso':
      return 'Ociosos';
    default:
      return behavior.label;
  }
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 24) return rest ? `${hours}h ${rest}min` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}
