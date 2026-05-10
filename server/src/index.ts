import express from 'express';
import cors from 'cors';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi } from './routes/api.js';
import { JsonStore } from './storage/json-store.js';
import { createPipeline } from './pipeline/index.js';
import { validateRealPipeline } from './runtime/checks.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');
const port = Number(process.env.PORT || 8787);
const clientOrigin = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
const publicBaseUrl = process.env.PUBLIC_BASE_URL || clientOrigin;
const pipelineMode = process.env.SPLAT_PIPELINE_MODE || 'kiri';
const uploadsRoot = path.join(root, 'uploads');
const framesRoot = path.join(root, 'frames');
const generatedRoot = path.join(root, 'generated');
const superSplatDist = path.join(root, 'supersplat-main', 'dist');
const ffmpegPath = resolveToolPath(process.env.FFMPEG_PATH, [
  '/opt/homebrew/bin/ffmpeg',
  '/usr/local/bin/ffmpeg',
  '/usr/bin/ffmpeg'
], 'ffmpeg');

const store = new JsonStore(path.join(root, 'data', 'roomsplat.json'));
const pipeline = createPipeline({
  mode: pipelineMode,
  framesRoot,
  generatedRoot,
  ffmpegPath,
  brushBinPath: process.env.BRUSH_BIN_PATH || 'brush',
  colmapBinPath: process.env.COLMAP_BIN_PATH || 'colmap',
  frameSampleFps: Number(process.env.FRAME_SAMPLE_FPS || 3),
  kiriApiKey: process.env.KIRI_API_KEY
});

const app = express();
app.use(cors({ origin: true }));
app.use(express.json());
app.use('/uploads', express.static(uploadsRoot));
app.use('/generated', express.static(generatedRoot));
if (existsSync(superSplatDist)) {
  app.use('/supersplat', express.static(superSplatDist));
}
app.use('/api', createApi({ store, pipeline, uploadsRoot, publicBaseUrl, pipelineMode }));

const clientDist = path.join(root, 'dist/client');
const clientIndex = path.join(clientDist, 'index.html');
if (existsSync(clientIndex)) {
  app.use(express.static(clientDist));
  app.get('*splat', (_req, res) => {
    res.sendFile(clientIndex);
  });
} else {
  app.get('*splat', (_req, res) => {
    res.status(404).json({
      error: 'Frontend dev server is separate in development.',
      open: publicBaseUrl
    });
  });
}

if (pipelineMode === 'real') {
  await validateRealPipeline({
    ffmpegPath,
    brushBinPath: process.env.BRUSH_BIN_PATH || 'brush',
    colmapBinPath: process.env.COLMAP_BIN_PATH || 'colmap'
  });
}

if (pipelineMode === 'kiri' && !process.env.KIRI_API_KEY) {
  console.warn('⚠️  KIRI_API_KEY is not set. Submissions will fail until you add it to .env');
}

const server = app.listen(port, () => {
  console.log(`RoomSplat API listening on http://localhost:${port}`);
  console.log(`Splat pipeline mode: ${pipelineMode}`);
});
server.requestTimeout = 60 * 60 * 1000;
server.headersTimeout = 60 * 60 * 1000 + 5000;
server.keepAliveTimeout = 2 * 60 * 1000;

function resolveToolPath(configuredPath: string | undefined, candidates: string[], fallback: string) {
  if (configuredPath) return configuredPath;
  return candidates.find((candidate) => existsSync(candidate)) || fallback;
}
