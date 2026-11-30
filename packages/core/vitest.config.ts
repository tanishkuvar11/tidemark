import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'core',
    expect: { requireAssertions: true },
    include: ['test/**/*.test.ts', '../../fixtures/real/**/*.test.ts'],
  },
});
