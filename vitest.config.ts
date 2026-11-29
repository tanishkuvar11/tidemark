import { defineConfig } from 'vitest/config';

const STRICT={ lines: 95, statements: 95, functions: 95, branches: 90 };

export default defineConfig({
  test: {
    projects: ['packages/core', 'app'],
    coverage: {
      provider: 'v8',
      include: ['packages/core/src/**/*.ts'],
      reporter: ['text-summary', 'text', 'json-summary'],
      // Enforced: the engine and calendar are the heart of the product.
      thresholds: {
        'packages/core/src/engine/**': STRICT,
        'packages/core/src/calendar/**': STRICT,
        'packages/core/src/model/**': { lines: 90 },
        'packages/core/src/gap/**': { lines: 95, functions: 95, branches: 85 },
        'packages/core/src/exposure/**': { lines: 95, functions: 95, branches: 85 },
        'packages/core/src/billing/**': { lines: 95, functions: 95, branches: 80 },
        'packages/core/src/seed/**': { lines: 90 },
      },
    },
  },
});
