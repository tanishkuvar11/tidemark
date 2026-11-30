import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Core must stay pure: no Forge or Atlassian imports, and no system clock reads.
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p=join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const srcDir=join(__dirname, '..', 'src');

describe('core purity', () => {
  const files=walk(srcDir);
  it('has source files', () => expect(files.length).toBeGreaterThan(0));
  it.each(files)('%s has no Forge/Atlassian imports', (file) => {
    const text=readFileSync(file, 'utf8');
    expect(text).not.toMatch(/from\s+['"]@(forge|atlaskit)\//);
    expect(text).not.toMatch(/require\(\s*['"]@(forge|atlaskit)\//);
  });
  it.each(files)('%s uses no Node-only API (core runs in the browser too)', (file) => {
    const text=readFileSync(file, 'utf8');
    expect(text).not.toMatch(/from\s+['"](node:|fs|path|crypto|os|util|buffer)['"/]/);
    expect(text).not.toMatch(/\bprocess\.|\bBuffer\.|\brequire\(|__dirname/);
  });
  it.each(files)('%s never reads the system clock', (file) => {
    const text=readFileSync(file, 'utf8');
    expect(text).not.toMatch(/Date\.now\(|new Date\(\s*\)|DateTime\.now\(|DateTime\.local\(\s*\)/);
  });
});
