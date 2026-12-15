import type { SourceId, SourceInfo } from '../../shared/types';

interface SourceSwitchProps {
  sources: SourceInfo[];
  activeId: SourceId | null;
  onSelect: (id: SourceId) => void;
}

const OPTIONS: { id: SourceId; fallbackLabel: string }[] = [
  { id: 'openbot', fallbackLabel: 'OpenBot' },
  { id: 'demo', fallbackLabel: 'Demonstração' },
];

export function SourceSwitch({ sources, activeId, onSelect }: SourceSwitchProps) {
  return (
    <div className="source-switch" role="group" aria-label="Fonte de dados">
      {OPTIONS.map((option) => {
        const info = sources.find((source) => source.id === option.id);
        const label = info?.label ?? option.fallbackLabel;
        const available = info?.available ?? false;
        const pressed = activeId === option.id;
        const detail = info?.detail;
        const title = detail
          ? `${label}: ${detail}`
          : !info
            ? `${label}: carregando informações da fonte…`
            : available
              ? `${label}: disponível`
              : `${label}: indisponível`;

        return (
          <button
            key={option.id}
            type="button"
            className="source-option"
            data-source={option.id}
            aria-pressed={pressed}
            title={title}
            onClick={() => onSelect(option.id)}
          >
            <span
              className={`source-option__dot ${
                info ? (available ? 'is-available' : 'is-unavailable') : 'is-pending'
              }`}
              aria-hidden="true"
            />
            <span className="source-option__label">{label}</span>
            {info && !available ? <span className="sr-only"> (indisponível)</span> : null}
          </button>
        );
      })}
    </div>
  );
}
