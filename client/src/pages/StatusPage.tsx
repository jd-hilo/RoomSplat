import { useEffect, useState } from 'react';
import { generateSplat, getProject } from '../lib/api';
import { navigate } from '../lib/routes';
import type { ProjectDetails } from '../types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { ArrowLeft, CheckCircle2, Circle, Loader2, TriangleAlert } from 'lucide-react';

const stages = ['queued', 'uploading', 'frame_extraction', 'camera_estimation', 'splat_training', 'post_processing', 'ready'];

export function StatusPage({ projectId }: { projectId: string }) {
  const [project, setProject] = useState<ProjectDetails | null>(null);
  const [error, setError] = useState('');

  async function load() {
    try {
      setProject(await getProject(projectId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load status');
    }
  }

  async function startGeneration() {
    try {
      setError('');
      await generateSplat(projectId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start splat generation');
    }
  }

  useEffect(() => {
    void load();
    const timer = window.setInterval(load, 1600);
    return () => window.clearInterval(timer);
  }, [projectId]);

  if (error) {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <div className="rounded-md border border-destructive/25 bg-red-50 px-4 py-3 text-sm text-destructive">{error}</div>
      </main>
    );
  }
  if (!project) {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          Loading...
        </div>
      </main>
    );
  }

  const current = project.job?.stage || 'queued';

  return (
    <main className="mx-auto grid w-full max-w-4xl gap-5 px-1 py-7 sm:px-2 lg:py-9">
      <div className="rounded-lg border bg-background/80 p-5 shadow-sm backdrop-blur-xl sm:p-6">
        <Button variant="ghost" className="-ml-3 mb-3" onClick={() => navigate('/')}>
          <ArrowLeft />
          Dashboard
        </Button>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-semibold tracking-normal sm:text-4xl">{project.name}</h1>
          <Badge variant={project.status === 'ready' ? 'default' : 'secondary'}>{project.status}</Badge>
        </div>
      </div>
      <Card>
        <CardHeader className="border-b pb-4">
          <CardTitle>{project.job?.label || (project.status === 'draft' ? 'Walkthrough preview ready' : 'Queued')}</CardTitle>
          <CardDescription>
            {project.status === 'draft'
              ? 'Review the ARKit property preview and coverage score before generating the splat.'
              : `${project.job?.progress || 0}% complete`}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6 pt-5">
          {project.captureQuality && (
            <div className="grid gap-3 rounded-md border bg-muted/30 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold">Coverage quality</p>
                  <p className="text-sm text-muted-foreground">{coverageLabel(project.captureQuality.coverageScore)}</p>
                </div>
                <Badge className={coverageBadgeClass(project.captureQuality.coverageScore)}>
                  {project.captureQuality.coverageScore}/100
                </Badge>
              </div>
              <dl className="grid gap-2 text-sm sm:grid-cols-2">
                <Metric label="Duration" value={formatSeconds(project.captureQuality.durationSeconds)} />
                <Metric label="Path" value={formatMeters(project.captureQuality.pathLengthMeters)} />
                <Metric label="Avg. features" value={formatNumber(project.captureQuality.averageFeaturePoints)} />
                <Metric label="Normal tracking" value={formatPercent(project.captureQuality.normalTrackingRatio)} />
                <Metric label="Wall planes" value={formatNumber(project.captureQuality.wallPlaneCount)} />
                <Metric label="Floor detected" value={project.captureQuality.floorDetected ? 'Yes' : 'Needs review'} />
              </dl>
              {!!project.captureQuality.warnings?.length && (
                <ul className="grid gap-2 text-sm text-amber-900">
                  {project.captureQuality.warnings.map((warning) => (
                    <li className="flex gap-2" key={warning}>
                      <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                      <span>{warning}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {project.status === 'draft' ? (
            <div className="rounded-md border bg-emerald-50 p-4 text-sm text-emerald-900">
              Fast preview is ready. Open the ARKit walkthrough model first; KIRI training has not started yet.
            </div>
          ) : (
            <Progress value={project.job?.progress || 0} />
          )}
          {project.status !== 'draft' && (
            <ol className="grid gap-3">
              {stages.map((stage) => {
              const isDone = stages.indexOf(stage) < stages.indexOf(current);
              const isCurrent = stage === current;
              return (
                <li
                  className={`flex items-center gap-3 rounded-md border px-3 py-2 text-sm capitalize ${
                    isCurrent ? 'border-zinc-950 bg-zinc-950 text-zinc-50' : isDone ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'bg-background text-muted-foreground'
                  }`}
                  key={stage}
                >
                  {isDone ? <CheckCircle2 className="size-4" /> : isCurrent ? <Loader2 className="size-4 animate-spin" /> : <Circle className="size-4" />}
                  {stage.replace('_', ' ')}
                </li>
              );
              })}
            </ol>
          )}
          {project.job?.errorMessage && (
            <div className="rounded-md border border-destructive/25 bg-red-50 p-4 text-sm">
              <p className="mb-2 flex items-center gap-2 font-semibold text-destructive">
                <TriangleAlert className="size-4" />
                Processing failed
              </p>
              <p className="text-red-950">{project.job.errorMessage}</p>
              <p className="mt-2 text-red-800">
                Try recording a different angle or area, or ensure the video has good lighting and clear textures.
              </p>
            </div>
          )}
          <div className="flex flex-col gap-2 sm:flex-row">
            {project.status === 'ready' && (
              <Button onClick={() => navigate(`/projects/${project.id}/viewer`)}>
                Open viewer
              </Button>
            )}
            {project.status === 'draft' && (
              <Button onClick={() => navigate(`/projects/${project.id}/viewer`)}>
                Open Quick Preview
              </Button>
            )}
            {project.status === 'draft' && (
              <Button variant="outline" onClick={() => void startGeneration()}>
                Generate Splat
              </Button>
            )}
            <Button variant="outline" onClick={() => navigate('/')}>Dashboard</Button>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 rounded-sm bg-background px-3 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

function coverageLabel(score: number) {
  if (score >= 80) return 'Ready for real estate walkthrough generation.';
  if (score >= 60) return 'Usable, but review the suggested rescan notes.';
  return 'Needs another pass before publishing.';
}

function coverageBadgeClass(score: number) {
  if (score >= 80) return 'bg-emerald-600 text-white';
  if (score >= 60) return 'bg-amber-500 text-white';
  return 'bg-red-600 text-white';
}

function formatSeconds(value?: number) {
  if (!value) return '-';
  return `${Math.round(value)} sec`;
}

function formatMeters(value?: number) {
  if (!value) return '-';
  return `${value.toFixed(1)} m`;
}

function formatNumber(value?: number) {
  return value === undefined ? '-' : value.toLocaleString();
}

function formatPercent(value?: number) {
  return value === undefined ? '-' : `${Math.round(value * 100)}%`;
}
