import type { ProcessingJob, Project, ProjectDetails, ProjectSourceType } from '../types';
import { phoneBaseUrl } from './routes';

export async function getProjects(): Promise<Project[]> {
  try {
    const response = await fetch('/api/projects');
    if (!response.ok) throw new Error('Unable to load projects');
    return response.json();
  } catch {
    throw new Error('API server is not reachable. Check the npm run dev terminal for the backend process.');
  }
}

export async function getConfig(): Promise<{ publicBaseUrl: string; pipelineMode?: string }> {
  try {
    const response = await fetch('/api/config');
    if (!response.ok) return { publicBaseUrl: phoneBaseUrl };
    return response.json();
  } catch {
    return { publicBaseUrl: phoneBaseUrl };
  }
}

export async function getProject(projectId: string): Promise<ProjectDetails> {
  const response = await fetch(`/api/projects/${projectId}`);
  if (!response.ok) throw new Error('Project not found');
  return response.json();
}

export async function getJob(projectId: string): Promise<ProcessingJob> {
  const response = await fetch(`/api/projects/${projectId}/job`);
  if (!response.ok) throw new Error('Job not found');
  return response.json();
}

export async function deleteProject(projectId: string) {
  const response = await fetch(`/api/projects/${projectId}`, { method: 'DELETE' });
  if (!response.ok) throw new Error('Delete failed');
}

export async function generateSplat(projectId: string) {
  const response = await fetch(`/api/projects/${projectId}/generate`, { method: 'POST' });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || 'Generate failed');
  return payload as { project: Project; job: ProcessingJob };
}

export async function createScan(roomName: string, sourceType: ProjectSourceType, video: Blob, fileName: string) {
  const form = new FormData();
  form.append('roomName', roomName);
  form.append('sourceType', sourceType);
  form.append('video', video, fileName);
  const response = await fetch('/api/scans', { method: 'POST', body: form });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || 'Upload failed');
  return payload as { project: Project; job: ProcessingJob };
}

export function qrUrlFor(targetUrl: string) {
  return `/api/scan-qr?url=${encodeURIComponent(targetUrl)}`;
}
