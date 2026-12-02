// Runs the in-Forge self-test (repository contract + service smoke on real Forge SQL).
// Reads SELFTEST_URL and SELFTEST_TOKEN from .env.selftest.local (git-ignored). Exit code 1 on failure.
// With --prod: SELFTEST_PROD_URL and SELFTEST_PROD_TOKEN (the production environment).
import { readFileSync } from 'node:fs';

const env=Object.fromEntries(readFileSync(new URL('../.env.selftest.local', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const prod=process.argv.includes('--prod');
const url=prod ? env.SELFTEST_PROD_URL : env.SELFTEST_URL;
const token=prod ? env.SELFTEST_PROD_TOKEN : env.SELFTEST_TOKEN;
if(!url || !token) {
  console.error(`Missing ${prod ? 'SELFTEST_PROD_URL/SELFTEST_PROD_TOKEN' : 'SELFTEST_URL/SELFTEST_TOKEN'} in .env.selftest.local`);
  process.exit(1);
}
const res=await fetch(url, { headers: { 'x-tidemark-selftest': token } });
const body=await res.json();
const d=body.data ?? {};
console.log(`HTTP ${res.status} backend=${d.backend} passed=${d.passed} failed=${d.failed}`);
for(const r of d.results ?? []) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${String(r.ms).padStart(5)}ms ${r.name}${r.error ? `\n     ${r.error}` : ''}`);
if(!body.ok || d.failed!==0) process.exit(1);
