# RoomSplat Studio

RoomSplat Studio is a web MVP for recording a short room walkthrough in a phone browser, uploading it to a local backend, tracking splat-generation progress, and opening a shareable browser viewer.

The app was built from `spatial_studio_playcanvas_splat_app_spec.md`. The cloned `supersplat-main` folder remains the manual SuperSplat editor reference/tool and is not invoked by the automated pipeline.

## Run Locally

```sh
npm install
npm run dev
```

Open `http://localhost:5173`.

For desktop-only development without phone camera recording:

```sh
npm run dev:http
```

Then open `http://localhost:5173`. This avoids local certificate warnings on desktop, while the QR still points at `http://192.168.1.179:5173/new` for the phone. Use `npm run dev` for the HTTPS phone camera flow, because mobile browsers require HTTPS for camera access on LAN URLs.

The dashboard includes **Start scan on phone**, which generates a QR code for `/new`. If you want the QR code to open from another device on your network, start the app with a reachable base URL:

This workspace is currently configured for the HTTPS phone URL:

```txt
https://192.168.1.179:5173/new
```

Phone camera access requires HTTPS. Generate the local dev certificate once before running the app:

```sh
npm run dev:cert
```

When the phone opens the QR URL, accept the browser certificate warning for local development. If your network changes, update `PUBLIC_BASE_URL` and the IP in `dev:cert` inside `package.json`, then regenerate the cert.

## Pipeline Modes

The local dev scripts currently run `SPLAT_PIPELINE_MODE=kiri`, which uploads the captured video to KIRI Engine and then downloads the generated splat/model output. Set `KIRI_API_KEY` in `.env` before running scans.

For UI-only testing before Brush is installed, run the server mock script separately:

```sh
npm run dev:server:mock
```

For the local Brush/COLMAP experiment:

```sh
SPLAT_PIPELINE_MODE=real \
FFMPEG_PATH=/path/to/ffmpeg \
BRUSH_BIN_PATH=/path/to/brush \
npm run dev
```

On this machine, ffmpeg is installed at `/opt/homebrew/bin/ffmpeg`, and Brush is unpacked at `/Users/parlessgolf/Documents/AutoVR/tools/brush/brush-app-aarch64-apple-darwin/brush_app`.

KIRI mode runs:

```txt
uploaded video -> ffmpeg prepare -> KIRI Engine -> download result -> /generated/:projectId/*
```

Real mode runs:

```txt
uploaded video -> ffmpeg frames -> COLMAP feature extraction/matching/mapping -> Brush -> splat-transform
```

`FRAME_SAMPLE_FPS` defaults to `3`.
`BRUSH_TOTAL_STEPS` defaults to `8000` unless overridden.

## Implemented Screens

- `/` dashboard with project cards, delete, status/viewer navigation, and the QR phone-start flow
- `/new` phone-first MediaRecorder capture with rear-camera preference, 90-second cap, preview, retake, and upload fallback
- `/projects/:projectId/status` polling job stage timeline
- `/projects/:projectId/viewer` PlayCanvas-powered viewer shell with metadata and share-link copy

## Notes

- Upload max size is 200 MB.
- Accepted upload types are `mp4`, `mov`, and `webm`.
- Persistence is local JSON at `data/roomsplat.json` for MVP speed; the server APIs and types are shaped so SQLite/Drizzle can replace it later.
