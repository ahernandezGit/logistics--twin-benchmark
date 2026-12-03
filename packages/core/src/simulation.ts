import type { SceneMode, SimulationState } from './contract';
import type { WarehouseLayout } from './layout';
import { composeMatrix } from './math';
import { createRng } from './prng';

export interface ForkliftTrack {
  aisleZ: number;
  laneOffsetZ: number;
  minX: number;
  maxX: number;
  speed: number;
  phase: number;
}

export interface WarehouseSimulation {
  forkliftCount: number;
  tracks: readonly ForkliftTrack[];
  orbitCenterX: number;
  orbitCenterZ: number;
  orbitTargetY: number;
  orbitRadius: number;
  orbitHeight: number;
  orbitBaseAngle: number;
}

const ORBIT_ANGULAR_SPEED = 0.18; // rad/s
const FORKLIFT_OBSTACLE_Y = 1.0;
const FORKLIFT_OBSTACLE_RADIUS = 1.35;

export function createWarehouseSimulation(
  layout: WarehouseLayout,
  forkliftCount: number,
  seed: number,
): WarehouseSimulation {
  const count = Math.max(0, Math.floor(forkliftCount));
  const rng = createRng((seed ^ 0x5f3759df) >>> 0);

  const minX = layout.bounds.min[0] + 3.0;
  const maxX = layout.bounds.max[0] - 3.0;
  const aisles = layout.aisleZPositions;

  const tracks: ForkliftTrack[] = [];
  for (let i = 0; i < count; i++) {
    const aisleZ = aisles[i % aisles.length]!;
    const laneOffsetZ = i % 2 === 0 ? -0.65 : 0.65;
    const speed = 1.8 + rng.next() * 2.0; // 1.8 .. 3.8 m/s
    const phase = rng.next();
    tracks.push({
      aisleZ,
      laneOffsetZ,
      minX,
      maxX,
      speed,
      phase,
    });
  }

  const cam = layout.camera;
  const dx = cam.position[0] - cam.target[0];
  const dz = cam.position[2] - cam.target[2];

  return {
    forkliftCount: count,
    tracks,
    orbitCenterX: cam.target[0],
    orbitCenterZ: cam.target[2],
    orbitTargetY: cam.target[1],
    orbitRadius: Math.hypot(dx, dz),
    orbitHeight: cam.position[1],
    orbitBaseAngle: Math.atan2(dz, dx),
  };
}

/**
 * Updates `state` deterministically in place with zero heap allocations.
 */
export function stepWarehouseSimulation(
  sim: WarehouseSimulation,
  state: SimulationState,
  dtS: number,
  mode: SceneMode,
): void {
  state.frame++;
  state.timeS += dtS;
  state.dtS = dtS;

  if (mode === 'baseline') {
    state.cameraDirty = false;
    state.forkliftsDirty = false;
    return;
  }

  // Smooth orbital camera around warehouse centroid
  const angle = sim.orbitBaseAngle + state.timeS * ORBIT_ANGULAR_SPEED;
  state.cameraPosition[0] = sim.orbitCenterX + Math.cos(angle) * sim.orbitRadius;
  state.cameraPosition[1] = sim.orbitHeight;
  state.cameraPosition[2] = sim.orbitCenterZ + Math.sin(angle) * sim.orbitRadius;
  state.cameraTarget[0] = sim.orbitCenterX;
  state.cameraTarget[1] = sim.orbitTargetY;
  state.cameraTarget[2] = sim.orbitCenterZ;
  state.cameraDirty = true;

  // Deterministic ping-pong aisle motion for all forklifts
  const count = sim.forkliftCount;
  if (count === 0) {
    state.forkliftsDirty = false;
    return;
  }

  const t = state.timeS;
  const matrices = state.forkliftMatrices;
  const obstacles = state.forkliftObstacles;

  for (let i = 0; i < count; i++) {
    const track = sim.tracks[i]!;
    const spanX = Math.max(4.0, track.maxX - track.minX);
    const loopDistance = spanX * 2;
    const rawDist = (track.phase * loopDistance + t * track.speed) % loopDistance;

    let x: number;
    let rotY: number;
    if (rawDist <= spanX) {
      x = track.minX + rawDist;
      rotY = 0; // Facing +X
    } else {
      x = track.maxX - (rawDist - spanX);
      rotY = Math.PI; // Facing -X
    }

    const z = track.aisleZ + track.laneOffsetZ;
    composeMatrix(matrices, i * 16, x, 0, z, rotY);

    const obsOffset = i * 4;
    obstacles[obsOffset + 0] = x;
    obstacles[obsOffset + 1] = FORKLIFT_OBSTACLE_Y;
    obstacles[obsOffset + 2] = z;
    obstacles[obsOffset + 3] = FORKLIFT_OBSTACLE_RADIUS;
  }

  state.forkliftsDirty = true;
}
