import { useEffect } from 'react';
import { cleanText, resolveBehavior } from '../../domain/behavior';
import type { OfficePhase, SourceInfo } from '../../shared/types';
import { resolveAgentDisplay, useOfficeStore } from '../store';
import { Avatar } from './Avatar';
import {
  agentActivities,
  agentLastActivity,
  formatDateTime,
  formatSessionState,
  formatThreadTitle,
  formatUnreadCount,
  formatUnreadHint,
  formatWorkspace,
} from './hudLogic';
import { IconClose, IconTarget } from './Icons';
import { DurationText, RelativeTime } from './Timers';

const PHASE_DESCRIPTION: Record<OfficePhase, string> = {
  working: 'Executando uma tarefa ativa no OpenBot.',
  ready: 'Sessão ativa e pronta para a próxima tarefa.',
  blocked: 'Precisa da sua resposta ou aprovação para seguir.',
  restarting: 'O provedor está reiniciando a sessão.',
  idle: 'Sem tarefas no momento, fazendo uma pausa no lounge.',
  stopped: 'Não há sessão ativa no OpenBot.',
  meeting: 'Reunido com o time na sala de reunião.',
};

const AGENT_ACTIVITY_LIMIT = 5;

function providerModelLabel(provider: string | null, model: string | null): string {
  const cleanProvider = cleanText(provider, 60);
  const cleanModel = cleanText(model, 80);
  if (cleanProvider && cleanModel) return `${cleanProvider} / ${cleanModel}`;
  return cleanProvider ?? cleanModel ?? '—';
}

export function AgentCard() {
  const agent = useOfficeStore((state) =>
    state.selectedAgentId
      ? state.agents.find((entry) => entry.id === state.selectedAgentId) ?? null
      : null,
  );
  const events = useOfficeStore((state) => state.events);
  const source: SourceInfo | null = useOfficeStore((state) => state.source);
  const config = useOfficeStore((state) => state.config);
  const followSelected = useOfficeStore((state) => state.followSelected);
  const selectAgent = useOfficeStore((state) => state.selectAgent);
  const toggleFollow = useOfficeStore((state) => state.toggleFollow);
  const hasAgent = agent !== null;

  useEffect(() => {
    if (!hasAgent) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') selectAgent(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasAgent, selectAgent]);

  if (!agent) return null;

  const behavior = resolveBehavior(agent);
  const display = resolveAgentDisplay(config, agent);
  const showOriginalName = display.name !== agent.name;
  const task = cleanText(agent.currentTask, 180) ?? '—';
  const unread = formatUnreadCount(agent.unreadCount);
  const unreadHint = agent.unreadCount > 0 ? formatUnreadHint(agent.unreadCount) : null;
  const workspace = formatWorkspace(agent.workspaceName, agent.workspaceBytes);
  const threadTitle = formatThreadTitle(agent.threadTitle);
  const sessionState = formatSessionState(agent.sessionState);
  const lastActivity = agentLastActivity(agent);
  const lastActivityLabel = formatDateTime(lastActivity);
  const activities = agentActivities(events, agent.id, AGENT_ACTIVITY_LIMIT);

  return (
    <aside className="agent-card" aria-label={`Detalhes de ${display.name}`}>
      <header className="agent-card__head">
        <Avatar name={display.name} hue={display.hue} size="lg" />
        <div className="agent-card__identity">
          <h2 className="agent-card__name" title={display.name}>
            {display.name}
          </h2>
          <p className="agent-card__role" title={showOriginalName ? agent.name : agent.role}>
            {showOriginalName ? `${agent.role} · ${agent.name}` : agent.role}
          </p>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={() => selectAgent(null)}
          aria-label="Fechar detalhes do agente"
          title="Fechar (Esc)"
        >
          <IconClose size={16} />
        </button>
      </header>

      <div className="agent-card__status">
        <span className={`status-pill tone-${behavior.tone}`}>
          <span className="status-dot" aria-hidden="true" />
          {behavior.label}
        </span>
        {unreadHint ? <span className="agent-card__unread">{unreadHint}</span> : null}
      </div>

      <p className="agent-card__note">{behavior.note}</p>
      <p className="agent-card__phase-desc">{PHASE_DESCRIPTION[agent.phase]}</p>

      <dl className="detail-grid">
        <div className="detail">
          <dt className="detail__label">Neste estado</dt>
          <dd className="detail__value detail__value--pixel">
            <DurationText since={agent.updatedAt} />
          </dd>
        </div>
        <div className="detail">
          <dt className="detail__label">Fase no OpenBot</dt>
          <dd className="detail__value detail__value--pixel">{agent.phase}</dd>
        </div>
        <div className="detail">
          <dt className="detail__label">Mensagens não lidas</dt>
          <dd className="detail__value">{unread}</dd>
        </div>
        <div className="detail">
          <dt className="detail__label">Sessão</dt>
          <dd className="detail__value">{sessionState}</dd>
        </div>
        <div className="detail detail--wide">
          <dt className="detail__label">Workspace</dt>
          <dd className="detail__value" title={workspace}>
            {workspace}
          </dd>
        </div>
        <div className="detail detail--wide">
          <dt className="detail__label">Tarefa atual</dt>
          <dd className="detail__value" title={task}>
            {task}
          </dd>
        </div>
        <div className="detail detail--wide">
          <dt className="detail__label">Thread principal</dt>
          <dd className="detail__value" title={threadTitle}>
            {threadTitle}
          </dd>
        </div>
        <div className="detail">
          <dt className="detail__label">Última atividade</dt>
          <dd className="detail__value" title={lastActivity ?? undefined}>
            {lastActivityLabel}
          </dd>
        </div>
        <div className="detail">
          <dt className="detail__label">Provedor / modelo</dt>
          <dd
            className="detail__value"
            title={providerModelLabel(agent.provider, agent.model)}
          >
            {providerModelLabel(agent.provider, agent.model)}
          </dd>
        </div>
        <div className="detail detail--wide">
          <dt className="detail__label">Fonte</dt>
          <dd className="detail__value">{source?.label ?? '—'}</dd>
        </div>
      </dl>

      <section className="agent-activities" aria-labelledby="agent-activities-title">
        <h3 id="agent-activities-title" className="agent-activities__title">
          Últimas atividades
        </h3>
        {activities.length === 0 ? (
          <p className="agent-activities__empty">Sem atividades registradas para este agente.</p>
        ) : (
          <ol className="agent-activities__list">
            {activities.map((event) => {
              const text = cleanText(event.text, 140) ?? event.text;
              return (
                <li key={event.id} className={`agent-activity tone-${event.tone}`}>
                  <span className="agent-activity__dot" aria-hidden="true" />
                  <p className="agent-activity__text">{text}</p>
                  <RelativeTime at={event.at} className="agent-activity__time" />
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <footer className="agent-card__footer">
        <button
          type="button"
          className="follow-btn"
          aria-pressed={followSelected}
          onClick={toggleFollow}
          title="A câmera acompanha o agente selecionado pelo escritório"
        >
          <IconTarget size={16} />
          Seguir no escritório
        </button>
        <p className="agent-card__hint">
          {followSelected
            ? 'A câmera acompanha este agente pelo escritório.'
            : 'Dica: clique em um personagem ou no chão para trocar a seleção.'}
        </p>
      </footer>
    </aside>
  );
}
