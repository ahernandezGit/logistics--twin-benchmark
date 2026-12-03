import type { WarehouseLayout } from './layout';
import { createRng } from './prng';
import type {
  FloodSimulationDescriptor,
  VoxelGridDescriptor,
} from './scene-description';

export const DEFAULT_VOXEL_NX = 64;
export const DEFAULT_VOXEL_NY = 16;
export const DEFAULT_VOXEL_NZ = 64;

/**
 * Rasterizes static warehouse rack bounding boxes into a 3D occupancy grid
 * (`1` = solid obstacle, `0` = navigable aisle / free space).
 */
export function buildWarehouseVoxelGrid(
  layout: WarehouseLayout,
  nx = DEFAULT_VOXEL_NX,
  ny = DEFAULT_VOXEL_NY,
  nz = DEFAULT_VOXEL_NZ,
): VoxelGridDescriptor {
  const bMin = layout.bounds.min;
  const bMax: [number, number, number] = [
    layout.bounds.max[0],
    Math.max(layout.bounds.max[1], 8.0),
    layout.bounds.max[2],
  ];

  const data = new Uint32Array(nx * ny * nz);
  const spanX = Math.max(0.001, bMax[0] - bMin[0]);
  const spanY = Math.max(0.001, bMax[1] - bMin[1]);
  const spanZ = Math.max(0.001, bMax[2] - bMin[2]);

  for (let r = 0; r < layout.rackBoxes.length; r++) {
    const box = layout.rackBoxes[r]!;
    const ix0 = Math.max(0, Math.floor(((box.min[0] - bMin[0]) / spanX) * nx));
    const ix1 = Math.min(nx - 1, Math.floor(((box.max[0] - bMin[0]) / spanX) * nx));
    const iy0 = Math.max(0, Math.floor(((box.min[1] - bMin[1]) / spanY) * ny));
    const iy1 = Math.min(ny - 1, Math.floor(((box.max[1] - bMin[1]) / spanY) * ny));
    const iz0 = Math.max(0, Math.floor(((box.min[2] - bMin[2]) / spanZ) * nz));
    const iz1 = Math.min(nz - 1, Math.floor(((box.max[2] - bMin[2]) / spanZ) * nz));

    for (let y = iy0; y <= iy1; y++) {
      for (let z = iz0; z <= iz1; z++) {
        const rowOffset = nx * (z + nz * y);
        for (let x = ix0; x <= ix1; x++) {
          data[rowOffset + x] = 1;
        }
      }
    }
  }

  return {
    nx,
    ny,
    nz,
    bounds: {
      min: [bMin[0], bMin[1], bMin[2]],
      max: bMax,
    },
    data,
  };
}

export function createFloodSimulation(
  layout: WarehouseLayout,
  particleCount: number,
  maxObstacles: number,
  seed: number,
): FloodSimulationDescriptor {
  const count = Math.max(1, Math.floor(particleCount));
  const voxelGrid = buildWarehouseVoxelGrid(layout);
  const rng = createRng((seed ^ 0xa5a55a5a) >>> 0);

  const initialPositions = new Float32Array(count * 4);
  const initialVelocities = new Float32Array(count * 4);

  const minX = voxelGrid.bounds.min[0] + 0.6;
  const maxX = voxelGrid.bounds.max[0] - 0.6;
  const spanX = Math.max(4.0, maxX - minX);
  const minZ = voxelGrid.bounds.min[2] + 0.6;
  const maxZ = voxelGrid.bounds.max[2] - 0.6;
  const spanZ = Math.max(4.0, maxZ - minZ);

  for (let i = 0; i < count; i++) {
    const pOff = i * 4;
    // Spread particles across the warehouse floor/aisles with higher density at inlet
    const x = minX + Math.pow(rng.next(), 1.35) * (spanX * 0.85);
    const y = 0.15 + rng.next() * 2.2;
    const z = minZ + rng.next() * spanZ;

    const vx = 3.8 + rng.next() * 2.8;
    const vy = (rng.next() - 0.5) * 0.6;
    const vz = (rng.next() - 0.5) * 1.4;
    const phase = rng.next();

    initialPositions[pOff + 0] = x;
    initialPositions[pOff + 1] = y;
    initialPositions[pOff + 2] = z;
    initialPositions[pOff + 3] = Math.min(1, Math.hypot(vx, vy, vz) / 9.0);

    initialVelocities[pOff + 0] = vx;
    initialVelocities[pOff + 1] = vy;
    initialVelocities[pOff + 2] = vz;
    initialVelocities[pOff + 3] = phase;
  }

  return {
    particleCount: count,
    initialPositions,
    initialVelocities,
    voxelGrid,
    maxObstacles: Math.max(1, Math.floor(maxObstacles)),
  };
}
