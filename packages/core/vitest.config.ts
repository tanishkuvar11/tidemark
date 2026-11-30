import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'core',
    expect: { requireAssertions: true },
    // Property-based tests vary in run time with machine load; assertions are unchanged.
    testTimeout: 30_000,
    include: ['test/**/*.test.ts', '../../fixtures/real/**/*.test.ts'],
  },
});
