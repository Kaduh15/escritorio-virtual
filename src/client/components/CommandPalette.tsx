import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { resolveBehavior, plural } from '../../domain/behavior';
import { resolveAgentDisplay, useOfficeStore } from '../store';
import { Avatar } from './Avatar';
import { cleanText } from '../../domain/behavior';
import { filterAgents } from './hudLogic';
import { IconClose, IconSearch } from './Icons';

interface CommandPaletteProps {
  onClose: () => void;
  onSelect: (id: string) => void;
}

export function CommandPalette({ onClose, onSelect }: CommandPaletteProps) {
  const agents = useOfficeStore((state) => state.agents);
  const config = useOfficeStore((state) => state.config);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  const results = useMemo(
    () =>
      filterAgents(agents, {
        query,
        chip: 'all',
        aliasFor: (id) => getAlias(config.agents[id]?.alias),
      }),
    [agents, config, query],
  );

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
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

  const safeIndex = results.length === 0 ? 0 : Math.min(activeIndex, results.length - 1);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (results.length > 0) setActiveIndex((safeIndex + 1) % results.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (results.length > 0) setActiveIndex((safeIndex - 1 + results.length) % results.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = results[safeIndex];
      if (target) onSelect(target.id);
    }
  };

  return (
    <div className="hud-modal-overlay">
      <button
        type="button"
        className="hud-modal-scrim"
        onClick={onClose}
        aria-label="Fechar busca de agentes"
        tabIndex={-1}
      />
      <div
        className="hud-modal command-palette"
        role="dialog"
        aria-modal="true"
        aria-labelledby="command-palette-title"
      >
        <header className="hud-modal__head command-palette__head">
          <span className="hud-modal__icon hud-modal__icon--blue" aria-hidden="true">
            <IconSearch size={18} />
          </span>
          <div className="hud-modal__titles">
            <h2 id="command-palette-title" className="hud-modal__title">
              Pular para agente
            </h2>
            <p className="hud-modal__subtitle">
              Digite nome, alias, papel, tarefa ou status. Use ↑ ↓ e Enter.
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Fechar busca de agentes"
            title="Fechar (Esc)"
          >
            <IconClose size={16} />
          </button>
        </header>

        <div className="command-palette__search">
          <IconSearch size={15} className="command-palette__search-icon" />
          <input
            ref={inputRef}
            type="search"
            className="command-palette__input"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Buscar agente…"
            aria-label="Buscar agente para pular"
            aria-controls="command-palette-results"
            aria-activedescendant={
              results.length > 0 ? `palette-agent-${results[safeIndex]?.id}` : undefined
            }
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="command-palette__kbd">Esc</kbd>
        </div>

        <div className="hud-modal__body command-palette__body">
          {results.length === 0 ? (
            <p className="hud-empty">Nenhum agente encontrado.</p>
          ) : (
            <>
              <p className="hud-modal__count">
                {plural(results.length, 'agente encontrado', 'agentes encontrados')}
              </p>
              <ul id="command-palette-results" className="palette-list" role="listbox">
                {results.map((agent, index) => {
                  const display = resolveAgentDisplay(config, agent);
                  const behavior = resolveBehavior(agent);
                  const active = index === safeIndex;
                  const task = cleanText(agent.currentTask, 80);
                  return (
                    <li key={agent.id} role="option" aria-selected={active}>
                      <button
                        id={`palette-agent-${agent.id}`}
                        type="button"
                        className={`palette-item${active ? ' is-active' : ''}`}
                        onClick={() => onSelect(agent.id)}
                        onMouseEnter={() => setActiveIndex(index)}
                      >
                        <Avatar name={display.name} hue={display.hue} size="sm" />
                        <span className="palette-item__body">
                          <span className="palette-item__top">
                            <span className="palette-item__name">{display.name}</span>
                            <span className="palette-item__role">{agent.role}</span>
                          </span>
                          <span className="palette-item__meta">
                            {behavior.label}
                            {task ? ` · ${task}` : ''}
                          </span>
                        </span>
                        <span className={`palette-item__dot tone-${behavior.tone}`} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function getAlias(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}
