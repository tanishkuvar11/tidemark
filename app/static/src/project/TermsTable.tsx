import { useEffect, useState } from 'react';
import { currencySymbol, type ChargeRule, type Terms } from '@tidemark/core';
import { Message, money } from '../shared/ui';

const SCOPES: ChargeRule['scope'][]=['DEMURRAGE', 'DETENTION', 'COMBINED'];
const SCOPE_LABEL: Record<ChargeRule['scope'], string>={ DEMURRAGE: 'Demurrage', DETENTION: 'Detention', COMBINED: 'Combined D&D' };

type Side='line' | 'customer';

/**
 * Two-column terms editor: one row per field, Line on the left and Customer on the right, so every
 * difference is visible at a glance. Edits update the working copy; the heatmap recomputes instantly.
 */
export function TermsTable(props: { line: Terms; customer: Terms; type: string; lineReason: string; customerReason: string; onChange: (side: Side, t: Terms) => void; onValidity?: (fieldId: string, ok: boolean) => void }) {
  const { line, customer, type }=props;
  const scopes=SCOPES.filter((s) => line.rules.some((r) => r.scope===s) || customer.rules.some((r) => r.scope===s));
  const ruleOf=(t: Terms, s: ChargeRule['scope']) => t.rules.find((r) => r.scope===s);
  const set=(side: Side, s: ChargeRule['scope'], next: ChargeRule) => {
    const t=side==='line' ? line : customer;
    props.onChange(side, { ...t, rules: t.rules.map((r) => (r.scope===s ? next : r)) });
  };
  const differs=(s: ChargeRule['scope'], f: (r: ChargeRule) => unknown) => {
    const a=ruleOf(line, s);
    const b=ruleOf(customer, s);
    return a && b && JSON.stringify(f(a))!==JSON.stringify(f(b));
  };
  const cell=(side: Side, s: ChargeRule['scope'], render: (r: ChargeRule) => React.ReactNode) => {
    const t=side==='line' ? line : customer;
    const r=ruleOf(t, s);
    // Keyed here: cell() is what the per-side .map returns (bug-015: the key sat on the inner input).
    if(t.mode==='AT_ACTUALS') return <td key={side} className="tm-subtlest">at actuals</td>;
    return <td key={side}>{r ? render(r) : <span className="tm-subtlest">none</span>}</td>;
  };
  const mark=(d: boolean | undefined) => (d ? <span className="tm-visually-hidden"> (differs)</span> : null);
  const rowStyle=(d: boolean | undefined) => (d ? { background: 'var(--ds-background-warning, #fff7d6)' } : undefined);
  const id=(side: Side, s: string, f: string) => `editor-${side}-${s}-${f}`;

  return (
    <section className="tm-card tm-stack" style={{ gap: 12 }} data-testid="terms-table">
      <div>
        <h2 className="tm-h2">Terms, side by side</h2>
        <span className="tm-subtlest">Highlighted rows differ. Change any field: the loss map updates as you type.</span>
      </div>
      {customer.mode==='AT_ACTUALS' && <Message>At actuals: the customer pays exactly what the line charges, so there is no gap to edit, only cash timing.</Message>}
      <table className="tm-table" style={{ tableLayout: 'fixed' }}>
        <colgroup>
          <col style={{ width: 104 }} />
          <col />
          <col />
        </colgroup>
        <thead>
          <tr>
            <th />
            <th title={props.lineReason}>
              Line
              <div className="tm-subtlest" style={{ fontWeight: 400 }}>
                {line.name}
              </div>
            </th>
            <th title={props.customerReason}>
              Customer
              <div className="tm-subtlest" style={{ fontWeight: 400 }}>
                {customer.name}
              </div>
            </th>
          </tr>
        </thead>
        {scopes.map((s) => (
          <tbody key={s}>
            <tr>
              <th colSpan={3} style={{ paddingTop: 12 }}>
                {SCOPE_LABEL[s]}
              </th>
            </tr>
            <tr style={rowStyle(differs(s, (r) => r.freeDays))}>
              <td className="tm-label">Free days{mark(differs(s, (r) => r.freeDays))}</td>
              {(['line', 'customer'] as const).map((side) =>
                cell(side, s, (r) => (
                  <NumField
                    key={side}
                    label={`${side} ${SCOPE_LABEL[s]} free days`}
                    width={64}
                    value={r.freeDays}
                    max={MAX_FREE_DAYS}
                    decimals={0}
                    describe={(v) => String(v)}
                    onValid={(v) => set(side, s, { ...r, freeDays: v })}
                    onValidity={props.onValidity}
                    testId={id(side, s, 'free')}
                  />
                )),
              )}
            </tr>
            <tr style={rowStyle(differs(s, (r) => [r.dayCounting, r.weeklyOffDays, r.exclusionsApplyAfterFreeTime]))}>
              <td className="tm-label">Counting</td>
              {(['line', 'customer'] as const).map((side) =>
                cell(side, s, (r) => (
                  <select key={side} aria-label={`${side} ${SCOPE_LABEL[s]} counting`} className="tm-select" style={{ width: '100%' }} value={r.dayCounting} onChange={(e) => set(side, s, { ...r, dayCounting: e.target.value as ChargeRule['dayCounting'] })} data-testid={id(side, s, 'counting')}>
                    <option value="CALENDAR">Calendar days</option>
                    <option value="WORKING">Working days</option>
                  </select>
                )),
              )}
            </tr>
            <tr style={rowStyle(differs(s, (r) => r.firstDayConvention))}>
              <td className="tm-label">Day 1 is</td>
              {(['line', 'customer'] as const).map((side) =>
                cell(side, s, (r) => (
                  <select key={side} aria-label={`${side} ${SCOPE_LABEL[s]} first day`} className="tm-select" style={{ width: '100%' }} value={r.firstDayConvention} onChange={(e) => set(side, s, { ...r, firstDayConvention: e.target.value as ChargeRule['firstDayConvention'] })}>
                    <option value="START_DAY_COUNTS">Event day</option>
                    <option value="NEXT_DAY_COUNTS">Next day</option>
                  </select>
                )),
              )}
            </tr>
            <tr style={rowStyle(differs(s, (r) => r.tiersByContainerType[type]))}>
              <td className="tm-label">{currencySymbol(ruleOf(line, s)?.currency ?? ruleOf(customer, s)?.currency ?? 'USD')} per day ({type})</td>
              {(['line', 'customer'] as const).map((side) =>
                cell(side, s, (r) => {
                  const tiers=r.tiersByContainerType[type];
                  if(!tiers) return <span className="tm-subtlest">no {type} tariff</span>;
                  return (
                    <div className="tm-stack" style={{ gap: 6 }}>
                      {tiers.map((t, ti) => {
                        const from=r.tierNumbering==='ABSOLUTE' ? Math.max(t.fromDay, r.freeDays + 1) : t.fromDay;
                        if(t.toDay!==null && t.toDay<from) return null;
                        const range=t.toDay===null ? `day ${from}+` : from===t.toDay ? `day ${from}` : `days ${from}–${t.toDay}`;
                        return (
                          <div key={ti} className="tm-row" style={{ gap: 6, flexWrap: 'nowrap', alignItems: 'flex-start' }}>
                            <NumField
                              label={`${side} ${SCOPE_LABEL[s]} rate ${range}`}
                              width={84}
                              scale={100}
                              step={r.currency==='INR' ? 50 : 1}
                              value={t.ratePerDayMinor}
                              max={MAX_RATE_MINOR}
                              decimals={2}
                              describe={(v) => money(v, r.currency)}
                              onValid={(rate) => set(side, s, { ...r, tiersByContainerType: { ...r.tiersByContainerType, [type]: tiers.map((x, k) => (k===ti ? { ...x, ratePerDayMinor: rate } : x)) } })}
                              onValidity={props.onValidity}
                              testId={id(side, s, `rate-${ti}`)}
                            />
                            <span className="tm-subtlest" style={{ whiteSpace: 'nowrap', paddingTop: 6 }}>
                              {range}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  );
                }),
              )}
            </tr>
          </tbody>
        ))}
      </table>
    </section>
  );
}

/** Editor limits. Free days: a year is far beyond any real contract (the engine accepts up to 3,660). Rates: the
 * engine and schema cap of 1e11 minor units a day (bug-005), which is $1,000,000,000. */
const MAX_FREE_DAYS=365;
const MAX_RATE_MINOR=100_000_000_000;

/**
 * A number input with inline validation (L7). It keeps what the user typed; only valid values reach the
 * terms, so the loss map keeps the last valid value while the field explains what is wrong. Values are
 * whole minor units: `scale` is how many make one displayed unit (100 cents to the dollar).
 */
function NumField(props: { label: string; value: number; max: number; decimals: number; scale?: number; step?: number; width: number; describe: (v: number) => string; onValid: (v: number) => void; onValidity?: ((fieldId: string, ok: boolean) => void) | undefined; testId: string }) {
  const scale=props.scale ?? 1;
  const { value, max, decimals, describe, onValidity, testId }=props;
  const [text, setText]=useState(() => String(value / scale));
  const problem=numProblem(text, decimals, scale, max, describe);
  // A value changed from outside (Fix the quote, a reload) replaces whatever was typed.
  useEffect(() => {
    setText((t) => (numProblem(t, decimals, scale, max, describe)===null && Math.round(Number(t) * scale)===value ? t : String(value / scale)));
    // Only an outside change of the value matters here; the limits are fixed per field.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  useEffect(() => {
    onValidity?.(testId, problem===null);
  }, [onValidity, testId, problem]);
  useEffect(() => () => onValidity?.(testId, true), [onValidity, testId]);
  const errorId=`${testId}-error`;
  return (
    <div className="tm-stack" style={{ gap: 2 }}>
      <input
        aria-label={props.label}
        className="tm-input tm-num"
        style={{ width: props.width, ...(problem ? { borderColor: 'var(--ds-border-danger, #e2483d)' } : {}) }}
        type="number"
        min={0}
        max={max / scale}
        step={props.step ?? 1}
        value={text}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? errorId : undefined}
        onChange={(e) => {
          setText(e.target.value);
          if(numProblem(e.target.value, decimals, scale, max, describe)===null) props.onValid(Math.round(Number(e.target.value) * scale));
        }}
        data-testid={testId}
      />
      {problem && (
        <span id={errorId} className="tm-field-error" data-testid={errorId}>
          <span aria-hidden="true">⚠ </span>
          {problem}
        </span>
      )}
    </div>
  );
}

/** Why a typed value cannot be used, or null when it can. */
export function numProblem(text: string, decimals: number, scale: number, max: number, describe: (v: number) => string): string | null {
  const t=text.trim();
  if(t==='') return 'Enter a number';
  const v=Number(t);
  if(!Number.isFinite(v)) return 'Enter a number';
  if(v<0) return 'At least 0';
  if(decimals===0 && !Number.isInteger(v)) return 'Whole days only';
  if(decimals>0 && !Number.isInteger(Math.round(v * 10 ** decimals * 1e6) / 1e6)) return `Up to ${decimals} decimal places`;
  if(Math.round(v * scale)>max) return `At most ${describe(max)}`;
  return null;
}
