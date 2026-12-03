import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import {
  EXTMeshoptCompression,
  KHRMeshQuantization,
} from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { describe, expect, it } from 'vitest';
import {
  RACK_VARIANTS,
  buildPallet,
  buildRackBay,
  type DatasetManifest,
  type GeometryData,
} from '@ltb/core';

const KTX2_MAGIC = [
  0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a,
] as const;

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../..');
const publicRoot = resolve(repoRoot, 'apps/web/public');
const manifestPath = resolve(repoRoot, 'data-pipeline/manifests/dataset-v1.json');

describe('data-pipeline dataset-v1', () => {
  it('baked raw and Meshopt-compressed GLBs match expected geometry and CC0 cargo constraints', async () => {
    await MeshoptDecoder.ready;

    const manifestJson = await readFile(manifestPath, 'utf8');
    const manifest = JSON.parse(manifestJson) as DatasetManifest;

    const expectedProcedural = new Map<string, GeometryData>();
    for (const variant of RACK_VARIANTS) {
      expectedProcedural.set(variant.id, buildRackBay(variant));
    }
    expectedProcedural.set('pallet', buildPallet());

    const io = new NodeIO()
      .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
      .registerDependencies({
        'meshopt.decoder': MeshoptDecoder,
      });

    expect(manifest.assets.length).toBe(6);

    for (const asset of manifest.assets) {
      expect(asset.license).toBe('CC0-1.0');
      expect(asset.files.compressed.bytes).toBeLessThan(asset.files.raw.bytes);

      let rawCounts: { verts: number; tris: number } | null = null;
      for (const variant of ['raw', 'compressed'] as const) {
        const glbPath = resolve(publicRoot, asset.files[variant].path.replace(/^\/+/, ''));
        const bytes = await readFile(glbPath);
        const doc = await io.readBinary(new Uint8Array(bytes));

        const meshes = doc.getRoot().listMeshes();
        expect(meshes.length).toBe(1);
        const primitives = meshes[0]!.listPrimitives();
        expect(primitives.length).toBe(1);

        const prim = primitives[0]!;
        expect(prim.getMaterial()).toBeNull();

        const posAccessor = prim.getAttribute('POSITION')!;
        const normAccessor = prim.getAttribute('NORMAL')!;
        const uvAccessor = prim.getAttribute('TEXCOORD_0')!;
        const idxAccessor = prim.getIndices()!;

        const vertexCount = posAccessor.getCount();
        const triangleCount = idxAccessor.getCount() / 3;

        expect(normAccessor.getCount()).toBe(vertexCount);
        expect(uvAccessor.getCount()).toBe(vertexCount);
        expect(asset.vertices).toBe(vertexCount);
        expect(asset.triangles).toBe(triangleCount);

        const expected = expectedProcedural.get(asset.id);
        if (expected) {
          expect(vertexCount).toBe(expected.positions.length / 3);
          expect(triangleCount).toBe(expected.indices.length / 3);
        } else {
          // CC0 Poly Haven wooden_crate_02
          expect(asset.source).toBe('polyhaven:wooden_crate_02');
          expect(triangleCount).toBeGreaterThan(1000);
          expect(triangleCount).toBeLessThan(10000);
        }

        if (!rawCounts) {
          rawCounts = { verts: vertexCount, tris: triangleCount };
        } else {
          expect(vertexCount).toBe(rawCounts.verts);
          expect(triangleCount).toBe(rawCounts.tris);
        }
      }
    }
  });

  it('baked raw PNG and compressed KTX2 textures exist with valid KTX2 headers', async () => {
    const manifestJson = await readFile(manifestPath, 'utf8');
    const manifest = JSON.parse(manifestJson) as DatasetManifest;

    expect(manifest.textures.length).toBe(6);

    for (const tex of manifest.textures) {
      expect(tex.license).toBe('CC0-1.0');
      expect(tex.width).toBe(512);
      expect(tex.height).toBe(512);

      const pngPath = resolve(publicRoot, tex.files.raw.path.replace(/^\/+/, ''));
      const pngBytes = await readFile(pngPath);
      expect(pngBytes.byteLength).toBe(tex.files.raw.bytes);
      // PNG magic bytes: 89 50 4E 47
      expect(Array.from(pngBytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

      const ktxPath = resolve(publicRoot, tex.files.compressed.path.replace(/^\/+/, ''));
      const ktxBytes = await readFile(ktxPath);
      expect(ktxBytes.byteLength).toBe(tex.files.compressed.bytes);
      expect(Array.from(ktxBytes.subarray(0, KTX2_MAGIC.length))).toEqual([...KTX2_MAGIC]);
    }
  });
});
