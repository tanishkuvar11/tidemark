// Deterministic helpers: every visual is a function of time, so any frame can be drawn on its own.
const $=(s, r=document) => r.querySelector(s);
const clamp=(x, a=0, b=1) => Math.min(b, Math.max(a, x));
const P=(t, a, d) => clamp((t - a) / d);                       // progress from a over d seconds
const io=(x) => (x<.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);  // ease in and out
const out=(x) => 1 - (1 - x) ** 4;                               // ease out
const mix=(a, b, x) => a + (b - a) * x;
const inr=(n) => '₹' + Math.round(n).toLocaleString('en-IN');
const el=(tag, attrs={}, html='', parent=null) => { const svg=['svg', 'path', 'rect', 'circle', 'g', 'text', 'line', 'defs', 'mask', 'clipPath', 'polygon'].includes(tag); const e=svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag); for(const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if(html) e.innerHTML=html; if(parent) parent.appendChild(e); return e; };
const css=(e, o) => { for(const [k, v] of Object.entries(o)) e.style[k]=v; };
/** The Tidemark wave as a path across w, centred on y, with amplitude a and phase ph. */
const wave=(y, a, len, ph, w=1920, step=16) => { let d=''; for(let x=-20; x<=w + 20; x+=step) d+=`${d ? 'L' : 'M'}${x} ${(y + a * Math.sin((x / len) * 2 * Math.PI + ph)).toFixed(2)}`; return d; };
/** Interpolates keyframes [[t,{..}],...] with easing over the gap before each key's `d` seconds. */
const keys=(t, ks) => { let s={ ...ks[0][1] }; for(let i=1; i<ks.length; i++) { const [at, v, d=1]=ks[i]; const x=io(P(t, at, d)); if(x<=0) break; const n={}; for(const k of Object.keys(s)) n[k]=mix(s[k], v[k] ?? s[k], x); s=n; } return s; };
