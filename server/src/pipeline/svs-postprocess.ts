import { readFile, writeFile } from 'node:fs/promises';

interface GaussianPly {
  header: string;
  vertexCount: number;
  properties: string[];
  dataStart: number;
  buffer: Buffer;
}

interface RefinementStats {
  inputCount: number;
  outputCount: number;
  removedOutliers: number;
  removedByScale: number;
  removedByOpacity: number;
  removedByDensity: number;
  clampedScales: number;
  reducedScales: number;
  bounds: Record<'x' | 'y' | 'z', { min: number; max: number }>;
  scaleCaps: Record<'scale_0' | 'scale_1' | 'scale_2', number>;
  thresholds: {
    minScale: number;
    maxScale: number;
    minOpacity: number;
    densityRadius: number;
    densityMinNeighbors: number;
    scaleReduction: number;
  };
}

const floatBytes = 4;
const neighborOffsets = [-1, 0, 1];

interface CandidateRow {
  x: number;
  y: number;
  z: number;
  row: Buffer;
  keep: boolean;
}

export async function refineGaussianPly(inputPath: string, outputPath: string): Promise<RefinementStats> {
  const ply = await readGaussianPly(inputPath);
  const xIndex = requiredProperty(ply, 'x');
  const yIndex = requiredProperty(ply, 'y');
  const zIndex = requiredProperty(ply, 'z');
  const scaleIndices = ['scale_0', 'scale_1', 'scale_2'].map((name) => requiredProperty(ply, name));
  const opacityIndex = requiredProperty(ply, 'opacity');
  const stride = ply.properties.length * floatBytes;
  const rows = Array.from({ length: ply.vertexCount }, (_, index) => ply.dataStart + index * stride);
  const xs = rows.map((offset) => ply.buffer.readFloatLE(offset + xIndex * floatBytes)).filter(Number.isFinite);
  const ys = rows.map((offset) => ply.buffer.readFloatLE(offset + yIndex * floatBytes)).filter(Number.isFinite);
  const zs = rows.map((offset) => ply.buffer.readFloatLE(offset + zIndex * floatBytes)).filter(Number.isFinite);
  const scaleValues = scaleIndices.map((propertyIndex) => (
    rows.map((offset) => ply.buffer.readFloatLE(offset + propertyIndex * floatBytes)).filter(Number.isFinite)
  ));
  const quantileMin = envNumber('SVS_SPATIAL_QMIN', 0.05);
  const quantileMax = envNumber('SVS_SPATIAL_QMAX', 0.95);
  const marginRatio = envNumber('SVS_SPATIAL_MARGIN', 0.15);
  const bounds = {
    x: quantileBounds(xs, quantileMin, quantileMax, marginRatio),
    y: quantileBounds(ys, quantileMin, quantileMax, marginRatio),
    z: quantileBounds(zs, quantileMin, quantileMax, marginRatio)
  };
  const scaleCapQuantile = envNumber('SVS_SCALE_CAP_Q', 0.95);
  const scaleCaps = {
    scale_0: quantile(scaleValues[0], scaleCapQuantile),
    scale_1: quantile(scaleValues[1], scaleCapQuantile),
    scale_2: quantile(scaleValues[2], scaleCapQuantile)
  };
  const minScale = envNumber('SVS_MIN_SCALE', 0);
  const maxScale = envNumber('SVS_MAX_SCALE', 0);
  const minOpacity = envNumber('SVS_MIN_OPACITY', 0);
  const densityRadius = envNumber('SVS_DENSITY_RADIUS', 0.1);
  const densityMinNeighbors = Math.max(0, Math.floor(envNumber('SVS_DENSITY_MIN_NEIGHBORS', 0)));
  const scaleReduction = envNumber('SVS_SCALE_REDUCTION', 1);

  const candidates: CandidateRow[] = [];
  let removedOutliers = 0;
  let removedByScale = 0;
  let removedByOpacity = 0;
  let clampedScales = 0;
  let reducedScales = 0;
  for (const offset of rows) {
    const x = ply.buffer.readFloatLE(offset + xIndex * floatBytes);
    const y = ply.buffer.readFloatLE(offset + yIndex * floatBytes);
    const z = ply.buffer.readFloatLE(offset + zIndex * floatBytes);
    if (
      !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) ||
      x < bounds.x.min || x > bounds.x.max ||
      y < bounds.y.min || y > bounds.y.max ||
      z < bounds.z.min || z > bounds.z.max
    ) {
      removedOutliers += 1;
      continue;
    }

    const row = Buffer.from(ply.buffer.subarray(offset, offset + stride));
    const scaleLogs = scaleIndices.map((propertyIndex) => row.readFloatLE(propertyIndex * floatBytes));
    const actualScales = scaleLogs.map((value) => Math.exp(value));
    const tooSmall = minScale > 0 && Math.min(...actualScales) <= minScale;
    const tooLarge = maxScale > 0 && Math.max(...actualScales) >= maxScale;
    if (actualScales.some((value) => !Number.isFinite(value)) || tooSmall || tooLarge) {
      removedByScale += 1;
      continue;
    }

    const opacity = toOpacity(row.readFloatLE(opacityIndex * floatBytes));
    if (!Number.isFinite(opacity) || (minOpacity > 0 && opacity < minOpacity)) {
      removedByOpacity += 1;
      continue;
    }

    scaleIndices.forEach((propertyIndex, index) => {
      const current = row.readFloatLE(propertyIndex * floatBytes);
      const cap = [scaleCaps.scale_0, scaleCaps.scale_1, scaleCaps.scale_2][index];
      if (Number.isFinite(current) && Number.isFinite(cap) && current > cap) {
        row.writeFloatLE(cap, propertyIndex * floatBytes);
        clampedScales += 1;
      }
      if (scaleReduction > 0 && scaleReduction !== 1) {
        const next = Math.log(Math.exp(row.readFloatLE(propertyIndex * floatBytes)) * scaleReduction);
        if (Number.isFinite(next)) {
          row.writeFloatLE(next, propertyIndex * floatBytes);
          reducedScales += 1;
        }
      }
    });
    candidates.push({ x, y, z, row, keep: true });
  }

  const removedByDensity = densityMinNeighbors > 0 && densityRadius > 0
    ? markSparseRows(candidates, densityRadius, densityMinNeighbors)
    : 0;
  const outputRows = candidates.filter((candidate) => candidate.keep).map((candidate) => candidate.row);
  const nextHeader = ply.header.replace(/element vertex \d+/, `element vertex ${outputRows.length}`);
  await writeFile(outputPath, Buffer.concat([Buffer.from(nextHeader, 'utf8'), ...outputRows]));

  return {
    inputCount: ply.vertexCount,
    outputCount: outputRows.length,
    removedOutliers,
    removedByScale,
    removedByOpacity,
    removedByDensity,
    clampedScales,
    reducedScales,
    bounds,
    scaleCaps,
    thresholds: {
      minScale,
      maxScale,
      minOpacity,
      densityRadius,
      densityMinNeighbors,
      scaleReduction
    }
  };
}

function markSparseRows(rows: CandidateRow[], radius: number, minNeighbors: number) {
  const cellSize = radius;
  const radiusSq = radius * radius;
  const grid = new Map<string, number[]>();

  rows.forEach((row, index) => {
    const key = gridKey(row.x, row.y, row.z, cellSize);
    const bucket = grid.get(key);
    if (bucket) bucket.push(index);
    else grid.set(key, [index]);
  });

  let removed = 0;
  rows.forEach((row, index) => {
    let neighbors = 0;
    const cx = Math.floor(row.x / cellSize);
    const cy = Math.floor(row.y / cellSize);
    const cz = Math.floor(row.z / cellSize);
    for (const dx of neighborOffsets) {
      for (const dy of neighborOffsets) {
        for (const dz of neighborOffsets) {
          const bucket = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
          if (!bucket) continue;
          for (const otherIndex of bucket) {
            if (otherIndex === index) continue;
            const other = rows[otherIndex];
            const distSq = (
              (row.x - other.x) ** 2 +
              (row.y - other.y) ** 2 +
              (row.z - other.z) ** 2
            );
            if (distSq <= radiusSq) {
              neighbors += 1;
              if (neighbors >= minNeighbors) return;
            }
          }
        }
      }
    }
    row.keep = false;
    removed += 1;
  });
  return removed;
}

function gridKey(x: number, y: number, z: number, cellSize: number) {
  return `${Math.floor(x / cellSize)},${Math.floor(y / cellSize)},${Math.floor(z / cellSize)}`;
}

function toOpacity(value: number) {
  if (value >= 0 && value <= 1) return value;
  return 1 / (1 + Math.exp(-value));
}

async function readGaussianPly(filePath: string): Promise<GaussianPly> {
  const buffer = await readFile(filePath);
  const marker = Buffer.from('end_header\n');
  const markerIndex = buffer.indexOf(marker);
  if (markerIndex === -1) throw new Error(`PLY header is missing end_header: ${filePath}`);

  const dataStart = markerIndex + marker.length;
  const header = buffer.subarray(0, dataStart).toString('utf8');
  if (!header.includes('format binary_little_endian 1.0')) {
    throw new Error('SVS post-processing currently expects binary little endian PLY input.');
  }

  const vertexCount = Number(header.match(/element vertex (\d+)/)?.[1] || 0);
  if (!vertexCount) throw new Error('PLY input has no vertex element.');

  let inVertex = false;
  const properties: string[] = [];
  for (const line of header.split('\n')) {
    if (line.startsWith('element vertex ')) {
      inVertex = true;
      continue;
    }
    if (line.startsWith('element ') && !line.startsWith('element vertex ')) inVertex = false;
    if (inVertex && line.startsWith('property ')) {
      const parts = line.trim().split(/\s+/);
      if (parts[1] !== 'float') throw new Error(`Unsupported non-float vertex property: ${line}`);
      properties.push(parts.at(-1) || '');
    }
  }

  const expectedBytes = vertexCount * properties.length * floatBytes;
  if (buffer.byteLength - dataStart < expectedBytes) {
    throw new Error('PLY input ended before all vertex rows were available.');
  }

  return { header, vertexCount, properties, dataStart, buffer };
}

function requiredProperty(ply: GaussianPly, property: string) {
  const index = ply.properties.indexOf(property);
  if (index === -1) throw new Error(`PLY is missing ${property}.`);
  return index;
}

function quantileBounds(values: number[], low: number, high: number, marginRatio: number) {
  const min = quantile(values, low);
  const max = quantile(values, high);
  const margin = Math.max(0.01, (max - min) * marginRatio);
  return { min: min - margin, max: max + margin };
}

function quantile(values: number[], q: number) {
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return Number.NaN;
  const index = Math.max(0, Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1))));
  return sorted[index];
}

function envNumber(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) ? value : fallback;
}
