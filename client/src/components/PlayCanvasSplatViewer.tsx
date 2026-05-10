import { useEffect, useRef, useState } from 'react';
import * as pc from 'playcanvas';

interface PlayCanvasSplatViewerProps {
  splatUrl?: string;
  name: string;
  roomModelJson?: string;
}

interface RoomModel {
  origin: { x: number; y: number; z: number };
  size: { width: number; depth: number; height: number };
  floorY: number;
  ceilingY: number;
  confidence?: number;
  preview?: {
    cameraPath?: number[][];
    points?: number[][];
  };
}

const DEFAULT_SPLAT_ROTATION: readonly [number, number, number] = [180, 0, 0];
const WALKTHROUGH_EYE_HEIGHT_METERS = 1.12;
const WALKTHROUGH_LOOK_HEIGHT_METERS = 0.9;

export function PlayCanvasSplatViewer({ splatUrl, name, roomModelJson }: PlayCanvasSplatViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [message, setMessage] = useState(splatUrl ? 'Loading splat...' : '');

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let disposed = false;
    const roomModel = parseRoomModel(roomModelJson);
    const roomCenter = roomModel?.origin ?? { x: 0, y: 0, z: 0 };
    const floorY = roomModel?.floorY ?? 0;
    const app = new pc.Application(canvas, {
      keyboard: new pc.Keyboard(window),
      mouse: new pc.Mouse(canvas),
      touch: 'ontouchstart' in window ? new pc.TouchDevice(canvas) : undefined,
      graphicsDeviceOptions: {
        antialias: false,
        powerPreference: 'high-performance'
      }
    });

    app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
    app.setCanvasResolution(pc.RESOLUTION_AUTO);
    app.scene.ambientLight = new pc.Color(0.65, 0.67, 0.7);

    const camera = new pc.Entity('walkthrough-camera');
    camera.addComponent('camera', {
      clearColor: new pc.Color(0.025, 0.027, 0.03),
      fov: 70,
      nearClip: 0.03,
      farClip: 500
    });
    camera.setPosition(roomCenter.x, floorY + WALKTHROUGH_EYE_HEIGHT_METERS, roomCenter.z + Math.max(2.75, (roomModel?.size.depth ?? 4) * 0.45));
    camera.lookAt(roomCenter.x, floorY + WALKTHROUGH_LOOK_HEIGHT_METERS, roomCenter.z);
    app.root.addChild(camera);

    const light = new pc.Entity('soft-light');
    light.addComponent('light', {
      type: 'directional',
      intensity: 0.35,
      color: new pc.Color(1, 0.97, 0.9)
    });
    light.setEulerAngles(45, 35, 0);
    app.root.addChild(light);
    const showPreviewGeometry = !splatUrl || new URLSearchParams(window.location.search).get('debugPreview') === '1';
    if (roomModel && showPreviewGeometry) {
      addRoomScaffold(app, roomModel);
      addQuickPreviewGeometry(app, roomModel);
    }

    const asset = splatUrl ? new pc.Asset(name || 'scan', 'gsplat', { url: withCacheBust(splatUrl) }) : undefined;
    if (asset) {
      app.assets.add(asset);
      asset.on('progress', (receivedBytes: number, totalBytes?: number) => {
        if (!totalBytes) return;
        const pct = Math.max(1, Math.min(99, Math.round((receivedBytes / totalBytes) * 100)));
        setMessage(`Loading splat ${pct}%`);
      });
      asset.on('error', (error: unknown) => {
        if (!disposed) setMessage(error instanceof Error ? error.message : 'Could not load splat.');
      });
      asset.ready(() => {
        if (disposed) return;
        const splat = new pc.Entity('scan-splat');
        splat.addComponent('gsplat', { asset });
        splat.setEulerAngles(...getSplatRotation());
        app.root.addChild(splat);
        setMessage('');
      });
      app.assets.load(asset);
    }

    const keys = new Set<string>();
    let dragging = false;
    let yaw = 0;
    let pitch = -5;
    let lastX = 0;
    let lastY = 0;
    const velocity = new pc.Vec3();
    const forward = new pc.Vec3();
    const right = new pc.Vec3();

    const onKeyDown = (event: KeyboardEvent) => keys.add(event.code);
    const onKeyUp = (event: KeyboardEvent) => keys.delete(event.code);
    const onPointerDown = (event: PointerEvent) => {
      dragging = true;
      lastX = event.clientX;
      lastY = event.clientY;
      canvas.setPointerCapture(event.pointerId);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!dragging) return;
      yaw -= (event.clientX - lastX) * 0.16;
      pitch = clamp(pitch - (event.clientY - lastY) * 0.12, -75, 75);
      lastX = event.clientX;
      lastY = event.clientY;
    };
    const onPointerUp = (event: PointerEvent) => {
      dragging = false;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    const onResize = () => app.resizeCanvas();

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('resize', onResize);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);

    app.on('update', (dt: number) => {
      camera.setEulerAngles(pitch, yaw, 0);
      velocity.set(0, 0, 0);
      const transform = camera.getWorldTransform();
      forward.set(-transform.data[8], 0, -transform.data[10]).normalize();
      right.set(transform.data[0], 0, transform.data[2]).normalize();
      if (keys.has('KeyW') || keys.has('ArrowUp')) velocity.add(forward);
      if (keys.has('KeyS') || keys.has('ArrowDown')) velocity.sub(forward);
      if (keys.has('KeyD') || keys.has('ArrowRight')) velocity.add(right);
      if (keys.has('KeyA') || keys.has('ArrowLeft')) velocity.sub(right);
      if (velocity.lengthSq() > 0) {
        velocity.normalize().mulScalar((keys.has('ShiftLeft') ? 2.2 : 1.1) * dt);
        camera.translate(velocity);
        clampCameraToRoom(camera, roomModel);
      }
    });

    app.start();

    return () => {
      disposed = true;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', onResize);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      asset?.unload();
      app.destroy();
    };
  }, [name, roomModelJson, splatUrl]);

  return (
    <div className="playcanvas-viewer">
      <canvas ref={canvasRef} aria-label={`${name} walkthrough`} />
      {message && <div className="viewer-loading">{message}</div>}
      {!splatUrl && <div className="viewer-loading">ARKit walkthrough preview</div>}
      <div className="viewer-hint">{splatUrl ? 'Drag to look. WASD to walk.' : 'Bounds, tracked points, and camera path. Drag to look. WASD to walk.'}</div>
    </div>
  );
}

function addRoomScaffold(app: pc.Application, room: RoomModel) {
  const floorMaterial = makeMaterial(new pc.Color(0.22, 0.72, 0.58), 0.08);
  const wallMaterial = makeMaterial(new pc.Color(0.58, 0.68, 0.82), 0.035);
  const edgeMaterial = makeMaterial(new pc.Color(0.92, 0.95, 0.98), 0.55);
  const { x, y, z } = room.origin;
  const { width, depth, height } = room.size;

  addBox(app, 'inferred-floor', floorMaterial, [x, y - 0.015, z], [width, 0.03, depth]);
  addBox(app, 'north-wall', wallMaterial, [x, y + height / 2, z - depth / 2], [width, height, 0.035]);
  addBox(app, 'south-wall', wallMaterial, [x, y + height / 2, z + depth / 2], [width, height, 0.035]);
  addBox(app, 'west-wall', wallMaterial, [x - width / 2, y + height / 2, z], [0.035, height, depth]);
  addBox(app, 'east-wall', wallMaterial, [x + width / 2, y + height / 2, z], [0.035, height, depth]);

  const railY = y + 0.025;
  addBox(app, 'front-edge', edgeMaterial, [x, railY, z + depth / 2], [width, 0.025, 0.025]);
  addBox(app, 'back-edge', edgeMaterial, [x, railY, z - depth / 2], [width, 0.025, 0.025]);
  addBox(app, 'left-edge', edgeMaterial, [x - width / 2, railY, z], [0.025, 0.025, depth]);
  addBox(app, 'right-edge', edgeMaterial, [x + width / 2, railY, z], [0.025, 0.025, depth]);
}

function addQuickPreviewGeometry(app: pc.Application, room: RoomModel) {
  const pointMaterial = makeMaterial(new pc.Color(0.98, 0.98, 0.88), 0.78);
  const pathMaterial = makeMaterial(new pc.Color(1, 0.68, 0.22), 0.9);
  const currentMaterial = makeMaterial(new pc.Color(0.16, 0.82, 1), 0.92);

  for (const point of room.preview?.points ?? []) {
    if (point.length < 3) continue;
    addBox(app, 'tracked-point', pointMaterial, [point[0], point[1], point[2]], [0.025, 0.025, 0.025]);
  }

  const path = room.preview?.cameraPath ?? [];
  path.forEach((point, index) => {
    if (point.length < 3) return;
    const isCurrent = index === path.length - 1;
    addBox(
      app,
      isCurrent ? 'camera-last' : 'camera-path',
      isCurrent ? currentMaterial : pathMaterial,
      [point[0], Math.max(point[1], room.floorY + 0.08), point[2]],
      isCurrent ? [0.12, 0.12, 0.12] : [0.055, 0.055, 0.055]
    );
  });
}

function addBox(app: pc.Application, name: string, material: pc.StandardMaterial, position: number[], scale: number[]) {
  const entity = new pc.Entity(name);
  entity.addComponent('render', { type: 'box', material });
  entity.setPosition(position[0], position[1], position[2]);
  entity.setLocalScale(scale[0], scale[1], scale[2]);
  app.root.addChild(entity);
}

function makeMaterial(color: pc.Color, opacity: number) {
  const material = new pc.StandardMaterial();
  material.diffuse = color;
  material.opacity = opacity;
  material.blendType = pc.BLEND_NORMAL;
  material.depthWrite = false;
  material.useLighting = false;
  material.update();
  return material;
}

function clampCameraToRoom(camera: pc.Entity, room?: RoomModel) {
  if (!room) return;
  const pos = camera.getPosition();
  const margin = 0.25;
  const halfW = room.size.width / 2 - margin;
  const halfD = room.size.depth / 2 - margin;
  pos.x = clamp(pos.x, room.origin.x - halfW, room.origin.x + halfW);
  pos.y = room.floorY + WALKTHROUGH_EYE_HEIGHT_METERS;
  pos.z = clamp(pos.z, room.origin.z - halfD, room.origin.z + halfD);
  camera.setPosition(pos);
}

function parseRoomModel(roomModelJson?: string): RoomModel | undefined {
  if (!roomModelJson) return undefined;
  try {
    const room = JSON.parse(roomModelJson) as RoomModel;
    if (!room?.origin || !room?.size) return undefined;
    return room;
  } catch {
    return undefined;
  }
}

function withCacheBust(url: string) {
  const next = new URL(url, window.location.origin);
  if (!next.searchParams.has('v')) next.searchParams.set('v', String(Date.now()));
  return next.href;
}

function getSplatRotation(): readonly [number, number, number] {
  const value = new URLSearchParams(window.location.search).get('splatRotation');
  if (!value) return DEFAULT_SPLAT_ROTATION;

  const parts = value.split(',').map((part) => Number(part.trim()));
  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) {
    return DEFAULT_SPLAT_ROTATION;
  }

  return [parts[0], parts[1], parts[2]];
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
