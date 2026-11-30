import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'app',
    expect: { requireAssertions: true },
    include: ['test/**/*.test.ts'],
  },
});
