import { useMemo, useState, type KeyboardEvent } from 'react';
import type { Heatmap } from '@tidemark/core';
import { useDiverging } from '../shared/color';
import { money } from '../shared/ui';

const CELL=14;
const GAP=1;
const LEFT=44;
const TOP=12;
const BOTTOM=40;

export interface CellInfo {
  xi: number;
  yi: number;
}

/**
 * 31×31 gap heatmap: x = days from discharge to pickup, y = days from pickup to empty return.
 * Diverging colour centred on zero, break-even contour, a marker on the realistic (P80) cell,
 * hover and keyboard navigation (arrow keys, Enter to open).
 */
export function HeatmapChart(props: {
  hm: Heatmap;
  target?: { x: number; y: number };
  renderTooltip: (c: CellInfo) => React.ReactNode;
  onOpen: (c: CellInfo) => void;
}) {
  const { hm }=props;
  const scale=useDiverging();
  const [hover, setHover]=useState<CellInfo | null>(null);
  const [focus, setFocus]=useState<CellInfo | null>(null);
  const nx=hm.x.length;
  const ny=hm.y.length;
  const W=LEFT + nx * (CELL + GAP);
  const H=TOP + ny * (CELL + GAP) + BOTTOM;
  const extent=Math.max(1, ...hm.gap.flat().map(Math.abs));
  const px=(xi: number) => LEFT + xi * (CELL + GAP);
  // y grows upward: return day 0 at the bottom.
  const py=(yi: number) => TOP + (ny - 1 - yi) * (CELL + GAP);

  const contour=useMemo(() => {
    const segs: string[]=[];
    const loss=(xi: number, yi: number) => (hm.gap[yi]?.[xi] ?? 0)>0;
    for(let yi=0; yi<ny; yi++) {
      for(let xi=0; xi<nx; xi++) {
        if(!loss(xi, yi)) continue;
        const x=px(xi) - GAP / 2;
        const y=py(yi) - GAP / 2;
        const s=CELL + GAP;
        if(xi===0 || !loss(xi - 1, yi)) segs.push(`M${x},${y}v${s}`);
        if(xi===nx - 1 || !loss(xi + 1, yi)) segs.push(`M${x + s},${y}v${s}`);
        if(yi===ny - 1 || !loss(xi, yi + 1)) segs.push(`M${x},${y}h${s}`);
        if(yi===0 || !loss(xi, yi - 1)) segs.push(`M${x},${y + s}h${s}`);
      }
    }
    return segs.join('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hm]);

  const shown=hover ?? focus;
  const onKey=(e: KeyboardEvent<SVGSVGElement>) => {
    const cur=focus ?? { xi: props.target?.x ?? 0, yi: props.target?.y ?? 0 };
    const move: Record<string, [number, number]>={ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    const m=move[e.key];
    if(m) {
      e.preventDefault();
      setFocus({ xi: Math.max(0, Math.min(nx - 1, cur.xi + m[0])), yi: Math.max(0, Math.min(ny - 1, cur.yi + m[1])) });
    } else if(e.key==='Enter' || e.key===' ') {
      e.preventDefault();
      props.onOpen(cur);
    } else if(e.key==='Escape') setFocus(null);
  };

  return (
    <div className="tm-heatmap" onMouseLeave={() => setHover(null)}>
      <svg
        viewBox={`0 0 ${W + 8} ${H}`}
        width={W + 8}
        // A keyboard-driven chart, not a table: role "application" (grid would require row/gridcell
        // children, bug-014). The focused cell is announced through the tooltip's role="status".
        role="application"
        aria-roledescription="heatmap"
        tabIndex={0}
        className="tm-focus"
        aria-label={`Gap heatmap. ${hm.stats.lossCells} of ${hm.stats.totalCells} scenarios lose money. Use arrow keys to explore, Enter to open a scenario.`}
        onKeyDown={onKey}
        onFocus={() => !focus && setFocus({ xi: props.target?.x ?? 0, yi: props.target?.y ?? 0 })}
        data-testid="heatmap"
      >
        {hm.gap.map((row, yi) =>
          row.map((g, xi) => (
            <rect
              key={`${xi}-${yi}`}
              className="tm-cell"
              x={px(xi)}
              y={py(yi)}
              width={CELL}
              height={CELL}
              rx={2}
              fill={scale.at(g / extent)}
              onMouseEnter={() => setHover({ xi, yi })}
              onClick={() => props.onOpen({ xi, yi })}
              data-testid={`cell-${hm.x[xi]}-${hm.y[yi]}`}
              data-gap={g}
            />
          )),
        )}
        <path d={contour} fill="none" stroke="var(--ds-text, #292a2e)" strokeWidth={2} strokeLinecap="round" data-testid="contour" />
        {props.target && (
          <g aria-hidden="true">
            <rect x={px(props.target.x) - 3} y={py(props.target.y) - 3} width={CELL + 6} height={CELL + 6} rx={4} fill="none" stroke="var(--ds-text, #292a2e)" strokeWidth={2} strokeDasharray="3 2" />
          </g>
        )}
        {shown && <rect x={px(shown.xi) - 2} y={py(shown.yi) - 2} width={CELL + 4} height={CELL + 4} rx={3} fill="none" stroke="var(--ds-border-focused, #4688ec)" strokeWidth={2} pointerEvents="none" />}
        {hm.x.map((x, xi) =>
          x % 5===0 ? (
            <text key={`x${x}`} x={px(xi) + CELL / 2} y={TOP + ny * (CELL + GAP) + 14} fontSize="11" textAnchor="middle" fill="var(--ds-text-subtlest, #6b6e76)">
              {x}
            </text>
          ) : null,
        )}
        {hm.y.map((y, yi) =>
          y % 5===0 ? (
            <text key={`y${y}`} x={LEFT - 8} y={py(yi) + CELL - 3} fontSize="11" textAnchor="end" fill="var(--ds-text-subtlest, #6b6e76)">
              {y}
            </text>
          ) : null,
        )}
        <text x={LEFT + (nx * (CELL + GAP)) / 2} y={H - 6} fontSize="12" textAnchor="middle" fill="var(--ds-text-subtle, #505258)">
          Days from discharge to pickup →
        </text>
        <text x={12} y={TOP + (ny * (CELL + GAP)) / 2} fontSize="12" textAnchor="middle" fill="var(--ds-text-subtle, #505258)" transform={`rotate(-90 12 ${TOP + (ny * (CELL + GAP)) / 2})`}>
          Days to empty return →
        </text>
      </svg>
      {shown && (
        <div className="tm-tooltip" style={{ left: Math.min(px(shown.xi) + CELL + 12, W - 200), top: Math.max(0, py(shown.yi) - 20) }} role="status" data-testid="heatmap-tooltip">
          {props.renderTooltip(shown)}
        </div>
      )}
      <div className="tm-row" style={{ marginTop: 8 }}>
        <div className="tm-scale" aria-label="Colour scale">
          <span>Customer pays more</span>
          <span className="tm-scale__bar" style={{ background: `linear-gradient(90deg, ${scale.at(-1)}, ${scale.at(-0.5)}, ${scale.at(0)}, ${scale.at(0.5)}, ${scale.at(1)})` }} />
          <span>Forwarder loses up to {money(extent, hm.currency)}</span>
        </div>
        <span className="tm-subtlest">Solid line: break-even · ⬚ realistic dwell (P80)</span>
      </div>
    </div>
  );
}
