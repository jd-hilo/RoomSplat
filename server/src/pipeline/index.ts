import type { SplatPipeline } from './types.js';
import { MockSplatPipeline } from './mock-pipeline.js';
import { RealSplatPipeline } from './real-pipeline.js';
import { KiriEnginePipeline } from './kiri-pipeline.js';

interface PipelineConfig {
  mode: string;
  framesRoot: string;
  generatedRoot: string;
  ffmpegPath: string;
  brushBinPath: string;
  colmapBinPath: string;
  frameSampleFps: number;
  kiriApiKey?: string;
}

export function createPipeline(config: PipelineConfig): SplatPipeline {
  if (config.mode === 'mock') {
    return new MockSplatPipeline(config.generatedRoot);
  }
  if (config.mode === 'kiri') {
    return new KiriEnginePipeline({
      apiKey: config.kiriApiKey || '',
      generatedRoot: config.generatedRoot,
      framesRoot: config.framesRoot,
      ffmpegPath: config.ffmpegPath
    });
  }
  return new RealSplatPipeline(config);
}
