import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Real cases from the domain expert go here as JSON in the same format as
// packages/core/test/golden/G*.json (see that folder's README). This folder is git-ignored apart from
// this file, so sensitive documents never reach the repo. While it is empty, the suite is skipped.

const dir=__dirname;
const cases=existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : [];

describe.skipIf(cases.length===0)('real cases from the domain expert', () => {
  it.each(cases)('%s parses', (file) => {
    const c=JSON.parse(readFileSync(join(dir, file), 'utf8')) as { id?: string; expect?: unknown };
    expect(c.expect).toBeDefined();
  });
});
