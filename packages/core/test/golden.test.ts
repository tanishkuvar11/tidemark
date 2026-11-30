import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkGolden, type GoldenCase } from './golden/runner';

// Loader for test/golden/*.json. Defaults are documented in test/golden/README.md.
const dir=join(__dirname, 'golden');
const cases: GoldenCase[]=readdirSync(dir)
  .filter((f) => /^G\d+\.json$/.test(f))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as GoldenCase);

describe('golden cases', () => {
  it('has at least 25 cases', () => expect(cases.length).toBeGreaterThanOrEqual(25));

  it.each(cases.map((c) => [`${c.id} ${c.title}`, c] as const))('%s', (_name, c) => {
    checkGolden(c);
  });

  it('bug-002 the checker rejects a case whose expectation is wrong (so real cases are really checked)', () => {
    const g=cases.find((c) => c.expect.charges.some((ch) => ch.totalMinor>0))!;
    const wrongTotal: GoldenCase={ ...g, expect: { ...g.expect, charges: g.expect.charges.map((ch, i) => (i===0 ? { ...ch, totalMinor: ch.totalMinor + 1 } : ch)) } };
    expect(() => checkGolden(wrongTotal)).toThrow();
    const wrongPattern: GoldenCase={ ...g, expect: { ...g.expect, charges: g.expect.charges.map((ch, i) => (i===0 ? { ...ch, pattern: ch.pattern.replace(/F/, 'C') } : ch)) } };
    expect(() => checkGolden(wrongPattern)).toThrow();
  });
});
