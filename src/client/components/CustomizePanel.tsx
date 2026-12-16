import { useEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  MAX_AGENT_ALIAS,
  MAX_IDENTITY_NAME,
  MAX_IDENTITY_SUBTITLE,
  MAX_ROOM_NAME,
  OFFICE_THEME_IDS,
  PLANT_STYLES,
  ROOM_KEYS,
  RUG_STYLES,
  SOFA_COLORS,
  validateOfficeConfig,
  type OfficeConfig,
  type OfficeThemeId,
  type PlantStyle,
  type RoomKey,
  type RugStyle,
  type SofaColor,
} from '../../shared/officeConfig';
import { configFilename, serializeConfig, useOfficeStore } from '../store';
import { Avatar } from './Avatar';
import {
  IconAlert,
  IconClose,
  IconDownload,
  IconRefresh,
  IconSliders,
  IconUpload,
} from './Icons';

interface CustomizePanelProps {
  onClose: () => void;
}

const THEME_OPTIONS: { id: OfficeThemeId; label: string; swatch: string }[] = [
  { id: 'classic', label: 'Clássico', swatch: 'linear-gradient(135deg, #5eead4, #38bdf8 55%, #f8b37a)' },
  { id: 'dusk', label: 'Crepúsculo', swatch: 'linear-gradient(135deg, #f472b6, #fb923c 55%, #4c1d95)' },
  { id: 'night', label: 'Noite', swatch: 'linear-gradient(135deg, #1e293b, #334155 55%, #60a5fa)' },
  { id: 'pastel', label: 'Pastel', swatch: 'linear-gradient(135deg, #fbcfe8, #bfdbfe 55%, #fde68a)' },
];

const PLANT_LABELS: Record<PlantStyle, string> = {
  none: 'Nenhuma',
  simple: 'Simples',
  lush: 'Exuberante',
};

const RUG_LABELS: Record<RugStyle, string> = {
  classic: 'Clássico',
  modern: 'Moderno',
  none: 'Nenhum',
};

const SOFA_OPTIONS: { id: SofaColor; label: string; color: string }[] = [
  { id: 'teal', label: 'Verde-água', color: '#2bbf97' },
  { id: 'terracotta', label: 'Terracota', color: '#c96a4b' },
  { id: 'navy', label: 'Marinho', color: '#34507a' },
  { id: 'sand', label: 'Areia', color: '#d8bd8f' },
];

const ROOM_LABELS: Record<RoomKey, string> = {
  work: 'Trabalho (mesas)',
  meeting: 'Reunião',
  lounge: 'Lounge',
  cafe: 'Copa',
  reception: 'Recepção',
};

const DECOR_TOGGLES: { key: keyof OfficeConfig['decor']; label: string }[] = [
  { key: 'wallArt', label: 'Quadros na parede' },
  { key: 'clock', label: 'Relógio de parede' },
  { key: 'floorLamp', label: 'Luminária de pé' },
  { key: 'bookshelves', label: 'Estantes' },
  { key: 'waterCooler', label: 'Bebedouro' },
  { key: 'fridge', label: 'Geladeira' },
];

function hueSwatch(hue: number): CSSProperties {
  return { background: `linear-gradient(150deg, hsl(${hue} 68% 64%), hsl(${hue} 56% 44%))` };
}

export function CustomizePanel({ onClose }: CustomizePanelProps) {
  const config = useOfficeStore((state) => state.config);
  const agents = useOfficeStore((state) => state.agents);
  const saveStatus = useOfficeStore((state) => state.saveStatus);
  const configError = useOfficeStore((state) => state.configError);
  const configDirty = useOfficeStore((state) => state.configDirty);
  const saveConfig = useOfficeStore((state) => state.saveConfig);
  const restoreDefaultConfig = useOfficeStore((state) => state.restoreDefaultConfig);
  const importConfigText = useOfficeStore((state) => state.importConfigText);
  const updateIdentity = useOfficeStore((state) => state.updateIdentity);
  const updateTheme = useOfficeStore((state) => state.updateTheme);
  const updateDecor = useOfficeStore((state) => state.updateDecor);
  const updateRoom = useOfficeStore((state) => state.updateRoom);
  const setAgentOverride = useOfficeStore((state) => state.setAgentOverride);
  const clearAgentOverride = useOfficeStore((state) => state.clearAgentOverride);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [importFeedback, setImportFeedback] = useState<{
    tone: 'good' | 'bad';
    message: string;
    issues?: string[];
  } | null>(null);

  const saving = saveStatus === 'saving';
  const localValidation = useMemo(() => validateOfficeConfig(config), [config]);
  const localIssues = localValidation.ok ? [] : localValidation.issues;
  const hasAgents = agents.length > 0;
  const agentIds = useMemo(() => new Set(agents.map((agent) => agent.id)), [agents]);
  const extraOverrides = useMemo(
    () => Object.entries(config.agents).filter(([id]) => !agentIds.has(id)),
    [config.agents, agentIds],
  );

  // Foco inicial no painel + restauração do foco ao fechar.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => {
      if (previous && typeof previous.focus === 'function') previous.focus();
    };
  }, []);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const panel = panelRef.current;
    if (!panel) return;
    const focusables = Array.from(
      panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const handleSave = () => {
    setImportFeedback(null);
    void saveConfig();
  };

  const handleRestore = () => {
    setImportFeedback(null);
    void restoreDefaultConfig();
  };

  const handleExport = () => {
    const blob = new Blob([serializeConfig(config)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = configFilename(config);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const handleImportClick = () => {
    fileRef.current?.click();
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const result = importConfigText(text);
      if (result.ok) {
        setImportFeedback({
          tone: 'good',
          message: 'Configuração importada e aplicada no HUD. Clique em Salvar para persistir.',
        });
      } else {
        setImportFeedback({
          tone: 'bad',
          message: result.message,
          issues: result.issues,
        });
      }
    } catch {
      setImportFeedback({
        tone: 'bad',
        message: 'Não foi possível ler o arquivo selecionado.',
        issues: ['Tente novamente com um arquivo JSON exportado pelo Escritório Virtual.'],
      });
    }
  };

  const statusText = saving
    ? 'Salvando…'
    : saveStatus === 'saved'
      ? 'Salvo'
      : saveStatus === 'error'
        ? 'Erro ao salvar'
        : configDirty
          ? 'Alterações não salvas'
          : 'Tudo salvo';

  return (
    <div className="customize-overlay" onKeyDown={handleKeyDown}>
      <button
        type="button"
        className="customize-scrim"
        onClick={onClose}
        aria-label="Fechar personalização"
        tabIndex={-1}
      />
      <div
        ref={panelRef}
        className="customize-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="customize-title"
      >
        <header className="customize-head">
          <div className="customize-head__title">
            <span className="customize-head__icon" aria-hidden="true">
              <IconSliders size={18} />
            </span>
            <div>
              <h2 id="customize-title" className="customize-title">
                Personalizar escritório
              </h2>
              <p className="customize-subtitle">As mudanças aparecem na hora no HUD e no escritório.</p>
            </div>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Fechar personalização"
            title="Fechar (Esc)"
          >
            <IconClose size={16} />
          </button>
        </header>

        <div className="customize-body">
          {/* Identidade */}
          <section className="customize-section" aria-labelledby="customize-identity">
            <h3 id="customize-identity" className="customize-section__title">
              Identidade
            </h3>
            <div className="field-grid">
              <label className="field">
                <span className="field__label">Nome do escritório</span>
                <input
                  type="text"
                  className="field__input"
                  value={config.identity.name}
                  maxLength={MAX_IDENTITY_NAME}
                  onChange={(event) => updateIdentity({ name: event.target.value })}
                  autoComplete="off"
                  aria-describedby="identity-name-count"
                />
                <span id="identity-name-count" className="field__hint">
                  {config.identity.name.length}/{MAX_IDENTITY_NAME}
                </span>
              </label>
              <label className="field">
                <span className="field__label">Subtítulo</span>
                <input
                  type="text"
                  className="field__input"
                  value={config.identity.subtitle}
                  maxLength={MAX_IDENTITY_SUBTITLE}
                  onChange={(event) => updateIdentity({ subtitle: event.target.value })}
                  autoComplete="off"
                  aria-describedby="identity-subtitle-count"
                />
                <span id="identity-subtitle-count" className="field__hint">
                  {config.identity.subtitle.length}/{MAX_IDENTITY_SUBTITLE}
                </span>
              </label>
            </div>
          </section>

          {/* Tema */}
          <section className="customize-section" aria-labelledby="customize-theme">
            <h3 id="customize-theme" className="customize-section__title">
              Tema
            </h3>
            <div className="choice-row choice-row--themes" role="radiogroup" aria-labelledby="customize-theme">
              {OFFICE_THEME_IDS.map((themeId) => {
                const option = THEME_OPTIONS.find((entry) => entry.id === themeId)!;
                const checked = config.appearance.theme === themeId;
                return (
                  <label key={themeId} className={`choice choice--theme${checked ? ' is-checked' : ''}`}>
                    <input
                      type="radio"
                      name="office-theme"
                      className="choice__input"
                      value={themeId}
                      checked={checked}
                      onChange={() => updateTheme(themeId)}
                    />
                    <span className="theme-swatch" style={{ background: option.swatch }} aria-hidden="true" />
                    <span className="choice__label">{option.label}</span>
                  </label>
                );
              })}
            </div>
          </section>

          {/* Decoração */}
          <section className="customize-section" aria-labelledby="customize-decor">
            <h3 id="customize-decor" className="customize-section__title">
              Decoração
            </h3>

            <div className="field-grid">
              <div className="field" role="radiogroup" aria-labelledby="plants-label">
                <span id="plants-label" className="field__label">
                  Plantas
                </span>
                <div className="choice-row">
                  {PLANT_STYLES.map((style) => (
                    <label
                      key={style}
                      className={`choice choice--pill${config.decor.plants === style ? ' is-checked' : ''}`}
                    >
                      <input
                        type="radio"
                        name="decor-plants"
                        className="choice__input"
                        value={style}
                        checked={config.decor.plants === style}
                        onChange={() => updateDecor({ plants: style })}
                      />
                      <span className="choice__label">{PLANT_LABELS[style]}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="field" role="radiogroup" aria-labelledby="rugs-label">
                <span id="rugs-label" className="field__label">
                  Tapetes
                </span>
                <div className="choice-row">
                  {RUG_STYLES.map((style) => (
                    <label
                      key={style}
                      className={`choice choice--pill${config.decor.rugs === style ? ' is-checked' : ''}`}
                    >
                      <input
                        type="radio"
                        name="decor-rugs"
                        className="choice__input"
                        value={style}
                        checked={config.decor.rugs === style}
                        onChange={() => updateDecor({ rugs: style })}
                      />
                      <span className="choice__label">{RUG_LABELS[style]}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="field" role="radiogroup" aria-labelledby="sofa-label">
              <span id="sofa-label" className="field__label">
                Cor do sofá
              </span>
              <div className="choice-row choice-row--swatches">
                {SOFA_COLORS.map((color) => {
                  const option = SOFA_OPTIONS.find((entry) => entry.id === color)!;
                  const checked = config.decor.sofaColor === color;
                  return (
                    <label
                      key={color}
                      className={`choice choice--swatch${checked ? ' is-checked' : ''}`}
                      title={option.label}
                    >
                      <input
                        type="radio"
                        name="decor-sofa"
                        className="choice__input"
                        value={color}
                        checked={checked}
                        onChange={() => updateDecor({ sofaColor: color })}
                      />
                      <span
                        className="sofa-swatch"
                        style={{ background: option.color }}
                        aria-hidden="true"
                      />
                      <span className="choice__label">{option.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="toggle-grid">
              {DECOR_TOGGLES.map((item) => {
                const checked = Boolean(config.decor[item.key]);
                return (
                  <label key={item.key} className="toggle-row">
                    <span className="toggle-row__label">{item.label}</span>
                    <input
                      type="checkbox"
                      className="toggle-input"
                      checked={checked}
                      onChange={(event) => updateDecor({ [item.key]: event.target.checked })}
                    />
                  </label>
                );
              })}
            </div>
          </section>

          {/* Salas */}
          <section className="customize-section" aria-labelledby="customize-rooms">
            <h3 id="customize-rooms" className="customize-section__title">
              Nomes das salas
            </h3>
            <div className="field-grid">
              {ROOM_KEYS.map((key) => {
                const inputId = `room-${key}`;
                const value = config.rooms[key];
                return (
                  <label key={key} className="field" htmlFor={inputId}>
                    <span className="field__label" id={`${inputId}-label`}>
                      {ROOM_LABELS[key]}
                    </span>
                    <input
                      id={inputId}
                      type="text"
                      className="field__input"
                      value={value}
                      maxLength={MAX_ROOM_NAME}
                      onChange={(event) => updateRoom(key, event.target.value)}
                      autoComplete="off"
                      aria-describedby={`${inputId}-count`}
                    />
                    <span id={`${inputId}-count`} className="field__hint">
                      {value.length}/{MAX_ROOM_NAME}
                    </span>
                  </label>
                );
              })}
            </div>
          </section>

          {/* Agentes */}
          <section className="customize-section" aria-labelledby="customize-agents">
            <h3 id="customize-agents" className="customize-section__title">
              Agentes
            </h3>
            <p className="customize-section__hint">
              Defina um apelido e a matiz da camiseta de cada agente. Campos vazios usam o padrão.
            </p>
            {hasAgents ? (
              <ul className="agent-custom-list">
                {agents.map((agent) => {
                  const override = config.agents[agent.id];
                  const aliasValue = override?.alias ?? '';
                  const hueValue = override?.hue ?? agent.hue;
                  const effectiveName = aliasValue.trim() || agent.name;
                  const hasOverride =
                    override?.alias !== undefined || override?.hue !== undefined;
                  const aliasId = `agent-alias-${agent.id}`;
                  const hueId = `agent-hue-${agent.id}`;
                  return (
                    <li key={agent.id} className="agent-custom-item">
                      <div className="agent-custom-item__head">
                        <Avatar name={effectiveName} hue={hueValue} size="sm" />
                        <div className="agent-custom-item__ident">
                          <span className="agent-custom-item__name">{agent.name}</span>
                          <span className="agent-custom-item__role">{agent.role}</span>
                        </div>
                        <button
                          type="button"
                          className="btn btn--small"
                          onClick={() => clearAgentOverride(agent.id)}
                          disabled={!hasOverride || saving}
                        >
                          Limpar
                        </button>
                      </div>
                      <div className="agent-custom-item__fields">
                        <label className="field" htmlFor={aliasId}>
                          <span className="field__label">Apelido</span>
                          <input
                            id={aliasId}
                            type="text"
                            className="field__input"
                            value={aliasValue}
                            maxLength={MAX_AGENT_ALIAS}
                            placeholder={agent.name}
                            autoComplete="off"
                            onChange={(event) =>
                              setAgentOverride(agent.id, { alias: event.target.value })
                            }
                          />
                        </label>
                        <label className="field" htmlFor={hueId}>
                          <span className="field__label">
                            Cor da camiseta
                            <span className="hue-preview" style={hueSwatch(hueValue)} aria-hidden="true" />
                            <span className="hue-value">{Math.round(hueValue)}°</span>
                          </span>
                          <input
                            id={hueId}
                            type="range"
                            className="hue-range"
                            min={0}
                            max={359}
                            step={1}
                            value={hueValue}
                            aria-valuetext={`${Math.round(hueValue)} graus`}
                            onChange={(event) =>
                              setAgentOverride(agent.id, { hue: Number(event.target.value) })
                            }
                          />
                        </label>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="customize-empty">
                Nenhum agente disponível na fonte atual. Assim que houver agentes, eles aparecem
                aqui para personalização.
              </p>
            )}

            {extraOverrides.length > 0 ? (
              <div className="extra-overrides">
                <p className="customize-section__hint">
                  Personalizações salvas para agentes que não estão na fonte atual:
                </p>
                <ul className="extra-overrides__list">
                  {extraOverrides.map(([id, override]) => (
                    <li key={id} className="extra-overrides__item">
                      <span className="extra-overrides__text">
                        <strong>{id}</strong>
                        {override.alias ? ` · ${override.alias}` : ''}
                        {typeof override.hue === 'number' ? ` · ${override.hue}°` : ''}
                      </span>
                      <button
                        type="button"
                        className="btn btn--small"
                        onClick={() => clearAgentOverride(id)}
                        disabled={saving}
                      >
                        Limpar
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>

          {/* Importar / exportar */}
          <section className="customize-section" aria-labelledby="customize-io">
            <h3 id="customize-io" className="customize-section__title">
              Backup da configuração
            </h3>
            <div className="io-actions">
              <button type="button" className="btn" onClick={handleExport} disabled={saving}>
                <IconDownload size={15} />
                Exportar JSON
              </button>
              <button type="button" className="btn" onClick={handleImportClick} disabled={saving}>
                <IconUpload size={15} />
                Importar JSON
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) => void handleFileChange(event)}
              />
            </div>
            {importFeedback ? (
              <div
                className={`customize-feedback tone-${importFeedback.tone === 'good' ? 'green' : 'red'}`}
                role={importFeedback.tone === 'bad' ? 'alert' : 'status'}
              >
                {importFeedback.tone === 'bad' ? (
                  <IconAlert size={14} className="customize-feedback__icon" />
                ) : null}
                <div className="customize-feedback__body">
                  <p className="customize-feedback__text">{importFeedback.message}</p>
                  {importFeedback.issues && importFeedback.issues.length > 0 ? (
                    <ul className="customize-feedback__issues">
                      {importFeedback.issues.map((issue, index) => (
                        <li key={`${index}-${issue}`}>{issue}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </div>
            ) : null}
          </section>
        </div>

        <footer className="customize-foot">
          <div className="customize-foot__status">
            <span
              className={`save-status save-status--${saving ? 'saving' : saveStatus}`}
              role="status"
              aria-live="polite"
            >
              <span className="save-status__dot" aria-hidden="true" />
              {statusText}
            </span>
            {saveStatus === 'error' && configError ? (
              <p className="customize-error" role="alert">
                {configError}
              </p>
            ) : null}
            {saveStatus !== 'error' && localIssues.length > 0 ? (
              <p className="customize-error" role="alert">
                {localIssues.join(' ')}
              </p>
            ) : null}
          </div>
          <div className="customize-foot__actions">
            <button
              type="button"
              className="btn"
              onClick={handleRestore}
              disabled={saving}
              title="Restaura a configuração padrão e salva"
            >
              <IconRefresh size={15} />
              Restaurar padrão
            </button>
            <button type="button" className="btn" onClick={onClose} disabled={saving}>
              Fechar
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={handleSave}
              disabled={saving || localIssues.length > 0 || !configDirty}
            >
              {saving ? 'Salvando…' : 'Salvar'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
