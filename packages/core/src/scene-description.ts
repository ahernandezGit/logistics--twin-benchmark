import type { VisualPreset } from './contract';

export interface GeometryData {
  positions: Float32Array<ArrayBuffer>;
  normals: Float32Array<ArrayBuffer>;
  uvs: Float32Array<ArrayBuffer>;
  indices: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>;
}

export type MeshSource =
  | {
      id: string;
      kind: 'procedural';
      geometry: GeometryData;
    }
  | {
      id: string;
      kind: 'glb';
      url: string;
      bytes: ArrayBuffer;
      vertices: number;
      triangles: number;
    };

export interface TextureSource {
  id: string;
  format: 'png' | 'ktx2';
  colorSpace: 'srgb' | 'linear';
  url: string;
  bytes: ArrayBuffer;
  width: number;
  height: number;
}

export interface MaterialDescriptor {
  id: string;
  /** Linear RGB in [0, 1]. */
  baseColor: [number, number, number];
  /** Optional linear RGB emissive color for light fixtures. */
  emissive?: [number, number, number];
  metalness: number;
  roughness: number;
  albedoTextureId?: string;
  normalTextureId?: string;
  uvScale?: [number, number];
}

export interface Bounds3 {
  min: [number, number, number];
  max: [number, number, number];
}

export interface InstanceBatch {
  meshId: string;
  materialId: string;
  count: number;
  /** Column-major 4x4 matrices (16 floats per instance, translation at +12..+14). */
  matrices: Float32Array<ArrayBuffer>;
  bounds: Bounds3;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export interface CameraDescriptor {
  position: [number, number, number];
  target: [number, number, number];
  fovYDeg: number;
  near: number;
  far: number;
}

export interface LightingDescriptor {
  sunDirection: [number, number, number];
  sunIntensity: number;
  ambientIntensity: number;
}

export interface VoxelGridDescriptor {
  nx: number;
  ny: number;
  nz: number;
  bounds: Bounds3;
  /** 0 = empty, 1 = solid static rack obstacle (length = nx * ny * nz). */
  data: Uint32Array<ArrayBuffer>;
}

export interface FloodSimulationDescriptor {
  particleCount: number;
  /** vec4 per particle: [x, y, z, speedNorm]. */
  initialPositions: Float32Array<ArrayBuffer>;
  /** vec4 per particle: [vx, vy, vz, phase]. */
  initialVelocities: Float32Array<ArrayBuffer>;
  voxelGrid: VoxelGridDescriptor;
  maxObstacles: number;
}

export interface SceneStats {
  instances: number;
  triangles: number;
  estimatedGpuBytes: number;
}

export interface SceneDescription {
  visualPreset: VisualPreset;
  meshes: MeshSource[];
  textures: TextureSource[];
  materials: MaterialDescriptor[];
  batches: InstanceBatch[];
  dynamicBatches?: InstanceBatch[];
  flood?: FloodSimulationDescriptor;
  camera: CameraDescriptor;
  lighting: LightingDescriptor;
  stats: SceneStats;
}

export function getMeshTriangleCount(mesh: MeshSource): number {
  if (mesh.kind === 'procedural') {
    return mesh.geometry.indices.length / 3;
  }
  return mesh.triangles;
}

export function getMeshVertexCount(mesh: MeshSource): number {
  if (mesh.kind === 'procedural') {
    return mesh.geometry.positions.length / 3;
  }
  return mesh.vertices;
}

export function computeGeometryGpuBytes(vertices: number, triangles: number): number {
  const indexBytesPerVertex = vertices < 65536 ? 2 : 4;
  // positions (3 * 4B) + normals (3 * 4B) + uvs (2 * 4B) + indices
  return vertices * 32 + triangles * 3 * indexBytesPerVertex;
}

export function getMeshGpuBytes(mesh: MeshSource): number {
  if (mesh.kind === 'procedural') {
    return (
      mesh.geometry.positions.byteLength +
      mesh.geometry.normals.byteLength +
      mesh.geometry.uvs.byteLength +
      mesh.geometry.indices.byteLength
    );
  }
  return computeGeometryGpuBytes(mesh.vertices, mesh.triangles);
}

export function computeTextureGpuBytes(tex: Pick<TextureSource, 'format' | 'width' | 'height'>): number {
  const bytesPerPixel = tex.format === 'ktx2' ? 1 : 4;
  // Full mipmap pyramid (~4/3x base level)
  return Math.round(tex.width * tex.height * bytesPerPixel * (4 / 3));
}
