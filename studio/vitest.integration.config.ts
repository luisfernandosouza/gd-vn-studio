import { defineConfig } from 'vitest/config';

// Integração com o runtime real (M6-14): Node puro, sem jsdom; só roda com VNSTUDIO_GODOT e VNSTUDIO_PREVIEW_PCK.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['preview/integration/**/*.integration.ts'],
    testTimeout: 60_000,
  },
});
