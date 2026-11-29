import { useEffect, useState } from 'react';

// Diverging scale for the heatmap: neutral midpoint → loss pole (warm) or gain pole (cool),
// interpolated in OKLab so equal steps look equal. Poles come from CSS variables, so the scale
// follows the Jira theme (light/dark) without code changes.

type RGB=[number, number, number];
type Lab=[number, number, number];

function hexToRgb(hex: string): RGB {
  const h=hex.trim().replace('#', '');
  const full=h.length===3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  const n=parseInt(full, 16);
  return [(n>>16) & 255, (n>>8) & 255, n & 255];
}

const toLin=(c: number) => {
  const v=c / 255;
  return v<=0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const fromLin=(v: number) => {
  const c=v<=0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, c)) * 255);
};

function rgbToOklab([r, g, b]: RGB): Lab {
  const lr=toLin(r);
  const lg=toLin(g);
  const lb=toLin(b);
  const l=Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m=Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s=Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function oklabToRgb([L, a, b]: Lab): RGB {
  const l=(L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m=(L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s=(L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [fromLin(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), fromLin(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), fromLin(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}

export interface Diverging {
  /** Colour for a value in [-1, 1]; 0 is the neutral midpoint. */
  at(t: number): string;
  loss: string;
  gain: string;
  mid: string;
}

export function makeDiverging(loss: string, gain: string, mid: string): Diverging {
  const L=rgbToOklab(hexToRgb(loss));
  const G=rgbToOklab(hexToRgb(gain));
  const M=rgbToOklab(hexToRgb(mid));
  const mix=(a: Lab, b: Lab, t: number): Lab => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const css=([r, g, b]: RGB) => `rgb(${r} ${g} ${b})`;
  return {
    loss,
    gain,
    mid,
    at(t) {
      const c=Math.max(-1, Math.min(1, t));
      if(c===0) return css(oklabToRgb(M));
      // A gentle floor keeps the smallest non-zero gaps distinguishable from exactly zero.
      const k=0.18 + 0.82 * Math.abs(c);
      return css(oklabToRgb(mix(M, c>0 ? L : G, k)));
    },
  };
}

function readVar(name: string, fallback: string): string {
  const v=getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return /^#[0-9a-f]{3,8}$/i.test(v) ? v : fallback;
}

/** The heatmap scale for the current theme; updates when Jira switches light/dark. */
export function useDiverging(): Diverging {
  const read=() => makeDiverging(readVar('--tm-loss', '#ae2e24'), readVar('--tm-gain', '#1558bc'), readVar('--tm-mid', '#eef0f2'));
  const [scale, setScale]=useState<Diverging>(read);
  useEffect(() => {
    const obs=new MutationObserver(() => setScale(read()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-mode', 'data-theme', 'style', 'class'] });
    return () => obs.disconnect();
  }, []);
  return scale;
}
