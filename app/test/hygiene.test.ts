// Source hygiene: no control characters in source files. A shell heredoc once turned the regex "\b" into a
// backspace byte (0x08) three times; such a regex silently stops matching. This catches it at test time.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('../../', import.meta.url));
const DIRS=['app/src', 'app/static/src', 'app/test', 'app/perf', 'packages/core/src', 'packages/core/test', 'packages/contracts', 'harness/src', 'harness/e2e', 'scripts'];
const EXT=/\.(ts|tsx|mjs|js|css|json|yml)$/;

function files(dir: string): string[] {
  const out: string[]=[];
  let names: string[];
  try {
    names=readdirSync(dir);
  } catch {
    return out;
  }
  for(const n of names) {
    if(n==='node_modules' || n==='dist' || n==='__snapshots__') continue;
    const p=join(dir, n);
    if(statSync(p).isDirectory()) out.push(...files(p));
    else if(EXT.test(n)) out.push(p);
  }
  return out;
}

describe('source hygiene', () => {
  it('no control characters (other than tab, LF, CR) in any source file', () => {
    const all=DIRS.flatMap((d) => files(join(root, d)));
    expect(all.length).toBeGreaterThan(50);
    const bad=all.filter((f) => /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});
