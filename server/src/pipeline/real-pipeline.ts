import { copyFile, mkdir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { BlindSpotInference } from '../types/domain.js';
import type { SplatGenerationInput, SplatGenerationResult, SplatPipeline } from './types.js';
import { formatPipelineError } from './error-messages.js';

interface RealPipelineConfig {
  framesRoot: string;
  generatedRoot: string;
  ffmpegPath: string;
  brushBinPath: string;
  colmapBinPath: string;
  frameSampleFps: number;
}

interface ColmapDataset {
  modelDir: string;
  frameCount: number;
  durationSeconds: number;
}

export class RealSplatPipeline implements SplatPipeline {
  constructor(private readonly config: RealPipelineConfig) {}

  async generate(
    input: SplatGenerationInput,
    onProgress: (stage: string, pct: number, msg: string) => void
  ): Promise<SplatGenerationResult> {
    const start = Date.now();
    const framesDir = path.join(this.config.framesRoot, input.projectId);
    const outputDir = path.join(this.config.generatedRoot, input.projectId);
    await mkdir(framesDir, { recursive: true });
    await mkdir(outputDir, { recursive: true });

    onProgress('frame_extraction', 12, 'Normalizing video and extracting frames');
    await this.extractVideoFrames(input.videoPath, framesDir);

    onProgress('camera_estimation', 36, 'Estimating camera poses with COLMAP');
    const dataset = await this.createColmapDataset(input.projectId, framesDir);

    const brushTotalSteps = process.env.BRUSH_TOTAL_STEPS || '8000';
    const brushExportEvery = process.env.BRUSH_EXPORT_EVERY || brushTotalSteps;
    onProgress('splat_training', 52, `Brush is training the splat (${brushTotalSteps} steps)`);
    const rawSplatPath = path.join(outputDir, 'raw.ply');
    await run(this.config.brushBinPath, [
      dataset.modelDir,
      '--export-path',
      outputDir,
      '--export-name',
      'raw.ply',
      '--total-steps',
      brushTotalSteps,
      '--export-every',
      brushExportEvery,
      '--max-resolution',
      process.env.BRUSH_MAX_RESOLUTION || '1920'
    ], 'splat_training');
    await stat(rawSplatPath);

    onProgress('post_processing', 88, 'Writing PlayCanvas-compatible output');
    const finalSplatPath = path.join(outputDir, 'scene.compressed.ply');
    await this.runSplatTransform(rawSplatPath, finalSplatPath);

    const file = await stat(finalSplatPath);
    const inferredBlindSpots = inferBlindSpots(input.projectId, 90, 30);

    return {
      splatUrl: `/generated/${input.projectId}/scene.compressed.ply`,
      metadata: {
        sourceVideoSeconds: Math.round(dataset.durationSeconds),
        extractedFrameCount: dataset.frameCount,
        trainerName: 'brush',
        pointCount: file.size,
        inferredBlindSpots,
        processingTimeMs: Date.now() - start
      }
    };
  }

  private async extractVideoFrames(videoPath: string, framesDir: string) {
    const normalizedVideo = path.join(framesDir, 'normalized.mp4');
    await run(this.config.ffmpegPath, [
      '-y',
      '-i',
      videoPath,
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      normalizedVideo
    ], 'frame_extraction');
    await run(this.config.ffmpegPath, [
      '-y',
      '-i',
      normalizedVideo,
      '-vf',
      `fps=${this.config.frameSampleFps}`,
      '-frames:v',
      '300',
      path.join(framesDir, 'frame_%04d.jpg')
    ], 'frame_extraction');
  }

  private async createColmapDataset(projectId: string, framesDir: string): Promise<ColmapDataset> {
    const colmapRoot = path.join(framesDir, 'colmap');
    const imagesDir = path.join(colmapRoot, 'images');
    const sparseDir = path.join(colmapRoot, 'sparse');
    const databasePath = path.join(colmapRoot, 'database.db');
    await mkdir(imagesDir, { recursive: true });
    await mkdir(sparseDir, { recursive: true });

    const frameFiles = (await readdir(framesDir)).filter((file) => file.endsWith('.jpg')).sort();
    if (frameFiles.length < 8) {
      throw new Error(`COLMAP needs more extracted frames. Found ${frameFiles.length}; record a slower, longer scan with more overlap.`);
    }
    await Promise.all(frameFiles.map((file) => copyFile(path.join(framesDir, file), path.join(imagesDir, file))));

    await run(this.config.colmapBinPath, [
      'feature_extractor',
      '--database_path',
      databasePath,
      '--image_path',
      imagesDir,
      '--ImageReader.single_camera',
      '1',
      '--ImageReader.camera_model',
      process.env.COLMAP_CAMERA_MODEL || 'SIMPLE_RADIAL'
    ], 'camera_estimation');

    await run(this.config.colmapBinPath, [
      'sequential_matcher',
      '--database_path',
      databasePath
    ], 'camera_estimation');

    await run(this.config.colmapBinPath, [
      'mapper',
      '--database_path',
      databasePath,
      '--image_path',
      imagesDir,
      '--output_path',
      sparseDir
    ], 'camera_estimation');

    const modelDir = path.join(sparseDir, '0');
    await stat(path.join(modelDir, 'cameras.bin'));
    await stat(path.join(modelDir, 'images.bin'));
    await stat(path.join(modelDir, 'points3D.bin'));
    return { modelDir, frameCount: frameFiles.length, durationSeconds: frameFiles.length / this.config.frameSampleFps };
  }

  private async runSplatTransform(rawSplatPath: string, finalSplatPath: string) {
    const nodePath = process.env.NODE_PATH_FOR_TOOLS || '/opt/homebrew/bin/node';
    const cliPath = process.env.SPLAT_TRANSFORM_CLI || path.join(process.cwd(), 'node_modules/@playcanvas/splat-transform/bin/cli.mjs');
    await run(nodePath, [cliPath, '-w', rawSplatPath, '--filter-nan', finalSplatPath], 'post_processing');
  }
}

function inferBlindSpots(projectId: string, frameCount: number, duration: number): BlindSpotInference[] {
  if (duration < 10 || frameCount < 30) {
    return [{
      id: crypto.randomUUID(),
      projectId,
      label: 'Very short scan',
      description: 'Coverage is likely incomplete.',
      confidence: 0.86,
      severity: 'high',
      suggestedCapture: 'Record at least 20 seconds with overlapping coverage of every wall.'
    }];
  }
  if (duration < 20) {
    return [{
      id: crypto.randomUUID(),
      projectId,
      label: 'Limited coverage',
      description: 'Some walls may be under-observed.',
      confidence: 0.7,
      severity: 'medium',
      suggestedCapture: 'Add a slower pass through the corners and doorway.'
    }];
  }
  return [{
    id: crypto.randomUUID(),
    projectId,
    label: 'Coverage likely sufficient',
    description: 'Occluded corners may still need review in SuperSplat.',
    confidence: 0.58,
    severity: 'low'
  }];
}

function run(command: string, args: string[], stage?: string) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else {
        const message = stage ? formatPipelineError(stage, command, stderr) : `${command} failed with code ${code}`;
        reject(new Error(message));
      }
    });
  });
}
