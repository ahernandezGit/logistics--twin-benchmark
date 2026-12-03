/**
 * Writes a column-major 4x4 matrix with Y-axis rotation and translation into `out` at `offset`.
 * Coordinate system: right-handed, Y-up, meters.
 */
export function composeMatrix(
  out: Float32Array,
  offset: number,
  x: number,
  y: number,
  z: number,
  rotY: number,
): void {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);

  // Column 0
  out[offset + 0] = c;
  out[offset + 1] = 0;
  out[offset + 2] = -s;
  out[offset + 3] = 0;

  // Column 1
  out[offset + 4] = 0;
  out[offset + 5] = 1;
  out[offset + 6] = 0;
  out[offset + 7] = 0;

  // Column 2
  out[offset + 8] = s;
  out[offset + 9] = 0;
  out[offset + 10] = c;
  out[offset + 11] = 0;

  // Column 3 (translation)
  out[offset + 12] = x;
  out[offset + 13] = y;
  out[offset + 14] = z;
  out[offset + 15] = 1;
}
