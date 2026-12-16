import { useCallback, useEffect, useState, type ComponentProps } from 'react';
import type { OfficeConfig } from '../shared/officeConfig';
import OfficeCanvas from './office/OfficeCanvas';
import { ActivityTicker } from './components/ActivityTicker';
import { AgentCard } from './components/AgentCard';
import { CustomizePanel } from './components/CustomizePanel';
import { EmptyState } from './components/EmptyState';
import { Sidebar } from './components/Sidebar';
import { useOfficeStore } from './store';

const MOBILE_QUERY = '(max-width: 899px)';

function isMobileViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches;
}

export default function App() {
  const init = useOfficeStore((state) => state.init);
  const loadConfig = useOfficeStore((state) => state.loadConfig);
  const config = useOfficeStore((state) => state.config);
  const agents = useOfficeStore((state) => state.agents);
  const selectedAgentId = useOfficeStore((state) => state.selectedAgentId);
  const followSelected = useOfficeStore((state) => state.followSelected);
  const selectAgent = useOfficeStore((state) => state.selectAgent);
  const sourceId = useOfficeStore((state) => state.sourceId);
  const source = useOfficeStore((state) => state.source);
  const defaultSource = useOfficeStore((state) => state.defaultSource);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => !isMobileViewport());
  const [customizeOpen, setCustomizeOpen] = useState(false);

  useEffect(() => {
    void init();
    void loadConfig();
  }, [init, loadConfig]);

  useEffect(() => {
    const name = config.identity.name.trim() || 'Escritório Virtual';
    document.title = `${name} — escritório virtual`;
  }, [config.identity.name]);

  useEffect(() => {
    const media = window.matchMedia(MOBILE_QUERY);
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setSidebarOpen(false);
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (customizeOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (isMobileViewport() && sidebarOpen && !selectedAgentId) setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidebarOpen, selectedAgentId, customizeOpen]);

  // Esc fecha o painel de personalização sem desmarcar o agente selecionado.
  useEffect(() => {
    if (!customizeOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setCustomizeOpen(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [customizeOpen]);

  const handleSelectAgent = useCallback(
    (id: string | null) => {
      selectAgent(id);
      if (id && isMobileViewport()) setSidebarOpen(false);
    },
    [selectAgent],
  );

  const closeSidebar = useCallback(() => setSidebarOpen(false), []);
  const openSidebar = useCallback(() => setSidebarOpen(true), []);
  const openCustomize = useCallback(() => setCustomizeOpen(true), []);
  const closeCustomize = useCallback(() => setCustomizeOpen(false), []);

  const activeSourceId = sourceId ?? source?.id ?? defaultSource;

  // O motor visual recebe `config` como prop opcional; nesta worktree o tipo
  // de OfficeCanvas ainda não a declara, então espalhamos com um cast mínimo.
  const canvasConfigProps = { config } as unknown as Partial<
    ComponentProps<typeof OfficeCanvas> & { config: OfficeConfig }
  >;

  return (
    <div className="app" data-theme={config.appearance.theme}>
      <main className="stage" aria-label="Escritório virtual">
        <OfficeCanvas
          agents={agents}
          selectedAgentId={selectedAgentId}
          onSelectAgent={handleSelectAgent}
          followSelected={followSelected}
          sourceId={activeSourceId}
          {...canvasConfigProps}
        />
      </main>

      <div className={`hud${sidebarOpen ? '' : ' hud--sidebar-collapsed'}`}>
        <Sidebar
          open={sidebarOpen}
          onOpen={openSidebar}
          onClose={closeSidebar}
          onSelectAgent={handleSelectAgent}
          onOpenCustomize={openCustomize}
        />
        <ActivityTicker />
        <AgentCard />
        <EmptyState />
        {customizeOpen ? <CustomizePanel onClose={closeCustomize} /> : null}
      </div>
    </div>
  );
}
