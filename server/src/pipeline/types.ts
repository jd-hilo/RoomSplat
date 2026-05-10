import type { BlindSpotInference } from '../types/domain.js';

export interface SplatTrainerInput {
  projectId: string;
  framesDir: string;
  workingDir: string;
}

export interface SplatTrainerResult {
  rawSplatPath: string;
  pointCount?: number;
  trainingTimeMs: number;
  trainerName: string;
}

export interface SplatTrainer {
  train(input: SplatTrainerInput, onProgress: (pct: number, msg: string) => void): Promise<SplatTrainerResult>;
}

export interface SplatPostProcessorInput {
  rawSplatPath: string;
  outputDir: string;
}

export interface SplatPostProcessorResult {
  finalSplatPath: string;
  finalSplatUrl: string;
  format: 'ply' | 'compressed_ply';
  fileSizeBytes: number;
}

export interface SplatPostProcessor {
  process(input: SplatPostProcessorInput): Promise<SplatPostProcessorResult>;
}

export interface SplatGenerationInput {
  projectId: string;
  videoPath: string;
  roomName: string;
}

export interface SplatGenerationResult {
  splatUrl: string;
  previewImageUrl?: string;
  metadata: {
    sourceVideoSeconds: number;
    extractedFrameCount: number;
    pointCount?: number;
    trainerName: string;
    inferredBlindSpots: BlindSpotInference[];
    processingTimeMs: number;
  };
}

export interface SplatPipeline {
  generate(
    input: SplatGenerationInput,
    onProgress: (stage: string, pct: number, msg: string) => void
  ): Promise<SplatGenerationResult>;
}
