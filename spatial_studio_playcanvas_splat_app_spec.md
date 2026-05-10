# RoomSplat Studio — App Spec for Codex

## Project Name

RoomSplat Studio

## One Sentence Summary

Build a web app where a user records a short walkaround video of a room in their phone browser, the backend trains a real Gaussian Splat from the video, and the result is served as an interactive PlayCanvas walkthrough that anyone can open from a link.

## Product Goal

Mirror the viral "scan a room with your phone, walk through it in a browser" workflow as a working MVP:

1. User opens the app on their phone.
2. User records a slow walkaround video of a room in the browser.
3. Video uploads to the backend.
4. Backend extracts frames, trains a real Gaussian Splat, post-processes for PlayCanvas.
5. User opens an interactive 3D viewer in any browser, on any device, from a shareable link.

The "magic" of this product is the viewer experience. A clean phone capture flow plus a real splat in a browser tab is the entire MVP.

## Codex Build Objective

Implement a working end-to-end MVP of RoomSplat Studio.

The MVP must integrate a real photos-to-splat training pipeline. No shortcuts on the splat itself — a real `.ply` or `.compressed.ply` must be produced from the user's video and rendered in a real PlayCanvas viewer.

The MVP must support phone-browser video recording as the primary capture flow. Direct video file upload is supported as a secondary path.

The UI is intentionally minimal. Function over form. No marketing pages, no decorative components, no animations beyond defaults. The MVP should feel like a serious internal tool, not a designed product. Visual polish is a P2 task.

## Important Constraint

Do not build a generic landing page. Build an actual app with a capture flow, job status, project dashboard, and 3D viewer.

## Target Users

- Real estate agents who want a near-zero-cost way to turn a phone walkthrough into a 3D listing tour.
- Homeowners who want to preview or document rooms in 3D.
- Interior designers and Airbnb hosts who want a quick room scan without expensive capture hardware.
- Future version: users who paste a Zillow listing URL and get a complete generated walkthrough.

## Honest Capability Notes

This is a browser-based capture flow. It will not match the on-device AR scanning UX of native apps like Polycam or Scaniverse. There is no real-time mesh preview during capture, no AR reticle, no on-device pose tracking. The user records a normal video; the backend does all the heavy lifting.

This is a deliberate tradeoff for shipping speed. The result in the viewer is what the user actually experiences as "magic," and that part is fully achievable in a browser-only stack.

## Technology Stack

| Layer | Choice | Notes |
|---|---|---|
| Capture | Browser `MediaRecorder` API | Works on iOS Safari + Android Chrome |
| Frame extraction & format normalization | ffmpeg (server-side) | Handles iOS `.mov` and Android `.webm` |
| Splat training | [Brush](https://github.com/ArthurBrussee/brush) | Cross-platform, local CLI, no GPU server, no API keys |
| Splat post-processing | [`@playcanvas/splat-transform`](https://github.com/playcanvas/splat-transform) | Headless conversion to PlayCanvas-compatible format |
| Manual splat editing | [SuperSplat](https://github.com/playcanvas/supersplat) (cloned as `superslat-main`) | Browser editor, used manually outside the pipeline |
| Viewer | PlayCanvas Engine + splat support | Real splat rendering in any browser |
| Frontend | React + Vite + TypeScript + Tailwind | Default components only, no custom design |
| Backend | Node.js + Express + TypeScript | In-process job queue for MVP |
| Database | SQLite + Drizzle ORM | Local persistence |
| File storage | Local `/uploads`, `/frames`, `/generated` | Future: S3 / Cloudflare R2 |

## MVP User Flow

### Main Flow (Phone Browser)

1. User opens the app on their phone.
2. User taps "New scan."
3. User grants camera permission.
4. User records a slow walkaround video of one room (target 15–60 seconds, slow steady pan, overlapping coverage of every wall).
5. App shows a live preview, recording timer, stop button.
6. User taps stop, names the room (e.g. "Living Room"), and submits.
7. Browser uploads the video to the backend.
8. Backend creates a project and a processing job.
9. Frontend polls and shows job progress through stages:
   - Uploading
   - Extracting frames
   - Estimating camera poses (Brush)
   - Training splat (Brush)
   - Post-processing (splat-transform)
   - Ready
10. When complete, the user opens the interactive 3D viewer.
11. User can orbit, pan, zoom.
12. User taps "Copy share link." Anyone can open it in any browser.

### Capture Fallback (Desktop / Existing Video)

The same New Scan page accepts an uploaded video file (mp4, mov, webm, max 200 MB). The phone-browser recording flow is primary; file upload is documented as a secondary path.

### Future Zillow Flow (Not in MVP)

Schema and data model leave room for it.

1. User pastes a Zillow listing URL.
2. Backend extracts listing photos.
3. AI groups photos by room.
4. Each room becomes a separate splat job.
5. App stitches rooms into a whole-home walkthrough.

## Core Features

### P0 Features (Required for MVP)

#### Phone-Browser Video Capture

The new scan page must include a real in-browser camera recorder.

Requirements:

- Use `navigator.mediaDevices.getUserMedia` for camera access.
- Prefer rear camera on mobile: `facingMode: { ideal: "environment" }`.
- Use `MediaRecorder` to record video.
- Show live preview, recording timer, stop button, retake button.
- Display guidance text near the preview: "Walk slowly. Pan smoothly. Cover every corner. Aim for 15–60 seconds."
- Accept whatever container/codec the browser produces. iOS Safari typically produces `.mov`/H.264, Android Chrome typically produces `.webm`/VP8 or VP9. The backend will normalize.
- Hard cap recorded duration at 90 seconds (auto-stop at the cap).
- Maximum upload size: 200 MB.
- After recording, show a preview playback before submit, with a retake button.

Acceptance criteria:

- Given a user opens the new scan page on a phone, when they tap record, then the rear camera activates and the live preview appears.
- Given recording is active, when the user taps stop, then a playable preview of the recording appears.
- Given a user submits the recording, when the upload completes, then a project and job are created.
- Given a recording reaches 90 seconds, when the timer hits the cap, then recording auto-stops.
- Given a user denies camera permission, when the page loads, then a clear fallback message offers the file upload path.

#### Video File Upload (Secondary)

The same page must also accept an uploaded video file.

- Accepted formats: mp4, mov, webm
- Maximum file size: 200 MB
- Maximum duration: 120 seconds (validated server-side after upload)

#### Project Dashboard

List of room scan projects.

Each project card displays:

- Room name
- Capture date
- Source type (recorded vs uploaded vs `zillow_url` future)
- Processing status
- Preview thumbnail when available
- Open viewer button
- Delete project button

Acceptance criteria:

- Given the user has projects, when they open the dashboard, then they see the project list.
- Given a project is processing, when the dashboard loads, then the card shows the current stage.
- Given a project is ready, when the user taps Open viewer, then the viewer page opens.

#### Processing Job System

Backend job model tracks the full pipeline.

Job stages:

- `queued`
- `uploading`
- `frame_extraction`
- `camera_estimation`
- `splat_training`
- `post_processing`
- `ready`
- `failed`

Each job stores:

- job ID, project ID
- current stage, progress percent (0–100), stage label
- created/updated timestamps
- error message (if failed) including the failing stage name

Acceptance criteria:

- Given a user submits a video, when the API accepts it, then a job is created in `queued` state.
- Given a job is running, when the frontend polls the job endpoint, then progress updates.
- Given a job completes, when the frontend polls, then the status becomes `ready`.
- Given a job fails at any stage, when the frontend polls, then the status becomes `failed` with a readable error message naming the failing stage.

#### Real Splat Pipeline (Required for MVP)

The MVP must ship a working photos-to-splat pipeline. No mocks in production. The pipeline has discrete stages, each behind an interface so individual pieces can be swapped later.

Pipeline:

```txt
uploaded video
  -> ffmpeg: format normalize (any container/codec -> mp4/H.264)
  -> ffmpeg: frame extraction (sample N frames as JPEGs)
  -> Brush: estimate camera poses + train Gaussian Splat -> .ply
  -> splat-transform: cleanup + convert to PlayCanvas-compatible format
  -> serve as static asset under /generated
```

##### Stage A: Frame Extraction (ffmpeg)

- Normalize the uploaded video to mp4/H.264 first so frame extraction is consistent across iOS `.mov` and Android `.webm`.
- Extract frames as sequentially numbered JPEGs into `frames/<projectId>/frame_0001.jpg`...
- Sample rate: 2–4 frames per second (configurable via env: `FRAME_SAMPLE_FPS`, default 3).
- Hard cap: 300 frames per scan.
- Target outcome for a 30-second scan at 3 fps: 90 frames. This is in the sweet spot for Brush.

##### Stage B: Splat Training (Brush)

[Brush](https://github.com/ArthurBrussee/brush) is the trainer for MVP. Reasons:

- Cross-platform (Mac, Windows, Linux), no NVIDIA-only requirement.
- Single CLI binary. No Python env, no CUDA setup.
- Bundles its own pose estimation. No separate COLMAP install.
- Outputs `.ply` directly compatible with downstream PlayCanvas tools.
- No API keys, no per-scan cost.

Trainer adapter interface:

```ts
interface SplatTrainerInput {
  projectId: string;
  framesDir: string;
  workingDir: string;
}

interface SplatTrainerResult {
  rawSplatPath: string;        // path to .ply produced by trainer
  pointCount?: number;
  trainingTimeMs: number;
  trainerName: string;          // "brush" for MVP
}

interface SplatTrainer {
  train(
    input: SplatTrainerInput,
    onProgress: (pct: number, msg: string) => void
  ): Promise<SplatTrainerResult>;
}
```

The Brush adapter spawns the Brush CLI as a subprocess, parses its stdout for progress signals, and forwards them to the job system. The interface allows a future swap to gsplat, Inria 3DGS, or a hosted API without rewriting the rest of the pipeline.

The Brush binary path is configured via `BRUSH_BIN_PATH`. The README must include install instructions.

##### Stage C: Post-Processing (splat-transform)

The cloned `superslat-main` (PlayCanvas SuperSplat) is the browser-based editor. It is not part of the automated server pipeline. For automated post-processing the right tool is [`@playcanvas/splat-transform`](https://github.com/playcanvas/splat-transform).

Install: `npm install @playcanvas/splat-transform` in the server.

Use it to:

- Read the trainer's `.ply`.
- Apply basic cleanup transforms (filter NaN, optional auto-crop).
- Convert to a PlayCanvas-friendly format (`.compressed.ply`).
- Write the final asset to `generated/<projectId>/scene.compressed.ply`.

Post-processor adapter interface:

```ts
interface SplatPostProcessorInput {
  rawSplatPath: string;
  outputDir: string;
}

interface SplatPostProcessorResult {
  finalSplatPath: string;       // local file path
  finalSplatUrl: string;        // public URL via /generated route
  format: "ply" | "compressed_ply";
  fileSizeBytes: number;
}

interface SplatPostProcessor {
  process(input: SplatPostProcessorInput): Promise<SplatPostProcessorResult>;
}
```

SuperSplat (the cloned editor) is documented in the README as the manual cleanup tool a user can open separately to refine a scan after generation. It is not invoked by the pipeline.

##### Top-Level Pipeline Interface

```ts
interface SplatGenerationInput {
  projectId: string;
  videoPath: string;
  roomName: string;
}

interface SplatGenerationResult {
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

interface SplatPipeline {
  generate(
    input: SplatGenerationInput,
    onProgress: (stage: string, pct: number, msg: string) => void
  ): Promise<SplatGenerationResult>;
}
```

Implementation:

- `RealSplatPipeline` wires together ffmpeg → BrushSplatTrainer → SplatTransformPostProcessor.
- `MockSplatPipeline` exists ONLY as a dev fallback when Brush isn't installed on the dev machine. Returns a sample splat asset bundled with the repo for UI development.
- `SPLAT_PIPELINE_MODE=real` is the default. Mock is opt-in.

Acceptance criteria:

- Given the app is in real mode and Brush is installed, when a user records a video and submits, then a real `.compressed.ply` is produced and renders in the PlayCanvas viewer.
- Given any pipeline stage fails, when the backend catches the error, then the job becomes `failed` with the failing stage name in the error message.
- Given the app is in mock mode, when a job runs, then it returns a bundled sample splat for local UI development.
- The MVP definition of done requires real mode working on at least one machine.

#### Interactive Viewer (PlayCanvas)

Web viewer for the generated splat using the PlayCanvas Engine with Gaussian Splat support. Real splat rendering is required for the MVP.

Viewer requirements:

- Load `splatUrl` from the project record.
- Orbit, pan, zoom controls (mouse + touch).
- Reset camera button.
- Fullscreen button.
- Small overlay panel: source video duration, frame count, point count, processing time.
- "Copy share link" button.

Keep the viewer UI minimal. Canvas plus a small docked metadata panel. No decorative chrome.

A placeholder/Three.js fallback may exist behind the same component API for environments where PlayCanvas cannot run, but the MVP DoD requires the PlayCanvas viewer rendering a real generated splat.

```ts
interface SplatViewerProps {
  splatUrl?: string;
  previewImageUrl?: string;
  metadata?: SplatGenerationResult["metadata"];
  inferences?: BlindSpotInference[];
}
```

Acceptance criteria:

- Given a project is ready, when the user opens the viewer, then the room splat loads and is interactive.
- Given the user drags the viewer, then the camera orbits.
- Given the user pinches or scrolls, then the camera zooms.
- Given the user clicks reset, then the camera returns to the default view.
- Given the user clicks copy share link, then the project URL is copied to clipboard.

### P1 Features (Not Required for MVP)

#### AI Blind Spot Inference (Annotation)

After scan, generate notes about likely under-observed angles or geometry gaps.

For MVP this can be rule-based using extracted frame count and rough motion analysis:

- Very short scan (< 10 seconds or < 30 frames): high severity, "Very short scan. Coverage likely incomplete."
- Short scan (10–20 seconds): medium severity, "Limited coverage. Some walls may be under-observed."
- Normal scan (20+ seconds): low severity, "Coverage is likely sufficient. Occluded corners may need review."

A future version can use a vision model for real blind spot detection.

```ts
interface BlindSpotInference {
  id: string;
  projectId: string;
  label: string;
  description: string;
  confidence: number;
  severity: "low" | "medium" | "high";
  suggestedCapture?: string;
  positionJson?: string;
}
```

#### Generative Coverage Infill (P1.5)

Blind spot inference annotates gaps. This feature *fills* them.

With short phone-recorded videos, splat coverage can be holey. To make the walkthrough watchable, the pipeline can support an optional generative novel-view synthesis step that hallucinates plausible additional views before splat training, so the splat trains against denser coverage.

This is the same general approach used by methods like ReconFusion, CAT3D, and other diffusion-prior sparse-view reconstruction techniques.

Pipeline position (when enabled):

```txt
uploaded video
  -> frame extraction
  -> camera estimation (Brush)
  -> [generative coverage infill]   <-- new optional stage
  -> splat training (Brush, on real + synthetic frames)
  -> post-processing
  -> ready
```

Suggested interface:

```ts
interface CoverageInfillInput {
  projectId: string;
  realImagePaths: string[];
  estimatedCameras: CameraPose[];
  blindSpots: BlindSpotInference[];
}

interface SynthesizedView {
  id: string;
  imagePath: string;
  cameraPose: CameraPose;
  sourceBlindSpotId?: string;
  confidence: number;
  isSynthetic: true;
}

interface CoverageInfillResult {
  synthesizedViews: SynthesizedView[];
  metadata: {
    syntheticViewCount: number;
    generationTimeMs: number;
    modelName: string;
  };
}

interface CoverageInfillModel {
  generate(input: CoverageInfillInput): Promise<CoverageInfillResult>;
}
```

Modes, mirroring the SplatPipeline pattern:

1. `off` (MVP default): skip the stage. Splat trains only on real frames.
2. `mock`: returns a small placeholder set of synthesized view records so the downstream pipeline and UI can be tested with synthetic-view handling in place.
3. `real`: calls a hosted or local generative novel-view model (CAT3D-class, ReconFusion-class).

Synthetic views should be weighted lower during splat training. The viewer should be able to indicate which regions of the splat are derived from inferred coverage.

Data model additions:

```ts
interface SynthesizedViewRecord {
  id: string;
  projectId: string;
  imagePath: string;
  cameraPoseJson: string;
  sourceBlindSpotId?: string;
  confidence: number;
  modelName: string;
  createdAt: string;
}
```

Project additions:

```ts
syntheticViewCount?: number;
hasInferredCoverage?: boolean;
```

Acceptance criteria:

- Given coverage infill is off, when a job runs, then no synthesized views are recorded.
- Given coverage infill is in mock mode, when a job runs, then synthesized view records are created and the viewer indicates inferred coverage.
- Given coverage infill is in real mode, when a job runs, then the configured model is invoked and synthesized views are persisted.
- Given a synthesized view exists for a blind spot, when the viewer renders the blind spot panel, then that blind spot is shown as "infilled" with a confidence score.

The MVP ships with infill off. The architecture is what matters.

#### Room Stitching Data Model

Schema-only for MVP, no behavior.

Entities for future multi-room walkthroughs: Home, Room, RoomConnection, Doorway/transition hotspot, ListingSource.

#### Zillow URL Import Placeholder

Disabled-state UI card on the dashboard: "Coming soon — paste a Zillow listing URL and RoomSplat will pull listing photos, group them by room, and generate a walkthrough."

Project record carries `sourceType: "recorded_video" | "uploaded_video" | "zillow_url"` so the schema is ready.

### P2 Features (Not in scope)

- Authentication
- Billing
- Team workspaces
- Public gallery
- Advanced editor tools (use SuperSplat manually)
- Floor plan extraction
- Multi-room navigation graph
- Real estate lead forms
- MLS integrations
- Visual design polish

## App Screens

### Dashboard Page

Route: `/`

Sections:

- Top bar: app name + "New scan" button
- Project list (grid of cards) or empty state
- Zillow import teaser card (P1, disabled-looking placeholder)

### New Scan Page

Route: `/new`

Sections:

- Room name input
- Capture mode toggle: "Record" (default) or "Upload"
- Record mode: live camera preview, record/stop button, timer, retake, submit
- Upload mode: file picker, accepted formats hint, submit
- Submit button disabled until valid input present

States: empty, capturing, captured/preview, validation error, uploading, job created.

### Job Status Page

Route: `/projects/:projectId/status`

Sections:

- Stage timeline (list of stages with the current one highlighted)
- Progress bar
- Current stage label and message
- Error state with stage name when failed
- "Open viewer" button when ready

### Viewer Page

Route: `/projects/:projectId/viewer`

Sections:

- Interactive splat canvas (PlayCanvas)
- Side panel: metadata + blind spot inference notes
- Copy share link button
- Regenerate button

## Data Model

### Project

```ts
type ProjectStatus =
  | "draft"
  | "queued"
  | "processing"
  | "ready"
  | "failed";

type ProjectSourceType =
  | "recorded_video"
  | "uploaded_video"
  | "zillow_url";

interface Project {
  id: string;
  name: string;
  sourceType: ProjectSourceType;
  sourceUrl?: string;          // for zillow_url future
  status: ProjectStatus;
  videoDurationSeconds?: number;
  frameCount?: number;
  pointCount?: number;
  syntheticViewCount?: number;
  hasInferredCoverage?: boolean;
  previewImageUrl?: string;
  splatUrl?: string;
  createdAt: string;
  updatedAt: string;
}
```

### UploadedVideo

```ts
interface UploadedVideo {
  id: string;
  projectId: string;
  fileName: string;
  filePath: string;
  mimeType: string;             // video/mp4, video/quicktime, video/webm
  sizeBytes: number;
  durationSeconds?: number;
  createdAt: string;
}
```

### ExtractedFrame

```ts
interface ExtractedFrame {
  id: string;
  projectId: string;
  frameIndex: number;
  filePath: string;
  isSynthetic: boolean;          // true for P1.5 generated views
  createdAt: string;
}
```

### ProcessingJob

```ts
type ProcessingStage =
  | "queued"
  | "uploading"
  | "frame_extraction"
  | "camera_estimation"
  | "splat_training"
  | "post_processing"
  | "ready"
  | "failed";

interface ProcessingJob {
  id: string;
  projectId: string;
  stage: ProcessingStage;
  progress: number;              // 0-100
  message: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}
```

### GeneratedAsset

```ts
interface GeneratedAsset {
  id: string;
  projectId: string;
  type: "splat" | "preview_image" | "metadata";
  url: string;
  localPath: string;
  createdAt: string;
}
```

### BlindSpotInference

```ts
interface BlindSpotInference {
  id: string;
  projectId: string;
  label: string;
  description: string;
  confidence: number;
  severity: "low" | "medium" | "high";
  suggestedCapture?: string;
  positionJson?: string;
}
```

### SynthesizedViewRecord (P1.5)

```ts
interface SynthesizedViewRecord {
  id: string;
  projectId: string;
  imagePath: string;
  cameraPoseJson: string;
  sourceBlindSpotId?: string;
  confidence: number;
  modelName: string;
  createdAt: string;
}
```

## API Routes

### Create Project With Video Upload

```txt
POST /api/projects
```

Request: `multipart/form-data`

- `roomName: string`
- `sourceType: "recorded_video" | "uploaded_video"`
- `video: File`

Response:

```json
{
  "project": { "id": "project_123", "name": "Living Room", "status": "queued" },
  "job":     { "id": "job_123", "stage": "queued", "progress": 0 }
}
```

### List Projects

```txt
GET /api/projects
```

### Get Project

```txt
GET /api/projects/:projectId
```

### Get Job Status

```txt
GET /api/jobs/:jobId
```

### Get Project Assets

```txt
GET /api/projects/:projectId/assets
```

### Get Blind Spot Inferences

```txt
GET /api/projects/:projectId/inferences
```

### Delete Project

```txt
DELETE /api/projects/:projectId
```

## Pipeline Folder Layout

```txt
server/pipeline/
  SplatPipeline.ts                  # top-level interface + RealSplatPipeline + MockSplatPipeline
  trainers/
    SplatTrainer.ts                 # interface
    BrushSplatTrainer.ts            # MVP implementation
  postprocessors/
    SplatPostProcessor.ts           # interface
    SplatTransformPostProcessor.ts  # MVP implementation
  infill/
    CoverageInfillModel.ts          # P1.5 interface
    MockCoverageInfillModel.ts      # P1.5 stub
  framing/
    FfmpegFrameExtractor.ts
  pipelineConfig.ts
```

## Brush Trainer Adapter — Pseudocode

```ts
export class BrushSplatTrainer implements SplatTrainer {
  async train(
    input: SplatTrainerInput,
    onProgress: (pct: number, msg: string) => void
  ): Promise<SplatTrainerResult> {
    const start = Date.now();
    const outputPly = path.join(input.workingDir, "scene.ply");

    await runCommand(
      process.env.BRUSH_BIN_PATH ?? "brush",
      ["train", "--input", input.framesDir, "--output", outputPly],
      {
        onStdout: (line) => {
          const parsed = parseBrushProgress(line);
          if (parsed) onProgress(parsed.pct, parsed.msg);
        },
      }
    );

    return {
      rawSplatPath: outputPly,
      trainingTimeMs: Date.now() - start,
      trainerName: "brush",
    };
  }
}
```

## splat-transform Post-Processor — Pseudocode

```ts
import {
  readFile,
  writeFile,
  getInputFormat,
  getOutputFormat,
  processDataTable,
} from "@playcanvas/splat-transform";

export class SplatTransformPostProcessor implements SplatPostProcessor {
  async process(input: SplatPostProcessorInput): Promise<SplatPostProcessorResult> {
    const inputFormat = getInputFormat(input.rawSplatPath);
    const dataTables = await readFile({
      filename: input.rawSplatPath,
      inputFormat,
      options: {},
      params: [],
    });

    const processed = processDataTable(dataTables[0], [{ kind: "filterNaN" }]);

    const outPath = path.join(input.outputDir, "scene.compressed.ply");
    const outFormat = getOutputFormat(outPath, {});
    await writeFile({ filename: outPath, outputFormat: outFormat, dataTable: processed, options: {} });

    return {
      finalSplatPath: outPath,
      finalSplatUrl: `/generated/${path.basename(input.outputDir)}/scene.compressed.ply`,
      format: "compressed_ply",
      fileSizeBytes: fs.statSync(outPath).size,
    };
  }
}
```

## Environment Variables

```txt
NODE_ENV=development
PORT=5000
DATABASE_URL=file:./data.db
UPLOAD_DIR=./uploads
FRAMES_DIR=./frames
GENERATED_DIR=./generated
PUBLIC_BASE_URL=http://localhost:5000

# Pipeline
SPLAT_PIPELINE_MODE=real
FRAME_SAMPLE_FPS=3
MAX_FRAMES=300

# Brush trainer
BRUSH_BIN_PATH=/usr/local/bin/brush

# P1.5 (default off)
COVERAGE_INFILL_MODE=off
COVERAGE_INFILL_MODEL_ENDPOINT=
```

## UI Direction

The MVP UI should be intentionally minimal. Function over form.

Visual style:

- Dark background (near-black or graphite)
- One accent color (cyan or blue), used sparingly
- Default shadcn/ui components or plain HTML controls — no custom styling work
- System font stack
- No animations beyond default focus/hover states
- No hero sections, no marketing copy, no decorative imagery

Layout:

- Top bar with app name and a single "New scan" button
- Project list as a plain grid or list of cards
- New Scan page is a simple form: room name + capture mode + record/upload + submit
- Job status page is a stage list with a progress bar
- Viewer page is the splat canvas with a small docked metadata panel

Avoid:

- Generic AI gradient blobs
- Landing page sections
- Stock imagery
- Animated transitions
- Custom-designed components

The goal for the MVP UI is "looks like an internal engineering tool that works." Visual polish is a P2 task.

## Suggested Folder Structure

```txt
roomsplat-studio/
  client/
    src/
      App.tsx
      main.tsx
      pages/
        Dashboard.tsx
        NewScan.tsx
        JobStatus.tsx
        Viewer.tsx
      components/
        AppShell.tsx
        VideoRecorder.tsx           # MediaRecorder wrapper
        VideoUploader.tsx           # file picker fallback
        ProjectCard.tsx
        ProcessingTimeline.tsx
        SplatViewer.tsx             # PlayCanvas viewer
        BlindSpotPanel.tsx
      lib/
        api.ts
        types.ts
        useMediaRecorder.ts
  server/
    index.ts
    routes.ts
    storage.ts
    jobs.ts
    uploads.ts
    pipeline/
      SplatPipeline.ts
      trainers/
        SplatTrainer.ts
        BrushSplatTrainer.ts
      postprocessors/
        SplatPostProcessor.ts
        SplatTransformPostProcessor.ts
      infill/
        CoverageInfillModel.ts
        MockCoverageInfillModel.ts
      framing/
        FfmpegFrameExtractor.ts
      pipelineConfig.ts
  shared/
    schema.ts
  uploads/
  frames/
  generated/
  package.json
  README.md
```

## Implementation Plan for Codex

### Step 1: Scaffold the App

Full-stack TypeScript app with React frontend, Express backend, SQLite, Drizzle ORM, ffmpeg available locally, Multer for video uploads, static serving for `/uploads`, `/frames`, `/generated`.

### Step 2: Add Data Models

Implement: `projects`, `uploaded_videos`, `extracted_frames`, `processing_jobs`, `generated_assets`, `blind_spot_inferences`, `synthesized_view_records`.

### Step 3: Build Capture Flow

New Scan page:

- Room name input
- `VideoRecorder` component using `MediaRecorder` with `facingMode: { ideal: "environment" }`
- Live preview, record/stop, timer, 90s auto-stop, retake, preview playback
- `VideoUploader` fallback for desktop / existing files
- Validation, submit

### Step 4: Build Job Queue

In-process background jobs:

- create job
- update progress per stage
- run pipeline adapter
- mark ready or failed (capture stage name in error)

### Step 5: Build the Real Pipeline

Implement, end to end:

- `SplatPipeline` interface
- `FfmpegFrameExtractor` (normalize + extract frames)
- `BrushSplatTrainer` (subprocess to Brush, parse stdout for progress)
- `SplatTransformPostProcessor` (read .ply, filterNaN, write .compressed.ply)
- `RealSplatPipeline` wires the three together
- `MockSplatPipeline` as dev fallback only

The MVP is not done until `RealSplatPipeline` produces a real splat from a real recorded phone video on at least one machine.

### Step 6: Build the Viewer

`SplatViewer` component using PlayCanvas with Gaussian Splat support. Loads the `.compressed.ply`. Orbit/pan/zoom, reset, fullscreen, copy share link, small metadata panel.

A placeholder/Three.js fallback may exist behind the same component API for environments where PlayCanvas cannot run, but the MVP DoD requires the PlayCanvas viewer rendering a real generated splat.

### Step 7: Add Blind Spot Inference Stub

Rule-based by frame count / video duration as described in the P1 section. Stored on the project, displayed in the viewer's side panel.

### Step 7.5: Add Coverage Infill Adapter Stub

`CoverageInfillModel` interface + `MockCoverageInfillModel`. Wired into `RealSplatPipeline` between camera estimation and splat training, but **off by default** via `COVERAGE_INFILL_MODE=off`. The seam exists; no model is invoked. A future CAT3D-class model can be plugged in later.

### Step 8: Add Zillow Future Stub

Disabled UI card on dashboard. `sourceType` enum already supports `zillow_url`. No scraping.

### Step 9: Minimal Polish

Loading state on each page, empty state on dashboard, error state on job/viewer pages, copy share link, README. No animations, no custom components, no responsive design beyond defaults. That is P2.

## README Requirements

The README must include:

- What the app does
- How to run locally (Node version, ffmpeg install, Brush install with link)
- How to switch `SPLAT_PIPELINE_MODE` between `real` and `mock`
- Where uploads, frames, and generated splats are stored
- Note that SuperSplat (`superslat-main`) is the manual editor, not part of the pipeline, and how to open it on a generated splat for cleanup
- Future Zillow roadmap

## Testing Requirements

At minimum:

- TypeScript check passes.
- Build passes.
- Video upload validation works (size, format, duration cap).
- Project + job creation works.
- Job status polling works.
- Mock pipeline completes successfully.
- Real pipeline (in dev) completes on a sample video on at least one developer machine.
- Viewer page opens and renders a real `.compressed.ply` after a project is ready.

## Definition of Done

The MVP is done when:

- A user can record a 15–60 second walkaround video on their phone in the browser.
- A user can also upload a video file as a fallback.
- A project and job are created.
- The real pipeline (ffmpeg → Brush → splat-transform) executes end to end on at least one machine and produces a real `.compressed.ply`.
- The project becomes `ready`.
- The user can open the PlayCanvas viewer and see the real generated splat.
- The viewer link works for any other user from any browser.
- The codebase has clean adapters for the trainer and post-processor so either can be swapped.
- The mock pipeline still runs as a dev fallback.
- The UI is minimal, functional, and free of decorative work.

## Final Notes for Codex

The MVP must integrate the real photos-to-splat pipeline (ffmpeg → Brush → splat-transform) end to end. Do not stop at a mock and call it done.

Browser-based capture will not match the on-device AR scanning UX of native apps. That is an accepted tradeoff. The viewer experience is where the product actually feels magical, and the viewer is fully achievable in this stack.

Keep the UI minimal. Function over form. No marketing pages, no decorative components, no animations beyond defaults. Visual polish is a P2 task.

Do not hard-code the app around any specific trainer or post-processor implementation. Both sit behind interfaces so they can be swapped later (gsplat, Inria 3DGS, hosted APIs, etc.).

The mock pipeline exists only as a dev fallback when Brush cannot run locally.
