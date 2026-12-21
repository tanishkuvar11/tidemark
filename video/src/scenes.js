// The film. DATA = { lines, dur, shots } is injected by render.mjs. Times are in seconds.
const { lines, dur, shots }=window.DATA;
const at={}; // id -> [start, end]
const GAP={ p1: .7, p2: .35, p3: .55, p4: .55, p5: .45, p6: 2.1, s1: 2.35, s2: .4, s3: .5 };
let cur=0;
for(const l of lines) { const s=cur + (GAP[l.id] ?? .45); at[l.id]=[s, s + dur[l.id]]; cur=s + dur[l.id]; }
const A=(id) => at[id][0], Z=(id) => at[id][1];
window.TOTAL=Z(lines[lines.length - 1].id) + 1.4;
window.AT=at;

// ---------- opening: ship, port, customer ----------
const open=$('#s-open');
const sea=el('svg', { width: 1920, height: 1080, viewBox: '0 0 1920 1080', style: 'position:absolute;inset:0' }, '', open);
sea.innerHTML=`<defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1b4fa3" stop-opacity=".55"/><stop offset="1" stop-color="#0c2a5c" stop-opacity="0"/></linearGradient></defs>
<g id="ship"><path d="M0 0h520l-36 84H58C28 84 8 50 0 0z" fill="#24508f"/><path d="M0 0h520l-6 15H3z" fill="#3b6fb8"/><rect x="24" y="-96" width="64" height="96" rx="5" fill="#dbe6f7"/><rect x="34" y="-82" width="44" height="13" rx="3" fill="#24508f"/><rect x="42" y="-124" width="14" height="28" rx="2" fill="#ffd5a1"/>
<g fill="#5b86c4"><rect x="112" y="-46" width="84" height="44" rx="4"/><rect x="112" y="-92" width="84" height="44" rx="4" fill="#7aa0d6"/><rect x="202" y="-46" width="84" height="44" rx="4" fill="#7aa0d6"/><rect x="292" y="-46" width="84" height="44" rx="4"/><rect x="202" y="-92" width="84" height="44" rx="4"/></g></g>
<path id="w2" fill="none" stroke="#3f74c4" stroke-opacity=".45" stroke-width="3"/><path id="w1" fill="url(#sg)" stroke="#8fb8f6" stroke-width="4"/>
<g id="quay"><rect x="800" y="560" width="1200" height="600" fill="#12305e"/><rect x="800" y="560" width="1200" height="9" fill="#5f86bf"/></g>
<g id="crane" fill="none" stroke="#8fb0dd" stroke-width="10" stroke-linecap="round"><path d="M850 556V250M960 556V250M850 556L960 400M960 556L850 400"/><path d="M690 250H1230"/><path d="M905 250V196M905 196L700 246M905 196L1220 246" stroke-width="5"/></g><g id="hook"><line x1="0" y1="250" x2="0" y2="0" stroke="#c7d8f0" stroke-width="4"/></g>
<g id="ware"><path d="M1480 560V372l170-84 170 84v188z" fill="#1d4380"/><path d="M1466 380l184-92 184 92" fill="none" stroke="#8fb0dd" stroke-width="9" stroke-linejoin="round" stroke-linecap="round"/><rect x="1560" y="424" width="180" height="136" rx="5" fill="#0f2850"/><g stroke="#2d5796" stroke-width="4"><path d="M1560 452h180M1560 480h180"/></g></g>
<g id="box"><rect x="-74" y="-40" width="148" height="78" rx="6" id="boxr"/><g stroke="#0a1c3a" stroke-opacity=".28" stroke-width="5"><path d="M-52 -28v54M-30 -28v54M-8 -28v54M14 -28v54M36 -28v54M58 -28v54"/></g></g>`;
const DAYS=[...shots.days]; // {scope, tier, amt}
const portN=DAYS.filter((d) => d.scope==='DEMURRAGE').length;
const cellX=(i) => 164 + i * 56 + (i>=portN ? 28 : 0);
const cells=DAYS.map((d, i) => el('div', { class: 'cell', style: `left:${cellX(i)}px;top:742px` }, '', open));
const grp=(x, w, name, sub) => { const g=el('div', { style: `position:absolute;left:${x}px;top:812px;width:${w}px;opacity:0` }, `<div style="height:14px;border:3px solid #6f8fbe;border-top:0;border-radius:0 0 8px 8px"></div><div style="text-align:center;margin-top:8px;font-size:34px;white-space:nowrap"><b>${name}</b> <span style="color:#a9bcdb">${sub}</span></div>`, open); return g; };
const gD=grp(cellX(0), cellX(portN - 1) + 52 - cellX(0), 'Demurrage', 'at the port');
const gT=grp(cellX(portN), cellX(DAYS.length - 1) + 52 - cellX(portN), 'Detention', 'out with the customer');
const cnt=el('div', { style: 'position:absolute;left:164px;top:92px' }, '<div id="dl" style="font-size:32px;color:#a9bcdb"></div><div class="num b" id="dn" style="font-size:112px;line-height:1.1;letter-spacing:-3px"></div>', open);
const amt=el('div', { style: 'position:absolute;right:164px;top:92px;text-align:right' }, '<div style="font-size:32px;color:#a9bcdb">Charged by the shipping line</div><div class="num b" id="am" style="font-size:112px;line-height:1.1;letter-spacing:-3px"></div>', open);
const TIER={ 0: '#dfe4ec', 1: '#f5a962', 2: '#ee7d13', 3: '#c93a2e' };
function drawOpen(t) {
  // Days run: 4 free days while "a few free days" is said, then charged days; detention during "out with the customer".
  const a=A('p1'), b=Z('p1'), c=A('p2') + dur.p2 * .47, e=Z('p2') + .1;
  const n=t<a + .5 ? 0 : t<a + 2.5 ? 4 * P(t, a + .5, 2.0) : t<b ? 4 + (portN - 4) * P(t, a + 2.9, b - a - 2.9) : t<c ? portN : portN + (DAYS.length - portN) * P(t, c, e - c);
  let sum=0;
  cells.forEach((cEl, i) => { const x=clamp(n - i); const d=DAYS[i]; const on=x>0; if(on) sum+=d.amt; css(cEl, { background: on ? TIER[d.tier] : 'rgba(255,255,255,.08)', transform: `scale(${on ? 1 + .22 * Math.sin(Math.PI * clamp(x * 1.0)) * (x<1 ? 1 : 0) : 1})`, opacity: out(P(t, .15 + i * .018, .5)) }); });
  const k=Math.max(0, Math.ceil(n) - 1), day=DAYS[Math.min(k, DAYS.length - 1)], inPort=n<=portN;
  $('#dl').textContent=inPort ? 'Day at the port' : 'Day with the customer'; $('#dn').textContent=n===0 ? '1' : String(inPort ? k + 1 : k + 1 - portN);
  $('#am').textContent=inr(sum); css($('#am'), { color: day.tier && n>0 ? (day.tier===3 ? '#ff8a7c' : '#ffb566') : '#fff' });
  css(cnt, { opacity: out(P(t, .3, .6)) }); css(amt, { opacity: out(P(t, .3, .6)) });
  css(gD, { opacity: out(P(t, A('p2') + .15, .5)), transform: `translateY(${mix(14, 0, out(P(t, A('p2') + .15, .5)))}px)` }); css(gT, { opacity: out(P(t, c, .5)), transform: `translateY(${mix(14, 0, out(P(t, c, .5)))}px)` });
  $('#w1').setAttribute('d', wave(600, 9, 420, t * 1.3) + ' L1940 1100 L-20 1100Z'); $('#w2').setAttribute('d', wave(640, 8, 520, -t * 1.1 + 2));
  const bob=Math.sin(t * 1.5) * 4, sx=mix(-600, 286, out(P(t, 0, 1.7)));
  $('#ship').setAttribute('transform', `translate(${sx} ${524 + bob}) rotate(${Math.sin(t * 1.2) * .5} 235 40)`);
  // Container: on deck -> lifted by the crane -> on the quay -> to the customer's warehouse.
  const L=[A('p1') + 1.1, .7], M=[L[0] + .7, .7], D=[M[0] + .7, .6], go=[c - .75, 1.0];
  let x=sx + 456, y=484 + bob, hook=0;
  if(t>L[0]) { y=mix(484, 330, io(P(t, ...L))); hook=1; }
  if(t>M[0]) x=mix(750, 1140, io(P(t, ...M)));
  if(t>D[0]) { y=mix(330, 520, io(P(t, ...D))); hook=1 - P(t, D[0] + D[1], .3); }
  if(t<=M[0]) x=mix(sx + 456, 750, io(P(t, L[0] - .5, .5)));
  if(t>go[0]) x=mix(1140, 1650, io(P(t, ...go)));
  $('#box').setAttribute('transform', `translate(${x} ${y})`); $('#boxr').setAttribute('fill', n<=0 ? '#dfe4ec' : TIER[day.tier]);
  const hk=$('#hook line'); hk.setAttribute('x1', x); hk.setAttribute('x2', x); hk.setAttribute('y2', y - 40); $('#hook').setAttribute('opacity', t<L[0] ? P(t, L[0] - .3, .3) : hook);
}

// ---------- two contracts ----------
const con=$('#s-con');
const mk=(x, h, p) => el('div', { class: 'card', style: `left:${x}px` }, `<h2>${h}</h2><p>${p}</p>`, con);
const cL=mk(210, 'Shipping line', 'What the forwarder pays'), cC=mk(990, 'Customer', 'What the forwarder can bill');
const ROWS=[['Free days at the port', '4', '7'], ['Free days outside', '7', '10'], ['How days count', 'Calendar', 'Working'], ['First daily rate', '₹6,500', '₹5,000']];
const rows=ROWS.map((r, i) => [cL, cC].map((c, j) => el('div', { class: 'row', style: `top:${184 + i * 120}px` }, `<span>${r[0]}</span><b class="num">${r[j + 1]}</b>`, c)));
function drawCon(t) {
  const s=A('p3') - .25; const a=out(P(t, s, .8)), b=out(P(t, A('p3') + dur.p3 * .27, .8));
  css(cL, { transform: `translateX(${mix(-240, 0, a)}px)`, opacity: a }); css(cC, { transform: `translateX(${mix(240, 0, b)}px)`, opacity: b });
  const h=A('p3') + dur.p3 * .66;
  rows.forEach((r, i) => r.forEach((e) => { const x=out(P(t, h + i * .14, .45)); css(e, { background: `rgba(255,213,161,${x * .55})`, boxShadow: `inset 0 0 0 ${2 * x}px rgba(224,108,0,${x * .55})` }); }));
}

// ---------- the number ----------
const num=$('#s-num');
num.innerHTML=`<div id="n0" style="position:absolute;left:160px;right:160px;top:170px"><div style="font-size:40px;color:#a9bcdb" id="n0l">Paid to the shipping line</div><div class="num b" id="n0n" style="font-size:190px;line-height:1.08;letter-spacing:-6px"></div></div>
<div id="nb" style="position:absolute;left:160px;top:520px;width:1600px;height:130px;border-radius:20px;overflow:hidden"><div id="nbA" style="position:absolute;left:0;top:0;bottom:0;background:#dfe4ec"></div></div>
<div id="nbB" style="position:absolute;background:#c93a2e;overflow:hidden"></div>
<div id="nr" style="position:absolute;left:160px;top:676px"><div style="font-size:34px;color:#a9bcdb">Can be billed to the customer</div><div class="num b" id="nrn" style="font-size:84px;line-height:1.08;letter-spacing:-2px;color:#8fb8f6"></div></div>
<div id="nl" style="position:absolute;color:#fff"><div id="nll" style="font-size:34px;color:#ffc9c2">Lost</div><div class="num b" id="nln" style="font-size:84px;letter-spacing:-2px"></div></div>`;
function drawNum(t) {
  const s=A('p4'), split=s + dur.p4 * .68, lost=A('p5'), full=lost + dur.p5 - .55;
  const a=out(P(t, s - .1, .5)); css($('#n0'), { opacity: a * (1 - P(t, full - .1, .3)) }); $('#n0n').textContent=inr(262500 * out(P(t, s + .8, 2.6)));
  const W=1600, wA=W * 87000 / 262500, grow=io(P(t, s + .7, 1.7)), sp=io(P(t, split, .9));
  css($('#nb'), { width: `${mix(W * grow, wA, sp)}px`, opacity: 1 - P(t, full, .25), borderRadius: '20px' }); css($('#nbA'), { width: '1600px', background: sp>0 ? '#4688ec' : '#dfe4ec' });
  const f=io(P(t, full, .75)); // the lost part grows to fill the screen
  const bx=160 + wA + 16, bw=(W - wA - 16) * 1;
  css($('#nbB'), { left: `${mix(160 + mix(W, wA, sp) + 16 * sp, -30, f)}px`, top: `${mix(520, -30, f)}px`, width: `${mix(W - mix(W, wA, sp) - 16 * sp, 1980, f)}px`, height: `${mix(130, 1140, f)}px`, borderRadius: `${mix(20, 0, f)}px`, opacity: sp>0 ? 1 : 0, background: '#c0342a' });
  css($('#nr'), { opacity: out(P(t, split + .35, .5)) * (1 - P(t, full, .25)) }); $('#nrn').textContent=inr(87000 * out(P(t, split + .35, 1.1)));
  const lo=out(P(t, lost, .5)); $('#nln').textContent=inr(175500 * out(P(t, lost + .1, 1.7)));
  css($('#nl'), { opacity: lo, left: `${mix(bx, 160, f)}px`, top: `${mix(676, 372, f)}px`, width: `${mix(bw, 1600, f)}px`, textAlign: f>.5 ? 'center' : 'left' });
  css($('#nln'), { fontSize: `${mix(84, 250, f)}px`, lineHeight: '1.08', letterSpacing: `${mix(-2, -8, f)}px`, whiteSpace: 'nowrap' }); css($('#nll'), { fontSize: `${mix(34, 54, f)}px` });
  if(f>0 && f<1) css($('#nl'), { textAlign: 'left', left: `${mix(bx, 960 - $('#nln').firstChild.length * 0 - 520, f)}px` });
  if(f>=1) css($('#nl'), { left: '440px', width: '1200px', textAlign: 'left' });
}

// ---------- logo ----------
const logo=$('#s-logo');
logo.innerHTML=`<svg id="lsea" width="1920" height="1080" style="position:absolute;inset:0"><path id="lw" fill="none" stroke="#2a5cab" stroke-width="3" stroke-opacity=".7"/></svg>
<div id="lg" style="position:absolute;left:0;right:0;top:330px;display:flex;justify-content:center;align-items:center;gap:44px"><svg width="190" height="190" viewBox="0 0 24 24"><rect id="lr" width="24" height="24" rx="5" fill="#0C66E4"/><path id="l1" d="M3 15c3-3 6-3 9 0s6 3 9 0" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" pathLength="1" stroke-dasharray="1.01"/><path id="l2" d="M12 4v8" stroke="#FFD5A1" stroke-width="2" stroke-linecap="round" pathLength="1" stroke-dasharray="1.01"/></svg><div class="b" id="lt" style="font-size:168px;letter-spacing:-6px;line-height:1">Tidemark</div></div>
<div id="ls" style="position:absolute;left:0;right:0;top:596px;text-align:center;font-size:54px;color:#c9d8f0">Every day has a receipt.</div>`;
function drawLogo(t) {
  const s=A('p6') - .55; const r=out(P(t, s, .6)); $('#lr').setAttribute('opacity', r); css($('#lg').firstChild, { transform: `scale(${mix(.8, 1, r)})` });
  const d1=1.01 * (1 - io(P(t, s + .2, .8))), d2=1.01 * (1 - io(P(t, s + .75, .45)));
  css($('#l1'), { strokeDashoffset: d1, opacity: d1>1 ? 0 : 1 }); css($('#l2'), { strokeDashoffset: d2, opacity: d2>1 ? 0 : 1 });
  const x=out(P(t, s + .45, .7)); css($('#lt'), { opacity: x, transform: `translateX(${mix(-36, 0, x)}px)` }); css($('#ls'), { opacity: out(P(t, A('p6') + 1.4, .7)) });
  $('#lw').setAttribute('d', wave(800, 16, 640, t * .9));
}

// ---------- section titles ----------
const TITLES=[{ el: '#s-t1', text: 'Compare the contracts', from: () => Z('p6') + .45, to: () => A('s1') - .15 }];
TITLES.forEach((x) => { $(x.el + ' h1').textContent=x.text; x.svg=el('svg', { width: 1920, height: 1080, style: 'position:absolute;inset:0' }, '<path fill="none" stroke="#4688ec" stroke-width="5" stroke-linecap="round" pathLength="1" stroke-dasharray="1.01"/>', $(x.el)); });
function drawTitle(t, x) { const s=x.from(); const a=out(P(t, s + .3, .45)), q=1 - P(t, x.to() - .5, .25); css($(x.el + ' h1'), { opacity: a * q, transform: `translateY(${mix(26, 0, a)}px)` }); const p=x.svg.firstChild; p.setAttribute('d', wave(612, 13, 240, 0, 1920).replace(/^M-?\d+/, 'M-20')); const w=io(P(t, s + .3, .9)); css(p, { strokeDashoffset: 1.01 * (1 - w), opacity: q }); p.setAttribute('transform', 'translate(720 0) scale(.25 1)'); p.setAttribute('d', wave(612, 12, 640, 0)); }

// ---------- the app ----------
// SHOT: which capture shows when. CAM: camera rectangle in page pixels (x, y, width). Height follows the frame.
const FW=1600, FH=880, SRC=shots.app; const imgs={};
for(const n of Object.keys(SRC)) { const i=el('img', { src: SRC[n].src }, '', $('#imgs')); i.style.width=`${SRC[n].view[0]}px`; imgs[n]=i; }
const box=(n, k) => SRC[n].boxes[k];
const S1=() => A('s1'), S2=() => A('s2'), S3=() => A('s3');
const SHOT=[[0, 'sim-clean'], [() => S3() + dur.s3 * .62, 'sim-hover']];
const CAM=() => [[0, { x: 0, y: 0, w: 1120 }], [S1() + .9, { x: 28, y: 404, w: 780 }, 1.7], [S2() - .1, { x: 40, y: 478, w: 580 }, 1.1], [S3() - .35, { x: 582, y: 420, w: 960 }, 1.5], [S3() + dur.s3 * .55, { x: 640, y: 600, w: 640 }, 1.4]];
const ov=$('#ov');
const ringA=el('div', { class: 'ring' }, '', ov), ringB=el('div', { class: 'ring' }, '', ov), tagA=el('div', { class: 'tag' }, '4 free days', ov), tagB=el('div', { class: 'tag', style: 'background:#b45309' }, '7 free days', ov);
function drawApp(t) {
  const v=(x) => (typeof x==='function' ? x() : x); const c=keys(t, CAM()); const k=FW / c.w; const X=(x) => (x - c.x) * k, Y=(y) => (y - c.y) * k;
  SHOT.forEach(([s, n], i) => { const im=imgs[n], o=i===0 ? 1 : P(t, v(s), .14); css(im, { opacity: o, transform: `matrix(${k},0,0,${k},${-c.x * k},${-c.y * k})` }); });
  const put=(e, b, pad=6) => css(e, { left: `${X(b.x) - pad}px`, top: `${Y(b.y) - pad}px`, width: `${b.width * k + pad * 2}px`, height: `${b.height * k + pad * 2}px` });
  const L=box('sim-clean', 'lineFree'), F=box('sim-clean', 'free'); const a=out(P(t, S2() + .7, .35)), b=out(P(t, S2() + 2.35, .35)), off=1 - P(t, S3() - .4, .3);
  put(ringA, L); put(ringB, F); css(ringA, { opacity: a * off }); css(ringB, { opacity: b * off, borderColor: '#e06c00', boxShadow: '0 0 0 6px rgba(224,108,0,.16)' });
  css(tagA, { opacity: a * off, left: `${X(L.x) - 6}px`, top: `${Y(L.y) - 78}px`, transform: `translateY(${mix(10, 0, a)}px)` }); css(tagB, { opacity: b * off, left: `${X(F.x) - 6}px`, top: `${Y(F.y) - 78}px`, transform: `translateY(${mix(10, 0, b)}px)` });
  // cursor: glides to the realistic-dwell square, where the app shows its own explanation
  const cell=box('sim-clean', 'cell'); const g=io(P(t, S3() + dur.s3 * .3, dur.s3 * .3)); const cx=mix(1180, cell.x + 7, g), cy=mix(1010, cell.y + 7, g) - Math.sin(Math.PI * g) * 26;
  css($('#cur'), { opacity: P(t, S3() + dur.s3 * .26, .3), left: `${X(cx) - 6}px`, top: `${Y(cy) - 3}px` });
}

// ---------- timeline ----------
const SC=() => [['#s-open', 0, A('p3') - .3, drawOpen, .5], ['#s-con', A('p3') - .55, A('p4') - .2, drawCon, .35], ['#s-num', A('p4') - .4, A('p6') - .5, drawNum, .35], ['#s-logo', A('p6') - .75, Z('p6') + .6, drawLogo, .45], ['#s-t1', Z('p6') + .35, A('s1') + .1, (t) => drawTitle(t, TITLES[0]), .3], ['#s-app', A('s1') - .35, 1e9, drawApp, .45]];
function caption(t) {
  for(const l of lines) { const [s, e]=at[l.id]; if(t<s - .1 || t>e + .3) continue; const parts=l.cap.split('|'); const len=parts.map((p) => p.length + 8); const tot=len.reduce((a, b) => a + b); let u=s; for(let i=0; i<parts.length; i++) { const d=(e - s) * len[i] / tot; if(t<u + d || i===parts.length - 1) return parts[i]; u+=d; } }
  return '';
}
window.CAPS=() => { const o=[]; for(const l of lines) { const [s, e]=at[l.id]; const parts=l.cap.split('|'), len=parts.map((p) => p.length + 8), tot=len.reduce((a, b) => a + b); let u=s; parts.forEach((p, i) => { const d=(e - s) * len[i] / tot; o.push([u, i===parts.length - 1 ? e + .3 : u + d, p]); u+=d; }); } return o; };
window.seek=(t) => {
  for(const [id, s, e, draw, f] of SC()) { const n=$(id); const on=t>=s && t<e + .02; css(n, { display: on ? 'block' : 'none', opacity: on ? (s===0 ? 1 : P(t, s, f)) : 0 }); if(on) draw(t); }
  const c=caption(t); css($('#cap'), { opacity: c ? 1 : 0 }); $('#cap span').textContent=c;
};
window.READY=Promise.all([...document.images].map((i) => i.decode().catch(() => null))).then(() => document.fonts.ready).then(() => true);
// Sound cues, read by audio.py through work/timeline.json.
window.CUES=() => {
  const c=[]; let last=0;
  for(let t=0; t<A('p3'); t+=1 / 120) { drawOpen(t); const n=cells.filter((x) => x.style.background!=='rgba(255, 255, 255, 0.08)').length; for(; last<n; last++) c.push({ k: 'tick', t, v: DAYS[last].tier }); }
  c.push({ k: 'whoosh', t: A('p3') - .35 }, { k: 'whoosh', t: A('p4') - .3 }, { k: 'split', t: A('p4') + dur.p4 * .68 }, { k: 'boom', t: A('p5') + dur.p5 - .25 }, { k: 'whoosh', t: A('p6') - .7 }, { k: 'chime', t: A('p6') + .15 }, { k: 'whoosh', t: Z('p6') + .4 }, { k: 'whoosh', t: A('s1') - .3 }, { k: 'pop', t: A('s2') + .75 }, { k: 'pop', t: A('s2') + 2.4 }, { k: 'pop', t: A('s3') + dur.s3 * .62 });
  return c;
};
