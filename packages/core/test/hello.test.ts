import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { greet } from '../src/index.js';

describe('greet', () => {
  it('handles empty names', () => {
    expect(greet('  ')).toBe('Tidemark hello');
  });
  it('always starts with the product greeting', () => {
    fc.assert(fc.property(fc.string(), (s) => greet(s).startsWith('Tidemark hello')));
  });
});
