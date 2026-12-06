import type { BenchmarkConfig, VisualPreset } from './contract';
import {
  buildBox,
  buildCargo,
  buildDroplet,
  buildFloor,
  buildForklift,
  buildLightFixture,
  buildPallet,
  buildRackBay,
  buildWarehouseColumn,
  mergeGeometries,
} from './geometry';
import type { WarehouseLayout } from './layout';
import { composeMatrix } from './math';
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

const SHOWCASE_LIGHTING: LightingDescriptor = {
  sunDirection: [0.55, 0.82, 0.35],
  sunIntensity: 3.1,
  ambientIntensity: 0.55,
};

function createWarehouseMaterials(
  layout: WarehouseLayout,
  textures: readonly TextureSource[],
  includeForklift: boolean,
  visualPreset: VisualPreset,
): MaterialDescriptor[] {
  const hasTex = (id: string): boolean => textures.some((t) => t.id === id);

  const rackTextured = hasTex('rack-albedo') && hasTex('rack-normal');
  const cargoTextured = hasTex('cargo-albedo') && hasTex('cargo-normal');
  const floorTextured = hasTex('floor-albedo') && hasTex('floor-normal');

  const materials: MaterialDescriptor[] = [
    {
      id: 'rack-steel',
      baseColor: rackTextured ? [0.85, 0.9, 1.0] : [0.08, 0.28, 0.62],
      metalness: visualPreset === 'showcase' ? 0.55 : 0.65,
      roughness: visualPreset === 'showcase' ? 0.36 : 0.42,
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
      roughness: visualPreset === 'showcase' ? 0.82 : 0.92,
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
      baseColor: [0.86, 0.56, 0.04],
      metalness: 0.3,
      roughness: 0.4,
    });
  }

  if (visualPreset === 'showcase') {
    materials.push(
      {
        id: 'arch-steel',
        baseColor: [0.22, 0.27, 0.35],
        metalness: 0.6,
        roughness: 0.38,
      },
      {
        id: 'arch-curb',
        baseColor: [0.26, 0.29, 0.34],
        metalness: 0.05,
        roughness: 0.88,
      },
      {
        id: 'safety-stripe',
        baseColor: [0.92, 0.68, 0.06],
        metalness: 0.05,
        roughness: 0.55,
      },
      {
        id: 'led-emissive',
        baseColor: [0.9, 0.95, 1.0],
        emissive: [1.5, 1.65, 1.85],
        metalness: 0.1,
        roughness: 0.25,
      },
    );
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
  config: Pick<BenchmarkConfig, 'geometryStrategy' | 'compression'> & {
    visualPreset?: VisualPreset;
  },
  layout: WarehouseLayout,
  meshSources: readonly MeshSource[],
  textures: readonly TextureSource[] = [],
  dynamic?: DynamicSceneOptions,
): SceneDescription {
  const visualPreset: VisualPreset = config.visualPreset ?? 'baseline';
  const isShowcase = visualPreset === 'showcase';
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
      ...(isShowcase
        ? {
            castShadow: meshId !== 'floor',
            receiveShadow: true,
          }
        : {}),
    });

    totalInstances += count;
    totalTriangles += getMeshTriangleCount(mesh) * count;
    estimatedGpuBytes += getMeshGpuBytes(mesh) + count * 64;
  }

  // Industrial cutaway shell (perimeter columns, low safety curb, lane stripes & high-bay LEDs)
  if (isShowcase) {
    const centerX = (layout.bounds.min[0] + layout.bounds.max[0]) / 2;
    const centerZ = (layout.bounds.min[2] + layout.bounds.max[2]) / 2;
    const halfW = layout.floorWidth / 2 - 0.5;
    const halfD = layout.floorDepth / 2 - 0.5;

    // 1. Perimeter steel H-columns spaced ~10m apart
    const colPositions: [number, number][] = [];
    const nxCols = Math.max(2, Math.round(layout.floorWidth / 10));
    const nzCols = Math.max(2, Math.round(layout.floorDepth / 10));
    for (let i = 0; i <= nxCols; i++) {
      const x = centerX - halfW + (i / nxCols) * (halfW * 2);
      colPositions.push([x, centerZ - halfD], [x, centerZ + halfD]);
    }
    for (let j = 1; j < nzCols; j++) {
      const z = centerZ - halfD + (j / nzCols) * (halfD * 2);
      colPositions.push([centerX - halfW, z], [centerX + halfW, z]);
    }

    const colMatrices = new Float32Array(colPositions.length * 16);
    for (let i = 0; i < colPositions.length; i++) {
      const [x, z] = colPositions[i]!;
      composeMatrix(colMatrices, i * 16, x, 0, z, 0);
    }
    const colMesh: MeshSource = {
      id: 'arch-column',
      kind: 'procedural',
      geometry: buildWarehouseColumn(9.0),
    };
    usedMeshes.push(colMesh);
    batches.push({
      meshId: 'arch-column',
      materialId: 'arch-steel',
      count: colPositions.length,
      matrices: colMatrices,
      bounds: layout.bounds,
      castShadow: true,
      receiveShadow: true,
    });
    totalInstances += colPositions.length;
    totalTriangles += getMeshTriangleCount(colMesh) * colPositions.length;
    estimatedGpuBytes += getMeshGpuBytes(colMesh) + colPositions.length * 64;

    // 2. Low architectural perimeter curb (1.15m tall so 360° orbital camera is never blocked)
    const curbH = 1.15;
    const curbT = 0.36;
    const curbGeom = mergeGeometries([
      buildBox([-halfW - curbT, 0, -halfD - curbT], [halfW + curbT, curbH, -halfD]),
      buildBox([-halfW - curbT, 0, halfD], [halfW + curbT, curbH, halfD + curbT]),
      buildBox([-halfW - curbT, 0, -halfD], [-halfW, curbH, halfD]),
      buildBox([halfW, 0, -halfD], [halfW + curbT, curbH, halfD]),
    ]);
    const curbMatrices = new Float32Array(16);
    composeMatrix(curbMatrices, 0, centerX, 0, centerZ, 0);
    const curbMesh: MeshSource = {
      id: 'arch-curb',
      kind: 'procedural',
      geometry: curbGeom,
    };
    usedMeshes.push(curbMesh);
    batches.push({
      meshId: 'arch-curb',
      materialId: 'arch-curb',
      count: 1,
      matrices: curbMatrices,
      bounds: layout.bounds,
      castShadow: true,
      receiveShadow: true,
    });
    totalInstances += 1;
    totalTriangles += getMeshTriangleCount(curbMesh);
    estimatedGpuBytes += getMeshGpuBytes(curbMesh) + 64;

    // 3. Yellow safety aisle stripes framing the perimeter
    const inset = 1.4;
    const sW = 0.16;
    const sY0 = 0.01;
    const sY1 = 0.025;
    const stripeGeom = mergeGeometries([
      buildBox([-halfW + inset, sY0, -halfD + inset], [halfW - inset, sY1, -halfD + inset + sW]),
      buildBox([-halfW + inset, sY0, halfD - inset - sW], [halfW - inset, sY1, halfD - inset]),
      buildBox([-halfW + inset, sY0, -halfD + inset], [-halfW + inset + sW, sY1, halfD - inset]),
      buildBox([halfW - inset - sW, sY0, -halfD + inset], [halfW - inset, sY1, halfD - inset]),
    ]);
    const stripeMatrices = new Float32Array(16);
    composeMatrix(stripeMatrices, 0, centerX, 0, centerZ, 0);
    const stripeMesh: MeshSource = {
      id: 'safety-stripe',
      kind: 'procedural',
      geometry: stripeGeom,
    };
    usedMeshes.push(stripeMesh);
    batches.push({
      meshId: 'safety-stripe',
      materialId: 'safety-stripe',
      count: 1,
      matrices: stripeMatrices,
      bounds: layout.bounds,
      castShadow: false,
      receiveShadow: true,
    });
    totalInstances += 1;
    totalTriangles += getMeshTriangleCount(stripeMesh);
    estimatedGpuBytes += getMeshGpuBytes(stripeMesh) + 64;

    // 4. Overhead high-bay LED luminaires aligned above aisles
    const lightPositions: [number, number][] = [];
    const lightColsX = Math.max(2, Math.min(8, Math.round(layout.floorWidth / 9)));
    const aisleStep = Math.max(1, Math.ceil(layout.aisleZPositions.length / 6));
    for (let a = 0; a < layout.aisleZPositions.length; a += aisleStep) {
      const z = layout.aisleZPositions[a]!;
      for (let i = 0; i < lightColsX; i++) {
        const x =
          centerX -
          halfW +
          3.5 +
          ((i + 0.5) / lightColsX) * Math.max(4, (halfW - 3.5) * 2);
        lightPositions.push([x, z]);
      }
    }
    if (lightPositions.length > 0) {
      const lightMatrices = new Float32Array(lightPositions.length * 16);
      for (let i = 0; i < lightPositions.length; i++) {
        const [x, z] = lightPositions[i]!;
        composeMatrix(lightMatrices, i * 16, x, 8.6, z, 0);
      }
      const lightMesh: MeshSource = {
        id: 'led-fixture',
        kind: 'procedural',
        geometry: buildLightFixture(),
      };
      usedMeshes.push(lightMesh);
      batches.push({
        meshId: 'led-fixture',
        materialId: 'led-emissive',
        count: lightPositions.length,
        matrices: lightMatrices,
        bounds: layout.bounds,
        castShadow: false,
        receiveShadow: false,
      });
      totalInstances += lightPositions.length;
      totalTriangles += getMeshTriangleCount(lightMesh) * lightPositions.length;
      estimatedGpuBytes += getMeshGpuBytes(lightMesh) + lightPositions.length * 64;
    }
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
      ...(isShowcase ? { castShadow: true, receiveShadow: true } : {}),
    });

    totalInstances += forkliftCount;
    totalTriangles += getMeshTriangleCount(forkliftMesh) * forkliftCount;
    estimatedGpuBytes += getMeshGpuBytes(forkliftMesh) + forkliftCount * 64;
  }

  const flood = dynamic?.flood;
  if (flood) {
    const droplet = isShowcase ? buildDroplet(0.11) : null;
    const particleVerts = droplet ? droplet.positions.length / 3 : 24;
    const particleTris = droplet ? droplet.indices.length / 3 : 12;
    totalInstances += flood.particleCount;
    totalTriangles += flood.particleCount * particleTris;
    estimatedGpuBytes +=
      particleVerts * 32 +
      particleTris * 3 * 2 +
      flood.particleCount * 32 +
      flood.voxelGrid.data.byteLength +
      flood.maxObstacles * 16;
  }

  return {
    visualPreset,
    meshes: usedMeshes,
    textures: [...textures],
    materials: createWarehouseMaterials(
      layout,
      textures,
      dynamicBatches.length > 0,
      visualPreset,
    ),
    batches,
    ...(dynamicBatches.length > 0 ? { dynamicBatches } : {}),
    ...(flood ? { flood } : {}),
    camera: layout.camera,
    lighting: isShowcase ? SHOWCASE_LIGHTING : DEFAULT_LIGHTING,
    stats: {
      instances: totalInstances,
      triangles: totalTriangles,
      estimatedGpuBytes,
    },
  };
}
