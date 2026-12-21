// The film. DATA = { lines, dur, shots } is injected by render.mjs. Times are in seconds.
const { lines, dur, shots }=window.DATA;
const at={}; // line id -> [start, end]
const TITLE_GAP=2.35;
const GAP={ i1: 1.5, i2: .5, p1: 1.25, p2: .35, p3: .55, p4: .55, p5: .45, p6: 2.1, s1: TITLE_GAP, s2: .4, s3: .5, s3b: .5, s4: .75, s5: .8, s6: .45, l1: TITLE_GAP, l2: .6, l3: .6, l4: .75, l5: .8, l6: .8, c1: TITLE_GAP, c2: .9, c3: .8, c4: .7, e1: TITLE_GAP, e1b: .45, e2: .7, e3: .55, g1: TITLE_GAP, g2: .5, b1: TITLE_GAP, b2: .5, b3: .5, z1: 1.3, z2: .9 };
let curT=0;
for(const l of lines) { const s=curT + (GAP[l.id] ?? .45); at[l.id]=[s, s + dur[l.id]]; curT=s + dur[l.id]; }
const A=(id) => at[id][0], Z=(id) => at[id][1], F=(id, f) => A(id) + dur[id] * f;
window.TOTAL=Z('z2') + 3.0;
window.AT=at;
const usd=(n) => '$' + Math.round(n).toLocaleString('en-US');

// ---------- introduction: a turning globe of sea routes, then a container on a clock ----------
const intro=$('#s-intro');
intro.innerHTML='<canvas id="gl" width="1920" height="1080" style="position:absolute;inset:0"></canvas><div id="il" style="position:absolute;left:0;right:0;top:92px;text-align:center;font-size:32px;color:#a9bcdb"></div>';
$('#il').innerHTML='<b style="color:#fff">Tidemark</b>&ensp;·&ensp;Atlassian Codegeist 2026';
const gctx=$('#gl').getContext('2d');
const DOTS=[]; for(let la=-84; la<=84; la+=4.5) { const n=Math.max(1, Math.round(80 * Math.cos(la * Math.PI / 180))); for(let i=0; i<n; i++) DOTS.push([la * Math.PI / 180, (i / n) * 2 * Math.PI]); }
const ROUTES=[[[30, -62], [12, 2]], [[-34, -44], [2, -8]], [[44, -20], [20, 44]], [[-26, 8], [6, 52]], [[-6, -58], [-30, 22]]].map((r) => r.map(([a, b]) => [a * Math.PI / 180, b * Math.PI / 180]));
const vec=([la, lo]) => [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
const slerp=(p, q, x) => { const d=Math.acos(clamp(p[0] * q[0] + p[1] * q[1] + p[2] * q[2], -1, 1)), s=Math.sin(d) || 1; const a=Math.sin((1 - x) * d) / s, b=Math.sin(x * d) / s; return p.map((v, i) => v * a + q[i] * b); };
function drawIntro(t) {
  const g=gctx, cx=960, cy=560; g.clearRect(0, 0, 1920, 1080);
  const sw=A('i2') - .35; // the globe hands over to the clock
  const inn=out(P(t, .1, 1.5)), leave=io(P(t, sw, .95));
  const R=mix(330, 385, inn) * mix(1, .60, leave), rot=t * .16 - .25, tilt=-.32;
  const proj=(v) => { const x=v[0] * Math.cos(rot) + v[2] * Math.sin(rot), z0=-v[0] * Math.sin(rot) + v[2] * Math.cos(rot); const y=v[1] * Math.cos(tilt) - z0 * Math.sin(tilt), z=v[1] * Math.sin(tilt) + z0 * Math.cos(tilt); return [cx + x * R, cy - y * R, z]; };
  const ga=inn * (1 - P(t, sw + .1, .6));
  if(ga>0) {
    const gr=g.createRadialGradient(cx - 120, cy - 140, 40, cx, cy, R * 1.25); gr.addColorStop(0, `rgba(46,104,196,${.55 * ga})`); gr.addColorStop(.75, `rgba(18,52,110,${.55 * ga})`); gr.addColorStop(1, 'rgba(10,28,58,0)');
    g.fillStyle=gr; g.beginPath(); g.arc(cx, cy, R * 1.25, 0, 7); g.fill();
    for(const d of DOTS) { const [x, y, z]=proj(vec(d)); if(z<0) continue; g.fillStyle=`rgba(143,184,246,${ga * (.10 + .42 * z)})`; g.beginPath(); g.arc(x, y, 1.5 + 1.3 * z, 0, 7); g.fill(); }
    ROUTES.forEach((r, i) => {
      const a=vec(r[0]), b=vec(r[1]), k=io(P(t, .75 + i * .32, 1.5)); if(k<=0) return;
      g.lineCap='round'; let prev=null;
      for(let j=0; j<=60 * k; j++) { const x=j / 60, v=slerp(a, b, x), lift=1 + .24 * Math.sin(Math.PI * x), q=proj(v.map((c) => c * lift)); if(prev && q[2]>.04) { g.strokeStyle=`rgba(255,213,161,${ga * .85 * clamp(q[2] * 5)})`; g.lineWidth=3.4; g.beginPath(); g.moveTo(prev[0], prev[1]); g.lineTo(q[0], q[1]); g.stroke(); } prev=q; }
      for(const [v, on] of [[a, 1], [b, k]]) { const q=proj(v); if(q[2]>0) { g.fillStyle=`rgba(255,255,255,${ga * on})`; g.beginPath(); g.arc(q[0], q[1], 6.5, 0, 7); g.fill(); } }
      const h=proj(slerp(a, b, k).map((c) => c * (1 + .24 * Math.sin(Math.PI * k)))); if(k<1 && h[2]>0) { g.fillStyle=`rgba(255,255,255,${ga})`; g.beginPath(); g.arc(h[0], h[1], 9, 0, 7); g.fill(); }
    });
  }
  // the clock
  const ca=P(t, sw + .25, .6); if(ca>0) {
    const r=mix(250, 330, out(P(t, sw + .2, 1.0))), run=P(t, sw + .7, dur.i2 + .9), sweep=run * 1.0;
    for(let i=0; i<60; i++) { const an=i / 60 * 2 * Math.PI - Math.PI / 2, on=i / 60<=sweep, big=i % 5===0, c=on ? (i<9 ? '#dfe4ec' : i<42 ? '#ee7d13' : '#c93a2e') : '#2b4c80'; g.strokeStyle=c; g.globalAlpha=ca; g.lineWidth=big ? 9 : 5; g.lineCap='round'; g.beginPath(); g.moveTo(cx + Math.cos(an) * (r - (big ? 40 : 28)), cy + Math.sin(an) * (r - (big ? 40 : 28))); g.lineTo(cx + Math.cos(an) * r, cy + Math.sin(an) * r); g.stroke(); }
    const an=sweep * 2 * Math.PI - Math.PI / 2; g.strokeStyle='#fff'; g.lineWidth=7; g.beginPath(); g.moveTo(cx + Math.cos(an) * (r - 92), cy + Math.sin(an) * (r - 92)); g.lineTo(cx + Math.cos(an) * (r - 54), cy + Math.sin(an) * (r - 54)); g.stroke();
    const col=sweep<.15 ? '#dfe4ec' : sweep<.70 ? '#ee7d13' : '#c93a2e'; const w=300, h=158, x0=cx - w / 2, y0=cy - h / 2; g.fillStyle=col; g.beginPath(); g.roundRect(x0, y0, w, h, 12); g.fill();
    g.strokeStyle='rgba(10,28,58,.28)'; g.lineWidth=10; for(let i=0; i<6; i++) { const x=x0 + 36 + i * 45.6; g.beginPath(); g.moveTo(x, y0 + 28); g.lineTo(x, y0 + h - 28); g.stroke(); }
    g.globalAlpha=1;
  }
  css($('#il'), { opacity: out(P(t, .5, .9)) * (1 - P(t, sw - .1, .5)) });
}

// ---------- the problem: ship, port, customer ----------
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
const grp=(x, w, name, sub) => el('div', { style: `position:absolute;left:${x}px;top:812px;width:${w}px;opacity:0` }, `<div style="height:14px;border:3px solid #6f8fbe;border-top:0;border-radius:0 0 8px 8px"></div><div style="text-align:center;margin-top:8px;font-size:34px;white-space:nowrap"><b>${name}</b> <span style="color:#a9bcdb">${sub}</span></div>`, open);
const gD=grp(cellX(0), cellX(portN - 1) + 52 - cellX(0), 'Demurrage', 'at the port');
const gT=grp(cellX(portN), cellX(DAYS.length - 1) + 52 - cellX(portN), 'Detention', 'out with the customer');
const cnt=el('div', { style: 'position:absolute;left:164px;top:92px' }, '<div id="dl" style="font-size:32px;color:#a9bcdb"></div><div class="num b" id="dn" style="font-size:112px;line-height:1.1;letter-spacing:-3px"></div>', open);
const amt=el('div', { style: 'position:absolute;right:164px;top:92px;text-align:right' }, '<div style="font-size:32px;color:#a9bcdb">Charged by the shipping line</div><div class="num b" id="am" style="font-size:112px;line-height:1.1;letter-spacing:-3px"></div>', open);
const TIER={ 0: '#dfe4ec', 1: '#f5a962', 2: '#ee7d13', 3: '#c93a2e' };
const T0=() => A('p1') - .95;
/** How many day cells are lit at time t. */
function litDays(t) {
  const a=A('p1'), b=Z('p1'), c=F('p2', .47), e=Z('p2') + .1;
  return t<a + .1 ? 0 : t<a + 1.7 ? 4 * P(t, a + .1, 1.6) : t<b ? 4 + (portN - 4) * P(t, a + 2.1, b - a - 2.1) : t<c ? portN : portN + (DAYS.length - portN) * P(t, c, e - c);
}
function drawOpen(t) {
  const c=F('p2', .47), n=litDays(t), z=T0(); let sum=0;
  cells.forEach((cEl, i) => { const x=clamp(n - i), d=DAYS[i], on=x>0; if(on) sum+=d.amt; css(cEl, { background: on ? TIER[d.tier] : 'rgba(255,255,255,.08)', transform: `scale(${on && x<1 ? 1 + .22 * Math.sin(Math.PI * x) : 1})`, opacity: out(P(t, z + .15 + i * .018, .5)) }); });
  const k=Math.max(0, Math.ceil(n) - 1), day=DAYS[Math.min(k, DAYS.length - 1)], inPort=n<=portN;
  $('#dl').textContent=inPort ? 'Day at the port' : 'Day with the customer'; $('#dn').textContent=n===0 ? '1' : String(inPort ? k + 1 : k + 1 - portN);
  $('#am').textContent=usd(sum); css($('#am'), { color: day.tier && n>0 ? (day.tier===3 ? '#ff8a7c' : '#ffb566') : '#fff' });
  css(cnt, { opacity: out(P(t, z + .3, .6)) }); css(amt, { opacity: out(P(t, z + .3, .6)) });
  for(const [g, s] of [[gD, A('p2') + .15], [gT, c]]) { const x=out(P(t, s, .5)); css(g, { opacity: x, transform: `translateY(${mix(14, 0, x)}px)` }); }
  $('#w1').setAttribute('d', wave(600, 9, 420, t * 1.3) + ' L1940 1100 L-20 1100Z'); $('#w2').setAttribute('d', wave(640, 8, 520, -t * 1.1 + 2));
  const bob=Math.sin(t * 1.5) * 4, sx=mix(-600, 286, out(P(t, z, 1.5)));
  $('#ship').setAttribute('transform', `translate(${sx} ${524 + bob}) rotate(${Math.sin(t * 1.2) * .5} 235 40)`);
  // Container: on deck, lifted by the crane, on the quay, then to the customer's warehouse.
  const L=[A('p1') + .35, .6], M=[L[0] + .6, .6], D=[M[0] + .6, .55], go=[c - .75, 1.0];
  let x=sx + 456, y=484 + bob, hook=0;
  if(t<=M[0]) x=mix(sx + 456, 750, io(P(t, L[0] - .5, .5)));
  if(t>L[0]) { y=mix(484, 330, io(P(t, ...L))); hook=1; }
  if(t>M[0]) x=mix(750, 1140, io(P(t, ...M)));
  if(t>D[0]) { y=mix(330, 520, io(P(t, ...D))); hook=1 - P(t, D[0] + D[1], .3); }
  if(t>go[0]) x=mix(1140, 1650, io(P(t, ...go)));
  $('#box').setAttribute('transform', `translate(${x} ${y})`); $('#boxr').setAttribute('fill', n<=0 ? '#dfe4ec' : TIER[day.tier]);
  const hk=$('#hook line'); hk.setAttribute('x1', x); hk.setAttribute('x2', x); hk.setAttribute('y2', y - 40); $('#hook').setAttribute('opacity', t<L[0] ? P(t, L[0] - .3, .3) : hook);
}

// ---------- two contracts ----------
const con=$('#s-con');
const mk=(x, h, p, par=con) => el('div', { class: 'card', style: `left:${x}px` }, `<h2>${h}</h2><p>${p}</p>`, par);
const cL=mk(210, 'Shipping line', 'What the forwarder pays'), cC=mk(990, 'Customer', 'What the forwarder can bill');
const ROWS=[['Free days at the port', '4', '7'], ['Free days outside', '7', '10'], ['How days count', 'Calendar', 'Working'], ['First daily rate', '$65', '$50']];
const rows=ROWS.map((r, i) => [cL, cC].map((c, j) => el('div', { class: 'row', style: `top:${184 + i * 120}px` }, `<span>${r[0]}</span><b class="num">${r[j + 1]}</b>`, c)));
function drawCon(t) {
  const a=out(P(t, A('p3') - .25, .8)), b=out(P(t, F('p3', .27), .8));
  css(cL, { transform: `translateX(${mix(-240, 0, a)}px)`, opacity: a }); css(cC, { transform: `translateX(${mix(240, 0, b)}px)`, opacity: b });
  const h=F('p3', .66);
  rows.forEach((r, i) => r.forEach((e) => { const x=out(P(t, h + i * .14, .45)); css(e, { background: `rgba(255,213,161,${x * .55})`, boxShadow: `inset 0 0 0 ${2 * x}px rgba(224,108,0,${x * .55})` }); }));
}

// ---------- the number ----------
const num=$('#s-num');
num.innerHTML=`<div id="n0" style="position:absolute;left:160px;right:160px;top:170px"><div style="font-size:40px;color:#a9bcdb">Paid to the shipping line</div><div class="num b" id="n0n" style="font-size:190px;line-height:1.08;letter-spacing:-6px"></div></div>
<div id="nb" style="position:absolute;left:160px;top:520px;width:1600px;height:130px;border-radius:20px"></div>
<div id="nbB" style="position:absolute;background:#c0342a"></div>
<div id="nr" style="position:absolute;left:160px;top:676px"><div style="font-size:34px;color:#a9bcdb">Can be billed to the customer</div><div class="num b" id="nrn" style="font-size:84px;line-height:1.08;letter-spacing:-2px;color:#8fb8f6"></div></div>
<div id="nl" style="position:absolute;color:#fff;white-space:nowrap"><div id="nll" style="font-size:34px;color:#ffc9c2">Lost</div><div class="num b" id="nln" style="font-size:84px;letter-spacing:-2px;line-height:1.08"></div></div>`;
function drawNum(t) {
  const s=A('p4'), split=F('p4', .68), lost=A('p5'), full=Z('p5') - .55;
  css($('#n0'), { opacity: out(P(t, s - .1, .5)) * (1 - P(t, full - .1, .3)) }); $('#n0n').textContent=usd(2625 * out(P(t, s + .8, 2.6)));
  const W=1600, wA=W * 870 / 2625, grow=io(P(t, s + .7, 1.7)), sp=io(P(t, split, .9)), f=io(P(t, full, .75));
  css($('#nb'), { width: `${mix(W * grow, wA, sp)}px`, background: sp>0 ? '#4688ec' : '#dfe4ec', opacity: 1 - P(t, full, .25) });
  const bx=160 + wA + 16, bw=W - wA - 16;
  css($('#nbB'), { left: `${mix(160 + mix(W, wA, sp) + 16 * sp, -30, f)}px`, top: `${mix(520, -30, f)}px`, width: `${mix(W - mix(W, wA, sp) - 16 * sp, 1980, f)}px`, height: `${mix(130, 1140, f)}px`, borderRadius: `${mix(20, 0, f)}px`, opacity: sp>0 ? 1 : 0 });
  css($('#nr'), { opacity: out(P(t, split + .35, .5)) * (1 - P(t, full, .25)) }); $('#nrn').textContent=usd(870 * out(P(t, split + .35, 1.1)));
  $('#nln').textContent=usd(1755 * out(P(t, lost + .1, 1.7)));
  css($('#nln'), { fontSize: `${mix(84, 300, f)}px`, letterSpacing: `${mix(-2, -10, f)}px` }); css($('#nll'), { fontSize: `${mix(34, 60, f)}px` });
  const w=$('#nl').offsetWidth || bw; css($('#nl'), { opacity: out(P(t, lost, .5)), left: `${mix(bx, 960 - w / 2, f)}px`, top: `${mix(676, 330, f)}px` });
}

// ---------- logo (opening and close) ----------
const LOGO=(k) => `<svg width="1920" height="1080" style="position:absolute;inset:0"><path class="lw" fill="none" stroke="#2a5cab" stroke-width="3" stroke-opacity=".7"/></svg>
<div class="lg" style="position:absolute;left:0;right:0;top:${k ? 300 : 330}px;display:flex;justify-content:center;align-items:center;gap:44px"><svg width="190" height="190" viewBox="0 0 24 24"><rect class="lr" width="24" height="24" rx="5" fill="#0C66E4"/><path class="l1" d="M3 15c3-3 6-3 9 0s6 3 9 0" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" pathLength="1" stroke-dasharray="1.01"/><path class="l2" d="M12 4v8" stroke="#FFD5A1" stroke-width="2" stroke-linecap="round" pathLength="1" stroke-dasharray="1.01"/></svg><div class="b lt" style="font-size:168px;letter-spacing:-6px;line-height:1">Tidemark</div></div>
<div class="ls" style="position:absolute;left:0;right:0;top:${k ? 562 : 596}px;text-align:center;font-size:54px;color:#c9d8f0">Every day has a receipt.</div>${k ? '<div class="lb" style="position:absolute;left:0;right:0;top:690px;text-align:center;font-size:32px;color:#8ea6cc">Built on Atlassian Forge&ensp;·&ensp;Jira&ensp;·&ensp;Jira Service Management&ensp;·&ensp;Teamwork Graph</div>' : ''}`;
$('#s-logo').innerHTML=LOGO(0); $('#s-end').innerHTML=LOGO(1);
function logoAt(root, t, s, tag) {
  const q=(x) => $(x, root); const r=out(P(t, s, .6)); q('.lr').setAttribute('opacity', r); css(q('.lg').firstChild, { transform: `scale(${mix(.8, 1, r)})` });
  const d1=1.01 * (1 - io(P(t, s + .2, .8))), d2=1.01 * (1 - io(P(t, s + .75, .45)));
  css(q('.l1'), { strokeDashoffset: d1, opacity: d1>1 ? 0 : 1 }); css(q('.l2'), { strokeDashoffset: d2, opacity: d2>1 ? 0 : 1 });
  const x=out(P(t, s + .45, .7)); css(q('.lt'), { opacity: x, transform: `translateX(${mix(-36, 0, x)}px)` }); css(q('.ls'), { opacity: out(P(t, tag, .7)) });
  q('.lw').setAttribute('d', wave(root.id==='s-end' ? 850 : 800, 16, 640, t * .9));
}
const drawLogo=(t) => logoAt($('#s-logo'), t, A('p6') - .55, A('p6') + 1.4);
const drawEnd=(t) => { logoAt($('#s-end'), t, A('z1') - .45, A('z2') + .75); css($('.lb', $('#s-end')), { opacity: out(P(t, A('z1') + .5, .8)) }); };

// ---------- section titles ----------
const TITLES=[['s1', 'Compare the contracts', 'p6'], ['l1', 'See every single day', 's6'], ['c1', 'Answer the customer', 'l6'], ['e1', 'Act before it costs', 'c4'], ['g1', 'Connected to the Teamwork Graph', 'e3'], ['b1', 'Built on Forge', 'g2']];
const th=$('#s-title'); th.innerHTML='<h1></h1><svg width="1920" height="1080" style="position:absolute;inset:0"><path fill="none" stroke="#4688ec" stroke-width="5" stroke-linecap="round"/></svg>';
function drawTitle(t, [next, text, prev]) {
  const s=Z(prev) + .45, e=A(next) - .15, a=out(P(t, s + .3, .45)), q=1 - P(t, e - .5, .25);
  $('h1', th).textContent=text; css($('h1', th), { opacity: a * q, transform: `translateY(${mix(26, 0, a)}px)` });
  const w=io(P(t, s + .3, .9)); const x0=800, x1=800 + 320 * w; let d=''; for(let x=x0; x<=x1; x+=4) d+=`${d ? 'L' : 'M'}${x} ${(618 + 11 * Math.sin((x - x0) / 80 * Math.PI)).toFixed(2)}`;
  const p=$('path', th); p.setAttribute('d', d || 'M0 0'); css(p, { opacity: w>0 ? q : 0 });
}

// ---------- the app: real captures, framed ----------
const FW=1600, FH=880, SRC=shots.app, imgs={};
for(const n of Object.keys(SRC)) { const i=el('img', { src: SRC[n].src }, '', $('#imgs')); i.style.width=`${SRC[n].view[0]}px`; i.style.display='none'; imgs[n]=i; }
const bx=(n, k) => SRC[n].boxes[k];
const lab=(b) => ({ x: b.x, y: b.y - 30, width: b.width, height: b.height + 38 });
const mid=(b) => [b.x + b.width / 2, b.y + b.height / 2];
/** Moves a capture down so that `ref` sits where it does in the base capture (the page had scrolled). */
const dyOf=(n, base, ref) => (n===base || !bx(n, ref) || !bx(base, ref) ? 0 : bx(base, ref).y - bx(n, ref).y);
/*
 * SEG: one stretch of app footage.
 *   shots [[t, name, dy]]   cam [[t, {x,y,w}, seconds]] in the page pixels of the first capture
 *   marks [{ on, off, box, tag, tone, below }]   cur [[t, x, y, seconds]]   clicks [t]
 */
const SEG=[
  { s: () => A('s1') - .35, e: () => A('l1') - 1.95, make: () => {
    const B='sim-clean', dy=dyOf('sim-fix1', B, 'terms'), cell=mid(bx(B, 'cell')), free=mid(bx(B, 'free')), fr=mid(bx(B, 'fixrun')), ap=bx('sim-fix1', 'apply'), first=bx('sim-fix1', 'first');
    const hov=F('s3', .62), type=F('s4', .30), fix=F('s5', .42);
    return { shots: [[0, B, 0], [hov, 'sim-hover', 0], [A('s4') - .1, B, 0], [type - .5, 'sim-focus', 0], [type, 'sim-free6', 0], [type + .32, 'sim-free5', 0], [type + .64, 'sim-free4', 0], [A('s5') - .55, 'sim-fix0', 0], [fix, 'sim-fix1', dy]],
      cam: [[0, { x: 0, y: 0, w: 1120 }], [A('s1') + .9, { x: 28, y: 404, w: 780 }, 1.7], [A('s2') - .1, { x: 40, y: 478, w: 580 }, 1.1], [A('s3') - .35, { x: 582, y: 420, w: 960 }, 1.5], [F('s3', .55), { x: 640, y: 600, w: 640 }, 1.4], [A('s4') - .3, { x: 30, y: 420, w: 1130 }, 1.3], [F('s4', .55), { x: 590, y: 425, w: 760 }, 1.2], [A('s5') - .4, { x: 560, y: 700, w: 985 }, 1.4], [fix + .2, { x: 590, y: first.y + dy - 185, w: 950 }, 1.2]],
      marks: [{ on: F('s2', .20), off: A('s3') - .45, box: bx(B, 'lineFree'), tag: '4 free days' }, { on: F('s2', .60), off: A('s3') - .45, box: bx(B, 'free'), tag: '7 free days', tone: 'o' }, { on: F('s4', .60), off: A('s5') - .6, box: { x: bx('sim-free4', 'realistic').x, y: bx(B, 'realistic').y, width: bx('sim-free4', 'realistic').width, height: 20 }, tag: 'Typical loss: $585 → $385', below: true }, { on: F('s6', .12), off: Z('s6') + .5, box: { x: first.x, y: first.y + dy, width: 800, height: 112 }, tone: 'g' }],
      cur: [[F('s3', .26), 1180, 1010, 0], [F('s3', .30), cell[0], cell[1], dur.s3 * .3], [A('s4') - .2, cell[0] - 60, cell[1] + 40, .4], [A('s4') + .2, free[0], free[1], type - .75 - A('s4')], [F('s4', .8), free[0] + 160, free[1] + 60, .8], [A('s5') - .1, fr[0], fr[1], fix - A('s5') - .15], [F('s6', .55), ap.x + 30, ap.y + 16 + dy, 1.0]],
      clicks: [type - .5, fix - .05] };
  } },
  { s: () => A('l1') - .35, e: () => A('l3') - .35, make: () => ({ shots: [[0, 'issue', 0]], cam: [[0, { x: 0, y: 0, w: 985 }], [F('l1', .55), { x: 30, y: 372, w: 920 }, 1.7]], marks: [{ on: A('l2') + .05, off: F('l2', .36), box: lab(bx('issue', 'line')), pad: 8, tag: 'Paid', below: true }, { on: F('l2', .36), off: F('l2', .72), box: lab(bx('issue', 'cust')), pad: 8, tag: 'Can be billed', tone: 'g', below: true }, { on: F('l2', .72), off: A('l3') - .5, box: { ...lab(bx('issue', 'line')), x: bx('issue', 'gap').x }, pad: 8, tag: 'Lost', tone: 'r', below: true }], cur: [], clicks: [] }) },
  { s: () => A('l3') - .4, e: () => A('l6') - .4, make: () => {
    const B='led-base', dr=dyOf('led-receipt', B, 'ledger'), dw=dyOf('led-why', B, 'ledger'), d=mid(bx(B, 'day')), g=mid(bx(B, 'why')), click=F('l3', .93), why=F('l5', .16), lr=bx(B, 'lineRow'), rl=bx('led-receipt', 'rline'), rc=bx('led-receipt', 'rcust'), dg=bx('led-why', 'dialog');
    return { shots: [[0, B, 0], [click, 'led-receipt', dr], [A('l5') - .55, B, 0], [why, 'led-why', dw]],
      cam: [[0, { x: 40, y: bx(B, 'strips').y - 190, w: 900 }], [click + .1, { x: 664, y: rl.y + dr - 22, w: 900 }, 1.3], [A('l5') - .5, { x: 700, y: bx(B, 'gap').y - 120, w: 860 }, 1.1], [why + .1, { x: 333, y: dg.y + dw - 22, w: 920 }, 1.2]],
      marks: [{ on: F('l3', .22), off: F('l3', .43), box: { x: 226, y: lr.y, width: 94, height: 24 }, tag: 'Free', below: false }, { on: F('l3', .43), off: F('l3', .70), box: { x: 326, y: lr.y, width: 214, height: 24 }, tag: 'Charged', tone: 'r', below: false }, { on: A('l4') + .15, off: F('l4', .33), box: { ...rl, y: rl.y + dr }, pad: 4 }, { on: F('l4', .33), off: F('l4', .62), box: { ...rc, y: rc.y + dr }, pad: 4, tone: 'g' }],
      cur: [[F('l3', .55), 760, d[1] + 210, 0], [F('l3', .58), d[0], d[1], dur.l3 * .32], [A('l5') - .4, 1000, g[1] + 190, .1], [A('l5') - .2, g[0] - 120, g[1], why - A('l5') + .1]], clicks: [click - .02, why - .02] };
  } },
  { s: () => A('l6') - .45, e: () => A('c1') - 1.95, make: () => { const m=mid(bx('bill0', 'mark')), c=F('l6', .42), b=bx('bill1', 'billing'); return { shots: [[0, 'bill0', 0], [c + .1, 'bill1', 0]], cam: [[0, { x: 26, y: 366, w: 930 }], [c + .45, { x: 30, y: 372, w: 760 }, 1.2]], marks: [{ on: c + .8, off: Z('l6') + .6, box: b, pad: 4, tag: 'Bill frozen, with its fingerprint', tone: 'g', below: true }], cur: [[A('l6'), 760, 700, 0], [A('l6') + .1, m[0], m[1], c - A('l6') - .2]], clicks: [c] }; } },
  { s: () => A('c2') - .5, e: () => A('c3') - .4, make: () => { const a=mid(bx('por3', 'd1')), b=mid(bx('por4', 'd2')), st=mid(bx('por1', 'start')), t0=A('c2') + .15, t1=F('c2', .40), t2=t1 + .5, w=F('c2', .66), sb=mid(bx('por5', 'submit')); return { shots: [[0, 'por1', 0], [t0, 'por2', 0], [t1, 'por3', 0], [t2, 'por4', 0], [w, 'por5', 0]], cam: [[0, { x: 16, y: 541, w: 900 }], [t1 - .3, { x: 330, y: 610, w: 640 }, .8], [w - .35, { x: 16, y: 541, w: 900 }, 1.0]], marks: [], cur: [[A('c2') - .45, 300, 960, 0], [A('c2') - .4, st[0], st[1], .5], [t0 + .15, a[0], a[1], t1 - t0 - .2], [t1 + .15, b[0], b[1], .3], [w + .1, sb[0], sb[1], Z('c2') - w - .1]], clicks: [t0, t1, t2, Z('c2') + .05] }; } },
  { s: () => A('c3') - .45, e: () => A('c4') - .35, make: () => { const r=mid(bx('dec0', 'reject')), c=F('c3', .36), sub=mid(bx('dec2', 'submit')), c2=F('c3', .74), row=bx('dec0', 'row'), row3=bx('dec3', 'row'); return { shots: [[0, 'dec0', 0], [c, 'dec2', 0], [c2, 'dec3', 0]], cam: [[0, { x: 30, y: 396, w: 905 }], [c + .05, { x: 90, y: 446, w: 790 }, .9], [c2 + .1, { x: 30, y: 396, w: 905 }, .9]], marks: [{ on: A('c3') + .2, off: c - .35, box: row, pad: 2, tag: 'From the customer portal', below: false }, { on: c2 + .7, off: Z('c3') + .5, box: row3, pad: 2, tag: 'Decided, and the reply sent', tone: 'g', below: false }], cur: [[A('c3') + .1, 500, 690, 0], [A('c3') + .5, r[0], r[1], c - A('c3') - .65], [c + .5, sub[0], sub[1], c2 - c - .65]], clicks: [c - .02, c2 - .02] }; } },
  { s: () => A('c4') - .4, e: () => A('e1') - 1.95, make: () => ({ shots: [[0, 'req', 0]], cam: [[0, { x: 150, y: 566, w: 790 }], [A('c4') + .3, { x: 160, y: 566, w: 740 }, 2.6]], marks: [], cur: [], clicks: [] }) },
  { s: () => A('e1') - .35, e: () => A('g1') - 1.95, make: () => { const y=bx('exp', 'float').y, c=bx('warn', 'card'); return ({ shots: [[0, 'exp', 0], [A('e3') - .1, 'warn', 0]], cam: [[0, { x: 20, y: y - 150, w: 1530 }], [A('e1b') - .3, { x: 36, y: y - 38, w: 800 }, 1.3], [A('e2') + .7, { x: 800, y: y - 27, w: 745 }, 1.4], [F('e2', .52), { x: 655, y: y + 92, w: 885 }, 1.3], [A('e3') - .1, { x: 26, y: c.y - 12, w: 912 }, .01]], marks: [{ on: A('e1b'), off: A('e2') + .5, box: bx('exp', 'float'), tag: 'Paid out, not yet recovered', below: true }, { on: F('e2', .28), off: F('e2', .55), box: bx('exp', 'risk'), tone: 'r' }], cur: [], clicks: [] }); } },
  { s: () => A('g2') - .5, e: () => A('b1') - 1.95, make: () => { const y=bx('led-base', 'graph').y, c=bx('graph', 'card'); return ({ shots: [[0, 'led-base', 0], [F('g2', .62), 'graph', 0]], cam: [[0, { x: 30, y: y - 257, w: 1140 }], [A('g2') + .1, { x: 40, y: y - 137, w: 860 }, 1.4], [F('g2', .62), { x: 30, y: Math.min(c.y - 170, 1300 - 506), w: 920 }, .01]], marks: [{ on: A('g2') + 1.0, off: F('g2', .58), box: { ...bx('led-base', 'graph'), width: 780 }, pad: 2, tag: 'Read back from the Teamwork Graph', below: true }], cur: [], clicks: [] }); } },
];
SEG.forEach((g) => { g.d=g.make(); });
const TONE={ b: ['#0c66e4', '12,102,228', '#0a1c3a'], o: ['#e06c00', '224,108,0', '#b45309'], r: ['#c0342a', '192,52,42', '#a62b22'], g: ['#1f845a', '31,132,90', '#196b49'] };
const ov=$('#ov'), POOL=[0, 1, 2, 3].map(() => ({ r: el('div', { class: 'ring' }, '', ov), g: el('div', { class: 'tag' }, '', ov) }));
function drawApp(t, seg) {
  const { shots: SH, cam, marks, cur, clicks }=seg.d; const c=keys(t, cam); const k=FW / c.w, X=(x) => (x - c.x) * k, Y=(y) => (y - c.y) * k;
  let on=0; SH.forEach(([s], i) => { if(t>=s) on=i; });
  for(const n of Object.keys(imgs)) imgs[n].style.display='none';
  for(const i of [on - 1, on]) { if(i<0) continue; const [s, n, dy]=SH[i]; if(i===on - 1 && (P(t, SH[on][0], .16)>=1 || SH[on][1]===n)) continue; const im=imgs[n]; $('#imgs').appendChild(im); css(im, { display: 'block', opacity: i===0 || i===on - 1 || SH[on - 1]?.[1]===n ? 1 : P(t, s, .16), transform: `matrix(${k},0,0,${k},${-c.x * k},${(dy - c.y) * k})` }); }
  POOL.forEach((m, i) => {
    const d=marks[i]; if(!d) { css(m.r, { opacity: 0 }); css(m.g, { opacity: 0 }); return; }
    const a=out(P(t, d.on, .35)) * (1 - P(t, d.off, .25)), [col, rgb, bg]=TONE[d.tone ?? 'b'], pad=(d.pad ?? 2) * 1.0 * Math.max(1, k * .8) + 4;
    const x=X(d.box.x) - pad, y=Y(d.box.y) - pad, w=d.box.width * k + pad * 2, h=d.box.height * k + pad * 2;
    css(m.r, { opacity: a, left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, borderColor: col, boxShadow: `0 0 0 6px rgba(${rgb},.15)` });
    m.g.textContent=d.tag ?? ''; css(m.g, { opacity: d.tag ? a : 0, background: bg, left: `${x}px`, top: `${d.below ? y + h + 14 : y - 66}px`, transform: `translateY(${mix(d.below ? -8 : 10, 0, a)}px)` });
  });
  if(cur.length && t>=cur[0][0]) { let px=cur[0][1], py=cur[0][2]; for(const [s, x, y, d] of cur.slice(1)) { const g=io(P(t, s, Math.max(.01, d))); if(g<=0) break; const arc=Math.sin(Math.PI * g) * Math.min(26, Math.hypot(x - px, y - py) * .08); px=mix(px, x, g); py=mix(py, y, g) - arc; } css($('#cur'), { opacity: P(t, cur[0][0], .3), left: `${X(px) - 6}px`, top: `${Y(py) - 3}px` });
    const hit=clicks.filter((x) => t>=x).pop(), r=hit===undefined ? 1 : P(t, hit, .5); css($('#rip'), { opacity: (1 - r) * .8, left: `${X(px) - 40}px`, top: `${Y(py) - 40}px`, transform: `scale(${mix(.25, 1.15, out(r))})` });
  } else { css($('#cur'), { opacity: 0 }); css($('#rip'), { opacity: 0 }); }
}

// ---------- privacy: one shipment, two views ----------
const prv=$('#s-priv');
const pL=mk(210, 'The forwarder sees', 'Shipment MRDN-LAX-24117', prv), pC=mk(990, 'The customer sees', 'Shipment MRDN-LAX-24117', prv);
const PR=[['Paid to the shipping line', '$2,625', 1], ['Billed to the customer', '$870', 0], ['The loss', '$1,755', 1], ['Every charged day', 'Yes', 0]];
const prs=PR.map((r, i) => [el('div', { class: 'row', style: `top:${184 + i * 120}px` }, `<span>${r[0]}</span><b class="num">${r[1]}</b>`, pL), el('div', { class: 'row', style: `top:${184 + i * 120}px` }, `<span>${r[2] ? r[0] : r[0].replace('Billed to the customer', 'What they owe')}</span><b class="num">${r[2] ? '' : r[1]}</b>`, pC)]);
function drawPriv(t) {
  const a=out(P(t, A('c1') - .25, .8)), b=out(P(t, A('c1') + .15, .8)); css(pL, { transform: `translateX(${mix(-240, 0, a)}px)`, opacity: a }); css(pC, { transform: `translateX(${mix(240, 0, b)}px)`, opacity: b });
  PR.forEach((r, i) => { const [l, c]=prs[i]; const own=out(P(t, F('c1', .50) + (i>1 ? .25 : 0), .5)), hid=out(P(t, F('c1', .78), .5));
    if(r[2]) { css(c, { background: `rgba(20,34,59,${.06 + .05 * hid})` }); css(c.firstChild, { opacity: 1 - hid }); c.lastChild.innerHTML=hid>.02 ? `<svg width="44" height="44" viewBox="0 0 24 24" style="opacity:${hid};display:block"><rect x="5" y="11" width="14" height="9" rx="2" fill="#5b6b84"/><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="#5b6b84" stroke-width="2.2"/></svg>` : ''; css(l, { boxShadow: `inset 0 0 0 ${2 * hid}px rgba(192,52,42,${hid * .5})`, background: `rgba(192,52,42,${hid * .07})` }); }
    else { css(c, { background: `rgba(12,102,228,${own * .09})`, boxShadow: `inset 0 0 0 ${2 * own}px rgba(12,102,228,${own * .45})` }); } });
}

// ---------- Teamwork Graph ----------
const gr=$('#s-graph'); gr.innerHTML='<svg width="1920" height="1080" viewBox="0 0 1920 1080" style="position:absolute;inset:0"></svg>';
const gs=$('svg', gr);
const NODES=[{ id: 'ship', x: 1130, y: 385, r: 104, t: 'Shipment', u: 'MRDN-LAX-24117', c: '#0c66e4' }, { id: 'issue', x: 1560, y: 385, r: 84, t: 'Jira issue', u: 'TDM-1', c: '#24508f' }, { id: 'c1', x: 880, y: 742, r: 72, t: 'Container', u: 'MRDU9261111', c: '#1b4a8f' }, { id: 'c2', x: 1130, y: 742, r: 72, t: 'Container', u: 'MRDU9903844', c: '#1b4a8f' }, { id: 'c3', x: 1380, y: 742, r: 72, t: 'Container', u: 'MRDU7381680', c: '#1b4a8f' }];
const EDGES=[['ship', 'issue'], ['ship', 'c1'], ['ship', 'c2'], ['ship', 'c3']];
gs.innerHTML=`<g id="gv"><rect x="130" y="250" width="430" height="600" rx="26" fill="#102a54" stroke="#ffd5a1" stroke-width="4"/><text x="345" y="322" text-anchor="middle" class="gt" font-size="38">Stays in Tidemark</text>${['Amounts paid', 'Daily rates', 'Contract terms', 'Losses'].map((x, i) => `<g class="gk"><rect x="172" y="${368 + i * 112}" width="346" height="86" rx="14" fill="#1a3a6c"/><text x="198" y="${422 + i * 112}" class="gu" font-size="31">${x}</text></g>`).join('')}</g>
<text x="1230" y="222" text-anchor="middle" class="gt" font-size="38" id="gh">Atlassian Teamwork Graph</text>
${EDGES.map((e, i) => `<line id="ge${i}" stroke="#8fb8f6" stroke-width="5" stroke-linecap="round"/>`).join('')}
${NODES.map((n) => `<g id="gn-${n.id}"><circle r="${n.r}" fill="${n.c}" stroke="#8fb8f6" stroke-width="4"/><text y="${n.r + 40}" text-anchor="middle" class="gt" font-size="29">${n.t}</text><text y="${n.r + 73}" text-anchor="middle" class="gm" font-size="25">${n.u}</text>${n.id==='issue' ? '<path d="M-26 -2l18 19 34 -38" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>' : n.id==='ship' ? '<g transform="translate(0 6)"><path d="M-52 0h104l-14 28h-68c-12 0-20-12-22-28z" fill="#fff"/><rect x="-24" y="-22" width="24" height="18" rx="2" fill="#ffd5a1"/><rect x="4" y="-22" width="24" height="18" rx="2" fill="#fff"/><rect x="-10" y="-44" width="24" height="18" rx="2" fill="#fff"/></g>' : '<g><rect x="-38" y="-22" width="76" height="44" rx="5" fill="#fff"/><path d="M-22 -12v24M-7 -12v24M8 -12v24M23 -12v24" stroke="#1b4a8f" stroke-width="5"/></g>'}</g>`).join('')}`;
function drawGraph(t) {
  const s=A('g1'); const nodeAt={ ship: F('g1', .48), c1: F('g1', .60), c2: F('g1', .64), c3: F('g1', .68), issue: F('g1', .82) };
  $('#gh').setAttribute('opacity', out(P(t, F('g1', .18), .6)));
  NODES.forEach((n) => { const a=out(P(t, nodeAt[n.id], .6)); const e=$(`#gn-${n.id}`); e.setAttribute('transform', `translate(${n.x} ${n.y + Math.sin(t * 1.1 + n.x) * 5}) scale(${mix(.5, 1, a)})`); e.setAttribute('opacity', a); });
  EDGES.forEach(([a, b], i) => {
    const p=NODES.find((n) => n.id===a), q=NODES.find((n) => n.id===b), k=io(P(t, nodeAt[b] + .1, .6)), y1=p.y + Math.sin(t * 1.1 + p.x) * 5, y2=q.y + Math.sin(t * 1.1 + q.x) * 5, down=q.y>p.y + 50;
    // Lines to the containers start below the shipment's two lines of text.
    const sx=down ? p.x + Math.sign(q.x - p.x) * 70 : p.x + p.r + 12, sy=down ? y1 + p.r + 94 : y1, d=Math.hypot(q.x - sx, y2 - sy) || 1, ex=q.x - (q.x - sx) / d * (q.r + 10), ey=y2 - (y2 - sy) / d * (q.r + 10), L=$(`#ge${i}`);
    L.setAttribute('x1', sx); L.setAttribute('y1', sy); L.setAttribute('x2', mix(sx, ex, k)); L.setAttribute('y2', mix(sy, ey, k)); L.setAttribute('opacity', k>.03 ? 1 : 0);
  });
  $('#gv').setAttribute('opacity', out(P(t, s - .1, .7)));
  document.querySelectorAll('.gk').forEach((e, i) => e.setAttribute('opacity', out(P(t, s + .15 + i * .14, .5))));
}

// ---------- how it is built ----------
const arc=$('#s-arch');
const BX=[['Project page', 'Simulator, ledger, exposure', 120, 170, 470, 'jira'], ['Issue panel', 'Evidence ledger', 120, 320, 470, 'jira'], ['Customer portal', 'Jira Service Management', 120, 640, 470, 'portal'], ['Team function', 'Costs, terms and decisions', 700, 245, 470, 'ops'], ['Portal function', 'Customer data only', 700, 640, 470, 'pfn'], ['Pricing engine', 'Every day, every rule', 1290, 170, 500, 'eng'], ['Forge SQL', 'Shipments, terms, receipts', 1290, 405, 500, 'sql'], ['Teamwork Graph', 'Facts only, no prices', 1290, 640, 500, 'twg']];
arc.innerHTML=`<svg width="1920" height="1080" style="position:absolute;inset:0">${['M590 230H645V305H700', 'M590 380H645V305H700', 'M590 700H700', 'M1170 290H1230V230H1290', 'M1170 320H1230V465H1290', 'M1170 305H1250V700H1290', 'M1170 700H1215V480H1290'].map((d) => `<path class="ar" d="${d}" pathLength="1" fill="none" stroke="#6f9be0" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1.01"/>`).join('')}</svg>` + BX.map(([h, p, x, y, w, id]) => `<div class="abx" id="ab-${id}${h[0]}" style="left:${x}px;top:${y}px;width:${w}px"><b>${h}</b><span>${p}</span></div>`).join('') + '<div id="wall" style="position:absolute;left:96px;width:1098px;top:548px;border-top:5px dashed #ffd5a1"></div><div id="wallt" style="position:absolute;left:700px;top:492px;font-size:30px;font-weight:600;color:#ffd5a1">Costs never cross this line</div><div id="facts" style="position:absolute;left:120px;right:120px;top:806px;display:flex;justify-content:space-between"></div>';
$('#facts').innerHTML=[['0', 'outside servers'], ['540+', 'automated tests'], ['58', 'cases worked out by hand']].map(([a, b]) => `<div style="display:flex;align-items:baseline;gap:18px"><b class="num" style="font-size:74px;letter-spacing:-2px">${a}</b><span style="font-size:32px;color:#b9c8e2">${b}</span></div>`).join('');
const abx=[...arc.querySelectorAll('.abx')], ars=[...arc.querySelectorAll('.ar')];
function drawArch(t) {
  const s=A('b1'), when=[s + .1, s + .25, s + .55, s + .4, s + .7, F('b1', .42), F('b1', .74), s + 1.0]; const hot=[0, 0, P(t, A('b2'), .4) * (1 - P(t, A('b3'), .4)), 0, P(t, A('b2'), .4) * (1 - P(t, A('b3'), .4)), P(t, F('b1', .42), .4) * (1 - P(t, F('b1', .74), .3)), P(t, F('b1', .74), .4) * (1 - P(t, A('b2'), .3)), 0];
  abx.forEach((e, i) => { const a=out(P(t, when[i] - (i>4 && i<7 ? 1.6 : 0), .6)); css(e, { opacity: a, transform: `translateY(${mix(20, 0, a)}px)`, borderColor: `rgba(${hot[i]>0 ? '255,213,161' : '111,155,224'},${mix(.55, 1, hot[i])})`, boxShadow: `0 0 0 ${8 * hot[i]}px rgba(255,213,161,.18)` }); });
  ars.forEach((e, i) => { const k=io(P(t, s + .9 + i * .1, .7)); css(e, { strokeDashoffset: 1.01 * (1 - k), opacity: k>0 ? .9 : 0 }); });
  const w=io(P(t, F('b2', .45), .9)); css($('#wall'), { width: `${1098 * w}px`, opacity: w>0 ? 1 : 0 }); css($('#wallt'), { opacity: out(P(t, F('b2', .62), .5)) });
  [...$('#facts').children].forEach((e, i) => { const a=out(P(t, [A('b3') + .1, F('b3', .30), F('b3', .52)][i], .6)); css(e, { opacity: a, transform: `translateY(${mix(18, 0, a)}px)` }); });
}

// ---------- timeline ----------
const SC=[['#s-intro', 0, T0() + .2, drawIntro, .6], ['#s-open', T0() - .25, A('p3') - .3, drawOpen, .5], ['#s-con', A('p3') - .55, A('p4') - .2, drawCon, .35], ['#s-num', A('p4') - .4, A('p6') - .5, drawNum, .35], ['#s-logo', A('p6') - .75, Z('p6') + .6, drawLogo, .45]];
SEG.forEach((g) => SC.push(['#s-app', g.s(), g.e(), (t) => drawApp(t, g), .4]));
SC.push(['#s-priv', A('c1') - .4, A('c2') - .3, drawPriv, .35], ['#s-graph', A('g1') - .4, A('g2') - .25, drawGraph, .35], ['#s-arch', A('b1') - .4, A('z1') - .55, drawArch, .35], ['#s-end', A('z1') - .85, 1e9, drawEnd, .45]);
TITLES.forEach((x) => SC.push(['#s-title', Z(x[2]) + .35, A(x[0]) - .1, (t) => drawTitle(t, x), .3]));
SC.sort((a, b) => a[1] - b[1]);
const IDS=[...new Set(SC.map((s) => s[0]))];
const chunks=(l) => { const [s, e]=at[l.id], parts=l.cap.split('|'), len=parts.map((p) => p.length + 8), tot=len.reduce((a, b) => a + b); let u=s; return parts.map((p, i) => { const d=(e - s) * len[i] / tot, r=[u, i===parts.length - 1 ? e + .3 : u + d, p]; u+=d; return r; }); };
const CAPLIST=lines.flatMap(chunks);
window.CAPS=() => CAPLIST;
window.seek=(t) => {
  // Two scenes that use the same element never overlap by design; the later one wins.
  const act=new Map(); SC.forEach((s, i) => { if(t>=s[1] && t<s[2] + .02) act.set(s[0], [s, i]); });
  for(const id of IDS) { const a=act.get(id), n=$(id); if(!a) { css(n, { display: 'none' }); continue; } const [s, i]=a; // App scenes that follow each other keep the frame on screen and fade only its contents.
    const app=id==='#s-app', joined=app && SC.some((o) => o[0]===id && o!==s && o[1]<s[1] && o[2]>=s[1] - .3), k=P(t, s[1], s[4]);
    css(n, { display: 'block', zIndex: i + 1, opacity: i===0 || joined ? 1 : k }); if(app) for(const q of ['#imgs', '#ov']) css($(q), { opacity: joined ? io(k) : 1 }); s[3](t); }
  const c=CAPLIST.find(([a, b]) => t>=a - .08 && t<b); css($('#cap'), { opacity: c ? 1 : 0 }); $('#cap span').textContent=c ? c[2] : '';
  css($('#fade'), { opacity: Math.max(1 - P(t, 0, .7), P(t, window.TOTAL - .9, .8)) });
};
window.READY=Promise.all([...document.images].map((i) => i.decode().catch(() => null))).then(() => document.fonts.ready).then(() => true);

// ---------- sound cues for audio.py ----------
window.CUES=() => {
  const c=[]; let last=0;
  for(let t=T0(); t<A('p3'); t+=1 / 120) { const n=Math.ceil(litDays(t)); for(; last<n; last++) c.push({ k: 'tick', t, v: DAYS[last].tier }); }
  const w=(t) => c.push({ k: 'whoosh', t });
  c.push({ k: 'rise', t: .3 }); w(A('i2') - .4); w(T0() - .3); w(A('p3') - .35); w(A('p4') - .3); c.push({ k: 'split', t: F('p4', .68) }, { k: 'boom', t: Z('p5') - .25 }); w(A('p6') - .7); c.push({ k: 'chime', t: A('p6') + .15 });
  TITLES.forEach((x) => { w(Z(x[2]) + .4); w(A(x[0]) - .35); });
  SEG.forEach((g) => { g.d.marks.forEach((m) => c.push({ k: 'pop', t: m.on })); g.d.clicks.forEach((t) => c.push({ k: 'click', t })); });
  ['ship', 'c1', 'c2', 'c3', 'issue'].forEach((n, i) => c.push({ k: 'node', t: F('g1', [.48, .60, .64, .68, .82][i]), v: i }));
  w(A('z1') - .8); c.push({ k: 'chime', t: A('z2') + .1 });
  return c.sort((a, b) => a.t - b.t);
};
