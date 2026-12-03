import { createHash } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

interface PolyHavenFileInfo {
  url: string;
  md5?: string;
  size?: number;
  include?: Record<string, { url: string; md5?: string; size?: number }>;
}

interface PolyHavenFilesResponse {
  gltf?: Record<string, { gltf?: PolyHavenFileInfo }>;
  Diffuse?: Record<string, Record<string, PolyHavenFileInfo>>;
  nor_gl?: Record<string, Record<string, PolyHavenFileInfo>>;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const cacheDir = resolve(__dirname, '../cache/cc0');

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function downloadFile(url: string, destPath: string): Promise<void> {
  if (await exists(destPath)) {
    return;
  }
  await mkdir(dirname(destPath), { recursive: true });
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to download ${url}: HTTP ${res.status}`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  await writeFile(destPath, bytes);
  const sha = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  console.log(`Downloaded ${destPath} (${bytes.byteLength} bytes, sha256:${sha}...)`);
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

async function main(): Promise<void> {
  console.log('Fetching CC0-1.0 Poly Haven assets into cache...');

  const [crateApi, floorApi, rackApi] = await Promise.all([
    fetchJson<PolyHavenFilesResponse>('https://api.polyhaven.com/files/wooden_crate_02'),
    fetchJson<PolyHavenFilesResponse>('https://api.polyhaven.com/files/concrete_floor_02'),
    fetchJson<PolyHavenFilesResponse>('https://api.polyhaven.com/files/blue_metal_plate'),
  ]);

  // 1. Model: wooden_crate_02 (1k glTF + .bin + included files)
  const crateGltf = crateApi.gltf?.['1k']?.gltf;
  if (!crateGltf) {
    throw new Error('Missing wooden_crate_02 1k glTF metadata from Poly Haven API');
  }
  const crateDir = resolve(cacheDir, 'wooden_crate_02');
  await downloadFile(crateGltf.url, resolve(crateDir, 'wooden_crate_02_1k.gltf'));
  for (const [relPath, inc] of Object.entries(crateGltf.include ?? {})) {
    await downloadFile(inc.url, resolve(crateDir, relPath));
  }

  // 2. Lossless 1k PNG maps for crisp KTX2 / 512px baking
  const downloads: [string, string][] = [
    [
      crateApi.Diffuse?.['1k']?.png?.url ?? '',
      resolve(cacheDir, 'textures/cargo-albedo.png'),
    ],
    [
      crateApi.nor_gl?.['1k']?.png?.url ?? '',
      resolve(cacheDir, 'textures/cargo-normal.png'),
    ],
    [
      floorApi.Diffuse?.['1k']?.png?.url ?? '',
      resolve(cacheDir, 'textures/floor-albedo.png'),
    ],
    [
      floorApi.nor_gl?.['1k']?.png?.url ?? '',
      resolve(cacheDir, 'textures/floor-normal.png'),
    ],
    [
      rackApi.Diffuse?.['1k']?.png?.url ?? '',
      resolve(cacheDir, 'textures/rack-albedo.png'),
    ],
    [
      rackApi.nor_gl?.['1k']?.png?.url ?? '',
      resolve(cacheDir, 'textures/rack-normal.png'),
    ],
  ];

  for (const [url, dest] of downloads) {
    if (!url) {
      throw new Error(`Missing Poly Haven PNG URL for ${dest}`);
    }
    await downloadFile(url, dest);
  }

  console.log('CC0 Poly Haven cache ready.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
