import type { GeometryData } from './scene-description';
import type { RackVariant } from './variants';

export const BOX_VERTEX_COUNT = 24;
export const BOX_INDEX_COUNT = 36;

/**
 * Builds an axis-aligned box with 24 vertices, 36 indices, flat unit normals,
 * and outward-facing CCW triangles in a right-handed Y-up coordinate system.
 */
export function buildBox(
  min: readonly [number, number, number],
  max: readonly [number, number, number],
): GeometryData {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;

  const positions = new Float32Array([
    // +X face
    x1, y0, z1,  x1, y0, z0,  x1, y1, z0,  x1, y1, z1,
    // -X face
    x0, y0, z0,  x0, y0, z1,  x0, y1, z1,  x0, y1, z0,
    // +Y face
    x0, y1, z1,  x1, y1, z1,  x1, y1, z0,  x0, y1, z0,
    // -Y face
    x0, y0, z0,  x1, y0, z0,  x1, y0, z1,  x0, y0, z1,
    // +Z face
    x0, y0, z1,  x1, y0, z1,  x1, y1, z1,  x0, y1, z1,
    // -Z face
    x1, y0, z0,  x0, y0, z0,  x0, y1, z0,  x1, y1, z0,
  ]);

  const normals = new Float32Array([
    // +X
     1,  0,  0,   1,  0,  0,   1,  0,  0,   1,  0,  0,
    // -X
    -1,  0,  0,  -1,  0,  0,  -1,  0,  0,  -1,  0,  0,
    // +Y
     0,  1,  0,   0,  1,  0,   0,  1,  0,   0,  1,  0,
    // -Y
     0, -1,  0,   0, -1,  0,   0, -1,  0,   0, -1,  0,
    // +Z
     0,  0,  1,   0,  0,  1,   0,  0,  1,   0,  0,  1,
    // -Z
     0,  0, -1,   0,  0, -1,   0,  0, -1,   0,  0, -1,
  ]);

  const uvs = new Float32Array(48);
  for (let face = 0; face < 6; face++) {
    const u = face * 8;
    uvs[u + 0] = 0; uvs[u + 1] = 0;
    uvs[u + 2] = 1; uvs[u + 3] = 0;
    uvs[u + 4] = 1; uvs[u + 5] = 1;
    uvs[u + 6] = 0; uvs[u + 7] = 1;
  }

  const indices = new Uint16Array(BOX_INDEX_COUNT);
  for (let face = 0; face < 6; face++) {
    const v = face * 4;
    const i = face * 6;
    indices[i + 0] = v + 0;
    indices[i + 1] = v + 1;
    indices[i + 2] = v + 2;
    indices[i + 3] = v + 0;
    indices[i + 4] = v + 2;
    indices[i + 5] = v + 3;
  }

  return { positions, normals, uvs, indices };
}

export function mergeGeometries(parts: readonly GeometryData[]): GeometryData {
  let totalVertices = 0;
  let totalIndices = 0;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    totalVertices += part.positions.length / 3;
    totalIndices += part.indices.length;
  }

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);
  const uvs = new Float32Array(totalVertices * 2);
  const indices =
    totalVertices < 65536
      ? new Uint16Array(totalIndices)
      : new Uint32Array(totalIndices);

  let vertexOffset = 0;
  let indexOffset = 0;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    const vertCount = part.positions.length / 3;

    positions.set(part.positions, vertexOffset * 3);
    normals.set(part.normals, vertexOffset * 3);
    uvs.set(part.uvs, vertexOffset * 2);

    for (let j = 0; j < part.indices.length; j++) {
      indices[indexOffset + j] = part.indices[j]! + vertexOffset;
    }

    vertexOffset += vertCount;
    indexOffset += part.indices.length;
  }

  return { positions, normals, uvs, indices };
}

/**
 * Generates a single pallet rack bay centered on X and Z, resting at y = 0.
 * Bounds: [-bayWidth/2, 0, -depth/2] to [+bayWidth/2, levels * levelHeight, +depth/2].
 */
export function buildRackBay(variant: RackVariant): GeometryData {
  const { levels, levelHeight, bayWidth, depth } = variant;
  const halfW = bayWidth * 0.5;
  const halfD = depth * 0.5;
  const totalH = levels * levelHeight;

  const postSize = 0.08;
  const beamThicknessZ = 0.05;
  const beamHeightY = 0.1;
  const deckThicknessY = 0.03;

  const parts: GeometryData[] = [];

  // 4 corner uprights
  const postXs: readonly [number, number][] = [
    [-halfW, -halfW + postSize],
    [halfW - postSize, halfW],
  ];
  const postZs: readonly [number, number][] = [
    [-halfD, -halfD + postSize],
    [halfD - postSize, halfD],
  ];

  for (const [x0, x1] of postXs) {
    for (const [z0, z1] of postZs) {
      parts.push(buildBox([x0, 0, z0], [x1, totalH, z1]));
    }
  }

  // Per-level beams (front & back) and deck slab
  const innerX0 = -halfW + postSize;
  const innerX1 = halfW - postSize;
  const deckZ0 = -halfD + beamThicknessZ;
  const deckZ1 = halfD - beamThicknessZ;

  for (let lvl = 1; lvl <= levels; lvl++) {
    const topY = lvl * levelHeight;
    const beamY0 = topY - beamHeightY;
    const deckY0 = topY - deckThicknessY;

    // Front (+Z) and back (-Z) beams
    parts.push(buildBox([innerX0, beamY0, -halfD], [innerX1, topY, -halfD + beamThicknessZ]));
    parts.push(buildBox([innerX0, beamY0, halfD - beamThicknessZ], [innerX1, topY, halfD]));

    // Deck slab flush with topY
    parts.push(buildBox([innerX0, deckY0, deckZ0], [innerX1, topY, deckZ1]));
  }

  return mergeGeometries(parts);
}

/**
 * Generates a standard Euro-like pallet (1.2m x 0.144m x 0.8m) centered in X/Z at y = 0.
 */
export function buildPallet(): GeometryData {
  const parts: GeometryData[] = [];

  // 3 bottom runners along X
  const runnerZs = [-0.35, 0, 0.35] as const;
  for (const cz of runnerZs) {
    parts.push(buildBox([-0.6, 0, cz - 0.05], [0.6, 0.022, cz + 0.05]));
  }

  // 9 spacer blocks
  const blockXs = [-0.53, 0, 0.53] as const;
  for (const cx of blockXs) {
    for (const cz of runnerZs) {
      parts.push(buildBox([cx - 0.07, 0.022, cz - 0.05], [cx + 0.07, 0.122, cz + 0.05]));
    }
  }

  // 5 top slats along X
  const slatZs = [-0.34, -0.17, 0, 0.17, 0.34] as const;
  for (const cz of slatZs) {
    parts.push(buildBox([-0.6, 0.122, cz - 0.06], [0.6, 0.144, cz + 0.06]));
  }

  return mergeGeometries(parts);
}

/**
 * Generates a stacked cargo cluster (~1.1m x 1.0m x 0.75m) resting at y = 0.
 */
export function buildCargo(): GeometryData {
  const parts: GeometryData[] = [
    buildBox([-0.55, 0, -0.375], [-0.02, 0.52, 0.375]),
    buildBox([0.02, 0, -0.375], [0.55, 0.52, 0.375]),
    buildBox([-0.52, 0.52, -0.35], [0.05, 1.0, 0.35]),
    buildBox([0.07, 0.52, -0.35], [0.52, 0.92, 0.35]),
  ];
  return mergeGeometries(parts);
}

/**
 * Generates a single upward-facing floor quad centered at (0, 0, 0) in XZ.
 */
export function buildFloor(width: number, depth: number): GeometryData {
  const hw = width * 0.5;
  const hd = depth * 0.5;

  const positions = new Float32Array([
    -hw, 0,  hd,
     hw, 0,  hd,
     hw, 0, -hd,
    -hw, 0, -hd,
  ]);

  const normals = new Float32Array([
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
  ]);

  const uvs = new Float32Array([
    0, 0,
    1, 0,
    1, 1,
    0, 1,
  ]);

  const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);
  return { positions, normals, uvs, indices };
}

/**
 * Generates an industrial forklift / AGV (~2.2m x 2.15m x 1.15m) resting at y = 0, facing +X.
 */
export function buildForklift(): GeometryData {
  const parts: GeometryData[] = [
    // Main chassis body
    buildBox([-0.85, 0.18, -0.52], [0.55, 0.72, 0.52]),
    // Rear counterweight
    buildBox([-0.85, 0.24, -0.54], [-0.45, 1.05, 0.54]),
    // Driver seat / cabin base
    buildBox([-0.42, 0.72, -0.35], [0.08, 1.02, 0.35]),
    // 4 wheels
    buildBox([-0.65, 0.0, -0.575], [-0.35, 0.34, -0.44]),
    buildBox([-0.65, 0.0, 0.44], [-0.35, 0.34, 0.575]),
    buildBox([0.25, 0.0, -0.575], [0.55, 0.34, -0.44]),
    buildBox([0.25, 0.0, 0.44], [0.55, 0.34, 0.575]),
    // 4 overhead guard pillars
    buildBox([-0.78, 0.72, -0.48], [-0.72, 2.08, -0.42]),
    buildBox([-0.78, 0.72, 0.42], [-0.72, 2.08, 0.48]),
    buildBox([0.28, 0.72, -0.48], [0.34, 2.08, -0.42]),
    buildBox([0.28, 0.72, 0.42], [0.34, 2.08, 0.48]),
    // Overhead roof canopy
    buildBox([-0.80, 2.08, -0.50], [0.36, 2.15, 0.50]),
    // 2 vertical mast rails + crossbar
    buildBox([0.55, 0.12, -0.40], [0.64, 2.05, -0.32]),
    buildBox([0.55, 0.12, 0.32], [0.64, 2.05, 0.40]),
    buildBox([0.55, 0.32, -0.40], [0.66, 0.44, 0.40]),
    // 2 front forks
    buildBox([0.64, 0.06, -0.32], [1.35, 0.12, -0.20]),
    buildBox([0.64, 0.06, 0.20], [1.35, 0.12, 0.32]),
  ];
  return mergeGeometries(parts);
}

/**
 * Generates a smooth low-poly water droplet (12 vertices, 20 triangles icosahedron)
 * with outward unit vertex normals for glossy Fresnel/specular fluid shading.
 */
export function buildDroplet(radius = 0.11): GeometryData {
  const t = (1 + Math.sqrt(5)) / 2;
  const rawVerts: readonly [number, number, number][] = [
    [-1, t, 0],
    [1, t, 0],
    [-1, -t, 0],
    [1, -t, 0],
    [0, -1, t],
    [0, 1, t],
    [0, -1, -t],
    [0, 1, -t],
    [t, 0, -1],
    [t, 0, 1],
    [-t, 0, -1],
    [-t, 0, 1],
  ];

  const positions = new Float32Array(rawVerts.length * 3);
  const normals = new Float32Array(rawVerts.length * 3);
  const uvs = new Float32Array(rawVerts.length * 2);

  for (let i = 0; i < rawVerts.length; i++) {
    const [vx, vy, vz] = rawVerts[i]!;
    const len = Math.hypot(vx, vy, vz);
    const nx = vx / len;
    const ny = vy / len;
    const nz = vz / len;
    positions[i * 3 + 0] = nx * radius;
    positions[i * 3 + 1] = ny * radius;
    positions[i * 3 + 2] = nz * radius;
    normals[i * 3 + 0] = nx;
    normals[i * 3 + 1] = ny;
    normals[i * 3 + 2] = nz;
    uvs[i * 2 + 0] = 0.5 + Math.atan2(nz, nx) / (2 * Math.PI);
    uvs[i * 2 + 1] = 0.5 - Math.asin(ny) / Math.PI;
  }

  const indices = new Uint16Array([
    0, 11, 5,   0, 5, 1,    0, 1, 7,    0, 7, 10,   0, 10, 11,
    1, 5, 9,    5, 11, 4,   11, 10, 2,  10, 7, 6,   7, 1, 8,
    3, 9, 4,    3, 4, 2,    3, 2, 6,    3, 6, 8,    3, 8, 9,
    4, 9, 5,    2, 4, 11,   6, 2, 10,   8, 6, 7,    9, 8, 1,
  ]);

  return { positions, normals, uvs, indices };
}

/**
 * Generates an industrial steel H-column with concrete base pedestal resting at y = 0.
 */
export function buildWarehouseColumn(height = 9.0): GeometryData {
  const parts: GeometryData[] = [
    // Concrete footing pedestal
    buildBox([-0.34, 0.0, -0.34], [0.34, 0.65, 0.34]),
    // Steel H-beam flanges + web
    buildBox([-0.22, 0.65, -0.22], [0.22, height, -0.14]),
    buildBox([-0.22, 0.65, 0.14], [0.22, height, 0.22]),
    buildBox([-0.06, 0.65, -0.14], [0.06, height, 0.14]),
    // Top roof bracket plate
    buildBox([-0.32, height - 0.18, -0.32], [0.32, height, 0.32]),
  ];
  return mergeGeometries(parts);
}

/**
 * Generates an overhead suspended high-bay LED luminaire (~1.4m x 0.14m x 0.45m).
 */
export function buildLightFixture(): GeometryData {
  return buildBox([-0.7, -0.07, -0.22], [0.7, 0.07, 0.22]);
}
