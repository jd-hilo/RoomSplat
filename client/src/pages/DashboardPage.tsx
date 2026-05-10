import { useEffect, useState } from 'react';
import { deleteProject, getConfig, getProjects, qrUrlFor } from '../lib/api';
import { navigate, phoneBaseUrl, phoneScanUrl } from '../lib/routes';
import type { Project } from '../types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { ArrowUpRight, Camera, CheckCircle2, Clock3, Eye, Layers3, Loader2, Plus, QrCode, Sparkles, Trash2, type LucideIcon } from 'lucide-react';

type Metric = {
  label: string;
  value: string;
  icon: LucideIcon;
  color: string;
};

export function DashboardPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [scanUrl, setScanUrl] = useState(phoneScanUrl());
  const [pipelineMode, setPipelineMode] = useState('');
  const [error, setError] = useState('');

  async function load() {
    try {
      setProjects(await getProjects());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load projects');
    }
  }

  useEffect(() => {
    void load();
    void getConfig().then((config) => {
      const baseUrl = config.publicBaseUrl.includes('localhost') || config.publicBaseUrl.includes('127.0.0.1')
        ? phoneBaseUrl
        : config.publicBaseUrl;
      setScanUrl(`${baseUrl.replace(/\/$/, '')}/new`);
      setPipelineMode(config.pipelineMode || '');
    });
    const timer = window.setInterval(load, 4000);
    return () => window.clearInterval(timer);
  }, []);

  async function remove(projectId: string) {
    await deleteProject(projectId);
    await load();
  }

  const readyCount = projects.filter((project) => project.status === 'ready').length;
  const processingCount = projects.filter((project) => project.status !== 'ready' && project.status !== 'failed' && project.status !== 'draft').length;
  const failedCount = projects.filter((project) => project.status === 'failed').length;
  const nativePairUrl = `roomsplatcapture://pair?server=${encodeURIComponent(scanUrl)}`;
  const metrics: Metric[] = [
    { label: 'Ready', value: readyCount.toString(), icon: CheckCircle2, color: 'text-emerald-600' },
    { label: 'Processing', value: processingCount.toString(), icon: Clock3, color: 'text-blue-600' },
    { label: 'Needs review', value: failedCount.toString(), icon: Loader2, color: 'text-amber-600' }
  ];

  return (
    <main className="mx-auto w-full max-w-6xl px-1 py-7 sm:px-2 lg:py-9">
      <section className="rounded-lg border bg-background/80 p-5 shadow-sm backdrop-blur-xl sm:p-7">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="bg-background">
                RoomSplat Studio
              </Badge>
              {pipelineMode && (
                <Badge className={pipelineMode === 'real' ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-white'}>
                  Pipeline: {pipelineMode}
                </Badge>
              )}
            </div>
            <h1 className="text-3xl font-semibold tracking-normal text-foreground sm:text-5xl">Real estate walkthrough console</h1>
            <p className="mt-3 max-w-xl text-base leading-7 text-muted-foreground">
              Capture Swift ARKit property walkthroughs, process Gaussian Splats, and review viewer-ready spaces from one control surface.
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="outline" onClick={() => navigate('/projects/demo/viewer')}>
              <Sparkles />
              Try demo
            </Button>
            <Button onClick={() => navigate('/new')}>
              <Plus />
              New walkthrough
            </Button>
          </div>
        </div>
      </section>

      <section className="grid gap-3 py-5 sm:grid-cols-3">
        {metrics.map(({ label, value, icon: Icon, color }) => (
          <Card className="p-4" key={label}>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm text-muted-foreground">{label}</p>
                <p className="mt-1 text-3xl font-semibold tracking-normal">{value}</p>
              </div>
              <div className="grid size-10 place-items-center rounded-md border bg-muted">
                <Icon className={`size-5 ${color}`} />
              </div>
            </div>
          </Card>
        ))}
      </section>

      <section className="grid gap-4 pb-6 md:grid-cols-[1fr_240px]">
        <Card className="overflow-hidden">
          <CardHeader className="border-b pb-4">
            <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <QrCode className="size-4" />
              Mobile capture
            </div>
            <CardTitle>Pair Swift ARKit Capture</CardTitle>
            <CardDescription>
              Scan this QR with the iPhone camera to open the native capture app for a full property walkthrough.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 pt-5 md:grid-cols-[1fr_auto] md:items-center">
            <code className="block overflow-hidden rounded-md border bg-muted px-3 py-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {scanUrl}
            </code>
            <Button onClick={() => navigate('/new')}>
              <Plus />
              Launch capture
            </Button>
          </CardContent>
        </Card>
        <Card className="grid place-items-center p-5">
          <img className="size-44 rounded-md border bg-white p-2 shadow-sm" src={qrUrlFor(nativePairUrl)} alt="QR code for Swift ARKit capture pairing" />
        </Card>
      </section>

      <section className="mb-4 flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-normal">Projects</h2>
          <p className="mt-1 text-sm text-muted-foreground">Recent walkthrough captures and reconstruction jobs.</p>
        </div>
        <div className="flex items-center gap-2 rounded-md border bg-background p-1 text-xs text-muted-foreground">
          <span className="rounded-sm bg-foreground px-2 py-1 font-medium text-background">All</span>
          <span className="px-2 py-1">Ready</span>
          <span className="px-2 py-1">Processing</span>
        </div>
      </section>

      {error && (
        <div className="mb-6 rounded-md border border-destructive/25 bg-red-50 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {projects.map((project) => (
          <Card className="group overflow-hidden transition-all hover:-translate-y-0.5 hover:shadow-md" key={project.id}>
            <div className="grid aspect-video place-items-center overflow-hidden border-b bg-zinc-950 text-zinc-400">
              {project.previewImageUrl ? (
                <img className="h-full w-full object-cover" src={project.previewImageUrl} alt="" />
              ) : (
                <div className="flex flex-col items-center gap-2 text-sm capitalize">
                  {project.status === 'ready' ? <Eye className="size-5" /> : project.status === 'draft' ? <CheckCircle2 className="size-5" /> : <Loader2 className="size-5 animate-spin" />}
                  {project.status === 'draft' ? 'preview ready' : project.status}
                </div>
              )}
            </div>
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between gap-3">
                <CardTitle className="text-lg leading-snug">{project.name}</CardTitle>
                <Badge variant={project.status === 'ready' ? 'default' : 'secondary'}>{project.status}</Badge>
              </div>
              <CardDescription>{project.sourceType.replace('_', ' ')}</CardDescription>
            </CardHeader>
            <CardContent className="pb-4">
              <dl className="grid gap-2 text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Captured</dt>
                  <dd className="text-right font-medium">{new Date(project.createdAt).toLocaleString()}</dd>
                </div>
              </dl>
            </CardContent>
            <CardFooter className="gap-2">
              {project.status === 'ready' ? (
                <Button className="flex-1" variant="outline" onClick={() => navigate(`/projects/${project.id}/viewer`)}>
                  <ArrowUpRight />
                  Open
                </Button>
              ) : project.status === 'draft' ? (
                <Button className="flex-1" variant="outline" onClick={() => navigate(`/projects/${project.id}/viewer`)}>
                  <CheckCircle2 />
                  Quick Preview
                </Button>
              ) : (
                <Button className="flex-1" variant="outline" onClick={() => navigate(`/projects/${project.id}/status`)}>
                  <Loader2 />
                  Status
                </Button>
              )}
              <Button variant="ghost" size="icon" onClick={() => void remove(project.id)} aria-label={`Delete ${project.name}`}>
                <Trash2 className="text-destructive" />
              </Button>
            </CardFooter>
          </Card>
        ))}
        <Card className="border-dashed bg-muted/35">
          <CardHeader>
            <div className="mb-4 grid aspect-video place-items-center rounded-md border border-dashed bg-background text-muted-foreground">
              <div className="flex flex-col items-center gap-2">
                <Layers3 className="size-7" />
                <Camera className="size-4" />
              </div>
            </div>
            <CardTitle className="text-lg">Zillow import</CardTitle>
            <CardDescription>Paste a listing URL and generate property splats from listing photos.</CardDescription>
          </CardHeader>
        </Card>
      </section>

      {!projects.length && (
        <p className="mt-6 rounded-md border bg-card px-4 py-3 text-sm text-muted-foreground">
          No walkthroughs yet. Start with the phone QR flow or create a new scan here.
        </p>
      )}
    </main>
  );
}
