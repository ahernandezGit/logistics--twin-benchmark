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

  test('Mode 1 (operation) runs moving forklifts and orbital camera across Three.js and Babylon.js with parity', async ({
    page,
  }) => {
    await page.goto(
      '/?engine=three&backend=webgpu&mode=operation&forklifts=12&racks=80&seed=42&warmup=1&measure=2&autorun=1',
    );
    const threeOp = await waitForRunCompletion(page);
    expect(threeOp.error).toBeNull();
    expect(threeOp.status).toBe('done');
    expect(threeOp.report).not.toBeNull();
    expect(threeOp.report!.config.sceneMode).toBe('operation');
    expect(threeOp.report!.config.forkliftCount).toBe(12);
    expect(threeOp.report!.externalRequests).toEqual([]);
    expect(threeOp.report!.summary.cpuFrame.count).toBeGreaterThan(0);

    await page.goto(
      '/?engine=babylon&backend=webgpu&mode=operation&forklifts=12&racks=80&seed=42&warmup=1&measure=2&autorun=1',
    );
    const babylonOp = await waitForRunCompletion(page);
    expect(babylonOp.error).toBeNull();
    expect(babylonOp.status).toBe('done');
    expect(babylonOp.report).not.toBeNull();
    expect(babylonOp.report!.config.sceneMode).toBe('operation');
    expect(babylonOp.report!.config.forkliftCount).toBe(12);
    expect(babylonOp.report!.externalRequests).toEqual([]);
    expect(babylonOp.report!.summary.cpuFrame.count).toBeGreaterThan(0);

    expect(babylonOp.report!.scene.instances).toBe(threeOp.report!.scene.instances);
    expect(babylonOp.report!.scene.triangles).toBe(threeOp.report!.scene.triangles);
  });

  test('Mode 2 (flood-stress) runs WebGPU compute flood across Three (idiomatic & shared-wgsl) and Babylon.js', async ({
    page,
  }) => {
    const cases = [
      {
        url: '/?engine=three&backend=webgpu&mode=flood-stress&shader=idiomatic&forklifts=8&particles=16384&racks=80&seed=42&warmup=1&measure=2&autorun=1',
        shader: 'idiomatic',
      },
      {
        url: '/?engine=three&backend=webgpu&mode=flood-stress&shader=shared-wgsl&forklifts=8&particles=16384&racks=80&seed=42&warmup=1&measure=2&autorun=1',
        shader: 'shared-wgsl',
      },
      {
        url: '/?engine=babylon&backend=webgpu&mode=flood-stress&forklifts=8&particles=16384&racks=80&seed=42&warmup=1&measure=2&autorun=1',
        shader: 'idiomatic',
      },
    ];

    const reports = [];
    for (const c of cases) {
      await page.goto(c.url);
      const state = await waitForRunCompletion(page);
      expect(state.error).toBeNull();
      expect(state.status).toBe('done');
      expect(state.report).not.toBeNull();
      const report = state.report!;
      expect(report.config.sceneMode).toBe('flood-stress');
      expect(report.config.shaderMode).toBe(c.shader);
      expect(report.config.particleCount).toBe(16384);
      expect(report.externalRequests).toEqual([]);
      expect(report.summary.cpuFrame.p50).toBeGreaterThan(0);
      expect(report.engineCounters.drawCalls).toBeGreaterThanOrEqual(9);
      if (report.adapter.id === 'three') {
        expect(report.engineCounters.triangles).toBeGreaterThanOrEqual(
          report.scene.triangles,
        );
      }

      if (report.adapter.capabilities.timestampQuery) {
        expect(report.summary.gpuCompute.count).toBeGreaterThan(0);
        expect(report.summary.gpuRender.count).toBeGreaterThan(0);
        expect(report.summary.gpuCompute.p50).toBeGreaterThanOrEqual(0);
        expect(report.summary.gpuRender.p50).toBeGreaterThanOrEqual(0);
      } else {
        expect(report.summary.gpuCompute.count).toBe(0);
        expect(report.summary.gpuRender.count).toBe(0);
      }
      reports.push(report);
    }

    expect(reports[1]!.scene.instances).toBe(reports[0]!.scene.instances);
    expect(reports[2]!.scene.instances).toBe(reports[0]!.scene.instances);
    expect(reports[1]!.scene.triangles).toBe(reports[0]!.scene.triangles);
    expect(reports[2]!.scene.triangles).toBe(reports[0]!.scene.triangles);
  });

  test('Explore Scene allows interactive mouse orbit, pan, zoom, reset button, and clean stop', async ({
    page,
  }) => {
    await page.goto(
      '/?engine=three&backend=webgpu&mode=flood-stress&forklifts=8&particles=16384&racks=50&seed=42&task=explore&autorun=1',
    );

    const stopBtn = page.locator('[data-ltb-explore-stop]');
    const resetBtn = page.locator('[data-ltb-explore-reset]');
    await stopBtn.waitFor({ state: 'visible', timeout: 60_000 });

    const canvas = page.locator('#render-canvas');
    await canvas.waitFor({ state: 'visible' });
    await page.waitForTimeout(150);
    const shotBefore = await canvas.screenshot();

    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    const cx = box!.x + box!.width / 2;
    const cy = box!.y + box!.height / 2;

    // Orbit drag & zoom
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 180, cy + 60, { steps: 6 });
    await page.mouse.up();
    await page.mouse.wheel(0, -240);
    await page.waitForTimeout(150);
    const shotOrbited = await canvas.screenshot();
    expect(Buffer.compare(shotBefore, shotOrbited)).not.toBe(0);

    // Pan (Shift + drag)
    await page.keyboard.down('Shift');
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx - 80, cy + 30, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await page.waitForTimeout(100);

    // Reset Camera button visibly changes view back away from orbited/panned pose
    await resetBtn.click();
    await page.waitForTimeout(200);
    const shotReset = await canvas.screenshot();
    expect(Buffer.compare(shotOrbited, shotReset)).not.toBe(0);

    await stopBtn.click();
    const state = await waitForRunCompletion(page);
    expect(state.error).toBeNull();
    expect(state.status).toBe('done');
    expect(state.task).toBe('explore');
  });

  test('Showcase visual preset renders IBL, shadows, warehouse shell, and fluid droplets across Three.js and Babylon.js with parity', async ({
    page,
  }) => {
    await page.goto(
      '/?engine=three&backend=webgpu&mode=flood-stress&visual=showcase&shader=shared-wgsl&strategy=static-mesh&compression=compressed&forklifts=8&particles=16384&racks=80&seed=42&warmup=1&measure=2&autorun=1',
    );
    const threeShowcase = await waitForRunCompletion(page);
    expect(threeShowcase.error).toBeNull();
    expect(threeShowcase.status).toBe('done');
    expect(threeShowcase.report).not.toBeNull();
    expect(threeShowcase.report!.config.visualPreset).toBe('showcase');
    expect(threeShowcase.report!.externalRequests).toEqual([]);
    expect(threeShowcase.report!.engineCounters.drawCalls).toBeGreaterThanOrEqual(10);

    await page.goto(
      '/?engine=babylon&backend=webgpu&mode=flood-stress&visual=showcase&strategy=static-mesh&compression=compressed&forklifts=8&particles=16384&racks=80&seed=42&warmup=1&measure=2&autorun=1',
    );
    const babylonShowcase = await waitForRunCompletion(page);
    expect(babylonShowcase.error).toBeNull();
    expect(babylonShowcase.status).toBe('done');
    expect(babylonShowcase.report).not.toBeNull();
    expect(babylonShowcase.report!.config.visualPreset).toBe('showcase');
    expect(babylonShowcase.report!.externalRequests).toEqual([]);
    expect(babylonShowcase.report!.engineCounters.drawCalls).toBeGreaterThanOrEqual(10);

    expect(babylonShowcase.report!.scene.instances).toBe(
      threeShowcase.report!.scene.instances,
    );
    expect(babylonShowcase.report!.scene.triangles).toBe(
      threeShowcase.report!.scene.triangles,
    );
  });
});
