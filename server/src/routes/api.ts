import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import type { JsonStore } from '../storage/json-store.js';
import type { BlindSpotInference, CaptureQualityMetrics, Project, ProjectSourceType, ProcessingJob, UploadedVideo } from '../types/domain.js';
import type { SplatPipeline } from '../pipeline/types.js';

const maxUploadBytes = 1024 * 1024 * 1024;

interface ApiDeps {
  store: JsonStore;
  pipeline: SplatPipeline;
  uploadsRoot: string;
  publicBaseUrl: string;
  pipelineMode: string;
}

export function createApi({ store, pipeline, uploadsRoot, publicBaseUrl, pipelineMode }: ApiDeps) {
  const router = express.Router();
  const upload = multer({
    storage: multer.diskStorage({
      destination: async (_req, _file, cb) => {
        await mkdir(uploadsRoot, { recursive: true });
        cb(null, uploadsRoot);
      },
      filename: (_req, file, cb) => {
        const safeName = file.originalname.replace(/[^a-z0-9._-]/gi, '-').toLowerCase();
        cb(null, `${Date.now()}-${crypto.randomUUID()}-${safeName}`);
      }
    }),
    limits: { fileSize: maxUploadBytes },
    fileFilter: (_req, file, cb) => {
      if ([
        'video/mp4',
        'video/quicktime',
        'video/webm',
        'application/json'
      ].includes(file.mimetype)) cb(null, true);
      else cb(new Error('Only mp4, mov, webm videos and json metadata are supported.'));
    }
  });

  router.get('/projects', async (_req, res) => {
    res.json(await store.allProjects());
  });

  router.get('/config', (_req, res) => {
    res.json({ publicBaseUrl, pipelineMode });
  });

  router.get('/projects/:projectId', async (req, res) => {
    const details = await store.getProjectDetails(req.params.projectId);
    if (!details) return res.status(404).json({ error: 'Project not found' });
    res.json(details);
  });

  router.delete('/projects/:projectId', async (req, res) => {
    await store.deleteProject(req.params.projectId);
    res.status(204).end();
  });

  router.get('/projects/:projectId/job', async (req, res) => {
    const job = await store.getJobByProject(req.params.projectId);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.json(job);
  });

  router.post('/projects/:projectId/generate', async (req, res) => {
    const project = await store.getProject(req.params.projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    if (project.status === 'processing' || project.status === 'queued') {
      return res.status(409).json({ error: 'This scan is already processing.' });
    }
    if (project.splatUrl) {
      return res.status(409).json({ error: 'This scan already has a splat.' });
    }

    const video = await store.getVideoByProject(project.id);
    if (!video) return res.status(404).json({ error: 'Original video not found for this scan.' });

    const now = new Date().toISOString();
    let job = await store.getJobByProject(project.id);
    if (!job) {
      job = await store.addJob({
        id: crypto.randomUUID(),
        projectId: project.id,
        stage: 'queued',
        progress: 0,
        label: 'Queued splat generation',
        createdAt: now,
        updatedAt: now
      });
    } else {
      await store.updateJob(job.id, {
        stage: 'queued',
        progress: 0,
        label: 'Queued splat generation',
        errorMessage: undefined
      });
    }

    await store.updateProject(project.id, { status: 'queued' });
    void runJob(store, pipeline, project.id, job.id, video.filePath, project.name);
    res.status(202).json({ project: await store.getProject(project.id), job: await store.getJobByProject(project.id) });
  });

  router.post('/scans', upload.fields([
    { name: 'video', maxCount: 1 },
    { name: 'poses', maxCount: 1 }
  ]), async (req, res) => {
    const files = req.files as { video?: Express.Multer.File[]; poses?: Express.Multer.File[] } | undefined;
    const file = files?.video?.[0];
    const posesFile = files?.poses?.[0];
    const roomName = String(req.body.roomName || '').trim();
    const sourceType = String(req.body.sourceType || 'uploaded_video') as ProjectSourceType;
    if (!roomName) return res.status(400).json({ error: 'Room name is required.' });
    if (!file) return res.status(400).json({ error: 'Video file is required.' });

    const now = new Date().toISOString();
    const projectId = crypto.randomUUID();
    const poseAnalysis = posesFile ? await analyzePoseCapture(posesFile.path, projectId) : undefined;
    const project: Project = {
      id: projectId,
      name: roomName,
      sourceType,
      sourceUrl: posesFile ? `/uploads/${path.basename(posesFile.path)}` : undefined,
      status: 'draft',
      hasInferredCoverage: Boolean(poseAnalysis),
      videoDurationSeconds: poseAnalysis?.captureQuality.durationSeconds ? Math.round(poseAnalysis.captureQuality.durationSeconds) : undefined,
      frameCount: poseAnalysis?.captureQuality.totalFrames,
      captureQuality: poseAnalysis?.captureQuality,
      roomModelJson: poseAnalysis?.roomModelJson,
      createdAt: now,
      updatedAt: now
    };
    const job: ProcessingJob = {
      id: crypto.randomUUID(),
      projectId,
      stage: 'ready',
      progress: 100,
      label: posesFile ? 'AR preview ready' : 'Video uploaded',
      createdAt: now,
      updatedAt: now
    };
    const video: UploadedVideo = {
      id: crypto.randomUUID(),
      projectId,
      fileName: file.originalname,
      filePath: file.path,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      createdAt: now
    };

    await store.addProject(project);
    await store.addJob(job);
    await store.addVideo(video);
    if (poseAnalysis) await store.setInferences(projectId, poseAnalysis.inferences);

    res.status(202).json({ project, job });
  });

  router.post('/ar-scans', upload.fields([
    { name: 'video', maxCount: 1 },
    { name: 'poses', maxCount: 1 }
  ]), async (req, res) => {
    const files = req.files as { video?: Express.Multer.File[]; poses?: Express.Multer.File[] } | undefined;
    const videoFile = files?.video?.[0];
    const posesFile = files?.poses?.[0];
    const roomName = String(req.body.roomName || '').trim();
    if (!roomName) return res.status(400).json({ error: 'Room name is required.' });
    if (!videoFile) return res.status(400).json({ error: 'AR capture video file is required.' });

    const now = new Date().toISOString();
    const projectId = crypto.randomUUID();
    const poseAnalysis = posesFile ? await analyzePoseCapture(posesFile.path, projectId) : undefined;
    const project: Project = {
      id: projectId,
      name: roomName,
      sourceType: 'arkit_capture',
      sourceUrl: posesFile ? `/uploads/${path.basename(posesFile.path)}` : undefined,
      status: 'draft',
      hasInferredCoverage: Boolean(poseAnalysis),
      videoDurationSeconds: poseAnalysis?.captureQuality.durationSeconds ? Math.round(poseAnalysis.captureQuality.durationSeconds) : undefined,
      frameCount: poseAnalysis?.captureQuality.totalFrames,
      captureQuality: poseAnalysis?.captureQuality,
      roomModelJson: poseAnalysis?.roomModelJson,
      createdAt: now,
      updatedAt: now
    };
    const job: ProcessingJob = {
      id: crypto.randomUUID(),
      projectId,
      stage: 'ready',
      progress: 100,
      label: 'AR preview ready',
      createdAt: now,
      updatedAt: now
    };
    const video: UploadedVideo = {
      id: crypto.randomUUID(),
      projectId,
      fileName: videoFile.originalname,
      filePath: videoFile.path,
      mimeType: videoFile.mimetype,
      sizeBytes: videoFile.size,
      createdAt: now
    };

    await store.addProject(project);
    await store.addJob(job);
    await store.addVideo(video);
    if (poseAnalysis) await store.setInferences(projectId, poseAnalysis.inferences);

    res.status(202).json({ project, job });
  });

  router.get('/scan-qr', async (req, res) => {
    const url = String(req.query.url || `${publicBaseUrl}/new`);
    const svg = await QRCode.toString(url, {
      type: 'svg',
      margin: 1,
      width: 260,
      color: { dark: '#111827', light: '#ffffff' }
    });
    res.type('image/svg+xml').send(svg);
  });

  return router;
}

interface PosePayload {
  frameCount?: number;
  frames?: Array<{
    cameraTransform?: number[];
    transform?: number[];
    intrinsics?: number[];
    imageResolution?: number[];
    resolution?: number[];
    timeSeconds?: number;
    relativeTimeSeconds?: number;
    trackingState?: string;
    featurePointCount?: number;
    sampledFeaturePoints?: number[];
  }>;
  planes?: Array<{
    alignment?: string;
    classification?: string;
    transform?: number[];
    center?: number[];
    extent?: number[];
  }>;
}

interface PoseCaptureAnalysis {
  roomModelJson: string;
  captureQuality: CaptureQualityMetrics;
  inferences: BlindSpotInference[];
}

async function analyzePoseCapture(posesPath: string, projectId: string): Promise<PoseCaptureAnalysis | undefined> {
  try {
    const payload = JSON.parse(await readFile(posesPath, 'utf8')) as PosePayload;
    const points: Array<[number, number, number]> = [];
    const cameraPath: Array<[number, number, number]> = [];
    for (const frame of payload.frames ?? []) {
      const sampled = frame.sampledFeaturePoints ?? [];
      for (let i = 0; i + 2 < sampled.length; i += 3) {
        points.push([sampled[i], sampled[i + 1], sampled[i + 2]]);
      }
      const transform = frameTransform(frame);
      if (transform.length >= 16) {
        const position: [number, number, number] = [transform[12], transform[13], transform[14]];
        points.push(position);
        cameraPath.push(position);
      }
    }

    const horizontalPlanes = (payload.planes ?? []).filter((plane) => plane.alignment === 'horizontal');
    const verticalPlanes = (payload.planes ?? []).filter((plane) => plane.alignment === 'vertical');
    const floorPlane = horizontalPlanes
      .filter((plane) => plane.classification === 'floor')
      .sort((a, b) => planeY(a) - planeY(b))[0]
      ?? horizontalPlanes.sort((a, b) => planeY(a) - planeY(b))[0];
    const ceilingPlane = horizontalPlanes
      .filter((plane) => plane.classification === 'ceiling')
      .sort((a, b) => planeY(b) - planeY(a))[0];

    const xs = points.map((point) => point[0]);
    const ys = points.map((point) => point[1]);
    const zs = points.map((point) => point[2]);
    if (xs.length < 20 || ys.length < 20 || zs.length < 20) return undefined;

    const frames = payload.frames ?? [];
    const floorY = floorPlane ? planeY(floorPlane) : percentile(ys, 0.08);
    const ceilingY = ceilingPlane ? planeY(ceilingPlane) : Math.max(floorY + 2.4, percentile(ys, 0.96));
    const minX = percentile(xs, 0.03);
    const maxX = percentile(xs, 0.97);
    const minZ = percentile(zs, 0.03);
    const maxZ = percentile(zs, 0.97);
    const width = clamp(maxX - minX, 2, 25);
    const depth = clamp(maxZ - minZ, 2, 25);
    const height = clamp(ceilingY - floorY, 2.1, 4.5);
    const durationSeconds = inferDurationSeconds(frames);
    const featureCounts = frames.map((frame) => frame.featurePointCount).filter(isFiniteNumber);
    const averageFeaturePoints = featureCounts.length
      ? featureCounts.reduce((sum, value) => sum + value, 0) / featureCounts.length
      : undefined;
    const minimumFeaturePoints = featureCounts.length ? Math.min(...featureCounts) : undefined;
    const normalTrackingFrames = frames.filter((frame) => frame.trackingState?.startsWith('normal')).length;
    const weakTrackingFrames = frames.filter((frame) => frame.trackingState && !frame.trackingState.startsWith('normal')).length;
    const trackingFrameCount = Math.max(1, frames.filter((frame) => frame.trackingState).length);
    const pathLengthMeters = calculatePathLength(cameraPath);
    const pathAreaSquareMeters = calculatePathArea(cameraPath);
    const roomAreaSquareMeters = width * depth;
    const warnings = buildCoverageWarnings({
      durationSeconds,
      averageFeaturePoints,
      normalTrackingRatio: normalTrackingFrames / trackingFrameCount,
      weakTrackingRatio: weakTrackingFrames / trackingFrameCount,
      wallPlaneCount: verticalPlanes.length,
      horizontalPlaneCount: horizontalPlanes.length,
      floorDetected: Boolean(floorPlane),
      ceilingDetected: Boolean(ceilingPlane),
      pathLengthMeters,
      pathAreaSquareMeters,
      roomAreaSquareMeters,
      width,
      depth,
      cameraPath,
      minX,
      maxX,
      minZ,
      maxZ
    });
    const coverageScore = calculateCoverageScore({
      warnings,
      durationSeconds,
      averageFeaturePoints,
      normalTrackingRatio: normalTrackingFrames / trackingFrameCount,
      pathAreaSquareMeters,
      roomAreaSquareMeters,
      wallPlaneCount: verticalPlanes.length,
      floorDetected: Boolean(floorPlane)
    });
    const captureQuality: CaptureQualityMetrics = {
      coverageScore,
      durationSeconds: round(durationSeconds),
      totalFrames: payload.frameCount ?? frames.length,
      analyzedFrames: frames.length,
      averageFeaturePoints: averageFeaturePoints ? Math.round(averageFeaturePoints) : undefined,
      minimumFeaturePoints,
      normalTrackingRatio: round(normalTrackingFrames / trackingFrameCount),
      weakTrackingRatio: round(weakTrackingFrames / trackingFrameCount),
      wallPlaneCount: verticalPlanes.length,
      horizontalPlaneCount: horizontalPlanes.length,
      floorDetected: Boolean(floorPlane),
      ceilingDetected: Boolean(ceilingPlane),
      pathLengthMeters: round(pathLengthMeters),
      pathAreaSquareMeters: round(pathAreaSquareMeters),
      roomWidthMeters: round(width),
      roomDepthMeters: round(depth),
      roomHeightMeters: round(height),
      warnings
    };
    const previewPoints = downsample(points, 360).map((point) => point.map(round));

    return {
      captureQuality,
      inferences: coverageInferences(projectId, captureQuality),
      roomModelJson: JSON.stringify({
      version: 1,
      coordinateSystem: 'arkit',
      origin: {
        x: (minX + maxX) / 2,
        y: floorY,
        z: (minZ + maxZ) / 2
      },
      size: { width, depth, height },
      floorY,
      ceilingY: floorY + height,
      confidence: Math.min(0.95, 0.45 + horizontalPlanes.length * 0.08 + verticalPlanes.length * 0.05),
      preview: {
        cameraPath: downsample(cameraPath, 120).map((point) => point.map(round)),
        points: previewPoints
      },
      source: {
        framePointCount: points.length,
        capturedFrameCount: payload.frameCount ?? frames.length,
        durationSeconds: round(durationSeconds),
        averageFeaturePoints: captureQuality.averageFeaturePoints,
        pathLengthMeters: captureQuality.pathLengthMeters,
        horizontalPlaneCount: horizontalPlanes.length,
        verticalPlaneCount: verticalPlanes.length,
        floorDetected: Boolean(floorPlane),
        ceilingDetected: Boolean(ceilingPlane),
        coverageScore
      }
    })
    };
  } catch {
    return undefined;
  }
}

function frameTransform(frame: NonNullable<PosePayload['frames']>[number]) {
  return frame.cameraTransform ?? frame.transform ?? [];
}

function inferDurationSeconds(frames: NonNullable<PosePayload['frames']>) {
  const explicit = frames
    .map((frame) => frame.timeSeconds ?? frame.relativeTimeSeconds)
    .filter(isFiniteNumber);
  if (explicit.length) return Math.max(...explicit);
  return frames.length / 30;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function calculatePathLength(path: Array<[number, number, number]>) {
  let length = 0;
  for (let i = 1; i < path.length; i += 1) {
    const prev = path[i - 1];
    const next = path[i];
    length += Math.hypot(next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]);
  }
  return length;
}

function calculatePathArea(path: Array<[number, number, number]>) {
  if (path.length < 2) return 0;
  const xs = path.map((point) => point[0]);
  const zs = path.map((point) => point[2]);
  return Math.max(0, Math.max(...xs) - Math.min(...xs)) * Math.max(0, Math.max(...zs) - Math.min(...zs));
}

function buildCoverageWarnings(input: {
  durationSeconds: number;
  averageFeaturePoints?: number;
  normalTrackingRatio: number;
  weakTrackingRatio: number;
  wallPlaneCount: number;
  horizontalPlaneCount: number;
  floorDetected: boolean;
  ceilingDetected: boolean;
  pathLengthMeters: number;
  pathAreaSquareMeters: number;
  roomAreaSquareMeters: number;
  width: number;
  depth: number;
  cameraPath: Array<[number, number, number]>;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}) {
  const warnings: string[] = [];
  if (input.durationSeconds < 60) {
    warnings.push('Capture is very short for a property walkthrough.');
  } else if (input.durationSeconds < 120) {
    warnings.push('Capture may be short for a complete walkthrough.');
  }
  if (input.averageFeaturePoints !== undefined && input.averageFeaturePoints < 120) {
    warnings.push('ARKit saw low visual feature density.');
  }
  if (input.normalTrackingRatio < 0.75 || input.weakTrackingRatio > 0.25) {
    warnings.push('Tracking was weak for a meaningful part of the scan.');
  }
  if (input.wallPlaneCount < 4) {
    warnings.push('Few wall planes were detected, so corners or room boundaries may be incomplete.');
  }
  if (input.horizontalPlaneCount < 1 || !input.floorDetected) {
    warnings.push('Floor detection is weak; the walkthrough may need grounding review.');
  }
  if (input.pathLengthMeters < 8) {
    warnings.push('Camera path is short; walk farther through rooms and doorways.');
  }
  if (input.roomAreaSquareMeters > 8 && input.pathAreaSquareMeters / input.roomAreaSquareMeters < 0.18) {
    warnings.push('Camera path covers a narrow area compared with the inferred room bounds.');
  }
  if (missingCornerCount(input.cameraPath, input.minX, input.maxX, input.minZ, input.maxZ) >= 2) {
    warnings.push('Multiple inferred corners were not closely revisited.');
  }
  if (!input.ceilingDetected && input.durationSeconds >= 60) {
    warnings.push('Ceiling was not confidently detected; include one slow upward pass if ceiling detail matters.');
  }
  return warnings;
}

function missingCornerCount(path: Array<[number, number, number]>, minX: number, maxX: number, minZ: number, maxZ: number) {
  if (path.length < 4) return 4;
  const threshold = Math.max(1.25, Math.min(maxX - minX, maxZ - minZ) * 0.22);
  const corners: Array<[number, number]> = [
    [minX, minZ],
    [minX, maxZ],
    [maxX, minZ],
    [maxX, maxZ]
  ];
  return corners.filter(([x, z]) => path.every((point) => Math.hypot(point[0] - x, point[2] - z) > threshold)).length;
}

function calculateCoverageScore(input: {
  warnings: string[];
  durationSeconds: number;
  averageFeaturePoints?: number;
  normalTrackingRatio: number;
  pathAreaSquareMeters: number;
  roomAreaSquareMeters: number;
  wallPlaneCount: number;
  floorDetected: boolean;
}) {
  let score = 100;
  score -= input.warnings.length * 8;
  if (input.durationSeconds < 60) score -= 18;
  else if (input.durationSeconds < 120) score -= 8;
  if (input.averageFeaturePoints !== undefined) score += clamp((input.averageFeaturePoints - 120) / 12, -12, 10);
  score += clamp((input.normalTrackingRatio - 0.75) * 35, -16, 8);
  if (input.roomAreaSquareMeters > 0) {
    score += clamp((input.pathAreaSquareMeters / input.roomAreaSquareMeters - 0.18) * 70, -12, 10);
  }
  score += clamp((input.wallPlaneCount - 4) * 3, -10, 8);
  if (!input.floorDetected) score -= 8;
  return Math.round(clamp(score, 0, 100));
}

function coverageInferences(projectId: string, quality: CaptureQualityMetrics): BlindSpotInference[] {
  const findings: BlindSpotInference[] = [];
  const severity = quality.coverageScore < 55 ? 'high' : quality.coverageScore < 75 ? 'medium' : 'low';
  if (quality.warnings?.length) {
    findings.push({
      id: crypto.randomUUID(),
      projectId,
      label: `Coverage score ${quality.coverageScore}/100`,
      description: quality.warnings.join(' '),
      confidence: severity === 'high' ? 0.86 : severity === 'medium' ? 0.74 : 0.62,
      severity,
      suggestedCapture: suggestedCaptureForQuality(quality)
    });
  } else {
    findings.push({
      id: crypto.randomUUID(),
      projectId,
      label: `Coverage score ${quality.coverageScore}/100`,
      description: 'ARKit tracking, path length, feature density, and room bounds look ready for splat generation.',
      confidence: 0.78,
      severity: 'low'
    });
  }

  if ((quality.wallPlaneCount ?? 0) < 4) {
    findings.push({
      id: crypto.randomUUID(),
      projectId,
      label: 'Room boundaries need more wall coverage',
      description: 'The capture did not detect enough vertical planes to confidently infer all walls.',
      confidence: 0.72,
      severity: 'medium',
      suggestedCapture: 'Make a slower lap around the perimeter, pausing briefly at corners and doorways.'
    });
  }

  if ((quality.pathLengthMeters ?? 0) < 8 || (quality.pathAreaSquareMeters ?? 0) < 3) {
    findings.push({
      id: crypto.randomUUID(),
      projectId,
      label: 'Walkthrough path is too compact',
      description: 'The camera path does not cover enough floor area for a full walkthrough.',
      confidence: 0.8,
      severity: 'high',
      suggestedCapture: 'Walk through each room and hallway with overlapping passes instead of scanning from one spot.'
    });
  }

  return findings;
}

function suggestedCaptureForQuality(quality: CaptureQualityMetrics) {
  if ((quality.durationSeconds ?? 0) < 60) return 'Record at least 60 seconds for a small area, and closer to 3-5 minutes for a full property.';
  if ((quality.averageFeaturePoints ?? 999) < 120) return 'Improve lighting and aim at textured walls, floors, trim, furniture edges, and door frames.';
  if ((quality.normalTrackingRatio ?? 1) < 0.75) return 'Move slower, avoid fast turns, and revisit previously seen areas before entering a new room.';
  return 'Add one slower perimeter pass, revisit corners, then pass through doorways and hallways with overlap.';
}

function planeY(plane: { transform?: number[]; center?: number[] }) {
  return (plane.transform?.[13] ?? 0) + (plane.center?.[1] ?? 0);
}

function percentile(values: number[], pct: number) {
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  return sorted[Math.floor(clamp(pct, 0, 1) * (sorted.length - 1))];
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function downsample<T>(items: T[], maxItems: number) {
  if (items.length <= maxItems) return items;
  const stride = items.length / maxItems;
  return Array.from({ length: maxItems }, (_, index) => items[Math.floor(index * stride)]);
}

function round(value: number) {
  return Math.round(value * 1000) / 1000;
}

async function runJob(
  store: JsonStore,
  pipeline: SplatPipeline,
  projectId: string,
  jobId: string,
  videoPath: string,
  roomName: string
) {
  try {
    await store.updateProject(projectId, { status: 'processing' });
    await store.updateJob(jobId, { stage: 'uploading', progress: 8, label: 'Upload received' });
    const result = await pipeline.generate({ projectId, videoPath, roomName }, async (stage, progress, label) => {
      await store.updateJob(jobId, { stage: stage as ProcessingJob['stage'], progress, label });
    });
    const existingInferences = await store.getInferences(projectId);
    await store.setInferences(projectId, [...existingInferences, ...result.metadata.inferredBlindSpots]);
    const project = await store.getProject(projectId);
    await store.updateProject(projectId, {
      status: 'ready',
      splatUrl: result.splatUrl,
      previewImageUrl: result.previewImageUrl,
      videoDurationSeconds: result.metadata.sourceVideoSeconds || project?.videoDurationSeconds,
      frameCount: result.metadata.extractedFrameCount || project?.frameCount,
      pointCount: result.metadata.pointCount
    });
    await store.updateJob(jobId, { stage: 'ready', progress: 100, label: 'Ready' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown processing failure';
    await store.updateProject(projectId, { status: 'failed' });
    await store.updateJob(jobId, { stage: 'failed', progress: 100, label: 'Failed', errorMessage: message });
  }
}
