import { useOfficeStore } from '../store';
import { IconAlert, IconMonitor, IconRefresh } from './Icons';

const FALLBACK_ERROR = 'O servidor não respondeu. Verifique se a API está em execução e tente novamente.';
const CONNECTING_DETAIL = 'Abrindo o canal de atualizações em tempo real.';
const EMPTY_LIVE_DETAIL = 'O OpenBot está conectado, mas nenhum agente foi criado ainda.';
const EMPTY_LIVE_HINT = 'Crie um agente no OpenBot para vê-lo trabalhar aqui ou explore a demonstração enquanto isso.';
const EMPTY_DEMO_DETAIL = 'A fonte de demonstração ainda não enviou agentes. Tente atualizar em instantes.';

const LOADER_BLOCKS = [0, 1, 2, 3, 4];

type OverlayKind = 'error' | 'connecting' | 'empty-live' | 'empty-demo';

interface OverlayState {
  kind: OverlayKind;
  tone: 'red' | 'amber' | 'blue' | 'violet';
  title: string;
  detail: string;
  hint?: string;
}

export function EmptyState() {
  const booting = useOfficeStore((state) => state.booting);
  const connection = useOfficeStore((state) => state.connection);
  const source = useOfficeStore((state) => state.source);
  const sourceId = useOfficeStore((state) => state.sourceId);
  const sources = useOfficeStore((state) => state.sources);
  const defaultSource = useOfficeStore((state) => state.defaultSource);
  const agentCount = useOfficeStore((state) => state.agents.length);
  const hasSnapshot = useOfficeStore((state) => state.hasSnapshot);
  const connectionError = useOfficeStore((state) => state.connectionError);
  const fatalError = useOfficeStore((state) => state.fatalError);
  const retry = useOfficeStore((state) => state.retry);
  const setSource = useOfficeStore((state) => state.setSource);

  const activeId = sourceId ?? source?.id ?? defaultSource;
  const isDemo = activeId === 'demo';
  const activeInfo = sources.find((entry) => entry.id === activeId) ?? source;
  const openbotLabel = sources.find((entry) => entry.id === 'openbot')?.label ?? 'OpenBot';

  let overlay: OverlayState | null = null;

  const unavailable = connection === 'open' && source !== null && !source.available && agentCount === 0;

  if (connection === 'error' || fatalError || unavailable) {
    const title = isDemo
      ? 'Não foi possível carregar a demonstração'
      : `Não foi possível falar com o ${openbotLabel}`;
    let detail: string;
    if (connection === 'error') {
      detail = connectionError ?? FALLBACK_ERROR;
    } else {
      detail = connectionError ?? source?.detail ?? activeInfo?.detail ?? FALLBACK_ERROR;
    }
    overlay = { kind: 'error', tone: 'red', title, detail };
  } else if (
    (booting || connection === 'loading' || connection === 'connecting') &&
    (!hasSnapshot || agentCount === 0)
  ) {
    overlay = {
      kind: 'connecting',
      tone: 'amber',
      title: isDemo ? 'Conectando à demonstração…' : `Conectando ao ${openbotLabel}…`,
      detail: CONNECTING_DETAIL,
    };
  } else if (connection === 'open' && agentCount === 0) {
    if (isDemo || source?.mode === 'demo') {
      overlay = {
        kind: 'empty-demo',
        tone: 'violet',
        title: 'Nenhum agente na demonstração',
        detail: EMPTY_DEMO_DETAIL,
      };
    } else {
      overlay = {
        kind: 'empty-live',
        tone: 'blue',
        title: 'Nenhum agente por aqui ainda',
        detail: source?.detail ?? activeInfo?.detail ?? EMPTY_LIVE_DETAIL,
        hint: EMPTY_LIVE_HINT,
      };
    }
  }

  if (!overlay) return null;

  const isError = overlay.kind === 'error';

  return (
    <div className="center-overlay">
      <section
        className={`state-card tone-${overlay.tone}`}
        role={isError ? 'alert' : 'status'}
        aria-live={isError ? 'assertive' : 'polite'}
      >
        {overlay.kind === 'connecting' ? (
          <span className="state-card__icon">
            <span className="pixel-loader" aria-hidden="true">
              {LOADER_BLOCKS.map((block) => (
                <span key={block} className="pixel-loader__block" />
              ))}
            </span>
          </span>
        ) : (
          <span className="state-card__icon">
            {isError ? <IconAlert size={26} /> : <IconMonitor size={26} />}
          </span>
        )}

        <h2 className="state-card__title">{overlay.title}</h2>
        <p className="state-card__text">{overlay.detail}</p>
        {overlay.hint ? <p className="state-card__hint">{overlay.hint}</p> : null}

        {overlay.kind === 'error' ? (
          <div className="state-card__actions">
            <button type="button" className="btn btn--primary" onClick={retry}>
              <IconRefresh size={15} />
              Tentar novamente
            </button>
            {!isDemo ? (
              <button type="button" className="btn" onClick={() => setSource('demo')}>
                Ver demonstração
              </button>
            ) : null}
          </div>
        ) : null}

        {overlay.kind === 'empty-live' ? (
          <div className="state-card__actions">
            <button type="button" className="btn btn--primary" onClick={() => setSource('demo')}>
              Ver demonstração
            </button>
            <button type="button" className="btn" onClick={retry}>
              <IconRefresh size={15} />
              Atualizar
            </button>
          </div>
        ) : null}

        {overlay.kind === 'empty-demo' ? (
          <div className="state-card__actions">
            <button type="button" className="btn btn--primary" onClick={retry}>
              <IconRefresh size={15} />
              Atualizar
            </button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
