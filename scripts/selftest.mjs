// Runs the in-Forge self-test (repository contract + service smoke on real Forge SQL).
// Reads SELFTEST_URL and SELFTEST_TOKEN from .env.selftest.local (git-ignored). Exit code 1 on failure.
import { readFileSync } from 'node:fs';

const env=Object.fromEntries(readFileSync(new URL('../.env.selftest.local', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const res=await fetch(env.SELFTEST_URL, { headers: { 'x-tidemark-selftest': env.SELFTEST_TOKEN } });
const body=await res.json();
const d=body.data ?? {};
console.log(`HTTP ${res.status} backend=${d.backend} passed=${d.passed} failed=${d.failed}`);
for(const r of d.results ?? []) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${String(r.ms).padStart(5)}ms ${r.name}${r.error ? `\n     ${r.error}` : ''}`);
if(!body.ok || d.failed!==0) process.exit(1);
