import { describe, expect, it } from 'vitest';
import { createSimulationState } from '../src/contract';
import { OrbitCameraController } from '../src/orbit-camera';
import type { CameraDescriptor } from '../src/scene-description';

const BASE_CAMERA: CameraDescriptor = {
  position: [30, 20, 40],
  target: [0, 2, 0],
  fovYDeg: 50,
  near: 0.2,
  far: 400,
};

describe('OrbitCameraController', () => {
  it('initializes at CameraDescriptor pose and syncs cleanly to SimulationState', () => {
    const ctrl = new OrbitCameraController(BASE_CAMERA);
    const pos = ctrl.getPosition();
    const target = ctrl.getTarget();

    expect(pos[0]).toBeCloseTo(30, 4);
    expect(pos[1]).toBeCloseTo(20, 4);
    expect(pos[2]).toBeCloseTo(40, 4);
    expect(target).toEqual([0, 2, 0]);

    const state = createSimulationState(0, BASE_CAMERA);
    ctrl.applyToSimulationState(state);
    expect(state.cameraDirty).toBe(true);
    expect(state.cameraPosition[0]).toBeCloseTo(30, 4);
    expect(state.cameraPosition[1]).toBeCloseTo(20, 4);
    expect(state.cameraPosition[2]).toBeCloseTo(40, 4);

    // Second call without interaction leaves cameraDirty false unless forced.
    ctrl.applyToSimulationState(state);
    expect(state.cameraDirty).toBe(false);
  });

  it('orbits yaw/pitch and clamps pitch away from vertical poles', () => {
    const ctrl = new OrbitCameraController(BASE_CAMERA);
    const before = ctrl.getPosition();

    ctrl.orbit(0.5, -10);
    const low = ctrl.getPosition();
    expect(low[1]).toBeGreaterThan(2); // targetY + sin(MIN_PITCH_RAD) * radius > targetY
    expect(low[0]).not.toBeCloseTo(before[0], 2);

    ctrl.orbit(0, 10);
    const high = ctrl.getPosition();
    const radius = Math.hypot(
      high[0] - ctrl.getTarget()[0],
      high[1] - ctrl.getTarget()[1],
      high[2] - ctrl.getTarget()[2],
    );
    expect(high[1] - ctrl.getTarget()[1]).toBeLessThan(radius);
  });

  it('zooms within [3, 250] bounds and pans target with targetY >= 0', () => {
    const ctrl = new OrbitCameraController(BASE_CAMERA);

    ctrl.zoom(0.001);
    const closePos = ctrl.getPosition();
    const closeR = Math.hypot(
      closePos[0] - ctrl.getTarget()[0],
      closePos[1] - ctrl.getTarget()[1],
      closePos[2] - ctrl.getTarget()[2],
    );
    expect(closeR).toBeCloseTo(3, 4);

    ctrl.zoom(1000);
    const farPos = ctrl.getPosition();
    const farR = Math.hypot(
      farPos[0] - ctrl.getTarget()[0],
      farPos[1] - ctrl.getTarget()[1],
      farPos[2] - ctrl.getTarget()[2],
    );
    expect(farR).toBeCloseTo(250, 3);

    ctrl.pan(120, -1000, 900);
    const target = ctrl.getTarget();
    expect(Number.isFinite(target[0])).toBe(true);
    expect(Number.isFinite(target[2])).toBe(true);
    expect(target[1]).toBe(0);

    ctrl.reset();
    expect(ctrl.getTarget()).toEqual([0, 2, 0]);
    expect(ctrl.getPosition()[0]).toBeCloseTo(30, 4);
  });
});
