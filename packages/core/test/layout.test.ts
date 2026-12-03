import { describe, expect, it } from 'vitest';
import { generateWarehouseLayout } from '../src/layout';

describe('generateWarehouseLayout', () => {
  it('is 100% deterministic for the same seed and rackCount', () => {
    const a = generateWarehouseLayout({ rackCount: 60, seed: 42 });
    const b = generateWarehouseLayout({ rackCount: 60, seed: 42 });

    expect(a.countsByMesh).toEqual(b.countsByMesh);
    expect(a.bounds).toEqual(b.bounds);
    expect(a.camera).toEqual(b.camera);
    expect(a.matricesByMesh['rack-a']).toEqual(b.matricesByMesh['rack-a']);
    expect(a.matricesByMesh.pallet).toEqual(b.matricesByMesh.pallet);
  });

  it('maintains consistent rack, pallet, cargo, and floor counts', () => {
    const layout = generateWarehouseLayout({ rackCount: 45, seed: 99 });
    const totalRacks =
      layout.countsByMesh['rack-a'] +
      layout.countsByMesh['rack-b'] +
      layout.countsByMesh['rack-c'] +
      layout.countsByMesh['rack-d'];

    expect(totalRacks).toBe(45);
    expect(layout.countsByMesh.pallet).toBe(layout.countsByMesh.cargo);
    expect(layout.countsByMesh.pallet).toBeGreaterThan(0);
    expect(layout.countsByMesh.floor).toBe(1);
  });

  it('alternates row rotations between 0 and PI for back-to-back row pairs', () => {
    // Use 40 racks = 2 full rows of 20 bays
    const layout = generateWarehouseLayout({ rackCount: 40, seed: 7 });

    // Collect every rack matrix's (z, cos(rotY))
    const rackZToCos = new Map<number, number[]>();
    for (const id of ['rack-a', 'rack-b', 'rack-c', 'rack-d'] as const) {
      const m = layout.matricesByMesh[id];
      const count = layout.countsByMesh[id];
      for (let i = 0; i < count; i++) {
        const z = Number(m[i * 16 + 14]!.toFixed(4));
        const cosRotY = Number(m[i * 16 + 0]!.toFixed(4));
        const list = rackZToCos.get(z) ?? [];
        list.push(cosRotY);
        rackZToCos.set(z, list);
      }
    }

    const rows = [...rackZToCos.entries()].sort((a, b) => a[0] - b[0]);
    expect(rows.length).toBe(2);
    // Row 0: rotY = 0 => cos = 1
    expect(rows[0]![1].every((c) => c === 1)).toBe(true);
    // Row 1: rotY = PI => cos = -1
    expect(rows[1]![1].every((c) => c === -1)).toBe(true);
  });
});
