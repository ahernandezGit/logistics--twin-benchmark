import { describe, expect, it } from 'vitest';
import {
  buildProceduralMeshSources,
  buildSceneDescription,
} from '../src/build-scene';
import { generateWarehouseLayout } from '../src/layout';
import {
  computeGeometryGpuBytes,
  computeTextureGpuBytes,
  getMeshGpuBytes,
  getMeshTriangleCount,
  getMeshVertexCount,
  type MeshSource,
  type TextureSource,
} from '../src/scene-description';

describe('buildSceneDescription', () => {
  it('computes exact triangle ground truth, matrix lengths, and estimatedGpuBytes', () => {
    const layout = generateWarehouseLayout({ rackCount: 25, seed: 42 });
    const procSources = buildProceduralMeshSources(layout);
    const scene = buildSceneDescription(
      { geometryStrategy: 'parametric', compression: 'raw' },
      layout,
      procSources,
    );

    let expectedInstances = 0;
    let expectedTriangles = 0;
    let expectedGpuBytes = 0;

    for (const batch of scene.batches) {
      expect(batch.matrices.length).toBe(batch.count * 16);
      const mesh = scene.meshes.find((m) => m.id === batch.meshId)!;
      expectedInstances += batch.count;
      expectedTriangles += getMeshTriangleCount(mesh) * batch.count;
      expectedGpuBytes += getMeshGpuBytes(mesh) + batch.count * 64;
    }

    expect(scene.stats.instances).toBe(expectedInstances);
    expect(scene.stats.triangles).toBe(expectedTriangles);
    expect(scene.stats.estimatedGpuBytes).toBe(expectedGpuBytes);
  });

  it('produces identical batches and stats across parametric and static-mesh strategies', () => {
    const layout = generateWarehouseLayout({ rackCount: 40, seed: 123 });
    const procSources = buildProceduralMeshSources(layout);

    const glbLikeSources: MeshSource[] = procSources.map((src) => {
      if (src.id === 'floor' || src.kind !== 'procedural') return src;
      return {
        id: src.id,
        kind: 'glb',
        url: `/assets/dataset-v1/raw/${src.id}.glb`,
        bytes: new ArrayBuffer(16),
        vertices: getMeshVertexCount(src),
        triangles: getMeshTriangleCount(src),
      };
    });

    const procScene = buildSceneDescription(
      { geometryStrategy: 'parametric', compression: 'raw' },
      layout,
      procSources,
    );
    const staticScene = buildSceneDescription(
      { geometryStrategy: 'static-mesh', compression: 'raw' },
      layout,
      glbLikeSources,
    );

    expect(staticScene.stats).toEqual(procScene.stats);
    expect(staticScene.batches.length).toBe(procScene.batches.length);
    for (let i = 0; i < procScene.batches.length; i++) {
      expect(staticScene.batches[i]!.meshId).toBe(procScene.batches[i]!.meshId);
      expect(staticScene.batches[i]!.count).toBe(procScene.batches[i]!.count);
      expect(staticScene.batches[i]!.matrices).toBe(procScene.batches[i]!.matrices);
    }

    // Verify computeGeometryGpuBytes matches actual procedural byte sizes
    for (const src of procSources) {
      expect(computeGeometryGpuBytes(getMeshVertexCount(src), getMeshTriangleCount(src))).toBe(
        getMeshGpuBytes(src),
      );
    }

    // Verify texture GPU bytes reflect 4x compression ratio (PNG RGBA8 vs KTX2 UASTC/BC7)
    const pngTex: TextureSource = {
      id: 'floor-albedo',
      format: 'png',
      colorSpace: 'srgb',
      url: '/assets/dataset-v1/textures/raw/floor-albedo.png',
      bytes: new ArrayBuffer(8),
      width: 512,
      height: 512,
    };
    const ktxTex: TextureSource = { ...pngTex, format: 'ktx2' };
    expect(computeTextureGpuBytes(pngTex)).toBe(Math.round(512 * 512 * 4 * (4 / 3)));
    expect(computeTextureGpuBytes(ktxTex)).toBe(Math.round(512 * 512 * 1 * (4 / 3)));
  });

  it('adds cutaway warehouse architecture, shadow flags, and emissive fixtures in showcase preset', () => {
    const layout = generateWarehouseLayout({ rackCount: 30, seed: 42 });
    const procSources = buildProceduralMeshSources(layout);
    const baseline = buildSceneDescription(
      { geometryStrategy: 'parametric', compression: 'raw', visualPreset: 'baseline' },
      layout,
      procSources,
    );
    const showcase = buildSceneDescription(
      { geometryStrategy: 'parametric', compression: 'raw', visualPreset: 'showcase' },
      layout,
      procSources,
    );

    expect(baseline.visualPreset).toBe('baseline');
    expect(showcase.visualPreset).toBe('showcase');
    expect(showcase.batches.length).toBeGreaterThan(baseline.batches.length);
    expect(showcase.batches.some((b) => b.meshId === 'arch-column')).toBe(true);
    expect(showcase.batches.some((b) => b.meshId === 'led-fixture')).toBe(true);
    expect(showcase.batches.find((b) => b.meshId === 'floor')?.receiveShadow).toBe(true);
    expect(showcase.batches.find((b) => b.meshId === 'floor')?.castShadow).toBe(false);
    expect(showcase.materials.some((m) => m.id === 'led-emissive' && Boolean(m.emissive))).toBe(true);
  });
});
