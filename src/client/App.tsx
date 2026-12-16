import { useCallback, useEffect, useState } from 'react';
import OfficeCanvas from './office/OfficeCanvas';
import { ActivityTicker } from './components/ActivityTicker';
import { AgentCard } from './components/AgentCard';
import { AttentionPanel } from './components/AttentionPanel';
import { CommandPalette } from './components/CommandPalette';
import { CustomizePanel } from './components/CustomizePanel';
import { EmptyState } from './components/EmptyState';
import { Sidebar } from './components/Sidebar';
import { TimelinePanel } from './components/TimelinePanel';
import { countPendingAgents, formatDocumentTitle } from './components/hudLogic';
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
  const focusAgent = useOfficeStore((state) => state.focusAgent);
  const sourceId = useOfficeStore((state) => state.sourceId);
  const source = useOfficeStore((state) => state.source);
  const defaultSource = useOfficeStore((state) => state.defaultSource);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => !isMobileViewport());
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [attentionOpen, setAttentionOpen] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    void init();
    void loadConfig();
  }, [init, loadConfig]);

  useEffect(() => {
    document.title = formatDocumentTitle(
      config.identity.name.trim() || 'Escritório Virtual',
      countPendingAgents(agents),
    );
  }, [config.identity.name, agents]);

  // Ctrl+K / Cmd+K abre a paleta de busca para pular diretamente para um agente.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      setCustomizeOpen(false);
      setAttentionOpen(false);
      setTimelineOpen(false);
      setPaletteOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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
  const openAttention = useCallback(() => {
    setAttentionOpen(true);
    if (isMobileViewport()) setSidebarOpen(false);
  }, []);
  const closeAttention = useCallback(() => setAttentionOpen(false), []);
  const openTimeline = useCallback(() => {
    setTimelineOpen(true);
    if (isMobileViewport()) setSidebarOpen(false);
  }, []);
  const closeTimeline = useCallback(() => setTimelineOpen(false), []);
  const openPalette = useCallback(() => {
    setPaletteOpen(true);
    if (isMobileViewport()) setSidebarOpen(false);
  }, []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);

  const handlePanelSelect = useCallback(
    (id: string, close: () => void) => {
      focusAgent(id);
      close();
      if (isMobileViewport()) setSidebarOpen(false);
    },
    [focusAgent],
  );
  const handleAttentionSelect = useCallback(
    (id: string) => handlePanelSelect(id, closeAttention),
    [handlePanelSelect, closeAttention],
  );
  const handlePaletteSelect = useCallback(
    (id: string) => handlePanelSelect(id, closePalette),
    [handlePanelSelect, closePalette],
  );
  const handleTimelineSelect = useCallback(
    (id: string) => handlePanelSelect(id, closeTimeline),
    [handlePanelSelect, closeTimeline],
  );

  const activeSourceId = sourceId ?? source?.id ?? defaultSource;

  return (
    <div className="app" data-theme={config.appearance.theme}>
      <main className="stage" aria-label="Escritório virtual">
        <OfficeCanvas
          agents={agents}
          selectedAgentId={selectedAgentId}
          onSelectAgent={handleSelectAgent}
          followSelected={followSelected}
          sourceId={activeSourceId}
          config={config}
        />
      </main>

      <div className={`hud${sidebarOpen ? '' : ' hud--sidebar-collapsed'}`}>
        <Sidebar
          open={sidebarOpen}
          onOpen={openSidebar}
          onClose={closeSidebar}
          onSelectAgent={handleSelectAgent}
          onOpenCustomize={openCustomize}
          onOpenAttention={openAttention}
          onOpenTimeline={openTimeline}
          onOpenPalette={openPalette}
        />
        <ActivityTicker />
        <AgentCard />
        <EmptyState />
        {customizeOpen ? <CustomizePanel onClose={closeCustomize} /> : null}
        {attentionOpen ? (
          <AttentionPanel onClose={closeAttention} onSelect={handleAttentionSelect} />
        ) : null}
        {timelineOpen ? (
          <TimelinePanel onClose={closeTimeline} onSelectAgent={handleTimelineSelect} />
        ) : null}
        {paletteOpen ? (
          <CommandPalette onClose={closePalette} onSelect={handlePaletteSelect} />
        ) : null}
      </div>
    </div>
  );
}
