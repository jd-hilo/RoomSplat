import type { SplatGenerationInput, SplatGenerationResult, SplatPipeline } from './types.js';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class MockSplatPipeline implements SplatPipeline {
  constructor(_generatedRoot: string) {}

  async generate(
    input: SplatGenerationInput,
    onProgress: (stage: string, pct: number, msg: string) => void
  ): Promise<SplatGenerationResult> {
    const start = Date.now();
    const steps = [
      ['frame_extraction', 22, 'Extracting representative frames'],
      ['camera_estimation', 42, 'Estimating camera poses'],
      ['splat_training', 74, 'Training Gaussian Splat'],
      ['post_processing', 92, 'Compressing for PlayCanvas']
    ] as const;

    for (const [stage, pct, msg] of steps) {
      onProgress(stage, pct, msg);
      await wait(600);
    }

    throw new Error(
      `Mock pipeline does not generate a real Gaussian Splat for "${input.roomName}". ` +
      `Restart with SPLAT_PIPELINE_MODE=real and configure FFMPEG_PATH, BRUSH_BIN_PATH, and @playcanvas/splat-transform. ` +
      `Mock elapsed ${Date.now() - start}ms.`
    );
  }
}
