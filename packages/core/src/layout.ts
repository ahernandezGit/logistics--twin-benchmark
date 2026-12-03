import { composeMatrix } from './math';
import { createRng } from './prng';
import type { Bounds3, CameraDescriptor } from './scene-description';
import {
  PALLET_DIMENSIONS,
  RACK_VARIANTS,
  type StaticMeshId,
  type WarehouseMeshId,
} from './variants';

export interface WarehouseLayoutOptions {
  rackCount: number;
  seed: number;
}

export interface WarehouseLayout {
  rackCount: number;
  seed: number;
  matricesByMesh: Record<WarehouseMeshId, Float32Array<ArrayBuffer>>;
  countsByMesh: Record<WarehouseMeshId, number>;
  bounds: Bounds3;
  floorWidth: number;
  floorDepth: number;
  camera: CameraDescriptor;
  rackBoxes: Bounds3[];
  aisleZPositions: number[];
}

const BAYS_PER_ROW = 20;
const BAY_PITCH_X = 2.7; // Matches variant bayWidth
const BAY_DEPTH_Z = 1.1; // Matches variant depth
const BACK_TO_BACK_GAP_Z = 0.25;
const AISLE_WIDTH_Z = 3.5;
const FLOOR_MARGIN = 8.0;

/**
 * Deterministically places warehouse rack bays in back-to-back row pairs
 * separated by 3.5 m aisles, plus floor, pallets, and cargo boxes.
 */
export function generateWarehouseLayout(opts: WarehouseLayoutOptions): WarehouseLayout {
  const rackCount = Math.max(1, Math.floor(opts.rackCount));
  const rng = createRng(opts.seed);

  const rackEntries: { variantIndex: number; x: number; z: number; rotY: number }[] = [];
  const rackBoxes: Bounds3[] = [];
  const rackCounts: Record<'rack-a' | 'rack-b' | 'rack-c' | 'rack-d', number> = {
    'rack-a': 0,
    'rack-b': 0,
    'rack-c': 0,
    'rack-d': 0,
  };

  interface PalletPlacement {
    x: number;
    y: number;
    z: number;
    rotY: number;
  }
  const palletPlacements: PalletPlacement[] = [];

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  const minY = 0;
  let maxY = 0;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  const pairPitchZ = BAY_DEPTH_Z * 2 + BACK_TO_BACK_GAP_Z + AISLE_WIDTH_Z;
  const slotOffsetsX = [-0.66, 0.66] as const;

  for (let i = 0; i < rackCount; i++) {
    const row = Math.floor(i / BAYS_PER_ROW);
    const col = i % BAYS_PER_ROW;
    const pairIndex = Math.floor(row / 2);
    const isSecondInPair = row % 2 === 1;

    const x = col * BAY_PITCH_X;
    const z =
      pairIndex * pairPitchZ +
      (isSecondInPair ? BAY_DEPTH_Z + BACK_TO_BACK_GAP_Z : 0);
    const rotY = isSecondInPair ? Math.PI : 0;

    const variantIndex = rng.int(0, RACK_VARIANTS.length - 1);
    const variant = RACK_VARIANTS[variantIndex]!;
    rackCounts[variant.id]++;
    rackEntries.push({ variantIndex, x, z, rotY });

    const halfW = variant.bayWidth * 0.5;
    const halfD = variant.depth * 0.5;
    const rackH = variant.levels * variant.levelHeight;
    const rx0 = x - halfW;
    const rx1 = x + halfW;
    const rz0 = z - halfD;
    const rz1 = z + halfD;
    rackBoxes.push({
      min: [rx0, 0, rz0],
      max: [rx1, rackH, rz1],
    });

    if (rx0 < minX) minX = rx0;
    if (rx1 > maxX) maxX = rx1;
    if (rz0 < minZ) minZ = rz0;
    if (rz1 > maxZ) maxZ = rz1;
    if (rackH > maxY) maxY = rackH;

    // 2 pallet slots per level; level 0 sits on floor y = 0
    for (let lvl = 0; lvl < variant.levels; lvl++) {
      const y = lvl * variant.levelHeight;
      for (const localX of slotOffsetsX) {
        if (rng.next() < 0.75) {
          const worldX = isSecondInPair ? x - localX : x + localX;
          palletPlacements.push({ x: worldX, y, z, rotY });
        }
      }
    }
  }

  const totalRows = Math.ceil(rackCount / BAYS_PER_ROW);
  const totalPairs = Math.ceil(totalRows / 2);
  const aisleZPositions: number[] = [minZ - 2.2];
  for (let p = 0; p < totalPairs - 1; p++) {
    // Center of the 3.5m aisle between pair p and pair p + 1
    const pairEndZ = p * pairPitchZ + BAY_DEPTH_Z * 1.5 + BACK_TO_BACK_GAP_Z;
    aisleZPositions.push(pairEndZ + AISLE_WIDTH_Z * 0.5);
  }
  aisleZPositions.push(maxZ + 2.2);

  const countsByMesh: Record<WarehouseMeshId, number> = {
    'rack-a': rackCounts['rack-a'],
    'rack-b': rackCounts['rack-b'],
    'rack-c': rackCounts['rack-c'],
    'rack-d': rackCounts['rack-d'],
    pallet: palletPlacements.length,
    cargo: palletPlacements.length,
    floor: 1,
  };

  const matricesByMesh: Record<WarehouseMeshId, Float32Array<ArrayBuffer>> = {
    'rack-a': new Float32Array(countsByMesh['rack-a'] * 16),
    'rack-b': new Float32Array(countsByMesh['rack-b'] * 16),
    'rack-c': new Float32Array(countsByMesh['rack-c'] * 16),
    'rack-d': new Float32Array(countsByMesh['rack-d'] * 16),
    pallet: new Float32Array(countsByMesh.pallet * 16),
    cargo: new Float32Array(countsByMesh.cargo * 16),
    floor: new Float32Array(16),
  };

  const writeCursor: Record<StaticMeshId, number> = {
    'rack-a': 0,
    'rack-b': 0,
    'rack-c': 0,
    'rack-d': 0,
    pallet: 0,
    cargo: 0,
  };

  for (let i = 0; i < rackEntries.length; i++) {
    const entry = rackEntries[i]!;
    const variant = RACK_VARIANTS[entry.variantIndex]!;
    const idx = writeCursor[variant.id]++;
    composeMatrix(matricesByMesh[variant.id], idx * 16, entry.x, 0, entry.z, entry.rotY);
  }

  for (let i = 0; i < palletPlacements.length; i++) {
    const p = palletPlacements[i]!;
    composeMatrix(matricesByMesh.pallet, i * 16, p.x, p.y, p.z, p.rotY);
    composeMatrix(
      matricesByMesh.cargo,
      i * 16,
      p.x,
      p.y + PALLET_DIMENSIONS.height,
      p.z,
      p.rotY,
    );
  }

  const centerX = (minX + maxX) * 0.5;
  const centerZ = (minZ + maxZ) * 0.5;
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;

  const floorWidth = spanX + FLOOR_MARGIN * 2;
  const floorDepth = spanZ + FLOOR_MARGIN * 2;
  composeMatrix(matricesByMesh.floor, 0, centerX, 0, centerZ, 0);

  const bounds: Bounds3 = {
    min: [minX - FLOOR_MARGIN, minY, minZ - FLOOR_MARGIN],
    max: [maxX + FLOOR_MARGIN, maxY, maxZ + FLOOR_MARGIN],
  };

  // Elevated 3/4 view framing the entire warehouse footprint
  const diag = Math.hypot(spanX, spanZ, maxY);
  const camDist = Math.max(24, diag * 0.85);
  const camera: CameraDescriptor = {
    position: [
      centerX + camDist * 0.65,
      Math.max(14, maxY * 1.45 + camDist * 0.35),
      centerZ + camDist * 0.65,
    ],
    target: [centerX, maxY * 0.35, centerZ],
    fovYDeg: 45,
    near: 0.5,
    far: Math.max(500, camDist * 4),
  };

  return {
    rackCount,
    seed: opts.seed,
    matricesByMesh,
    countsByMesh,
    bounds,
    floorWidth,
    floorDepth,
    camera,
    rackBoxes,
    aisleZPositions,
  };
}
