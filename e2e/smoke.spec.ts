import { expect, test } from '@playwright/test';
import type { LtbAutomationState } from '../apps/web/src/global';

async function waitForRunCompletion(page: import('@playwright/test').Page): Promise<LtbAutomationState> {
  await page.waitForFunction(
    () => window.__LTB__?.status === 'done' || window.__LTB__?.status === 'error',
    undefined,
    { timeout: 60_000 },
  );
  return page.evaluate(() => window.__LTB__);
}

test.describe('Logistics Twin Benchmark E2E (Chrome WebGPU)', () => {
  test('Three.js and Babylon.js compressed static-mesh runs match ground-truth parity with zero external requests', async ({
    page,
  }) => {
    // 1. Three.js compressed GLB run
    await page.goto(
      '/?engine=three&backend=webgpu&strategy=static-mesh&compression=compressed&racks=100&seed=42&warmup=1&measure=2&autorun=1',
    );
    const threeState = await waitForRunCompletion(page);
    expect(threeState.error).toBeNull();
    expect(threeState.status).toBe('done');
    expect(threeState.report).not.toBeNull();
    expect(threeState.report!.environment.crossOriginIsolated).toBe(true);
    expect(threeState.report!.externalRequests).toEqual([]);
    expect(threeState.report!.load.ttffMs).toBeGreaterThan(0);
    expect(threeState.report!.summary.frameInterval.count).toBeGreaterThan(0);
    expect(threeState.report!.engineCounters.activeTextures).toBeGreaterThanOrEqual(6);

    // 2. Babylon.js compressed GLB run
    await page.goto(
      '/?engine=babylon&backend=webgpu&strategy=static-mesh&compression=compressed&racks=100&seed=42&warmup=1&measure=2&autorun=1',
    );
    const babylonState = await waitForRunCompletion(page);
    expect(babylonState.error).toBeNull();
    expect(babylonState.status).toBe('done');
    expect(babylonState.report).not.toBeNull();
    expect(babylonState.report!.environment.crossOriginIsolated).toBe(true);
    expect(babylonState.report!.externalRequests).toEqual([]);
    expect(babylonState.report!.load.ttffMs).toBeGreaterThan(0);
    expect(babylonState.report!.summary.frameInterval.count).toBeGreaterThan(0);
    expect(babylonState.report!.engineCounters.activeTextures).toBeGreaterThanOrEqual(6);

    // Ground-truth parity across engines
    expect(babylonState.report!.scene.instances).toBe(
      threeState.report!.scene.instances,
    );
    expect(babylonState.report!.scene.triangles).toBe(
      threeState.report!.scene.triangles,
    );
    expect(babylonState.report!.scene.estimatedGpuBytes).toBe(
      threeState.report!.scene.estimatedGpuBytes,
    );
  });

  test('Memory leak test completes cycles with exposed GC and zero external requests', async ({
    page,
  }) => {
    await page.goto(
      '/?engine=three&backend=webgpu&strategy=parametric&racks=50&seed=42&task=leak&cycles=3&autorun=1',
    );
    const leakState = await waitForRunCompletion(page);
    expect(leakState.error).toBeNull();
    expect(leakState.status).toBe('done');
    expect(leakState.leakReport).not.toBeNull();
    expect(leakState.leakReport!.samples.length).toBe(3);
    expect(leakState.leakReport!.environment.crossOriginIsolated).toBe(true);
    expect(leakState.leakReport!.analysis.gcAvailable).toBe(true);
    expect(leakState.leakReport!.analysis.externalRequests).toEqual([]);
  });
});
