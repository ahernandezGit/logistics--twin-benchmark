export const FLOOD_WORKGROUP_SIZE = 64;

/**
 * Pure WGSL physics functions shared verbatim between Three.js (`wgslFn`)
 * and Babylon.js (`ComputeShader`) for zero-bias shader comparison.
 */
export const WGSL_FLOOD_INTEGRATE_VEL = /* wgsl */ `
fn flood_integrate_vel(
  pos: vec4<f32>,
  vel: vec4<f32>,
  dt: f32,
  timeS: f32,
  bMin: vec3<f32>,
  bMax: vec3<f32>,
  voxelHit: f32
) -> vec4<f32> {
  var vx = vel.x + 1.65 * dt;
  var vy = vel.y - 9.81 * dt;
  var vz = vel.z + sin(timeS * 2.1 + vel.w * 6.283185 + pos.x * 0.25) * 0.9 * dt;

  vx *= 0.996;
  vy *= 0.996;
  vz *= 0.996;

  if (pos.y <= 0.12 && vy < 0.0) {
    vy = -vy * 0.35;
    vx *= 0.96;
    vz *= 0.96;
  }

  if (voxelHit > 0.5) {
    vx = -abs(vx) * 0.45 - 0.6;
    let side = select(-1.0, 1.0, fract(pos.z * 0.37 + vel.w) >= 0.5);
    vz += side * 2.2;
    vy = max(vy, 0.45);
  }

  if (pos.z < bMin.z + 0.5 && vz < 0.0) {
    vz = -vz * 0.7;
  }
  if (pos.z > bMax.z - 0.5 && vz > 0.0) {
    vz = -vz * 0.7;
  }

  if (pos.x > bMax.x - 0.5) {
    vx = 4.2 + fract(vel.w * 7.13) * 2.5;
    vy = 0.2;
    vz = (fract(vel.w * 3.71) - 0.5) * 1.4;
  }

  return vec4<f32>(vx, vy, vz, vel.w);
}
`;

export const WGSL_FLOOD_COLLIDE_OBSTACLE = /* wgsl */ `
fn flood_collide_obstacle(
  pos: vec4<f32>,
  vel: vec4<f32>,
  obs: vec4<f32>
) -> vec4<f32> {
  if (obs.w <= 0.0) {
    return vel;
  }
  let delta = pos.xyz - obs.xyz;
  let dist = length(delta);
  if (dist < obs.w && dist > 0.0001) {
    let n = delta / dist;
    let vn = dot(vel.xyz, n);
    var nextV = vel.xyz;
    if (vn < 0.0) {
      nextV = nextV - n * (vn * 1.55);
    }
    nextV = nextV + n * 1.4 + vec3<f32>(0.0, 0.45, 0.0);
    return vec4<f32>(nextV, vel.w);
  }
  return vel;
}
`;

export const WGSL_FLOOD_INTEGRATE_POS = /* wgsl */ `
fn flood_integrate_pos(
  pos: vec4<f32>,
  vel: vec4<f32>,
  dt: f32,
  bMin: vec3<f32>,
  bMax: vec3<f32>
) -> vec4<f32> {
  var p = pos.xyz + vel.xyz * dt;
  p.y = max(p.y, 0.08);
  p.z = clamp(p.z, bMin.z + 0.4, bMax.z - 0.4);

  if (p.x > bMax.x - 0.5) {
    p.x = bMin.x + 0.6 + fract(vel.w * 5.31) * 3.0;
    p.y = 0.25 + fract(vel.w * 11.7) * 2.2;
  }

  let speedNorm = clamp(length(vel.xyz) / 9.0, 0.0, 1.0);
  return vec4<f32>(p, speedNorm);
}
`;

export const SHARED_FLOOD_WGSL_FNS = [
  WGSL_FLOOD_INTEGRATE_VEL,
  WGSL_FLOOD_COLLIDE_OBSTACLE,
  WGSL_FLOOD_INTEGRATE_POS,
].join('\n');

export const BABYLON_FLOOD_COMPUTE_WGSL = /* wgsl */ `
struct FloodParams {
  bMin: vec3<f32>,
  dt: f32,
  bMax: vec3<f32>,
  timeS: f32,
  gridDims: vec3<u32>,
  particleCount: u32,
  obstacleCount: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
};

@group(0) @binding(0) var<storage, read_write> positions: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> velocities: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> voxels: array<u32>;
@group(0) @binding(3) var<storage, read> obstacles: array<vec4<f32>>;
@group(0) @binding(4) var<uniform> params: FloodParams;

${SHARED_FLOOD_WGSL_FNS}

@compute @workgroup_size(${FLOOD_WORKGROUP_SIZE}, 1, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= params.particleCount) {
    return;
  }

  let pos = positions[idx];
  var vel = velocities[idx];

  let span = max(params.bMax - params.bMin, vec3<f32>(0.001, 0.001, 0.001));
  let uvw = clamp((pos.xyz - params.bMin) / span, vec3<f32>(0.0), vec3<f32>(0.9999));
  let gx = min(u32(uvw.x * f32(params.gridDims.x)), params.gridDims.x - 1u);
  let gy = min(u32(uvw.y * f32(params.gridDims.y)), params.gridDims.y - 1u);
  let gz = min(u32(uvw.z * f32(params.gridDims.z)), params.gridDims.z - 1u);
  let vIdx = gx + params.gridDims.x * (gz + params.gridDims.z * gy);
  let voxelHit = f32(voxels[vIdx]);

  vel = flood_integrate_vel(pos, vel, params.dt, params.timeS, params.bMin, params.bMax, voxelHit);

  for (var o: u32 = 0u; o < params.obstacleCount; o = o + 1u) {
    vel = flood_collide_obstacle(pos, vel, obstacles[o]);
  }

  let nextPos = flood_integrate_pos(pos, vel, params.dt, params.bMin, params.bMax);

  velocities[idx] = vel;
  positions[idx] = nextPos;
}
`;
