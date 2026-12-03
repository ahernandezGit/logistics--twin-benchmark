import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO, type Node as GltfNode } from '@gltf-transform/core';
import {
  EXTMeshoptCompression,
  KHRMeshQuantization,
} from '@gltf-transform/extensions';
import { meshopt, quantize } from '@gltf-transform/functions';
import { encodeToKTX2 } from 'ktx2-encoder';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import {
  PALLET_DIMENSIONS,
  RACK_VARIANTS,
  buildPallet,
  buildRackBay,
  mergeGeometries,
  type DatasetAssetEntry,
  type DatasetManifest,
  type DatasetTextureEntry,
  type GeometryData,
} from '@ltb/core';

interface BakeMeshItem {
  id: string;
  source: string;
  params: Record<string, number | string>;
  geometry: GeometryData;
}

interface BakeTextureItem {
  id: string;
  source: string;
  colorSpace: 'srgb' | 'linear';
  cacheFile: string;
}

const KTX2_MAGIC = [
  0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a,
] as const;
const TARGET_TEX_SIZE = 512;

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../..');
const cacheDir = resolve(__dirname, '../cache/cc0');
const publicAssetsDir = resolve(repoRoot, 'apps/web/public/assets/dataset-v1');
const rawOutputDir = resolve(publicAssetsDir, 'raw');
const compressedOutputDir = resolve(publicAssetsDir, 'compressed');
const rawTexOutputDir = resolve(publicAssetsDir, 'textures/raw');
const compressedTexOutputDir = resolve(publicAssetsDir, 'textures/compressed');
const pipelineManifestPath = resolve(repoRoot, 'data-pipeline/manifests/dataset-v1.json');
const publicManifestPath = resolve(publicAssetsDir, 'manifest.json');

function createGeometryDocument(id: string, geometry: GeometryData): Document {
  const doc = new Document();
  const buffer = doc.createBuffer('geometry');

  const positionAccessor = doc
    .createAccessor(`${id}_pos`)
    .setType('VEC3')
    .setArray(geometry.positions)
    .setBuffer(buffer);

  const normalAccessor = doc
    .createAccessor(`${id}_norm`)
    .setType('VEC3')
    .setArray(geometry.normals)
    .setBuffer(buffer);

  const uvAccessor = doc
    .createAccessor(`${id}_uv`)
    .setType('VEC2')
    .setArray(geometry.uvs)
    .setBuffer(buffer);

  const indexAccessor = doc
    .createAccessor(`${id}_idx`)
    .setType('SCALAR')
    .setArray(geometry.indices)
    .setBuffer(buffer);

  const primitive = doc
    .createPrimitive()
    .setAttribute('POSITION', positionAccessor)
    .setAttribute('NORMAL', normalAccessor)
    .setAttribute('TEXCOORD_0', uvAccessor)
    .setIndices(indexAccessor);

  const mesh = doc.createMesh(id).addPrimitive(primitive);
  const node = doc.createNode(id).setMesh(mesh);
  doc.createScene('dataset-v1').addChild(node);

  return doc;
}

async function encodeRawGlb(
  io: NodeIO,
  id: string,
  geometry: GeometryData,
): Promise<Uint8Array> {
  const doc = createGeometryDocument(id, geometry);
  return io.writeBinary(doc);
}

async function encodeMeshoptGlb(
  io: NodeIO,
  id: string,
  geometry: GeometryData,
): Promise<Uint8Array> {
  const doc = createGeometryDocument(id, geometry);
  await doc.transform(
    quantize(),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  return io.writeBinary(doc);
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function hasValidKtx2Magic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < KTX2_MAGIC.length) return false;
  for (let i = 0; i < KTX2_MAGIC.length; i++) {
    if (bytes[i] !== KTX2_MAGIC[i]) return false;
  }
  return true;
}

function collectNodeWorldPositions(node: GltfNode): GeometryData[] {
  const parts: GeometryData[] = [];
  const mesh = node.getMesh();
  if (mesh) {
    const worldMat = node.getWorldMatrix();
    const [tx, ty, tz] = [worldMat[12]!, worldMat[13]!, worldMat[14]!];
    // Poly Haven wooden_crate_02 nodes only carry translations; support full affine fallback via 3x3
    for (const prim of mesh.listPrimitives()) {
      const posAcc = prim.getAttribute('POSITION');
      const normAcc = prim.getAttribute('NORMAL');
      const uvAcc = prim.getAttribute('TEXCOORD_0');
      const idxAcc = prim.getIndices();
      if (!posAcc || !normAcc || !uvAcc || !idxAcc) continue;

      const count = posAcc.getCount();
      const positions = new Float32Array(count * 3);
      const normals = new Float32Array(count * 3);
      const uvs = new Float32Array(count * 2);

      const pVec: [number, number, number] = [0, 0, 0];
      const nVec: [number, number, number] = [0, 0, 0];
      const uvVec: [number, number] = [0, 0];

      for (let i = 0; i < count; i++) {
        posAcc.getElement(i, pVec);
        normAcc.getElement(i, nVec);
        uvAcc.getElement(i, uvVec);

        const x = worldMat[0]! * pVec[0] + worldMat[4]! * pVec[1] + worldMat[8]! * pVec[2] + tx;
        const y = worldMat[1]! * pVec[0] + worldMat[5]! * pVec[1] + worldMat[9]! * pVec[2] + ty;
        const z = worldMat[2]! * pVec[0] + worldMat[6]! * pVec[1] + worldMat[10]! * pVec[2] + tz;
        positions[i * 3 + 0] = x;
        positions[i * 3 + 1] = y;
        positions[i * 3 + 2] = z;

        const nx = worldMat[0]! * nVec[0] + worldMat[4]! * nVec[1] + worldMat[8]! * nVec[2];
        const ny = worldMat[1]! * nVec[0] + worldMat[5]! * nVec[1] + worldMat[9]! * nVec[2];
        const nz = worldMat[2]! * nVec[0] + worldMat[6]! * nVec[1] + worldMat[10]! * nVec[2];
        const len = Math.hypot(nx, ny, nz) || 1;
        normals[i * 3 + 0] = nx / len;
        normals[i * 3 + 1] = ny / len;
        normals[i * 3 + 2] = nz / len;

        uvs[i * 2 + 0] = uvVec[0];
        uvs[i * 2 + 1] = uvVec[1];
      }

      const idxCount = idxAcc.getCount();
      const rawIndices = idxAcc.getArray();
      const indices =
        count < 65536 ? new Uint16Array(idxCount) : new Uint32Array(idxCount);
      for (let i = 0; i < idxCount; i++) {
        indices[i] = rawIndices ? Number(rawIndices[i]) : idxAcc.getScalar(i);
      }

      parts.push({ positions, normals, uvs, indices });
    }
  }

  for (const child of node.listChildren()) {
    parts.push(...collectNodeWorldPositions(child));
  }
  return parts;
}

async function loadPolyHavenCrateGeometry(): Promise<GeometryData> {
  const gltfPath = resolve(cacheDir, 'wooden_crate_02/wooden_crate_02_1k.gltf');
  const io = new NodeIO();
  const doc = await io.read(gltfPath);
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  if (!scene) {
    throw new Error(`No scene found in ${gltfPath}`);
  }

  const parts: GeometryData[] = [];
  for (const node of scene.listChildren()) {
    parts.push(...collectNodeWorldPositions(node));
  }
  if (parts.length === 0) {
    throw new Error(`No mesh primitives extracted from ${gltfPath}`);
  }

  const merged = mergeGeometries(parts);

  // Rotate +90 deg around Y so the 1.16m length aligns with pallet X (1.2m),
  // scale uniformly by 0.92, center X/Z at 0, and place bottom flush at y = 0.
  const scale = 0.92;
  const vertCount = merged.positions.length / 3;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < vertCount; i++) {
    const ox = merged.positions[i * 3 + 0]!;
    const oy = merged.positions[i * 3 + 1]!;
    const oz = merged.positions[i * 3 + 2]!;
    const rx = oz * scale;
    const ry = oy * scale;
    const rz = -ox * scale;
    merged.positions[i * 3 + 0] = rx;
    merged.positions[i * 3 + 1] = ry;
    merged.positions[i * 3 + 2] = rz;
    if (rx < minX) minX = rx;
    if (rx > maxX) maxX = rx;
    if (ry < minY) minY = ry;
    if (rz < minZ) minZ = rz;
    if (rz > maxZ) maxZ = rz;

    const nx = merged.normals[i * 3 + 0]!;
    const ny = merged.normals[i * 3 + 1]!;
    const nz = merged.normals[i * 3 + 2]!;
    merged.normals[i * 3 + 0] = nz;
    merged.normals[i * 3 + 1] = ny;
    merged.normals[i * 3 + 2] = -nx;
  }

  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  for (let i = 0; i < vertCount; i++) {
    merged.positions[i * 3 + 0]! -= cx;
    merged.positions[i * 3 + 1]! -= minY;
    merged.positions[i * 3 + 2]! -= cz;
  }

  return merged;
}

async function sharpImageDecoder(
  buffer: Uint8Array,
): Promise<{ width: number; height: number; data: Uint8Array }> {
  const { data, info } = await sharp(buffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    width: info.width,
    height: info.height,
    data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
  };
}

async function main(): Promise<void> {
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);

  await mkdir(rawOutputDir, { recursive: true });
  await mkdir(compressedOutputDir, { recursive: true });
  await mkdir(rawTexOutputDir, { recursive: true });
  await mkdir(compressedTexOutputDir, { recursive: true });
  await mkdir(dirname(pipelineManifestPath), { recursive: true });

  const cargoGeometry = await loadPolyHavenCrateGeometry();

  const meshItems: BakeMeshItem[] = [
    ...RACK_VARIANTS.map((variant) => ({
      id: variant.id,
      source: 'generated:@ltb/core',
      params: {
        levels: variant.levels,
        levelHeight: variant.levelHeight,
        bayWidth: variant.bayWidth,
        depth: variant.depth,
      },
      geometry: buildRackBay(variant),
    })),
    {
      id: 'pallet',
      source: 'generated:@ltb/core',
      params: { ...PALLET_DIMENSIONS },
      geometry: buildPallet(),
    },
    {
      id: 'cargo',
      source: 'polyhaven:wooden_crate_02',
      params: { variant: '1k-normalized', scale: 0.92 },
      geometry: cargoGeometry,
    },
  ];

  const rawIo = new NodeIO();
  const compressedIo = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
    .registerDependencies({
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptDecoder,
    });

  const assets: DatasetAssetEntry[] = [];

  for (const item of meshItems) {
    const [rawGlb, compressedGlb] = await Promise.all([
      encodeRawGlb(rawIo, item.id, item.geometry),
      encodeMeshoptGlb(compressedIo, item.id, item.geometry),
    ]);

    const rawPath = resolve(rawOutputDir, `${item.id}.glb`);
    const compressedPath = resolve(compressedOutputDir, `${item.id}.glb`);
    await Promise.all([
      writeFile(rawPath, rawGlb),
      writeFile(compressedPath, compressedGlb),
    ]);

    const rawSha = sha256Hex(rawGlb);
    const compressedSha = sha256Hex(compressedGlb);
    const reductionPct = (
      ((rawGlb.byteLength - compressedGlb.byteLength) / rawGlb.byteLength) *
      100
    ).toFixed(1);

    assets.push({
      id: item.id,
      source: item.source,
      license: 'CC0-1.0',
      params: item.params,
      vertices: item.geometry.positions.length / 3,
      triangles: item.geometry.indices.length / 3,
      files: {
        raw: {
          path: `/assets/dataset-v1/raw/${item.id}.glb`,
          bytes: rawGlb.byteLength,
          sha256: rawSha,
        },
        compressed: {
          path: `/assets/dataset-v1/compressed/${item.id}.glb`,
          bytes: compressedGlb.byteLength,
          sha256: compressedSha,
        },
      },
    });

    console.log(
      `Baked ${item.id}.glb (${item.source}) | raw: ${rawGlb.byteLength} B -> compressed: ${compressedGlb.byteLength} B (-${reductionPct}%) | ${item.geometry.indices.length / 3} tris`,
    );
  }

  const textureItems: BakeTextureItem[] = [
    {
      id: 'cargo-albedo',
      source: 'polyhaven:wooden_crate_02/Diffuse',
      colorSpace: 'srgb',
      cacheFile: 'textures/cargo-albedo.png',
    },
    {
      id: 'cargo-normal',
      source: 'polyhaven:wooden_crate_02/nor_gl',
      colorSpace: 'linear',
      cacheFile: 'textures/cargo-normal.png',
    },
    {
      id: 'floor-albedo',
      source: 'polyhaven:concrete_floor_02/Diffuse',
      colorSpace: 'srgb',
      cacheFile: 'textures/floor-albedo.png',
    },
    {
      id: 'floor-normal',
      source: 'polyhaven:concrete_floor_02/nor_gl',
      colorSpace: 'linear',
      cacheFile: 'textures/floor-normal.png',
    },
    {
      id: 'rack-albedo',
      source: 'polyhaven:blue_metal_plate/Diffuse',
      colorSpace: 'srgb',
      cacheFile: 'textures/rack-albedo.png',
    },
    {
      id: 'rack-normal',
      source: 'polyhaven:blue_metal_plate/nor_gl',
      colorSpace: 'linear',
      cacheFile: 'textures/rack-normal.png',
    },
  ];

  const textures: DatasetTextureEntry[] = [];

  for (const tex of textureItems) {
    const srcPath = resolve(cacheDir, tex.cacheFile);
    const srcBuf = await readFile(srcPath);

    const pngBuf = await sharp(srcBuf)
      .resize(TARGET_TEX_SIZE, TARGET_TEX_SIZE, { fit: 'fill' })
      .ensureAlpha()
      .png({ compressionLevel: 9 })
      .toBuffer();

    const ktx2Bytes = await encodeToKTX2(new Uint8Array(pngBuf), {
      isKTX2File: true,
      isUASTC: true,
      needSupercompression: true,
      generateMipmap: true,
      isPerceptual: tex.colorSpace === 'srgb',
      isSetKTX2SRGBTransferFunc: tex.colorSpace === 'srgb',
      isNormalMap: tex.colorSpace === 'linear',
      imageDecoder: sharpImageDecoder,
    });

    if (!hasValidKtx2Magic(ktx2Bytes)) {
      throw new Error(`Invalid KTX2 magic header generated for ${tex.id}`);
    }

    const rawTexPath = resolve(rawTexOutputDir, `${tex.id}.png`);
    const compressedTexPath = resolve(compressedTexOutputDir, `${tex.id}.ktx2`);
    await Promise.all([
      writeFile(rawTexPath, pngBuf),
      writeFile(compressedTexPath, ktx2Bytes),
    ]);

    const rawSha = sha256Hex(pngBuf);
    const compressedSha = sha256Hex(ktx2Bytes);
    const reductionPct = (
      ((pngBuf.byteLength - ktx2Bytes.byteLength) / pngBuf.byteLength) *
      100
    ).toFixed(1);

    textures.push({
      id: tex.id,
      source: tex.source,
      license: 'CC0-1.0',
      colorSpace: tex.colorSpace,
      width: TARGET_TEX_SIZE,
      height: TARGET_TEX_SIZE,
      files: {
        raw: {
          path: `/assets/dataset-v1/textures/raw/${tex.id}.png`,
          bytes: pngBuf.byteLength,
          sha256: rawSha,
        },
        compressed: {
          path: `/assets/dataset-v1/textures/compressed/${tex.id}.ktx2`,
          bytes: ktx2Bytes.byteLength,
          sha256: compressedSha,
        },
      },
    });

    console.log(
      `Baked ${tex.id} (${TARGET_TEX_SIZE}x${TARGET_TEX_SIZE} ${tex.colorSpace}) | png: ${pngBuf.byteLength} B -> ktx2: ${ktx2Bytes.byteLength} B (${reductionPct}%)`,
    );
  }

  const manifest: DatasetManifest = {
    version: 'dataset-v1',
    schemaVersion: 1,
    assets,
    textures,
  };

  const json = `${JSON.stringify(manifest, null, 2)}\n`;
  await writeFile(pipelineManifestPath, json, 'utf8');
  await writeFile(publicManifestPath, json, 'utf8');
  console.log(`Wrote manifest to ${pipelineManifestPath} and ${publicManifestPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
