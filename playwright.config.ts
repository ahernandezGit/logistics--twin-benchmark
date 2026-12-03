import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    channel: 'chrome',
    headless: false,
    launchOptions: {
      args: [
        '--enable-unsafe-webgpu',
        '--disable-gpu-vsync',
        '--disable-frame-rate-limit',
        '--js-flags=--expose-gc',
        '--enable-precise-memory-info',
      ],
    },
  },
  webServer: {
    command: 'pnpm --filter @ltb/web preview',
    port: 4173,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
