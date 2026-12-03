import { describe, expect, it } from 'vitest';
import { createSimulationState } from '../src/contract';
import { generateWarehouseLayout } from '../src/layout';
import {
  createWarehouseSimulation,
  stepWarehouseSimulation,
} from '../src/simulation';

describe('WarehouseSimulation', () => {
  it('is deterministic and moves orbital camera and forklifts in operation mode', () => {
    const layout = generateWarehouseLayout({ rackCount: 60, seed: 42 });
    const simA = createWarehouseSimulation(layout, 20, 42);
    const simB = createWarehouseSimulation(layout, 20, 42);

    const stateA = createSimulationState(20, layout.camera);
    const stateB = createSimulationState(20, layout.camera);

    const initialCamX = stateA.cameraPosition[0]!;
    const initialCamZ = stateA.cameraPosition[2]!;

    for (let i = 0; i < 120; i++) {
      stepWarehouseSimulation(simA, stateA, 1 / 60, 'operation');
      stepWarehouseSimulation(simB, stateB, 1 / 60, 'operation');
    }

    expect(stateA.cameraDirty).toBe(true);
    expect(stateA.forkliftsDirty).toBe(true);
    expect(stateA.cameraPosition).toEqual(stateB.cameraPosition);
    expect(stateA.forkliftMatrices).toEqual(stateB.forkliftMatrices);
    expect(stateA.forkliftObstacles).toEqual(stateB.forkliftObstacles);

    // Camera actually orbited away from initial position
    expect(Math.hypot(stateA.cameraPosition[0]! - initialCamX, stateA.cameraPosition[2]! - initialCamZ)).toBeGreaterThan(1);

    // Matrices & obstacles contain finite values within warehouse bounds
    for (let i = 0; i < 20; i++) {
      const fx = stateA.forkliftMatrices[i * 16 + 12]!;
      const fz = stateA.forkliftMatrices[i * 16 + 14]!;
      expect(Number.isFinite(fx)).toBe(true);
      expect(Number.isFinite(fz)).toBe(true);
      expect(fx).toBeGreaterThanOrEqual(layout.bounds.min[0]);
      expect(fx).toBeLessThanOrEqual(layout.bounds.max[0]);
      expect(fz).toBeGreaterThanOrEqual(layout.bounds.min[2]);
      expect(fz).toBeLessThanOrEqual(layout.bounds.max[2]);
      expect(stateA.forkliftObstacles[i * 4 + 3]).toBeGreaterThan(0);
    }
  });

  it('keeps cameraDirty and forkliftsDirty false in baseline mode', () => {
    const layout = generateWarehouseLayout({ rackCount: 40, seed: 42 });
    const sim = createWarehouseSimulation(layout, 10, 42);
    const state = createSimulationState(10, layout.camera);

    stepWarehouseSimulation(sim, state, 1 / 60, 'baseline');
    expect(state.cameraDirty).toBe(false);
    expect(state.forkliftsDirty).toBe(false);
  });
});
