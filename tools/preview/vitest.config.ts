import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tools/preview/*.harness.ts'],
    disableConsoleIntercept: true,
    testTimeout: 0,
  },
});
