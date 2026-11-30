import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkGolden, type GoldenCase } from '../../packages/core/test/golden/runner';

// Real cases from the domain expert go here as JSON in the same format as
// packages/core/test/golden/G*.json (see that folder's README). This folder is git-ignored apart from
// this file, so sensitive documents never reach the repo. Each case runs through the engine with the
// same checks as the golden cases (bug-002: this used to only parse the files).

const dir=__dirname;
const cases=existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : [];

describe.skipIf(cases.length===0)('real cases from the domain expert', () => {
  it.each(cases)('%s matches the engine', (file) => {
    const c=JSON.parse(readFileSync(join(dir, file), 'utf8')) as GoldenCase;
    expect(c.expect, `${file} needs an "expect" block`).toBeDefined();
    checkGolden(c);
  });
});
