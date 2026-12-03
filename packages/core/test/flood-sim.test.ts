import { describe, expect, it } from 'vitest';
import {
  buildProceduralMeshSources,
  buildSceneDescription,
} from '../src/build-scene';
import { createSimulationState } from '../src/contract';
import {
  buildWarehouseVoxelGrid,
  createFloodSimulation,
} from '../src/flood-sim';
import { buildForklift } from '../src/geometry';
import { generateWarehouseLayout } from '../src/layout';
import {
  createWarehouseSimulation,
  stepWarehouseSimulation,
} from '../src/simulation';

describe('flood simulation & voxel grid', () => {
  it('marks rack interiors as solid (1) and aisle centers as free (0)', () => {
    const layout = generateWarehouseLayout({ rackCount: 60, seed: 42 });
    const grid = buildWarehouseVoxelGrid(layout, 64, 16, 64);

    expect(grid.data.length).toBe(64 * 16 * 64);

    const sampleAt = (wx: number, wy: number, wz: number): number => {
      const spanX = grid.bounds.max[0] - grid.bounds.min[0];
      const spanY = grid.bounds.max[1] - grid.bounds.min[1];
      const spanZ = grid.bounds.max[2] - grid.bounds.min[2];
      const gx = Math.min(63, Math.max(0, Math.floor(((wx - grid.bounds.min[0]) / spanX) * 64)));
      const gy = Math.min(15, Math.max(0, Math.floor(((wy - grid.bounds.min[1]) / spanY) * 16)));
      const gz = Math.min(63, Math.max(0, Math.floor(((wz - grid.bounds.min[2]) / spanZ) * 64)));
      return grid.data[gx + 64 * (gz + 64 * gy)]!;
    };

    const firstRack = layout.rackBoxes[0]!;
    const rackCenterX = (firstRack.min[0] + firstRack.max[0]) * 0.5;
    const rackCenterZ = (firstRack.min[2] + firstRack.max[2]) * 0.5;
    expect(sampleAt(rackCenterX, 1.5, rackCenterZ)).toBe(1);

    // Interior aisle center between row pair 0 and row pair 1
    const interiorAisleZ = layout.aisleZPositions[1]!;
    expect(sampleAt(rackCenterX, 1.5, interiorAisleZ)).toBe(0);
  });

  it('spawns deterministic particles inside bounds and accounts for dynamic & flood GPU bytes', () => {
    const layout = generateWarehouseLayout({ rackCount: 60, seed: 42 });
    const floodA = createFloodSimulation(layout, 1024, 20, 42);
    const floodB = createFloodSimulation(layout, 1024, 20, 42);

    expect(floodA.initialPositions).toEqual(floodB.initialPositions);
    expect(floodA.initialVelocities).toEqual(floodB.initialVelocities);
    expect(floodA.initialPositions.length).toBe(1024 * 4);

    for (let i = 0; i < 1024; i++) {
      const x = floodA.initialPositions[i * 4 + 0]!;
      const y = floodA.initialPositions[i * 4 + 1]!;
      const z = floodA.initialPositions[i * 4 + 2]!;
      expect(x).toBeGreaterThanOrEqual(layout.bounds.min[0]);
      expect(x).toBeLessThanOrEqual(layout.bounds.max[0]);
      expect(y).toBeGreaterThan(0);
      expect(z).toBeGreaterThanOrEqual(layout.bounds.min[2]);
      expect(z).toBeLessThanOrEqual(layout.bounds.max[2]);
    }

    const sim = createWarehouseSimulation(layout, 20, 42);
    const state = createSimulationState(20, layout.camera);
    stepWarehouseSimulation(sim, state, 0, 'flood-stress');

    const procSources = buildProceduralMeshSources(layout);
    const baseScene = buildSceneDescription(
      { geometryStrategy: 'parametric', compression: 'raw' },
      layout,
      procSources,
    );
    const floodScene = buildSceneDescription(
      { geometryStrategy: 'parametric', compression: 'raw' },
      layout,
      procSources,
      [],
      {
        forkliftCount: 20,
        forkliftMatrices: state.forkliftMatrices,
        flood: floodA,
      },
    );

    const forkliftTris = buildForklift().indices.length / 3;
    expect(floodScene.stats.instances).toBe(baseScene.stats.instances + 20 + 1024);
    expect(floodScene.stats.triangles).toBe(
      baseScene.stats.triangles + 20 * forkliftTris + 1024 * 12,
    );
    expect(floodScene.stats.estimatedGpuBytes).toBeGreaterThan(
      baseScene.stats.estimatedGpuBytes + 1024 * 32,
    );
  });
});
