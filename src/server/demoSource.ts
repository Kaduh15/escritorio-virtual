import type { AgentSnapshot, OfficePhase, SourceId, SourceInfo } from '../shared/types';
import { BaseSource, type EventInput } from './source';

interface DemoStep {
  duration: number;
  phase: OfficePhase;
  task?: string;
  unread?: number;
}

interface DemoAgentDef {
  id: string;
  name: string;
  role: string;
  hue: number;
  provider: string;
  model: string;
  workspaceName: string;
  threadTitle: string;
  steps: DemoStep[];
}

const step = (duration: number, phase: OfficePhase, task?: string, unread?: number): DemoStep => ({
  duration,
  phase,
  task,
  unread,
});

/**
 * Expediente da demonstração: 56 ticks (~90 s com ticks de 1,6 s).
 * A reunião começa no tick 24 e dura 14 ticks — tempo suficiente para os
 * sete participantes saírem de onde estiverem, sentarem e aproveitarem a mesa
 * antes de voltarem ao trabalho.
 */
export const DEMO_CYCLE_TICKS = 56;
export const DEMO_MEETING_START_TICK = 24;
export const DEMO_MEETING_TICKS = 14;
/** O ciclo começa "no meio do expediente" para já haver variedade de estados. */
export const DEMO_START_TICK = 10;

const MEETING_TASK = 'Reunião de planejamento';

export const DEMO_TEAM: DemoAgentDef[] = [
  {
    id: 'demo-ana',
    name: 'Ana',
    role: 'Pesquisa',
    hue: 340,
    provider: 'demo',
    model: 'pesquisa',
    workspaceName: 'agent-demo-ana',
    threadTitle: 'Pesquisa de mercado',
    steps: [
      // antes da reunião (24)
      step(12, 'working', 'Mapear concorrentes'),
      step(4, 'blocked', 'Validar roteiro da pesquisa'),
      step(4, 'idle'),
      step(4, 'ready'),
      // reunião (14)
      step(DEMO_MEETING_TICKS, 'meeting', MEETING_TASK),
      // depois (18)
      step(9, 'working', 'Relatório semanal'),
      step(4, 'idle'),
      step(5, 'working', 'Apresentar insights'),
    ],
  },
  {
    id: 'demo-bruno',
    name: 'Bruno',
    role: 'Frontend',
    hue: 210,
    provider: 'demo',
    model: 'frontend',
    workspaceName: 'agent-demo-bruno',
    threadTitle: 'Checkout e design system',
    steps: [
      step(9, 'working', 'Ajustar fluxo de checkout'),
      step(6, 'blocked', 'Aprovar deploy de sexta'),
      step(5, 'idle'),
      step(4, 'working', 'Corrigir responsividade do painel'),
      step(DEMO_MEETING_TICKS, 'meeting', MEETING_TASK),
      step(8, 'working', 'Revisar componentes do design system'),
      step(5, 'blocked', 'Publicar nova versão'),
      step(5, 'working', 'Atualizar documentação'),
    ],
  },
  {
    id: 'demo-carla',
    name: 'Carla',
    role: 'Backend',
    hue: 160,
    provider: 'demo',
    model: 'backend',
    workspaceName: 'agent-demo-carla',
    threadTitle: 'API de pedidos e filas',
    steps: [
      step(15, 'working', 'API de pedidos'),
      step(5, 'idle'),
      step(4, 'working', 'Otimizar consultas do banco'),
      step(DEMO_MEETING_TICKS, 'meeting', MEETING_TASK),
      step(8, 'working', 'Migração do serviço de e-mails'),
      step(4, 'blocked', 'Rodar migração em produção'),
      step(6, 'working', 'Monitorar filas'),
    ],
  },
  {
    id: 'demo-diego',
    name: 'Diego',
    role: 'Design',
    hue: 275,
    provider: 'demo',
    model: 'design',
    workspaceName: 'agent-demo-diego',
    threadTitle: 'Onboarding e app mobile',
    steps: [
      step(10, 'working', 'Novo fluxo de onboarding'),
      step(7, 'idle'),
      step(4, 'working', 'Protótipo do app mobile'),
      step(3, 'ready'),
      step(DEMO_MEETING_TICKS, 'meeting', MEETING_TASK),
      step(8, 'working', 'Protótipo do app mobile'),
      step(4, 'idle'),
      step(6, 'working', 'Guia de estilo da marca'),
    ],
  },
  {
    id: 'demo-elisa',
    name: 'Elisa',
    role: 'Conteúdo',
    hue: 25,
    provider: 'demo',
    model: 'conteudo',
    workspaceName: 'agent-demo-elisa',
    threadTitle: 'Lançamento e newsletter',
    steps: [
      step(10, 'working', 'Roteiro do artigo de lançamento'),
      step(5, 'blocked', 'Revisar tom do artigo'),
      step(5, 'idle'),
      step(4, 'ready'),
      step(DEMO_MEETING_TICKS, 'meeting', MEETING_TASK),
      step(7, 'working', 'Escrever newsletter', 1),
      step(3, 'idle'),
      step(4, 'working', 'Revisar textos da landing page'),
      step(4, 'blocked', 'Aprovar newsletter'),
    ],
  },
  {
    id: 'demo-fabio',
    name: 'Fábio',
    role: 'Dados',
    hue: 55,
    provider: 'demo',
    model: 'dados',
    workspaceName: 'agent-demo-fabio',
    threadTitle: 'Métricas e previsão de receita',
    steps: [
      step(13, 'working', 'Pipeline de métricas'),
      step(6, 'idle'),
      step(5, 'ready'),
      step(DEMO_MEETING_TICKS, 'meeting', MEETING_TASK),
      step(6, 'working', 'Painel de crescimento', 1),
      step(4, 'blocked', 'Validar números do trimestre'),
      step(8, 'working', 'Modelo de previsão de receita'),
    ],
  },
  {
    id: 'demo-gabi',
    name: 'Gabi',
    role: 'QA',
    hue: 300,
    provider: 'demo',
    model: 'qa',
    workspaceName: 'agent-demo-gabi',
    threadTitle: 'Regressão e release',
    steps: [
      step(10, 'working', 'Testes de regressão'),
      step(6, 'idle'),
      step(8, 'working', 'Plano de testes do release'),
      step(DEMO_MEETING_TICKS, 'meeting', MEETING_TASK),
      step(7, 'working', 'Testes do fluxo de pagamento'),
      step(4, 'blocked', 'Confirmar correção crítica'),
      step(3, 'idle'),
      step(4, 'working', 'Revisar correções de bugs'),
    ],
  },
  {
    id: 'demo-hugo',
    name: 'Hugo',
    role: 'Ops',
    hue: 190,
    provider: 'demo',
    model: 'infra',
    workspaceName: 'agent-demo-hugo',
    threadTitle: 'Plantão de infraestrutura',
    steps: [
      // Hugo não participa da reunião: segue no plantão de infraestrutura.
      step(12, 'working', 'Monitorar deploy de produção'),
      step(5, 'ready'),
      step(8, 'working', 'Configurar alertas de latência'),
      step(6, 'idle'),
      step(8, 'working', 'Atualizar backups'),
      step(5, 'idle'),
      step(8, 'working', 'Auditar acessos'),
      step(4, 'ready'),
    ],
  },
];

/** Erro de programação: a linha do tempo de cada agente precisa fechar o ciclo. */
for (const agent of DEMO_TEAM) {
  const total = agent.steps.reduce((sum, current) => sum + current.duration, 0);
  if (total !== DEMO_CYCLE_TICKS) {
    throw new Error(`Linha do tempo de ${agent.name} tem ${total} ticks (esperado ${DEMO_CYCLE_TICKS})`);
  }
}

export interface DemoOptions {
  /** Intervalo entre ticks em ms. Use 0 para controlar manualmente via advance(). */
  tickMs?: number;
  startTick?: number;
}

function stateAt(def: DemoAgentDef, tick: number): { step: DemoStep; startedAtTick: number } {
  let cursor = 0;
  for (const current of def.steps) {
    if (tick < cursor + current.duration) return { step: current, startedAtTick: cursor };
    cursor += current.duration;
  }
  return { step: def.steps[def.steps.length - 1], startedAtTick: cursor };
}

function toSnapshot(def: DemoAgentDef, current: DemoStep, updatedAt: string): AgentSnapshot {
  const task = current.task ?? null;
  let activity: AgentSnapshot['activity'] = null;
  if (current.phase === 'working') {
    activity = { kind: 'working', label: 'Trabalhando', detail: task };
  } else if (current.phase === 'blocked') {
    activity = { kind: 'waiting', label: 'Aguardando sua resposta', detail: task };
  } else if (current.phase === 'meeting') {
    activity = { kind: 'meeting', label: 'Em reunião', detail: task };
  }
  const sessionState =
    current.phase === 'idle' || current.phase === 'stopped' ? 'inactive' : 'active';
  return {
    id: def.id,
    name: def.name,
    role: def.role,
    avatarSeed: `${def.id}:seed`,
    hue: def.hue,
    phase: current.phase,
    activity,
    unreadCount: current.unread ?? 0,
    workspaceBytes: null,
    currentTask: task,
    provider: def.provider,
    model: def.model,
    updatedAt,
    workspaceName: def.workspaceName,
    threadTitle: def.threadTitle,
    lastActivityAt: updatedAt,
    sessionState,
  };
}

/**
 * Fonte de demonstração: um time fictício de 8 agentes com um expediente
 * roteirizado (trabalho, aprovações, pausas, reunião e tarefas concluídas).
 * Usa exatamente o mesmo contrato da fonte real do OpenBot.
 */
export class DemoSource extends BaseSource {
  readonly id: SourceId = 'demo';

  private readonly tickMs: number;
  private readonly startTick: number;
  private tick = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private started = false;

  constructor(options: DemoOptions = {}) {
    super();
    this.tickMs = options.tickMs ?? 1600;
    this.startTick =
      (((options.startTick ?? DEMO_START_TICK) % DEMO_CYCLE_TICKS) + DEMO_CYCLE_TICKS) % DEMO_CYCLE_TICKS;
  }

  info(): SourceInfo {
    return {
      id: 'demo',
      label: 'Demonstração',
      mode: 'demo',
      available: true,
      detail: 'Time fictício de 8 agentes com um expediente roteirizado.',
    };
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.tick = this.startTick;

    const now = Date.now();
    const seeded: Array<{ event: OfficeEventSeed; atMs: number }> = [];

    DEMO_TEAM.forEach((def, index) => {
      const { step: current, startedAtTick } = stateAt(def, this.tick);
      const elapsedTicks = (this.tick - startedAtTick + DEMO_CYCLE_TICKS) % DEMO_CYCLE_TICKS;
      const atMs = now - elapsedTicks * Math.max(this.tickMs, 1000) - index * 500;
      const at = new Date(atMs).toISOString();
      this.agents.set(def.id, toSnapshot(def, current, at));
      seeded.push({ event: this.describeInitial(def, current), atMs });
    });

    // Histórico inicial em ordem do mais recente para o mais antigo.
    seeded.sort((a, b) => b.atMs - a.atMs);
    for (const item of seeded) {
      this.events.push(this.makeEvent({ ...item.event, at: new Date(item.atMs).toISOString() }));
    }
    this.events = this.events.slice(0, 12);

    if (this.tickMs > 0) {
      this.timer = setInterval(() => this.advance(), this.tickMs);
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.started = false;
  }

  /** Avança um tick do expediente. Público para permitir testes determinísticos. */
  advance(): void {
    this.tick = (this.tick + 1) % DEMO_CYCLE_TICKS;
    for (const def of DEMO_TEAM) {
      const before = this.agents.get(def.id);
      const { step: next } = stateAt(def, this.tick);
      const after = toSnapshot(def, next, new Date().toISOString());
      if (before && sameState(before, after)) continue;

      const now = after.updatedAt;
      this.storeAgent(after);
      if (before) this.emitTransition(before, after, now);
    }
  }

  private emitTransition(before: AgentSnapshot, after: AgentSnapshot, now: string): void {
    const prevPhase = before.phase;
    const nextPhase = after.phase;
    const nextTask = after.currentTask;
    const prevTask = before.currentTask;

    // Uma tarefa concluída merece destaque antes do próximo estado.
    if (prevPhase === 'working' && nextPhase !== 'working' && nextPhase !== 'blocked' && prevTask) {
      this.pushEvent({
        type: 'completed',
        agentId: after.id,
        agentName: after.name,
        text: `concluiu “${prevTask}”`,
        tone: 'good',
        at: now,
      });
    }

    const event = this.describePhaseEvent(after, prevPhase, prevTask, nextTask);
    if (event) this.pushEvent({ ...event, at: now });

    // Chegou mensagem nova enquanto o agente trabalhava.
    if (after.unreadCount > before.unreadCount) {
      this.pushEvent({
        type: 'message',
        agentId: after.id,
        agentName: after.name,
        text:
          after.unreadCount === 1
            ? 'recebeu uma mensagem nova'
            : `recebeu ${after.unreadCount} mensagens novas`,
        tone: 'info',
        at: now,
      });
    }
  }

  private describePhaseEvent(
    agent: AgentSnapshot,
    prevPhase: OfficePhase,
    prevTask: string | null,
    nextTask: string | null,
  ): Omit<EventInput, 'at'> | null {
    const base = { agentId: agent.id, agentName: agent.name };
    switch (agent.phase) {
      case 'blocked':
        return {
          ...base,
          type: 'approval',
          text: nextTask ? `pediu sua aprovação em “${nextTask}”` : 'está aguardando sua resposta',
          tone: 'warn',
        };
      case 'meeting':
        if (prevPhase === 'meeting') return null;
        return {
          ...base,
          type: 'meeting',
          text:
            nextTask === MEETING_TASK
              ? 'entrou na reunião de planejamento'
              : nextTask
                ? `entrou na reunião “${nextTask}”`
                : 'entrou em uma reunião',
          tone: 'info',
        };
      case 'working':
        if (prevPhase === 'meeting') {
          return {
            ...base,
            type: 'phase',
            text: `voltou da reunião e retomou “${nextTask}”`,
            tone: 'info',
          };
        }
        if (prevPhase === 'working' && prevTask === nextTask) return null;
        return {
          ...base,
          type: 'phase',
          text: nextTask ? `está trabalhando em “${nextTask}”` : 'voltou a trabalhar',
          tone: 'info',
        };
      case 'ready':
        return { ...base, type: 'phase', text: 'terminou a etapa e está disponível', tone: 'good' };
      case 'idle':
        return { ...base, type: 'phase', text: 'fez uma pausa', tone: 'info' };
      case 'restarting':
        return { ...base, type: 'phase', text: 'está reiniciando a sessão', tone: 'warn' };
      case 'stopped':
        return { ...base, type: 'left', text: 'saiu do escritório', tone: 'info' };
      default:
        return null;
    }
  }

  private describeInitial(def: DemoAgentDef, current: DemoStep): Omit<EventInput, 'at'> {
    const agent = toSnapshot(def, current, new Date(0).toISOString());
    return (
      this.describePhaseEvent(agent, 'stopped', null, agent.currentTask) ?? {
        agentId: agent.id,
        agentName: agent.name,
        type: 'joined',
        text: 'entrou no escritório',
        tone: 'info',
      }
    );
  }
}

type OfficeEventSeed = Omit<EventInput, 'at'>;

function sameState(a: AgentSnapshot, b: AgentSnapshot): boolean {
  return (
    a.phase === b.phase &&
    (a.currentTask ?? null) === (b.currentTask ?? null) &&
    a.unreadCount === b.unreadCount
  );
}
