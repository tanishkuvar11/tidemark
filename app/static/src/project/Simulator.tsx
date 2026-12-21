import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  attributeGap,
  compareTerms,
  dwellPercentile,
  fixTheQuote,
  heatmap,
  KNOWN_CONTAINER_TYPES,
  normalizeTerms,
  scenarioEvents,
  type FixResult,
  type Terms,
  instantFromLocal,
} from '@tidemark/core';
import type { HeatmapInputsResponse, UpsertTermsResponse } from '@tidemark/contracts';
import { call } from '../shared/api';
import { DayStrips, rowsFromGap, StripLegend } from '../shared/charts';
import { Button, EmptyState, ErrorBlock, LoadingBlock, Lozenge, Message, Modal, Money, money, Select, useResolver } from '../shared/ui';
import { HeatmapChart, type CellInfo } from './HeatmapChart';
import { TermsTable } from './TermsTable';

export function Simulator({ onNeedSetup }: { onNeedSetup: () => void }) {
  const [sel, setSel]=useState<{ customerId?: string; lineId?: string; portCode?: string }>({});
  const { state, reload }=useResolver<HeatmapInputsResponse>('getHeatmapInputs', sel);
  if(state.kind==='loading') return <LoadingBlock label="Loading terms for the simulator" />;
  if(state.kind==='error') {
    if(state.code==='NOT_FOUND') {
      return (
        <EmptyState title="Nothing to simulate yet" action={<Button appearance="primary" onClick={onNeedSetup}>Go to setup</Button>}>
          {state.message}
        </EmptyState>
      );
    }
    return <ErrorBlock message={state.message} onRetry={reload} />;
  }
  return <SimulatorBody key={`${state.data.lineTerms.id}|${state.data.customerTerms.id}|${state.data.port.code}`} inputs={state.data} onSaved={reload} onSelect={(s) => setSel({ customerId: s.customerId ?? state.data.customerTerms.counterpartyId, lineId: s.lineId ?? state.data.lineTerms.counterpartyId, portCode: s.portCode ?? state.data.port.code })} />;
}

function SimulatorBody({ inputs, onSelect, onSaved }: { inputs: HeatmapInputsResponse; onSelect: (s: { customerId?: string; lineId?: string; portCode?: string }) => void; onSaved: () => void }) {
  const [type, setType]=useState<string>('40HC');
  const [line, setLine]=useState<Terms>(() => normalizeTerms(inputs.lineTerms));
  const [customer, setCustomer]=useState<Terms>(() => normalizeTerms(inputs.customerTerms));
  const [open, setOpen]=useState<CellInfo | null>(null);
  const [fix, setFix]=useState<FixResult | null>(null);
  const [saveOpen, setSaveOpen]=useState(false);
  const [notice, setNotice]=useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const dirty=JSON.stringify(customer)!==JSON.stringify(normalizeTerms(inputs.customerTerms));
  // Fields that currently hold a value that cannot be used (inline validation, L7).
  const [invalid, setInvalid]=useState<ReadonlySet<string>>(new Set());
  const [resets, setResets]=useState(0);
  const onValidity=useCallback((fieldId: string, ok: boolean) => {
    setInvalid((cur) => {
      if(ok!==cur.has(fieldId)) return cur;
      const next=new Set(cur);
      if(ok) next.delete(fieldId);
      else next.add(fieldId);
      return next;
    });
  }, []);
  const dischargeAt=useMemo(() => {
    // A Monday 09:30 in the port's zone near the demo clock keeps the weekday pattern realistic.
    const d=new Date(`${inputs.asOf.slice(0, 10)}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return instantFromLocal(d.toISOString().slice(0, 10), '09:30', inputs.port.timeZone);
  }, [inputs.asOf, inputs.port.timeZone]);
  const base=useMemo(() => ({ dischargeAt, containerType: type, port: inputs.port, ...(inputs.holidayCalendar ? { holidayCalendar: inputs.holidayCalendar } : {}) }), [dischargeAt, type, inputs]);
  const hm=useMemo(() => heatmap(line, customer, base), [line, customer, base]);
  const target=useMemo(() => dwellPercentile(inputs.dwell, 80), [inputs.dwell]);
  useEffect(() => setFix(null), [line, customer, type]);

  const cellCompare=(c: CellInfo, cust: Terms=customer) => {
    const s=scenarioEvents({ ...base, pickupOffsetDays: hm.x[c.xi] as number, returnOffsetDays: hm.y[c.yi] as number });
    return { s, gap: compareTerms({ container: s.container, events: s.events, port: base.port, asOf: s.asOf, lineTerms: line, customerTerms: cust, ...(base.holidayCalendar ? { holidayCalendar: base.holidayCalendar } : {}) }) };
  };

  const tooltip=(c: CellInfo) => {
    const g=hm.gap[c.yi]?.[c.xi] ?? 0;
    let top: { label: string; v: number }[]=[];
    if(g!==0) {
      const a=attributeGap(line, customer, (v) => cellCompare(c, v).gap.gapMinor, hm.currency);
      top=a.contributions.slice(0, 2).map((k) => ({ label: k.label, v: k.contributionMinor }));
    }
    return (
      <div className="tm-stack" style={{ gap: 4 }}>
        <strong>
          Pickup day {hm.x[c.xi]}, return after {hm.y[c.yi]} days
        </strong>
        <span>
          Line <Money minor={hm.line[c.yi]?.[c.xi] ?? 0} currency={hm.currency} /> · Customer <Money minor={hm.customer[c.yi]?.[c.xi] ?? 0} currency={hm.currency} />
        </span>
        <span>
          Gap <Money minor={g} currency={hm.currency} signed />
        </span>
        {top.map((t) => (
          <span key={t.label} className="tm-muted">
            {t.label}: <Money minor={t.v} currency={hm.currency} signed />
          </span>
        ))}
        <span className="tm-subtlest">Click or press Enter for the day-by-day ledger</span>
      </div>
    );
  };

  const runFix=() => setFix(fixTheQuote(line, customer, base, target));
  const save=async () => {
    try {
      // Name the revision these edits started from, so a colleague's save in between is not overwritten.
      const r=await call<UpsertTermsResponse>('upsertTerms', { terms: { ...customer, id: inputs.customerTerms.id, revision: inputs.customerTerms.revision ?? 0 } });
      setCustomer(normalizeTerms(r.terms));
      setNotice({ tone: 'success', text: `Saved as "${customer.name}". New ledgers use these terms.` });
      setSaveOpen(false);
      onSaved();
    } catch(e) {
      setNotice({ tone: 'error', text: e instanceof Error ? e.message : String(e) });
      setSaveOpen(false);
    }
  };

  const opt=<T extends { id: string; name: string }>(xs: T[]) => xs.map((x) => ({ value: x.id, label: x.name }));
  return (
    <div className="tm-stack" data-testid="simulator">
      <div className="tm-row" style={{ alignItems: 'flex-end' }}>
        <Select label="Customer" value={inputs.customerTerms.counterpartyId ?? ''} options={opt(inputs.options.customers)} onChange={(v) => onSelect({ customerId: v })} testId="pick-customer" />
        <Select label="Shipping line" value={inputs.lineTerms.counterpartyId ?? ''} options={opt(inputs.options.lines)} onChange={(v) => onSelect({ lineId: v })} testId="pick-line" />
        <Select label="Port" value={inputs.port.code} options={inputs.options.ports.map((p) => ({ value: p.code, label: p.name }))} onChange={(v) => onSelect({ portCode: v })} testId="pick-port" />
        <Select label="Container type" value={type} options={KNOWN_CONTAINER_TYPES.map((t) => ({ value: t, label: t }))} onChange={setType} testId="pick-type" />
        <span className="tm-grow" />
        <Button onClick={() => { setLine(normalizeTerms(inputs.lineTerms)); setCustomer(normalizeTerms(inputs.customerTerms)); setResets((n) => n + 1); }} disabled={!dirty && invalid.size===0 && JSON.stringify(line)===JSON.stringify(normalizeTerms(inputs.lineTerms))}>
          Reset edits
        </Button>
        <Button appearance="primary" onClick={() => setSaveOpen(true)} disabled={!dirty || invalid.size>0 || customer.mode==='AT_ACTUALS'} testId="save-terms">
          Save as customer terms
        </Button>
      </div>
      {notice && <Message tone={notice.tone}>{notice.text}</Message>}
      {invalid.size>0 && (
        <Message tone="warning" testId="terms-invalid">
          Fix the highlighted field{invalid.size===1 ? '' : 's'} in the terms below to save. The loss map uses the last valid value{invalid.size===1 ? '' : 's'}.
        </Message>
      )}
      {hm.invalidRules.length>0 && (
        <Message tone="warning" title="Some terms cannot be priced, so the loss map leaves them out" testId="invalid-rules">
          {hm.invalidRules.map((r, i) => (
            <span key={i}>
              {r.party==='LINE' ? 'Line' : 'Customer'} {r.scope.toLowerCase()}: {r.message}.
            </span>
          ))}
        </Message>
      )}

      <div className="tm-grid-2" style={{ gridTemplateColumns: 'minmax(420px, 520px) 1fr' }}>
        <TermsTable key={resets} onValidity={onValidity} line={line} customer={customer} type={type} lineReason={inputs.lineReason} customerReason={inputs.customerReason} onChange={(side, t) => (side==='line' ? setLine(t) : setCustomer(t))} />
        <div className="tm-stack">
          <section className="tm-card tm-stack">
            <div className="tm-row">
              <h2 className="tm-h2 tm-grow">Where the forwarder loses money</h2>
              <Lozenge tone={hm.stats.lossCells>0 ? 'danger' : 'success'}>
                <span data-testid="loss-share">{(hm.stats.lossShareBp / 100).toFixed(1)}%</span> of scenarios lose
              </Lozenge>
            </div>
            <div className="tm-row tm-muted" style={{ gap: 16 }}>
              <span>
                Worst: <Money minor={hm.stats.worst.gapMinor} currency={hm.currency} signed /> (pickup {hm.stats.worst.x}d, return {hm.stats.worst.y}d)
              </span>
              <span data-testid="target-gap">
                At realistic dwell (P80: {target.x}d + {target.y}d): <Money minor={hm.gap[target.y]?.[target.x] ?? 0} currency={hm.currency} signed />
              </span>
            </div>
            <HeatmapChart hm={hm} target={target} renderTooltip={tooltip} onOpen={setOpen} />
          </section>

          <section className="tm-card tm-stack" data-testid="fix">
            <div className="tm-row">
              <h2 className="tm-h2 tm-grow">Fix the quote</h2>
              <Button onClick={runFix} disabled={customer.mode==='AT_ACTUALS'} testId="fix-run">
                Find the smallest fix
              </Button>
            </div>
            <span className="tm-muted">Searches single changes to the customer terms that bring the gap at the realistic dwell (P80 of this customer&apos;s closed containers) to zero.</span>
            {fix && fix.suggestions.length===0 && <Message tone="success">No loss at the realistic dwell. Nothing to fix.</Message>}
            {fix && fix.suggestions.length>0 && (
              <ol className="tm-stack" style={{ paddingLeft: 18, margin: 0, gap: 8 }}>
                {fix.suggestions.map((s) => (
                  <li key={s.id} data-testid={`fix-${s.id}`}>
                    <div className="tm-row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
                      <span className="tm-grow">
                        {s.title}{' '}
                        {s.closesGap ? <Lozenge tone="success">closes the gap</Lozenge> : <Lozenge tone="warning">closes {(s.closesBp / 100).toFixed(0)}%</Lozenge>}
                        <span className="tm-subtlest"> · still losing in {(s.lossShareBp / 100).toFixed(1)}% of scenarios</span>
                      </span>
                      <Button appearance="subtle" onClick={() => setCustomer(s.terms)} testId={`fix-apply-${s.id}`}>
                        Apply
                      </Button>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </div>

      {open && <ScenarioModal cell={open} compare={cellCompare} x={hm.x[open.xi] as number} y={hm.y[open.yi] as number} onClose={() => setOpen(null)} />}
      {saveOpen && (
        <Modal
          title="Save customer terms?"
          onClose={() => setSaveOpen(false)}
          footer={
            <>
              <Button appearance="subtle" onClick={() => setSaveOpen(false)}>
                Cancel
              </Button>
              <Button appearance="primary" onClick={save} testId="save-confirm">
                Save
              </Button>
            </>
          }
        >
          <p style={{ margin: 0 }}>
            This replaces <strong>{inputs.customerTerms.name}</strong> ({inputs.customerTerms.id}). Ledgers and exposure will use the new terms from now on.
          </p>
        </Modal>
      )}
    </div>
  );
}

function ScenarioModal({ cell, compare, x, y, onClose }: { cell: CellInfo; compare: (c: CellInfo) => { gap: ReturnType<typeof compareTerms> }; x: number; y: number; onClose: () => void }) {
  const { gap }=useMemo(() => compare(cell), [cell, compare]);
  const strips=useMemo(() => rowsFromGap(gap), [gap]);
  const [active, setActive]=useState<string | null>(null);
  const day=active ? gap.days.find((d) => d.date===active) : undefined;
  return (
    <Modal title={`Scenario: pickup on day ${x}, empty return ${y} days later`} onClose={onClose} testId="scenario">
      <div className="tm-row" style={{ gap: 24 }}>
        <span>
          Line <strong><Money minor={gap.lineTotalMinor} currency={gap.currency} /></strong>
        </span>
        <span>
          Customer <strong><Money minor={gap.customerTotalMinor} currency={gap.currency} /></strong>
        </span>
        <span>
          Gap <strong data-testid="scenario-gap"><Money minor={gap.gapMinor} currency={gap.currency} signed /></strong>
        </span>
      </div>
      <DayStrips dates={strips.dates} rows={strips.rows} activeDate={active ?? undefined} onDay={(d) => setActive(d)} />
      <StripLegend />
      {day && (
        <Message title={`${day.date}: line ${money(day.line.amountMinor, gap.currency)}, customer ${money(day.customer.amountMinor, gap.currency)}`}>
          {day.why.length ? day.why.map((w) => <span key={w}>{w}</span>) : <span>Both sides agree on this day.</span>}
        </Message>
      )}
    </Modal>
  );
}
