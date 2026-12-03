export interface RackVariant {
  readonly id: 'rack-a' | 'rack-b' | 'rack-c' | 'rack-d';
  readonly levels: number;
  readonly levelHeight: number;
  readonly bayWidth: number;
  readonly depth: number;
}

export const RACK_VARIANTS: readonly RackVariant[] = [
  { id: 'rack-a', levels: 3, levelHeight: 2.0, bayWidth: 2.7, depth: 1.1 },
  { id: 'rack-b', levels: 4, levelHeight: 1.8, bayWidth: 2.7, depth: 1.1 },
  { id: 'rack-c', levels: 5, levelHeight: 1.6, bayWidth: 2.7, depth: 1.1 },
  { id: 'rack-d', levels: 6, levelHeight: 1.5, bayWidth: 2.7, depth: 1.1 },
] as const;

export const STATIC_MESH_IDS = [
  'rack-a',
  'rack-b',
  'rack-c',
  'rack-d',
  'pallet',
  'cargo',
] as const;

export type StaticMeshId = (typeof STATIC_MESH_IDS)[number];
export type WarehouseMeshId = StaticMeshId | 'floor';

export const PALLET_DIMENSIONS = {
  width: 1.2,
  height: 0.144,
  depth: 0.8,
} as const;
