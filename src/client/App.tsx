import { useCallback, useEffect, useState } from 'react';
import OfficeCanvas from './office/OfficeCanvas';
import { ActivityTicker } from './components/ActivityTicker';
import { AgentCard } from './components/AgentCard';
import { EmptyState } from './components/EmptyState';
import { Sidebar } from './components/Sidebar';
import { useOfficeStore } from './store';

const MOBILE_QUERY = '(max-width: 899px)';

function isMobileViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches;
}

export default function App() {
  const init = useOfficeStore((state) => state.init);
  const agents = useOfficeStore((state) => state.agents);
  const selectedAgentId = useOfficeStore((state) => state.selectedAgentId);
  const followSelected = useOfficeStore((state) => state.followSelected);
  const selectAgent = useOfficeStore((state) => state.selectAgent);
  const sourceId = useOfficeStore((state) => state.sourceId);
  const source = useOfficeStore((state) => state.source);
  const defaultSource = useOfficeStore((state) => state.defaultSource);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => !isMobileViewport());

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    const media = window.matchMedia(MOBILE_QUERY);
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setSidebarOpen(false);
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (isMobileViewport() && sidebarOpen && !selectedAgentId) setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidebarOpen, selectedAgentId]);

  const handleSelectAgent = useCallback(
    (id: string | null) => {
      selectAgent(id);
      if (id && isMobileViewport()) setSidebarOpen(false);
    },
    [selectAgent],
  );

  const closeSidebar = useCallback(() => setSidebarOpen(false), []);
  const openSidebar = useCallback(() => setSidebarOpen(true), []);

  const activeSourceId = sourceId ?? source?.id ?? defaultSource;

  return (
    <div className="app">
      <main className="stage" aria-label="Escritório virtual">
        <OfficeCanvas
          agents={agents}
          selectedAgentId={selectedAgentId}
          onSelectAgent={handleSelectAgent}
          followSelected={followSelected}
          sourceId={activeSourceId}
        />
      </main>

      <div className={`hud${sidebarOpen ? '' : ' hud--sidebar-collapsed'}`}>
        <Sidebar
          open={sidebarOpen}
          onOpen={openSidebar}
          onClose={closeSidebar}
          onSelectAgent={handleSelectAgent}
        />
        <ActivityTicker />
        <AgentCard />
        <EmptyState />
      </div>
    </div>
  );
}
