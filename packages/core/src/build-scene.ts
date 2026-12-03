import type { BenchmarkConfig } from './contract';
import {
  buildCargo,
  buildFloor,
  buildForklift,
  buildPallet,
  buildRackBay,
} from './geometry';
import type { WarehouseLayout } from './layout';
import {
  computeTextureGpuBytes,
  getMeshGpuBytes,
  getMeshTriangleCount,
  type FloodSimulationDescriptor,
  type InstanceBatch,
  type LightingDescriptor,
  type MaterialDescriptor,
  type MeshSource,
  type SceneDescription,
  type TextureSource,
} from './scene-description';
import { RACK_VARIANTS, STATIC_MESH_IDS, type WarehouseMeshId } from './variants';

const MESH_TO_MATERIAL: Record<WarehouseMeshId, string> = {
  'rack-a': 'rack-steel',
  'rack-b': 'rack-steel',
  'rack-c': 'rack-steel',
  'rack-d': 'rack-steel',
  pallet: 'pallet-wood',
  cargo: 'cargo-cardboard',
  floor: 'floor-concrete',
};

const DEFAULT_LIGHTING: LightingDescriptor = {
  sunDirection: [0.55, 0.78, 0.3],
  sunIntensity: 2.6,
  ambientIntensity: 0.7,
};

function createWarehouseMaterials(
  layout: WarehouseLayout,
  textures: readonly TextureSource[],
  includeForklift: boolean,
): MaterialDescriptor[] {
  const hasTex = (id: string): boolean => textures.some((t) => t.id === id);

  const rackTextured = hasTex('rack-albedo') && hasTex('rack-normal');
  const cargoTextured = hasTex('cargo-albedo') && hasTex('cargo-normal');
  const floorTextured = hasTex('floor-albedo') && hasTex('floor-normal');

  const materials: MaterialDescriptor[] = [
    {
      id: 'rack-steel',
      baseColor: rackTextured ? [0.85, 0.9, 1.0] : [0.06, 0.21, 0.52],
      metalness: 0.65,
      roughness: 0.42,
      ...(rackTextured ? { albedoTextureId: 'rack-albedo', normalTextureId: 'rack-normal' } : {}),
    },
    {
      id: 'pallet-wood',
      baseColor: [0.42, 0.28, 0.14],
      metalness: 0.0,
      roughness: 0.85,
    },
    {
      id: 'cargo-cardboard',
      baseColor: cargoTextured ? [1.0, 1.0, 1.0] : [0.52, 0.38, 0.22],
      metalness: 0.0,
      roughness: 0.8,
      ...(cargoTextured ? { albedoTextureId: 'cargo-albedo', normalTextureId: 'cargo-normal' } : {}),
    },
    {
      id: 'floor-concrete',
      baseColor: floorTextured ? [0.85, 0.85, 0.85] : [0.16, 0.17, 0.19],
      metalness: 0.05,
      roughness: 0.92,
      ...(floorTextured
        ? {
            albedoTextureId: 'floor-albedo',
            normalTextureId: 'floor-normal',
            uvScale: [
              Math.max(1, Math.round(layout.floorWidth / 4)),
              Math.max(1, Math.round(layout.floorDepth / 4)),
            ],
          }
        : {}),
    },
  ];

  if (includeForklift) {
    materials.push({
      id: 'forklift-yellow',
      baseColor: [0.82, 0.52, 0.03],
      metalness: 0.3,
      roughness: 0.45,
    });
  }

  return materials;
}

export function buildProceduralMeshSources(layout: WarehouseLayout): MeshSource[] {
  const sources: MeshSource[] = [];

  for (const variant of RACK_VARIANTS) {
    sources.push({
      id: variant.id,
      kind: 'procedural',
      geometry: buildRackBay(variant),
    });
  }

  sources.push({
    id: 'pallet',
    kind: 'procedural',
    geometry: buildPallet(),
  });

  sources.push({
    id: 'cargo',
    kind: 'procedural',
    geometry: buildCargo(),
  });

  sources.push({
    id: 'floor',
    kind: 'procedural',
    geometry: buildFloor(layout.floorWidth, layout.floorDepth),
  });

  return sources;
}

export interface DynamicSceneOptions {
  forkliftCount?: number;
  forkliftMatrices?: Float32Array<ArrayBuffer>;
  flood?: FloodSimulationDescriptor;
}

export function buildSceneDescription(
  _config: Pick<BenchmarkConfig, 'geometryStrategy' | 'compression'>,
  layout: WarehouseLayout,
  meshSources: readonly MeshSource[],
  textures: readonly TextureSource[] = [],
  dynamic?: DynamicSceneOptions,
): SceneDescription {
  const meshMap = new Map<string, MeshSource>();
  for (const mesh of meshSources) {
    meshMap.set(mesh.id, mesh);
  }

  const orderedMeshIds: readonly WarehouseMeshId[] = [...STATIC_MESH_IDS, 'floor'];
  const batches: InstanceBatch[] = [];
  const usedMeshes: MeshSource[] = [];

  let totalInstances = 0;
  let totalTriangles = 0;
  let estimatedGpuBytes = 0;

  for (const meshId of orderedMeshIds) {
    const count = layout.countsByMesh[meshId];
    if (count === 0) continue;

    const mesh = meshMap.get(meshId);
    if (!mesh) {
      throw new Error(`Missing mesh source for "${meshId}"`);
    }

    usedMeshes.push(mesh);
    const matrices = layout.matricesByMesh[meshId];
    const materialId = MESH_TO_MATERIAL[meshId];

    batches.push({
      meshId,
      materialId,
      count,
      matrices,
      bounds: layout.bounds,
    });

    totalInstances += count;
    totalTriangles += getMeshTriangleCount(mesh) * count;
    estimatedGpuBytes += getMeshGpuBytes(mesh) + count * 64;
  }

  for (const tex of textures) {
    estimatedGpuBytes += computeTextureGpuBytes(tex);
  }

  const forkliftCount = dynamic?.forkliftCount ?? 0;
  const dynamicBatches: InstanceBatch[] = [];
  if (forkliftCount > 0 && dynamic?.forkliftMatrices) {
    const forkliftMesh: MeshSource = {
      id: 'forklift',
      kind: 'procedural',
      geometry: buildForklift(),
    };
    usedMeshes.push(forkliftMesh);
    dynamicBatches.push({
      meshId: 'forklift',
      materialId: 'forklift-yellow',
      count: forkliftCount,
      matrices: dynamic.forkliftMatrices,
      bounds: layout.bounds,
    });

    totalInstances += forkliftCount;
    totalTriangles += getMeshTriangleCount(forkliftMesh) * forkliftCount;
    estimatedGpuBytes += getMeshGpuBytes(forkliftMesh) + forkliftCount * 64;
  }

  const flood = dynamic?.flood;
  if (flood) {
    // 12 triangles per particle box + pos/vel storage buffers + voxel grid + obstacle buffer
    const particleBoxVerts = 24;
    const particleBoxTris = 12;
    totalInstances += flood.particleCount;
    totalTriangles += flood.particleCount * particleBoxTris;
    estimatedGpuBytes +=
      particleBoxVerts * 32 +
      particleBoxTris * 3 * 2 +
      flood.particleCount * 32 +
      flood.voxelGrid.data.byteLength +
      flood.maxObstacles * 16;
  }

  return {
    meshes: usedMeshes,
    textures: [...textures],
    materials: createWarehouseMaterials(layout, textures, dynamicBatches.length > 0),
    batches,
    ...(dynamicBatches.length > 0 ? { dynamicBatches } : {}),
    ...(flood ? { flood } : {}),
    camera: layout.camera,
    lighting: DEFAULT_LIGHTING,
    stats: {
      instances: totalInstances,
      triangles: totalTriangles,
      estimatedGpuBytes,
    },
  };
}
