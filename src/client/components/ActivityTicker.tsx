import { cleanText } from '../../domain/behavior';
import type { EventTone } from '../../shared/types';
import { useOfficeStore } from '../store';
import { RelativeTime } from './Timers';

const VISIBLE_EVENTS = 5;

const TONE_CLASS: Record<EventTone, 'blue' | 'green' | 'amber' | 'red'> = {
  info: 'blue',
  good: 'green',
  warn: 'amber',
  bad: 'red',
};

export function ActivityTicker() {
  const events = useOfficeStore((state) => state.events);
  const visible = events.slice(0, VISIBLE_EVENTS);

  return (
    <section className="ticker" aria-label="Atividade recente">
      <header className="ticker__head">
        <span className="ticker__live" aria-hidden="true" />
        <h2 className="ticker__title">Atividade recente</h2>
      </header>

      {visible.length === 0 ? (
        <p className="ticker__empty">Sem atividades ainda.</p>
      ) : (
        <ol className="ticker__list">
          {visible.map((event, index) => {
            const tone = TONE_CLASS[event.tone] ?? 'blue';
            const name = cleanText(event.agentName, 40) ?? event.agentName;
            const text = cleanText(event.text, 140) ?? event.text;
            return (
              <li
                key={event.id}
                className={`ticker-item tone-${tone}${index === 0 ? ' ticker-item--latest' : ''}`}
              >
                <span className="ticker-item__dot" aria-hidden="true" />
                <p className="ticker-item__text">
                  <strong className="ticker-item__name">{name}</strong> {text}
                </p>
                <RelativeTime at={event.at} className="ticker-item__time" />
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
