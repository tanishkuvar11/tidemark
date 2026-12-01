import type { ChargeRule, Terms } from '@tidemark/core';
import { Message } from '../shared/ui';

const SCOPES: ChargeRule['scope'][]=['DEMURRAGE', 'DETENTION', 'COMBINED'];
const SCOPE_LABEL: Record<ChargeRule['scope'], string>={ DEMURRAGE: 'Demurrage', DETENTION: 'Detention', COMBINED: 'Combined D&D' };

type Side='line' | 'customer';

/**
 * Two-column terms editor: one row per field, Line on the left and Customer on the right, so every
 * difference is visible at a glance. Edits update the working copy; the heatmap recomputes instantly.
 */
export function TermsTable(props: { line: Terms; customer: Terms; type: string; lineReason: string; customerReason: string; onChange: (side: Side, t: Terms) => void }) {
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
                  <input
                    key={side}
                    aria-label={`${side} ${SCOPE_LABEL[s]} free days`}
                    className="tm-input tm-num"
                    style={{ width: 64 }}
                    type="number"
                    min={0}
                    max={60}
                    value={r.freeDays}
                    onChange={(e) => set(side, s, { ...r, freeDays: Math.max(0, Math.min(60, Number(e.target.value) || 0)) })}
                    data-testid={id(side, s, 'free')}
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
              <td className="tm-label">₹ per day ({type})</td>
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
                          <label key={ti} className="tm-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                            <input
                              className="tm-input tm-num"
                              style={{ width: 84 }}
                              type="number"
                              min={0}
                              step={50}
                              value={t.ratePerDayMinor / 100}
                              aria-label={`${side} ${SCOPE_LABEL[s]} rate ${range}`}
                              onChange={(e) => {
                                // Same cap as the engine and schema (1e11 minor units): bigger rates would be skipped (bug-005).
                                const rate=Math.min(1e11, Math.max(0, Math.round((Number(e.target.value) || 0) * 100)));
                                set(side, s, { ...r, tiersByContainerType: { ...r.tiersByContainerType, [type]: tiers.map((x, k) => (k===ti ? { ...x, ratePerDayMinor: rate } : x)) } });
                              }}
                              data-testid={id(side, s, `rate-${ti}`)}
                            />
                            <span className="tm-subtlest" style={{ whiteSpace: 'nowrap' }}>
                              {range}
                            </span>
                          </label>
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
