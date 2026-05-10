import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { DashboardPage } from './pages/DashboardPage';
import { NewScanPage } from './pages/NewScanPage';
import { StatusPage } from './pages/StatusPage';
import { ViewerPage } from './pages/ViewerPage';
import { navigate, routePath } from './lib/routes';
import { Button } from '@/components/ui/button';
import { Box, Grid2X2, Home, Plus, ScanLine, Settings, Sparkles } from 'lucide-react';

function App() {
  const [path, setPath] = useState(routePath());

  useEffect(() => {
    const onPop = () => setPath(routePath());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const route = useMemo(() => {
    const statusMatch = path.match(/^\/projects\/([^/]+)\/status$/);
    if (statusMatch) return <StatusPage projectId={statusMatch[1]} />;
    const viewerMatch = path.match(/^\/projects\/([^/]+)\/viewer$/);
    if (viewerMatch) return <ViewerPage projectId={viewerMatch[1]} />;
    if (path === '/new') return <NewScanPage />;
    return <DashboardPage />;
  }, [path]);

  return (
    <div className="min-h-screen px-3 py-3 sm:px-5">
      <header className="glass-panel sticky top-3 z-40 mx-auto max-w-6xl rounded-lg">
        <div className="flex h-14 items-center justify-between px-4 sm:px-5">
          <button
            className="inline-flex items-center gap-2 text-sm font-semibold tracking-normal transition-colors hover:text-muted-foreground"
            onClick={() => navigate('/')}
          >
            <span className="grid size-7 place-items-center rounded-md border bg-primary text-primary-foreground">
              <Box className="size-4" />
            </span>
            RoomSplat
          </button>
          <div className="hidden min-w-0 flex-1 items-center justify-center px-6 md:flex">
            <div className="flex h-8 w-full max-w-md items-center gap-2 rounded-md border border-white/35 bg-white/24 px-3 text-xs text-muted-foreground shadow-inner backdrop-blur-xl">
              <ScanLine className="size-3.5" />
              Capture, process, inspect, share
            </div>
          </div>
          <nav>
            <Button size="sm" onClick={() => navigate('/new')}>
              <Plus />
              New walkthrough
            </Button>
          </nav>
        </div>
      </header>
      <aside className="glass-panel fixed left-5 top-28 z-30 hidden w-12 flex-col items-center gap-2 rounded-lg p-1.5 xl:flex">
        <button className="grid size-9 place-items-center rounded-md bg-white/40 text-zinc-900 transition hover:bg-white/65" onClick={() => navigate('/')} title="Dashboard">
          <Home className="size-4" />
        </button>
        <button className="grid size-9 place-items-center rounded-md text-zinc-700 transition hover:bg-white/55 hover:text-zinc-950" onClick={() => navigate('/new')} title="New walkthrough">
          <ScanLine className="size-4" />
        </button>
        <button className="grid size-9 place-items-center rounded-md text-zinc-700 transition hover:bg-white/55 hover:text-zinc-950" onClick={() => navigate('/projects/demo/viewer')} title="Demo viewer">
          <Sparkles className="size-4" />
        </button>
        <div className="my-1 h-px w-6 bg-white/40" />
        <button className="grid size-9 place-items-center rounded-md text-zinc-700 transition hover:bg-white/55 hover:text-zinc-950" title="Tool grid">
          <Grid2X2 className="size-4" />
        </button>
        <button className="grid size-9 place-items-center rounded-md text-zinc-700 transition hover:bg-white/55 hover:text-zinc-950" title="Settings">
          <Settings className="size-4" />
        </button>
      </aside>
      {route}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
