import { mkdir, writeFile, stat, unlink } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { spawn } from 'node:child_process';
import { pipeline as streamPipeline } from 'node:stream/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import type { BlindSpotInference } from '../types/domain.js';
import type { SplatGenerationInput, SplatGenerationResult, SplatPipeline } from './types.js';
import { refineGaussianPly } from './svs-postprocess.js';

interface KiriPipelineConfig {
  apiKey: string;
  generatedRoot: string;
  framesRoot: string;
  ffmpegPath: string;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
}

const KIRI_API = 'https://api.kiriengine.app/api/v1/open';

interface KiriResponse<T = unknown> {
  code?: number;
  msg?: string;
  data?: T;
  ok?: boolean;
}

function isKiriSuccess(res: Response, json: KiriResponse): boolean {
  if (!res.ok) return false;
  if (json.msg === 'success') return true;
  if (json.code === 0 || json.code === 200) return true;
  return false;
}

interface KiriUploadData { serialize: string; calculateType: number }
interface KiriStatusData { serialize: string; status: number }
interface KiriDownloadData { modelUrl: string; serialize: string }

export class KiriEnginePipeline implements SplatPipeline {
  private readonly pollIntervalMs: number;
  private readonly pollTimeoutMs: number;

  constructor(private readonly config: KiriPipelineConfig) {
    this.pollIntervalMs = config.pollIntervalMs ?? 10_000;
    this.pollTimeoutMs = config.pollTimeoutMs ?? 120 * 60_000;
  }

  async generate(
    input: SplatGenerationInput,
    onProgress: (stage: string, pct: number, msg: string) => void
  ): Promise<SplatGenerationResult> {
    if (!this.config.apiKey) {
      throw new Error('KIRI_API_KEY is required before generating a walkthrough in KIRI mode.');
    }

    const start = Date.now();
    const outputDir = path.join(this.config.generatedRoot, input.projectId);
    const workDir = path.join(this.config.framesRoot, input.projectId);
    await mkdir(outputDir, { recursive: true });
    await mkdir(workDir, { recursive: true });

    onProgress('frame_extraction', 10, 'Preparing video for upload');
    const preparedVideo = await this.prepareVideo(input.videoPath, workDir);

    onProgress('uploading', 20, 'Uploading to KIRI Engine');
    const serialize = await this.uploadVideo(preparedVideo);

    onProgress('camera_estimation', 30, 'KIRI is analyzing the scan');
    await this.waitForCompletion(serialize, onProgress);

    onProgress('post_processing', 92, 'Downloading and converting 3D model');
    const finalSplatPath = await this.downloadResult(serialize, outputDir);

    const file = await stat(finalSplatPath);
    const splatFileName = path.basename(finalSplatPath);

    return {
      splatUrl: `/generated/${input.projectId}/${splatFileName}`,
      metadata: {
        sourceVideoSeconds: 0,
        extractedFrameCount: 0,
        trainerName: 'kiri-engine',
        pointCount: file.size,
        inferredBlindSpots: defaultInferences(input.projectId),
        processingTimeMs: Date.now() - start
      }
    };
  }

  private async prepareVideo(videoPath: string, workDir: string): Promise<string> {
    const outputPath = path.join(workDir, 'prepared.mp4');
    await runCommand(this.config.ffmpegPath, [
      '-y',
      '-i', videoPath,
      '-vf', "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease",
      '-t', '180',
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', '17',
      '-pix_fmt', 'yuv420p',
      '-an',
      '-movflags', '+faststart',
      outputPath
    ]);
    return outputPath;
  }

  private async uploadVideo(videoPath: string): Promise<string> {
    const buffer = await import('node:fs/promises').then((m) => m.readFile(videoPath));
    const form = new FormData();
    const blob = new Blob([new Uint8Array(buffer)], { type: 'video/mp4' });
    form.append('videoFile', blob, path.basename(videoPath));
    form.append('isMesh', '0');
    form.append('isMask', '0');

    const res = await fetchWithRetry(`${KIRI_API}/3dgs/video`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.config.apiKey}` },
      body: form
    }, 'KIRI upload');
    const json = (await res.json().catch(() => ({}))) as KiriResponse<KiriUploadData>;
    console.log('[KIRI upload]', res.status, JSON.stringify(json).slice(0, 200));
    if (!isKiriSuccess(res, json)) {
      throw new Error(translateKiriError(res.status, json));
    }
    if (!json.data?.serialize) throw new Error('KIRI upload succeeded but no task ID returned.');
    return json.data.serialize;
  }

  private async waitForCompletion(
    serialize: string,
    onProgress: (stage: string, pct: number, msg: string) => void
  ): Promise<void> {
    const deadline = Date.now() + this.pollTimeoutMs;
    while (Date.now() < deadline) {
      const status = await this.checkStatus(serialize);
      switch (status) {
        case -1:
          onProgress('uploading', 25, 'Upload in progress on KIRI');
          break;
        case 3:
          onProgress('camera_estimation', 40, 'Queued on KIRI servers');
          break;
        case 0:
          onProgress('splat_training', 60, 'KIRI is training the splat');
          break;
        case 2:
        case 4:
          return;
        case 1:
          throw new Error('KIRI failed to reconstruct this scan. The video may not have enough overlap or visual detail.');
        default:
          onProgress('splat_training', 60, `KIRI status: ${status}`);
      }
      await delay(this.pollIntervalMs);
    }
    throw new Error('KIRI processing timed out after 30 minutes.');
  }

  private async checkStatus(serialize: string): Promise<number> {
    const res = await fetchWithRetry(`${KIRI_API}/model/getStatus?serialize=${encodeURIComponent(serialize)}`, {
      headers: { Authorization: `Bearer ${this.config.apiKey}` }
    }, 'KIRI status');
    const json = (await res.json().catch(() => ({}))) as KiriResponse<KiriStatusData>;
    console.log('[KIRI status]', res.status, JSON.stringify(json).slice(0, 200));
    if (!isKiriSuccess(res, json) || !json.data) throw new Error(translateKiriError(res.status, json));
    return json.data.status;
  }

  private async downloadResult(serialize: string, outputDir: string): Promise<string> {
    const res = await fetchWithRetry(`${KIRI_API}/model/getModelZip?serialize=${encodeURIComponent(serialize)}`, {
      headers: { Authorization: `Bearer ${this.config.apiKey}` }
    }, 'KIRI download metadata');
    const json = (await res.json().catch(() => ({}))) as KiriResponse<KiriDownloadData>;
    console.log('[KIRI download]', res.status, JSON.stringify(json).slice(0, 200));
    if (!isKiriSuccess(res, json)) throw new Error(translateKiriError(res.status, json));
    const modelUrl = json.data?.modelUrl;
    if (!modelUrl) throw new Error('KIRI returned no download URL.');

    const zipPath = path.join(outputDir, 'kiri-result.zip');
    const dl = await fetchWithRetry(modelUrl, {}, 'KIRI model download');
    if (!dl.ok || !dl.body) throw new Error(`Failed to download model: HTTP ${dl.status}`);
    await streamPipeline(dl.body as unknown as NodeJS.ReadableStream, createWriteStream(zipPath));

    const zip = new AdmZip(zipPath);
    const plyEntry = zip.getEntries().find((entry) => entry.entryName.toLowerCase().endsWith('.ply'));
    if (!plyEntry) throw new Error('KIRI result archive contained no PLY file.');

    const rawPath = path.join(outputDir, 'scene.ply');
    const finalPath = path.join(outputDir, 'scene.compressed.ply');
    await writeFile(rawPath, plyEntry.getData());
    await unlink(zipPath).catch(() => undefined);

    const enableSvsPostprocess = process.env.KIRI_SVS_POSTPROCESS === 'true';
    const transformInputPath = enableSvsPostprocess
      ? path.join(outputDir, 'scene.svs.ply')
      : rawPath;
    if (enableSvsPostprocess) {
      const refinementStats = await refineGaussianPly(rawPath, transformInputPath);
      console.log('[SVS postprocess]', JSON.stringify(refinementStats));
    }

    const floorY = await estimateFloorY(transformInputPath);
    const transformArgs = Number.isFinite(floorY)
      ? ['-t', `0,${floorY},0`]
      : [];
    const rotate = (process.env.KIRI_SPLAT_ROTATE ?? '180,0,0').trim();
    const rotateArgs = rotate && rotate !== '0,0,0'
      ? ['-r', rotate]
      : [];
    const floaterArgs = process.env.KIRI_FILTER_FLOATERS === 'true'
      ? ['--filter-floaters']
      : [];
    const harmonics = (process.env.KIRI_FILTER_HARMONICS ?? '3').trim();
    const harmonicsArgs = harmonics === '0' || harmonics === '1' || harmonics === '2' || harmonics === '3'
      ? ['--filter-harmonics', harmonics]
      : [];

    // Convert to PlayCanvas compressed format and ground KIRI's centered coordinate volume.
    // splat-transform converts PLY coordinates into PlayCanvas space on write, so the
    // raw-space Y offset uses the measured floor value directly. KIRI exports arrive
    // inverted for the walkthrough viewer, so rotate 180 degrees around X by default.
    await runSplatTransform([
      '-w',
      transformInputPath,
      ...floaterArgs,
      ...transformArgs,
      ...rotateArgs,
      ...harmonicsArgs,
      '--filter-nan',
      finalPath
    ]);

    return finalPath;
  }
}

async function estimateFloorY(plyPath: string): Promise<number> {
  const buffer = await import('node:fs/promises').then((m) => m.readFile(plyPath));
  const headerEndMarker = Buffer.from('end_header\n');
  const headerEnd = buffer.indexOf(headerEndMarker);
  if (headerEnd === -1) return Number.NaN;

  const dataStart = headerEnd + headerEndMarker.length;
  const header = buffer.subarray(0, dataStart).toString('utf8');
  if (!header.includes('format binary_little_endian 1.0')) return Number.NaN;

  const vertexCount = Number(header.match(/element vertex (\d+)/)?.[1] || 0);
  if (!vertexCount) return Number.NaN;

  let inVertex = false;
  const vertexProperties: string[] = [];
  for (const line of header.split('\n')) {
    if (line.startsWith('element vertex ')) {
      inVertex = true;
      continue;
    }
    if (line.startsWith('element ') && !line.startsWith('element vertex ')) inVertex = false;
    if (inVertex && line.startsWith('property ')) {
      vertexProperties.push(line.trim().split(/\s+/).at(-1) || '');
    }
  }

  const yIndex = vertexProperties.indexOf('y');
  if (yIndex === -1) return Number.NaN;

  const stride = vertexProperties.length * 4;
  const yValues: number[] = [];
  for (let i = 0; i < vertexCount; i += 1) {
    const y = buffer.readFloatLE(dataStart + i * stride + yIndex * 4);
    if (Number.isFinite(y)) yValues.push(y);
  }
  if (!yValues.length) return Number.NaN;

  yValues.sort((a, b) => a - b);
  const percentile = Number(process.env.KIRI_GROUND_PERCENTILE || 0.15);
  const index = Math.max(0, Math.min(yValues.length - 1, Math.floor((yValues.length - 1) * percentile)));
  return yValues[index];
}

function defaultInferences(projectId: string): BlindSpotInference[] {
  return [{
    id: crypto.randomUUID(),
    projectId,
    label: 'Coverage estimated by KIRI',
    description: 'KIRI Engine reconstructed the scene from your video. Review for missing corners.',
    confidence: 0.7,
    severity: 'low'
  }];
}

function translateKiriError(httpStatus: number, json: { code?: number; msg?: string }): string {
  if (httpStatus === 401) return 'KIRI API key is invalid. Check your KIRI_API_KEY.';
  if (httpStatus === 403) return 'Out of KIRI credits. Free tier is 3 scans/week — upgrade or wait.';
  if (httpStatus === 404) return 'KIRI task not found. The serialize ID may be invalid.';
  if (json?.msg) return `KIRI error: ${json.msg}`;
  return `KIRI request failed (HTTP ${httpStatus}).`;
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(url: string, init: RequestInit, label: string): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      return await fetch(url, init);
    } catch (error) {
      lastError = error;
      console.warn(`[${label}] network attempt ${attempt} failed`, error instanceof Error ? error.message : error);
      if (attempt < 4) await delay(attempt * 5_000);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`${label} failed after retries.`);
}

function runCommand(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} failed: ${stderr.slice(-400)}`));
    });
  });
}

async function runSplatTransform(args: string[]): Promise<void> {
  const nodePath = process.env.NODE_PATH_FOR_TOOLS || '/opt/homebrew/bin/node';
  const cliPath = process.env.SPLAT_TRANSFORM_CLI || path.join(process.cwd(), 'node_modules/@playcanvas/splat-transform/bin/cli.mjs');
  await runCommand(nodePath, [cliPath, ...args]);
}
