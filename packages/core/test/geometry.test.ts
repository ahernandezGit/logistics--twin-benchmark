import { describe, expect, it } from 'vitest';
import {
  BOX_INDEX_COUNT,
  BOX_VERTEX_COUNT,
  buildBox,
  buildCargo,
  buildFloor,
  buildPallet,
  buildRackBay,
  mergeGeometries,
} from '../src/geometry';
import type { GeometryData } from '../src/scene-description';
import { RACK_VARIANTS } from '../src/variants';

function assertValidGeometry(geom: GeometryData): void {
  const vertCount = geom.positions.length / 3;
  expect(geom.positions.length % 3).toBe(0);
  expect(geom.normals.length).toBe(geom.positions.length);
  expect(geom.uvs.length).toBe(vertCount * 2);
  expect(geom.indices.length % 3).toBe(0);

  for (let i = 0; i < geom.indices.length; i++) {
    const idx = geom.indices[i]!;
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(idx).toBeLessThan(vertCount);
  }

  for (let i = 0; i < vertCount; i++) {
    const nx = geom.normals[i * 3 + 0]!;
    const ny = geom.normals[i * 3 + 1]!;
    const nz = geom.normals[i * 3 + 2]!;
    const len = Math.hypot(nx, ny, nz);
    expect(len).toBeCloseTo(1, 5);
  }
}

function computeAabb(geom: GeometryData): {
  min: [number, number, number];
  max: [number, number, number];
} {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < geom.positions.length; i += 3) {
    const x = geom.positions[i]!;
    const y = geom.positions[i + 1]!;
    const z = geom.positions[i + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

describe('geometry generators', () => {
  it('buildBox creates valid 24-vertex, 36-index geometry', () => {
    const box = buildBox([-1, 0, -2], [1, 3, 2]);
    expect(box.positions.length / 3).toBe(BOX_VERTEX_COUNT);
    expect(box.indices.length).toBe(BOX_INDEX_COUNT);
    assertValidGeometry(box);
  });

  it('buildRackBay matches expected counts and AABB for all variants', () => {
    for (const variant of RACK_VARIANTS) {
      const rack = buildRackBay(variant);
      const boxCount = 4 + variant.levels * 3;
      expect(rack.positions.length / 3).toBe(boxCount * BOX_VERTEX_COUNT);
      expect(rack.indices.length).toBe(boxCount * BOX_INDEX_COUNT);
      assertValidGeometry(rack);

      const aabb = computeAabb(rack);
      expect(aabb.min[0]).toBeCloseTo(-variant.bayWidth * 0.5, 5);
      expect(aabb.max[0]).toBeCloseTo(variant.bayWidth * 0.5, 5);
      expect(aabb.min[1]).toBeCloseTo(0, 5);
      expect(aabb.max[1]).toBeCloseTo(variant.levels * variant.levelHeight, 5);
      expect(aabb.min[2]).toBeCloseTo(-variant.depth * 0.5, 5);
      expect(aabb.max[2]).toBeCloseTo(variant.depth * 0.5, 5);
    }
  });

  it('buildPallet and buildCargo and buildFloor produce valid geometry', () => {
    const pallet = buildPallet();
    expect(pallet.positions.length / 3).toBe(17 * BOX_VERTEX_COUNT);
    assertValidGeometry(pallet);
    const palletBounds = computeAabb(pallet);
    expect(palletBounds.min[0]).toBeCloseTo(-0.6, 5);
    expect(palletBounds.max[0]).toBeCloseTo(0.6, 5);
    expect(palletBounds.min[1]).toBeCloseTo(0, 5);
    expect(palletBounds.max[1]).toBeCloseTo(0.144, 5);

    const cargo = buildCargo();
    expect(cargo.positions.length / 3).toBe(4 * BOX_VERTEX_COUNT);
    assertValidGeometry(cargo);

    const floor = buildFloor(50, 40);
    expect(floor.positions.length / 3).toBe(4);
    expect(floor.indices.length).toBe(6);
    assertValidGeometry(floor);
  });

  it('mergeGeometries uses Uint32Array when vertices >= 65536', () => {
    // 2731 boxes * 24 vertices = 65544 >= 65536
    const box = buildBox([0, 0, 0], [1, 1, 1]);
    const parts = Array.from({ length: 2731 }, () => box);
    const merged = mergeGeometries(parts);
    expect(merged.indices).toBeInstanceOf(Uint32Array);
    expect(merged.positions.length / 3).toBe(2731 * 24);
  });
});
