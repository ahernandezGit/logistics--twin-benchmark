import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'data-pipeline/test/**/*.test.ts'],
    environment: 'node',
  },
});
