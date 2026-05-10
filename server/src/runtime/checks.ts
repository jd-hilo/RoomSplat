import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { constants } from 'node:fs';

export async function commandExists(command: string, args = ['--version']) {
  return new Promise<boolean>((resolve) => {
    const child = spawn(command, args, { stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0 || code === 1));
  });
}

async function executableExists(filePath: string) {
  try {
    await access(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function validateRealPipeline(config: {
  ffmpegPath: string;
  brushBinPath: string;
  colmapBinPath: string;
}) {
  const missing: string[] = [];
  if (!await commandExists(config.ffmpegPath, ['-version'])) missing.push(`ffmpeg at "${config.ffmpegPath}"`);
  const colmapLooksLikePath = config.colmapBinPath.includes('/');
  const hasColmap = colmapLooksLikePath
    ? await executableExists(config.colmapBinPath)
    : await commandExists(config.colmapBinPath, []);
  if (!hasColmap) missing.push(`COLMAP at "${config.colmapBinPath}"`);
  const brushLooksLikePath = config.brushBinPath.includes('/');
  const hasBrush = brushLooksLikePath
    ? await executableExists(config.brushBinPath)
    : await commandExists(config.brushBinPath, []);
  if (!hasBrush) missing.push(`Brush at "${config.brushBinPath}"`);

  if (missing.length) {
    throw new Error(
      `Real splat pipeline is selected, but required tools are missing: ${missing.join(', ')}. ` +
      `Install them or set FFMPEG_PATH and BRUSH_BIN_PATH before starting the server.`
    );
  }
}
