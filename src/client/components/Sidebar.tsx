import { memo, useMemo } from 'react';
import {
  groupLabel,
  plural,
  resolveBehavior,
  type Tone,
} from '../../domain/behavior';
import { getAgentOverride, type AgentOverride } from '../../shared/officeConfig';
import type { AgentSnapshot, SourceId, SourceInfo } from '../../shared/types';
import type { ConnectionStatus } from '../store';
import { useOfficeStore } from '../store';
import { Avatar } from './Avatar';
import { IconAlert, IconClose, IconPanelLeft, IconSliders, LogoMark } from './Icons';
import { SourceSwitch } from './SourceSwitch';
import { Clock } from './Timers';

interface SidebarProps {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onSelectAgent: (id: string) => void;
  onOpenCustomize: () => void;
}

const GROUP_ORDER: { label: string; tone: Tone }[] = [
  { label: 'Trabalhando', tone: 'green' },
  { label: 'Aguardando você', tone: 'amber' },
  { label: 'Em reunião', tone: 'violet' },
  { label: 'Disponíveis', tone: 'blue' },
  { label: 'Ociosos', tone: 'slate' },
  { label: 'Reiniciando', tone: 'amber' },
  { label: 'Ausentes', tone: 'slate' },
];

interface AgentGroup {
  label: string;
  tone: Tone;
  agents: AgentSnapshot[];
}

function buildGroups(agents: AgentSnapshot[]): AgentGroup[] {
  const groups = new Map<string, AgentGroup>();
  for (const agent of agents) {
    const behavior = resolveBehavior(agent);
    const label = groupLabel(behavior, agent);
    const existing = groups.get(label);
    if (existing) {
      existing.agents.push(agent);
    } else {
      groups.set(label, { label, tone: behavior.tone, agents: [agent] });
    }
  }
  const ordered: AgentGroup[] = [];
  for (const entry of GROUP_ORDER) {
    const group = groups.get(entry.label);
    if (group) {
      ordered.push({ ...group, tone: entry.tone });
      groups.delete(entry.label);
    }
  }
  // Rótulos inesperados não somem: entram no fim, na ordem em que chegaram.
  for (const group of groups.values()) ordered.push(group);
  return ordered;
}

function slugify(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

function headingIdFor(group: AgentGroup, index: number): string {
  return `grupo-${slugify(group.label) || index}-${index}`;
}

function GroupHeading({ group, headingId }: { group: AgentGroup; headingId: string }) {
  return (
    <h2 className="agent-group__head" id={headingId}>
      <span className={`group-dot tone-${group.tone}`} aria-hidden="true" />
      <span className="agent-group__label">{group.label}</span>
      <span className="agent-group__count">{group.agents.length}</span>
    </h2>
  );
}

interface AgentRowProps {
  agent: AgentSnapshot;
  override?: AgentOverride;
  selected: boolean;
  onSelect: (id: string) => void;
}

const AgentRow = memo(function AgentRow({ agent, override, selected, onSelect }: AgentRowProps) {
  const behavior = resolveBehavior(agent);
  const unread = agent.unreadCount > 0 ? agent.unreadCount : 0;
  const unreadLabel = plural(unread, 'mensagem não lida', 'mensagens não lidas');
  const alias = override?.alias?.trim();
  const displayName = alias ? alias : agent.name;
  const displayHue = typeof override?.hue === 'number' ? override.hue : agent.hue;
  return (
    <button
      type="button"
      className="agent-row"
      aria-pressed={selected}
      aria-label={alias ? `${alias} (${agent.name}) — ${behavior.note}` : undefined}
      title={behavior.note}
      onClick={() => onSelect(agent.id)}
    >
      <Avatar name={displayName} hue={displayHue} size="sm" />
      <span className="agent-row__body">
        <span className="agent-row__top">
          <span className="agent-row__name" title={alias ? `${alias} (${agent.name})` : undefined}>
            {displayName}
          </span>
          <span className="agent-row__role">{agent.role}</span>
        </span>
        <span className="agent-row__note">{behavior.note}</span>
      </span>
      {unread > 0 ? (
        <span className="unread-badge" title={unreadLabel} aria-label={unreadLabel}>
          {unread > 99 ? '99+' : unread}
        </span>
      ) : null}
    </button>
  );
});

interface StatusBadgeInfo {
  label: string;
  tone: 'green' | 'violet' | 'amber' | 'red';
  pulse: boolean;
}

function resolveStatusBadge(
  connection: ConnectionStatus,
  source: SourceInfo | null,
  fatalError: boolean,
): StatusBadgeInfo {
  if (connection === 'error' || fatalError) {
    return { label: 'Offline', tone: 'red', pulse: false };
  }
  if (connection === 'open') {
    if (source?.mode === 'demo') return { label: 'Demonstração', tone: 'violet', pulse: true };
    // Conectado ao SSE, mas a fonte ao vivo está indisponível (ex.: banco ausente/ilegível).
    if (source && source.available === false) return { label: 'Indisponível', tone: 'amber', pulse: false };
    return { label: 'Ao vivo', tone: 'green', pulse: true };
  }
  return { label: 'Conectando…', tone: 'amber', pulse: true };
}

interface NoticeProps {
  tone: 'red' | 'amber';
  text: string;
  onDismiss?: () => void;
}

function Notice({ tone, text, onDismiss }: NoticeProps) {
  return (
    <div className={`notice tone-${tone}`} role="status">
      <IconAlert size={14} className="notice__icon" />
      <p className="notice__text">{text}</p>
      {onDismiss ? (
        <button
          type="button"
          className="notice__close"
          onClick={onDismiss}
          aria-label="Dispensar aviso"
          title="Dispensar aviso"
        >
          <IconClose size={12} />
        </button>
      ) : null}
    </div>
  );
}

export function Sidebar({ open, onOpen, onClose, onSelectAgent, onOpenCustomize }: SidebarProps) {
  const config = useOfficeStore((state) => state.config);
  const sources = useOfficeStore((state) => state.sources);
  const source = useOfficeStore((state) => state.source);
  const sourceId = useOfficeStore((state) => state.sourceId);
  const defaultSource = useOfficeStore((state) => state.defaultSource);
  const connection = useOfficeStore((state) => state.connection);
  const agents = useOfficeStore((state) => state.agents);
  const selectedAgentId = useOfficeStore((state) => state.selectedAgentId);
  const connectionError = useOfficeStore((state) => state.connectionError);
  const fatalError = useOfficeStore((state) => state.fatalError);
  const setSource = useOfficeStore((state) => state.setSource);
  const dismissError = useOfficeStore((state) => state.dismissError);

  const groups = useMemo(() => buildGroups(agents), [agents]);
  const activeId: SourceId | null = sourceId ?? source?.id ?? null;
  const activeInfo = sources.find((entry) => entry.id === activeId) ?? source;
  // O snapshot do SSE é a informação mais recente da fonte atual; na falta dele,
  // usa o descritor de /api/sources.
  const badgeSource = source ?? activeInfo;
  const badge = resolveStatusBadge(connection, badgeSource, fatalError);
  const mode = source?.mode ?? (activeId === 'demo' ? 'demo' : 'live');
  const identityName = config.identity.name.trim() || 'Escritório Virtual';
  const identitySubtitle =
    config.identity.subtitle.trim() ||
    (mode === 'demo' ? 'modo demonstração' : 'agentes do OpenBot ao vivo');

  // Com o escritório vazio, o cartão central já explica o problema; o aviso inline
  // só aparece quando há agentes ou durante uma reconexão que preservou os dados.
  const hasAgents = agents.length > 0;
  const nonFatalNotice =
    connectionError && connection === 'open' && !fatalError && hasAgents ? connectionError : null;
  const unavailableNotice =
    activeInfo && !activeInfo.available && activeInfo.detail && hasAgents ? activeInfo.detail : null;

  if (!open) {
    return (
      <div className="sidebar-reopen-group">
        <button
          type="button"
          className="sidebar-reopen"
          onClick={onOpen}
          aria-label="Abrir painel de agentes"
          aria-expanded={false}
          aria-controls="sidebar"
          title="Abrir painel de agentes"
        >
          <span className="brand-mark brand-mark--sm">
            <LogoMark size={18} />
          </span>
          <span className="sidebar-reopen__label">Agentes</span>
          {agents.length > 0 ? <span className="count-badge">{agents.length}</span> : null}
        </button>
        <button
          type="button"
          className="sidebar-reopen customize-reopen"
          onClick={onOpenCustomize}
          aria-label="Personalizar escritório"
          aria-haspopup="dialog"
          title="Personalizar escritório"
        >
          <IconSliders size={16} />
          <span className="sidebar-reopen__label">Personalizar</span>
        </button>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        className="sidebar-scrim"
        onClick={onClose}
        aria-label="Fechar painel de agentes"
        tabIndex={-1}
      />
      <aside id="sidebar" className="sidebar" aria-label="Painel de agentes">
        <div className="sidebar__head">
          <div className="brand">
            <span className="brand-mark">
              <LogoMark size={24} />
            </span>
            <div className="brand__text">
              <h1 className="brand__title" title={identityName}>
                {identityName}
              </h1>
              <p className="brand__subtitle" title={identitySubtitle}>
                {identitySubtitle}
              </p>
            </div>
          </div>

          <SourceSwitch sources={sources} activeId={activeId ?? defaultSource} onSelect={setSource} />

          {nonFatalNotice ? (
            <Notice tone="red" text={nonFatalNotice} onDismiss={dismissError} />
          ) : unavailableNotice ? (
            <Notice tone="amber" text={unavailableNotice} />
          ) : null}

          <div className="clock-row">
            <Clock />
            <div className="clock-row__meta">
              <span className={`status-badge tone-${badge.tone}`}>
                <span
                  className={`status-dot${badge.pulse ? ' status-dot--pulse' : ''}`}
                  aria-hidden="true"
                />
                {badge.label}
              </span>
              <span className="agent-count">{plural(agents.length, 'agente', 'agentes')}</span>
            </div>
          </div>
        </div>

        <div className="sidebar__rule" aria-hidden="true" />

        <div className="sidebar__list">
          {groups.length === 0 ? (
            <p className="sidebar__empty">Nenhum agente no momento.</p>
          ) : (
            groups.map((group, index) => {
              const headingId = headingIdFor(group, index);
              return (
                <section key={group.label} className="agent-group" aria-labelledby={headingId}>
                  <GroupHeading group={group} headingId={headingId} />
                  <ul className="agent-group__items">
                    {group.agents.map((agent) => (
                      <li key={agent.id}>
                        <AgentRow
                          agent={agent}
                          override={getAgentOverride(config, agent.id)}
                          selected={agent.id === selectedAgentId}
                          onSelect={onSelectAgent}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })
          )}
        </div>

        <footer className="sidebar__footer">
          <button
            type="button"
            className="customize-open-btn"
            onClick={onOpenCustomize}
            aria-haspopup="dialog"
          >
            <IconSliders size={15} />
            Personalizar
          </button>
          <div className="sidebar__footer-row">
            <span className="sidebar__legend">Arraste para mover · Role para dar zoom</span>
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label="Recolher painel de agentes"
              aria-expanded={true}
              aria-controls="sidebar"
              title="Recolher painel"
            >
              <IconPanelLeft size={16} />
            </button>
          </div>
        </footer>
      </aside>
    </>
  );
}
