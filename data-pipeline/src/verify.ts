import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatasetFileEntry, DatasetManifest } from '@ltb/core';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../..');
const publicRoot = resolve(repoRoot, 'apps/web/public');
const pipelineManifestPath = resolve(repoRoot, 'data-pipeline/manifests/dataset-v1.json');
const publicManifestPath = resolve(publicRoot, 'assets/dataset-v1/manifest.json');

async function verifyEntry(
  itemId: string,
  variant: 'raw' | 'compressed',
  entry: DatasetFileEntry,
): Promise<void> {
  const relPath = entry.path.replace(/^\/+/, '');
  const filePath = resolve(publicRoot, relPath);
  const bytes = await readFile(filePath);
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  if (bytes.byteLength !== entry.bytes) {
    throw new Error(
      `Byte size mismatch for ${itemId} (${variant}): expected ${entry.bytes}, got ${bytes.byteLength}`,
    );
  }

  if (sha256 !== entry.sha256) {
    throw new Error(
      `SHA-256 mismatch for ${itemId} (${variant}): expected ${entry.sha256}, got ${sha256}`,
    );
  }

  console.log(
    `OK ${itemId} [${variant}] (${bytes.byteLength} bytes, sha256:${sha256.slice(0, 12)}...)`,
  );
}

async function main(): Promise<void> {
  const [pipelineJson, publicJson] = await Promise.all([
    readFile(pipelineManifestPath, 'utf8'),
    readFile(publicManifestPath, 'utf8'),
  ]);

  if (pipelineJson !== publicJson) {
    throw new Error(
      'Manifest mismatch between data-pipeline/manifests/dataset-v1.json and apps/web/public/assets/dataset-v1/manifest.json',
    );
  }

  const manifest = JSON.parse(pipelineJson) as DatasetManifest;
  if (manifest.version !== 'dataset-v1' || manifest.schemaVersion !== 1) {
    throw new Error(`Unexpected manifest version: ${manifest.version} (${manifest.schemaVersion})`);
  }

  for (const asset of manifest.assets) {
    await verifyEntry(asset.id, 'raw', asset.files.raw);
    await verifyEntry(asset.id, 'compressed', asset.files.compressed);
  }

  for (const tex of manifest.textures) {
    await verifyEntry(tex.id, 'raw', tex.files.raw);
    await verifyEntry(tex.id, 'compressed', tex.files.compressed);
  }

  console.log(
    `Verified ${manifest.assets.length} GLB assets and ${manifest.textures.length} PBR textures (raw + compressed) successfully.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
