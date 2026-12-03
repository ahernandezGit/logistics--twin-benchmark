import type { Compression } from './contract';
import type { DatasetManifest, GpuAdapterInfoReport } from './report';
import type { MeshSource, TextureSource } from './scene-description';
import { STATIC_MESH_IDS } from './variants';

interface PerformanceWithMemory extends Performance {
  memory?: {
    usedJSHeapSize: number;
  };
  measureUserAgentSpecificMemory?: () => Promise<{ bytes: number }>;
}

const MANIFEST_URL = '/assets/dataset-v1/manifest.json';

export function nextAnimationFrame(): Promise<number> {
  return new Promise((resolve) => {
    requestAnimationFrame(resolve);
  });
}

export function sampleJsHeapBytes(): number | null {
  const perf = performance as PerformanceWithMemory;
  if (perf.memory && typeof perf.memory.usedJSHeapSize === 'number') {
    return perf.memory.usedJSHeapSize;
  }
  return null;
}

export async function sampleUaSpecificMemoryBytes(): Promise<number | null> {
  if (!globalThis.crossOriginIsolated) return null;
  const perf = performance as PerformanceWithMemory;
  if (typeof perf.measureUserAgentSpecificMemory !== 'function') return null;

  let timerId: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      perf.measureUserAgentSpecificMemory(),
      new Promise<null>((resolve) => {
        timerId = setTimeout(() => resolve(null), 30_000);
      }),
    ]);
    return result ? result.bytes : null;
  } catch {
    return null;
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }
}

export async function queryGpuAdapterInfo(): Promise<GpuAdapterInfoReport | null> {
  try {
    const gpu = navigator.gpu;
    if (!gpu) return null;
    const adapter = await gpu.requestAdapter();
    if (!adapter) return null;
    const info = adapter.info;
    return {
      vendor: info.vendor ?? '',
      architecture: info.architecture ?? '',
      device: info.device ?? '',
      description: info.description ?? '',
    };
  } catch {
    return null;
  }
}

export function collectExternalRequests(): string[] {
  const entries = performance.getEntriesByType('resource');
  const origin = location.origin;
  const external: string[] = [];

  for (let i = 0; i < entries.length; i++) {
    const name = entries[i]!.name;
    if (name.startsWith('data:') || name.startsWith('blob:')) continue;
    try {
      const parsed = new URL(name, location.href);
      if (parsed.origin !== origin) {
        external.push(name);
      }
    } catch {
      // Ignore malformed entry names
    }
  }

  return external;
}

export interface FetchedDatasetAssets {
  meshes: MeshSource[];
  textures: TextureSource[];
}

export async function fetchDatasetAssets(
  compression: Compression,
): Promise<FetchedDatasetAssets> {
  const manifestRes = await fetch(MANIFEST_URL);
  if (!manifestRes.ok) {
    throw new Error(`Failed to fetch manifest ${MANIFEST_URL}: HTTP ${manifestRes.status}`);
  }
  const manifest = (await manifestRes.json()) as DatasetManifest;
  const assetById = new Map(manifest.assets.map((a) => [a.id, a]));

  const meshes = await Promise.all(
    STATIC_MESH_IDS.map(async (id): Promise<MeshSource> => {
      const entry = assetById.get(id);
      if (!entry) {
        throw new Error(`Asset "${id}" missing from ${MANIFEST_URL}`);
      }
      const fileEntry = entry.files[compression];
      const res = await fetch(fileEntry.path);
      if (!res.ok) {
        throw new Error(`Failed to fetch GLB ${fileEntry.path}: HTTP ${res.status}`);
      }
      const bytes = await res.arrayBuffer();
      return {
        id,
        kind: 'glb',
        url: fileEntry.path,
        bytes,
        vertices: entry.vertices,
        triangles: entry.triangles,
      };
    }),
  );

  const textures = await Promise.all(
    (manifest.textures ?? []).map(async (entry): Promise<TextureSource> => {
      const fileEntry = entry.files[compression];
      const res = await fetch(fileEntry.path);
      if (!res.ok) {
        throw new Error(`Failed to fetch texture ${fileEntry.path}: HTTP ${res.status}`);
      }
      const bytes = await res.arrayBuffer();
      return {
        id: entry.id,
        format: compression === 'compressed' ? 'ktx2' : 'png',
        colorSpace: entry.colorSpace,
        url: fileEntry.path,
        bytes,
        width: entry.width,
        height: entry.height,
      };
    }),
  );

  return { meshes, textures };
}
