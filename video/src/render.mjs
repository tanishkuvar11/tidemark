// Draws the film frame by frame in headless Chromium and pipes it to ffmpeg.
//   node render.mjs still <out.png> <t...>        node render.mjs video <out.mp4> [from] [to]
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
const V=fileURLToPath(new URL('..', import.meta.url)).replace(/\\/g, '/');
const { chromium }=createRequire(`${V}../harness/package.json`)('@playwright/test');
const FPS=30, WORKERS=Number(process.env.TM_WORKERS ?? 5);
const linesFile=process.env.TM_LINES ?? 'lines-a.json';
const lines=JSON.parse(readFileSync(`${V}src/${linesFile}`, 'utf8')), dur=JSON.parse(readFileSync(`${V}work/vo/durations.json`, 'utf8'));
const hero=JSON.parse(readFileSync(`${V}work/hero.json`, 'utf8')).find((h) => h.hero);
const days=hero.g.lineLedger.charges.flatMap((c) => (c.receipts ?? c.days).map((r) => ({ scope: c.scope, tier: r.status==='CHARGEABLE' ? r.tierIndex : 0, amt: r.amountMinor / 100 })));
const app={}; for(const f of readdirSync(`${V}work/shots`).filter((x) => x.endsWith('.json'))) { const n=f.slice(0, -5); const src=readFileSync(`${V}src/scenes.js`, 'utf8'); if(!src.includes(`'${n}'`)) continue; app[n]={ ...JSON.parse(readFileSync(`${V}work/shots/${f}`, 'utf8')), src: pathToFileURL(`${V}work/shots/${n}.png`).href }; }
const data={ lines, dur, shots: { days, app } };
async function page(b) { const p=await b.newPage({ viewport: { width: 1920, height: 1080 } }); p.on('pageerror', (e) => console.error('PAGE', e.message)); await p.addInitScript((d) => { window.DATA=d; }, data); await p.goto(pathToFileURL(`${V}src/film.html`).href); await p.evaluate(() => window.READY); return p; }
const [mode, outFile, ...rest]=process.argv.slice(2);
const b=await chromium.launch({ args: ['--force-color-profile=srgb', '--allow-file-access-from-files'] });
const p0=await page(b); const total=await p0.evaluate(() => window.TOTAL);
writeFileSync(`${V}work/timeline.json`, JSON.stringify({ total, at: await p0.evaluate(() => window.AT), caps: await p0.evaluate(() => window.CAPS()), cues: await p0.evaluate(() => window.CUES()) }, null, 1));
if(mode==='still') { for(const [i, t] of rest.entries()) { await p0.evaluate((x) => window.seek(x), Number(t)); await p0.screenshot({ path: outFile.replace('%', String(i)) }); } console.log('total', total.toFixed(2)); await b.close(); process.exit(0); }
const from=Math.round(Number(rest[0] ?? 0) * FPS), to=Math.min(Math.round(total * FPS), rest[1] ? Math.round(Number(rest[1]) * FPS) : 1e9);
const ff=spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'slow', '-crf', '15', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-vf', 'scale=in_color_matrix=bt601:in_range=pc:out_color_matrix=bt709:out_range=tv', '-r', String(FPS), outFile], { stdio: ['pipe', 'inherit', 'inherit'] });
const pages=[p0]; for(let i=1; i<WORKERS; i++) pages.push(await page(b));
const buf=new Map(); let next=from, write=from; const t0=Date.now(); let wake=() => {};
const work=async (p) => { while(next<to) { const f=next++; while(f - write>120) await new Promise((r) => setTimeout(r, 20)); await p.evaluate((x) => window.seek(x), f / FPS); buf.set(f, await p.screenshot({ type: 'jpeg', quality: 97 })); wake(); } };
const all=Promise.all(pages.map(work));
while(write<to) { if(!buf.has(write)) { await new Promise((r) => { wake=r; setTimeout(r, 100); }); continue; } const x=buf.get(write); buf.delete(write); if(!ff.stdin.write(x)) await new Promise((r) => ff.stdin.once('drain', r)); write++; if((write - from) % 300===0) console.log(`${write - from}/${to - from} ${((Date.now() - t0) / 1000).toFixed(0)}s`); }
await all; ff.stdin.end(); await new Promise((r) => ff.on('close', r)); await b.close(); console.log(`done ${(to - from) / FPS}s in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
