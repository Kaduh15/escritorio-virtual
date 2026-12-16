import { useEffect, useMemo, useRef, useState } from 'react';
import { cleanText, plural } from '../../domain/behavior';
import type { EventTone, OfficeEventType } from '../../shared/types';
import { resolveAgentDisplay, useOfficeStore } from '../store';
import { buildSummaryText, filterTimelineEvents, type TimelineScope } from './hudLogic';
import { IconClose, IconCopy, IconList } from './Icons';
import { RelativeTime } from './Timers';

interface TimelinePanelProps {
  onClose: () => void;
  onSelectAgent: (id: string) => void;
}

const EVENT_TYPE_LABELS: Record<OfficeEventType | 'all', string> = {
  all: 'Todos os tipos',
  joined: 'Entrou',
  left: 'Saiu',
  phase: 'Mudança de fase',
  activity: 'Atividade',
  meeting: 'Reunião',
  approval: 'Aprovação',
  completed: 'Concluído',
  message: 'Mensagem',
  error: 'Erro',
};

const TONE_LABELS: Record<EventTone | 'all', string> = {
  all: 'Todos os tons',
  info: 'Informativo',
  good: 'Positivo',
  warn: 'Atenção',
  bad: 'Crítico',
};

const TONE_CLASS: Record<EventTone, 'blue' | 'green' | 'amber' | 'red'> = {
  info: 'blue',
  good: 'green',
  warn: 'amber',
  bad: 'red',
};

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // tenta o fallback abaixo
  }
  try {
    if (typeof document === 'undefined') return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-1000px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
    textarea.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

export function TimelinePanel({ onClose, onSelectAgent }: TimelinePanelProps) {
  const events = useOfficeStore((state) => state.events);
  const agents = useOfficeStore((state) => state.agents);
  const selectedAgentId = useOfficeStore((state) => state.selectedAgentId);
  const config = useOfficeStore((state) => state.config);
  const [scope, setScope] = useState<TimelineScope>(selectedAgentId ? 'selected' : 'all');
  const [type, setType] = useState<OfficeEventType | 'all'>('all');
  const [tone, setTone] = useState<EventTone | 'all'>('all');
  const [feedback, setFeedback] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const feedbackTimer = useRef<number | undefined>(undefined);

  const selectedAgent = useMemo(
    () => (selectedAgentId ? agents.find((agent) => agent.id === selectedAgentId) ?? null : null),
    [agents, selectedAgentId],
  );

  const visible = useMemo(
    () =>
      filterTimelineEvents(events, {
        scope: selectedAgent ? scope : 'all',
        selectedAgentId,
        type,
        tone,
      }),
    [events, selectedAgent, scope, selectedAgentId, type, tone],
  );

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => {
      if (feedbackTimer.current !== undefined) window.clearTimeout(feedbackTimer.current);
      if (previous && typeof previous.focus === 'function') previous.focus();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const handleCopySummary = async () => {
    const names: Record<string, string> = {};
    for (const agent of agents) names[agent.id] = resolveAgentDisplay(config, agent).name;
    const text = buildSummaryText({
      identity: config.identity,
      agents,
      names,
    });
    const ok = await copyToClipboard(text);
    if (feedbackTimer.current !== undefined) window.clearTimeout(feedbackTimer.current);
    setFeedback(
      ok
        ? { tone: 'good', text: 'Resumo copiado para a área de transferência.' }
        : { tone: 'bad', text: 'Não foi possível copiar o resumo. Selecione o texto manualmente.' },
    );
    feedbackTimer.current = window.setTimeout(() => setFeedback(null), 2800);
  };

  return (
    <div className="hud-modal-overlay">
      <button
        type="button"
        className="hud-modal-scrim"
        onClick={onClose}
        aria-label="Fechar timeline"
        tabIndex={-1}
      />
      <div
        className="hud-modal timeline-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="timeline-title"
      >
        <header className="hud-modal__head">
          <span className="hud-modal__icon hud-modal__icon--blue" aria-hidden="true">
            <IconList size={18} />
          </span>
          <div className="hud-modal__titles">
            <h2 id="timeline-title" className="hud-modal__title">
              Timeline e resumo
            </h2>
            <p className="hud-modal__subtitle">
              Feed global filtrável por agente, tipo ou tom de cada evento.
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Fechar timeline"
            title="Fechar (Esc)"
          >
            <IconClose size={16} />
          </button>
        </header>

        <div className="timeline-controls">
          <div className="segmented" role="group" aria-label="Escopo da timeline">
            <button
              type="button"
              className="segmented__btn"
              aria-pressed={!selectedAgent || scope === 'all'}
              onClick={() => setScope('all')}
            >
              Todos
            </button>
            <button
              type="button"
              className="segmented__btn"
              aria-pressed={Boolean(selectedAgent) && scope === 'selected'}
              disabled={!selectedAgent}
              title={
                selectedAgent
                  ? `Somente ${resolveAgentDisplay(config, selectedAgent).name}`
                  : 'Selecione um agente no escritório primeiro'
              }
              onClick={() => setScope('selected')}
            >
              Agente selecionado
            </button>
          </div>

          <div className="timeline-selects">
            <label className="timeline-select">
              <span className="sr-only">Filtrar por tipo</span>
              <select
                className="field__input timeline-select__input"
                value={type}
                onChange={(event) => setType(event.target.value as OfficeEventType | 'all')}
              >
                {(Object.keys(EVENT_TYPE_LABELS) as (OfficeEventType | 'all')[]).map((key) => (
                  <option key={key} value={key}>
                    {EVENT_TYPE_LABELS[key]}
                  </option>
                ))}
              </select>
            </label>
            <label className="timeline-select">
              <span className="sr-only">Filtrar por tom</span>
              <select
                className="field__input timeline-select__input"
                value={tone}
                onChange={(event) => setTone(event.target.value as EventTone | 'all')}
              >
                {(Object.keys(TONE_LABELS) as (EventTone | 'all')[]).map((key) => (
                  <option key={key} value={key}>
                    {TONE_LABELS[key]}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div className="hud-modal__body timeline-panel__body">
          <div className="timeline-summary-row">
            <span className="hud-modal__count">
              {plural(visible.length, 'evento', 'eventos')}
            </span>
            <button
              type="button"
              className="btn btn--small timeline-copy-btn"
              onClick={() => void handleCopySummary()}
            >
              <IconCopy size={14} />
              Copiar resumo
            </button>
          </div>
          {feedback ? (
            <p className={`timeline-feedback tone-${feedback.tone}`} role="status">
              {feedback.text}
            </p>
          ) : null}

          {visible.length === 0 ? (
            <p className="hud-empty">Nenhum evento com os filtros atuais.</p>
          ) : (
            <ol className="timeline-list">
              {visible.map((event) => {
                const toneClass = TONE_CLASS[event.tone] ?? 'blue';
                const text = cleanText(event.text, 180) ?? event.text;
                const agentExists = agents.some((agent) => agent.id === event.agentId);
                const agent = agents.find((entry) => entry.id === event.agentId);
                const displayName = agent
                  ? resolveAgentDisplay(config, agent).name
                  : cleanText(event.agentName, 60) ?? event.agentName;
                return (
                  <li key={event.id} className={`timeline-item tone-${toneClass}`}>
                    <span className="timeline-item__dot" aria-hidden="true" />
                    <div className="timeline-item__body">
                      <p className="timeline-item__text">
                        {agentExists ? (
                          <button
                            type="button"
                            className="timeline-item__agent"
                            onClick={() => onSelectAgent(event.agentId)}
                            title="Selecionar e acompanhar este agente"
                          >
                            {displayName}
                          </button>
                        ) : (
                          <strong className="timeline-item__agent">{displayName}</strong>
                        )}{' '}
                        {text}
                      </p>
                      <p className="timeline-item__meta">
                        <RelativeTime at={event.at} />
                        <span aria-hidden="true">·</span>
                        <span>{EVENT_TYPE_LABELS[event.type] ?? event.type}</span>
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}
