// Charts drawn by hand in SVG/HTML: no chart library, every colour a token or a validated palette value.
import { useRef, useState, type KeyboardEvent } from 'react';
import type { Attribution, ChargeScope, CustomerContainerView, GapResult, Receipt } from '@tidemark/core';
import { money } from './ui';

// ---------- day strips ----------

/** What the strip needs from a day: full receipts (ops) and customer days (portal) both fit. */
export type DayLike=Pick<Receipt, 'date' | 'status' | 'tierIndex' | 'amountMinor' | 'explanation'>;

export interface StripRow<R extends DayLike=Receipt> {
  id: string;
  label: string;
  side: 'line' | 'customer';
  scope: ChargeScope;
  receipts: Map<string, R>;
}

export function rowsFromGap(gap: GapResult): { dates: string[]; rows: StripRow[] } {
  const rows: StripRow[]=[];
  const dates=new Set<string>();
  const scopeName: Record<ChargeScope, string>={ DEMURRAGE: 'Demurrage', DETENTION: 'Detention', COMBINED: 'Combined D&D' };
  for(const [side, ledger] of [['line', gap.lineLedger], ['customer', gap.customerLedger]] as const) {
    for(const ch of ledger.charges) {
      const m=new Map<string, Receipt>();
      for(const r of ch.days) {
        m.set(r.date, r);
        dates.add(r.date);
      }
      rows.push({ id: `${side}:${ch.scope}`, label: `${side==='line' ? 'Line' : 'Customer'} · ${scopeName[ch.scope]}`, side, scope: ch.scope, receipts: m });
    }
  }
  return { dates: [...dates].sort(), rows };
}

/** Customer-only rows for the portal: one row per charge scope, no line side. */
export function rowsFromCustomerView(v: CustomerContainerView): { dates: string[]; rows: StripRow<CustomerContainerView['days'][number]>[] } {
  const scopeName: Record<ChargeScope, string>={ DEMURRAGE: 'Demurrage', DETENTION: 'Detention', COMBINED: 'Combined D&D' };
  const byScope=new Map<ChargeScope, Map<string, CustomerContainerView['days'][number]>>();
  for(const d of v.days) (byScope.get(d.scope) ?? byScope.set(d.scope, new Map()).get(d.scope)!).set(d.date, d);
  const rows=[...byScope.entries()].map(([scope, m]) => ({ id: `customer:${scope}`, label: scopeName[scope], side: 'customer' as const, scope, receipts: m }));
  return { dates: [...new Set(v.days.map((d) => d.date))].sort(), rows };
}

export function dayClass(r: DayLike): string {
  if(r.status==='FREE') return 'tm-day--free';
  if(r.status==='EXCLUDED_OFFDAY' || r.status==='EXCLUDED_HOLIDAY') return 'tm-day--excluded';
  if(r.status==='UNPRICED') return 'tm-day--unpriced';
  const t=r.tierIndex ?? 1;
  return t<=1 ? 'tm-day--t1' : t===2 ? 'tm-day--t2' : 'tm-day--t3';
}

function dayGlyph(r: DayLike): string {
  if(r.status==='CHARGEABLE') return String(Math.min(r.tierIndex ?? 1, 9));
  if(r.status==='EXCLUDED_HOLIDAY') return 'H';
  if(r.status==='EXCLUDED_OFFDAY') return '';
  if(r.status==='UNPRICED') return '?';
  return '';
}

function dayAria(row: { label: string }, r: DayLike, currency?: string): string {
  const amount=r.amountMinor>0 ? `, ${money(r.amountMinor, currency)}` : '';
  // Say why a day is not counted, so the reason never depends on seeing the hatch pattern (L7).
  const what=r.status==='CHARGEABLE' ? `tier ${r.tierIndex}` : r.status==='FREE' ? 'free' : r.status==='UNPRICED' ? 'unpriced' : r.status==='EXCLUDED_HOLIDAY' ? 'not counted (holiday)' : 'not counted (weekly off day)';
  return `${row.label}, ${r.date}, ${what}${amount}`;
}

export function DayStrips<R extends DayLike=Receipt>(props: {
  dates: string[];
  rows: StripRow<R>[];
  activeDate?: string;
  selected?: ReadonlySet<string>;
  currency?: string;
  onDay: (date: string, row: StripRow<R>) => void;
  testId?: string;
}) {
  const { dates, rows }=props;
  // Label the first day, month starts and Mondays, but never two labels within 4 cells (they collide).
  const shown=new Set<number>();
  let last=-99;
  dates.forEach((d, i) => {
    const want=i===0 || d.endsWith('-01') || new Date(`${d}T00:00:00Z`).getUTCDay()===1;
    if(want && i - last>=4) {
      shown.add(i);
      last=i;
    }
  });
  const showDate=(_d: string, i: number) => shown.has(i);
  // Keyboard (L7): one tab stop per strip (roving tabindex). Arrow keys move along a strip and between
  // strips, Home and End jump to its first and last day, Enter or Space opens the day.
  const box=useRef<HTMLDivElement>(null);
  const [cursor, setCursor]=useState<{ ri: number; di: number } | null>(null);
  const has=(ri: number, di: number) => rows[ri]?.receipts.has(dates[di] as string) ?? false;
  const stopOf=(ri: number): number => {
    if(cursor && cursor.ri===ri && has(ri, cursor.di)) return cursor.di;
    const a=props.activeDate ? dates.indexOf(props.activeDate) : -1;
    if(a>=0 && has(ri, a)) return a;
    return dates.findIndex((_d, di) => has(ri, di));
  };
  const onKey=(e: KeyboardEvent<HTMLDivElement>) => {
    const t=e.target as HTMLElement;
    const ri=Number(t.dataset.ri);
    const di=Number(t.dataset.di);
    if(!Number.isInteger(ri) || !Number.isInteger(di) || t.dataset.ri===undefined) return;
    const along=(from: number, step: number) => {
      for(let d=from + step; d>=0 && d<dates.length; d+=step) if(has(ri, d)) return d;
      return di;
    };
    const across=(step: number): [number, number] => {
      for(let r=ri + step; r>=0 && r<rows.length; r+=step) {
        if(has(r, di)) return [r, di];
        // Nearest day of that strip when it has nothing on this date.
        let best=-1;
        dates.forEach((_d, x) => {
          if(has(r, x) && (best<0 || Math.abs(x - di)<Math.abs(best - di))) best=x;
        });
        if(best>=0) return [r, best];
      }
      return [ri, di];
    };
    let next: [number, number] | null=null;
    if(e.key==='ArrowRight') next=[ri, along(di, 1)];
    else if(e.key==='ArrowLeft') next=[ri, along(di, -1)];
    else if(e.key==='Home') next=[ri, along(-1, 1)];
    else if(e.key==='End') next=[ri, along(dates.length, -1)];
    else if(e.key==='ArrowDown') next=across(1);
    else if(e.key==='ArrowUp') next=across(-1);
    if(!next) return;
    e.preventDefault();
    const [nr, nd]=next;
    setCursor({ ri: nr, di: nd });
    box.current?.querySelector<HTMLElement>(`[data-ri="${nr}"][data-di="${nd}"]`)?.focus();
  };
  return (
    <div className="tm-strips" data-testid={props.testId} ref={box} onKeyDown={onKey}>
      <div className="tm-dates" aria-hidden="true">
        <span />
        <div className="tm-dates__cells">
          {dates.map((d, i) => (
            <span key={d} className="tm-dates__cell">
              {showDate(d, i) ? `${Number(d.slice(8))}/${Number(d.slice(5, 7))}` : ''}
            </span>
          ))}
        </div>
      </div>
      {rows.map((row, ri) => (
        <div key={row.id} className="tm-strip" role="group" aria-label={row.label}>
          <span className="tm-strip__label" title={row.label}>
            {row.label}
          </span>
          <div className="tm-strip__cells">
            {dates.map((d, di) => {
              const r=row.receipts.get(d);
              if(!r) return <span key={d} className="tm-day--empty" />;
              const sel=row.side==='customer' && props.selected?.has(d);
              return (
                <button
                  key={d}
                  type="button"
                  className={`tm-day tm-focus ${dayClass(r)} ${sel ? 'tm-day--selected' : ''} ${props.activeDate===d ? 'tm-day--active' : ''}`}
                  onClick={() => {
                    setCursor({ ri, di });
                    props.onDay(d, row);
                  }}
                  onFocus={() => setCursor({ ri, di })}
                  tabIndex={stopOf(ri)===di ? 0 : -1}
                  data-ri={ri}
                  data-di={di}
                  aria-label={dayAria(row, r, props.currency)}
                  aria-pressed={sel || undefined}
                  title={r.explanation}
                  data-testid={`day-${row.id}-${d}`}
                >
                  {dayGlyph(r)}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export function StripLegend() {
  const item=(cls: string, label: string, glyph='') => (
    <span>
      <span className={`tm-legend__swatch tm-day ${cls}`} style={{ display: 'inline-grid', width: 14, height: 14, fontSize: 9 }}>
        {glyph}
      </span>
      {label}
    </span>
  );
  return (
    <div className="tm-legend" aria-label="Legend">
      {item('tm-day--free', 'Free')}
      {item('tm-day--t1', 'Tier 1', '1')}
      {item('tm-day--t2', 'Tier 2', '2')}
      {item('tm-day--t3', 'Tier 3+', '3')}
      {item('tm-day--excluded', 'Not counted (Sunday / holiday H)')}
      {item('tm-day--unpriced', 'No tariff', '?')}
    </div>
  );
}

// ---------- waterfall ("Why?") ----------

/** Horizontal waterfall: each dimension's contribution stacks from 0 to the total gap. */
export function Waterfall({ attribution, testId }: { attribution: Attribution; testId?: string }) {
  const items=attribution.contributions;
  const W=560;
  const labelW=190;
  const valueW=96;
  const plotW=W - labelW - valueW;
  const rowH=34;
  let running=0;
  const steps=items.map((c) => {
    const from=running;
    running+=c.contributionMinor;
    return { ...c, from, to: running };
  });
  const xs=[0, ...steps.map((s) => s.to), attribution.gapMinor];
  const min=Math.min(...xs);
  const max=Math.max(...xs, 1);
  const sx=(v: number) => labelW + ((v - min) / (max - min || 1)) * plotW;
  const H=(steps.length + 1) * rowH + 8;
  return (
    <div data-testid={testId}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Gap of ${money(attribution.gapMinor, attribution.currency)} explained in ${steps.length} parts`}>
        <line x1={sx(0)} x2={sx(0)} y1={0} y2={H} stroke="var(--ds-border, #0b120e24)" />
        {steps.map((s, i) => {
          const y=i * rowH + 6;
          const x1=Math.min(sx(s.from), sx(s.to));
          const w=Math.max(2, Math.abs(sx(s.to) - sx(s.from)));
          const loss=s.contributionMinor>0;
          return (
            <g key={s.dimension} data-testid={`why-${s.dimension}`}>
              <text x={0} y={y + 17} fontSize="13" fill="var(--ds-text, #292a2e)">
                {s.label}
              </text>
              <rect x={x1} y={y + 4} width={w} height={rowH - 14} rx={4} fill={loss ? 'var(--tm-loss)' : 'var(--tm-gain)'} />
              {i<steps.length - 1 && <line x1={sx(s.to)} x2={sx(s.to)} y1={y + rowH - 10} y2={y + rowH + 4} stroke="var(--ds-text-subtlest, #6b6e76)" strokeDasharray="2 2" />}
              <text x={W} y={y + 17} fontSize="13" textAnchor="end" fill="var(--ds-text, #292a2e)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {loss ? '+' : ''}
                {money(s.contributionMinor, attribution.currency)}
              </text>
            </g>
          );
        })}
        <g data-testid="why-total">
          <text x={0} y={steps.length * rowH + 23} fontSize="13" fontWeight="700" fill="var(--ds-text, #292a2e)">
            Total gap
          </text>
          <rect x={Math.min(sx(0), sx(attribution.gapMinor))} y={steps.length * rowH + 10} width={Math.max(2, Math.abs(sx(attribution.gapMinor) - sx(0)))} height={rowH - 14} rx={4} fill="var(--ds-text, #292a2e)" />
          <text x={W} y={steps.length * rowH + 23} fontSize="13" fontWeight="700" textAnchor="end" fill="var(--ds-text, #292a2e)" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {money(attribution.gapMinor, attribution.currency)}
          </text>
        </g>
      </svg>
      <ul className="tm-stack" style={{ gap: 6, paddingLeft: 18, margin: '8px 0 0' }}>
        {items.map((c) => (
          <li key={c.dimension} className="tm-muted" style={{ fontSize: 13 }}>
            {c.humanReason}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- aging bars ----------

export const AGE_KEYS=['0-30', '31-60', '61-90', '91-180', '180+'] as const;

export function AgingBars({ rows, currency, onPick }: { rows: { id: string; name: string; aging: Record<string, number>; total: number }[]; currency: string; onPick?: (id: string) => void }) {
  const max=Math.max(1, ...rows.map((r) => r.total));
  const [hover, setHover]=useState<string | null>(null);
  return (
    <div className="tm-stack" style={{ gap: 10 }}>
      <div className="tm-legend">
        {AGE_KEYS.map((k, i) => (
          <span key={k}>
            <span className="tm-legend__swatch" style={{ background: `var(--tm-age${i + 1})` }} />
            {k} days
          </span>
        ))}
      </div>
      {rows.map((r) => (
        <button key={r.id} type="button" className="tm-btn--subtle tm-focus" style={{ display: 'grid', gridTemplateColumns: '180px 1fr 110px', gap: 12, alignItems: 'center', border: 0, background: 'none', padding: 0, cursor: onPick ? 'pointer' : 'default', textAlign: 'left' }} onClick={() => onPick?.(r.id)} data-testid={`aging-${r.id}`}>
          <span>{r.name}</span>
          <span className="tm-bar-track" style={{ width: `${Math.max(2, (r.total / max) * 100)}%` }}>
            {AGE_KEYS.map((k, i) =>
              (r.aging[k] ?? 0)>0 ? (
                <span
                  key={k}
                  className="tm-bar-seg"
                  style={{ flex: r.aging[k], background: `var(--tm-age${i + 1})`, outline: hover===`${r.id}:${k}` ? '2px solid var(--ds-text, #292a2e)' : undefined }}
                  title={`${r.name}: ${money(r.aging[k] ?? 0, currency)} aged ${k} days`}
                  onMouseEnter={() => setHover(`${r.id}:${k}`)}
                  onMouseLeave={() => setHover(null)}
                />
              ) : null,
            )}
          </span>
          <span className="tm-num" style={{ textAlign: 'right' }}>
            {money(r.total, currency)}
          </span>
        </button>
      ))}
    </div>
  );
}
