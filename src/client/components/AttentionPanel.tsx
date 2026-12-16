import { useEffect, useMemo, useRef } from 'react';
import { formatDuration, plural } from '../../domain/behavior';
import { resolveAgentDisplay, useOfficeStore } from '../store';
import { Avatar } from './Avatar';
import { buildAttentionQueue, type AttentionReason } from './hudLogic';
import { IconAlert, IconClose } from './Icons';
import { useNow } from './useNow';

interface AttentionPanelProps {
  onClose: () => void;
  onSelect: (id: string) => void;
}

const REASON_TONE: Record<AttentionReason, 'amber' | 'blue' | 'slate'> = {
  blocked: 'amber',
  unread: 'blue',
  stale: 'slate',
};

export function AttentionPanel({ onClose, onSelect }: AttentionPanelProps) {
  const agents = useOfficeStore((state) => state.agents);
  const config = useOfficeStore((state) => state.config);
  const now = useNow(30_000);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  const queue = useMemo(
    () =>
      buildAttentionQueue(agents, now, {
        resolveName: (agent) => resolveAgentDisplay(config, agent).name,
      }),
    [agents, config, now],
  );

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => {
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

  return (
    <div className="hud-modal-overlay">
      <button
        type="button"
        className="hud-modal-scrim"
        onClick={onClose}
        aria-label="Fechar central de atenção"
        tabIndex={-1}
      />
      <div
        className="hud-modal attention-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="attention-title"
      >
        <header className="hud-modal__head">
          <span className="hud-modal__icon hud-modal__icon--amber" aria-hidden="true">
            <IconAlert size={18} />
          </span>
          <div className="hud-modal__titles">
            <h2 id="attention-title" className="hud-modal__title">
              Central de atenção
            </h2>
            <p className="hud-modal__subtitle">
              Bloqueados e não lidas primeiro, depois agentes parados há muito tempo.
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Fechar central de atenção"
            title="Fechar (Esc)"
          >
            <IconClose size={16} />
          </button>
        </header>

        <div className="hud-modal__body">
          {queue.length === 0 ? (
            <p className="hud-empty">
              Nenhum agente precisa de atenção agora. Tudo tranquilo no escritório.
            </p>
          ) : (
            <>
              <p className="hud-modal__count">
                {plural(queue.length, 'agente pede', 'agentes pedem')} atenção
              </p>
              <ol className="attention-list">
                {queue.map((item, index) => {
                  const display = resolveAgentDisplay(config, item.agent);
                  return (
                    <li key={item.agent.id}>
                      <button
                        type="button"
                        className={`attention-item tone-${REASON_TONE[item.reason]}`}
                        onClick={() => onSelect(item.agent.id)}
                        aria-label={`${display.name}: ${item.reasonLabel}. Selecionar e acompanhar.`}
                      >
                        <span className="attention-item__rank" aria-hidden="true">
                          {index + 1}
                        </span>
                        <Avatar name={display.name} hue={display.hue} size="sm" />
                        <span className="attention-item__body">
                          <span className="attention-item__top">
                            <span className="attention-item__name">{display.name}</span>
                            <span className="attention-item__reason">{item.reasonLabel}</span>
                          </span>
                          <span className="attention-item__meta">
                            {item.agent.role}
                            {item.elapsedMs !== null
                              ? ` · ${formatDuration(item.elapsedMs)} nesta situação`
                              : ''}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
