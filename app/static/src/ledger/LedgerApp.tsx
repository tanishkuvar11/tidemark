import { useMemo, useState } from 'react';
import type { Attribution, Receipt } from '@tidemark/core';
import { WORKFLOW_LABEL, type ContainerComparison, type LedgerResponse, type WorkflowState } from '@tidemark/contracts';
import { call } from '../shared/api';
import { DayStrips, rowsFromGap, StripLegend, Waterfall, type StripRow } from '../shared/charts';
import { Button, dateLabel, Drawer, EmptyState, ErrorBlock, instantLabel, LoadingBlock, Lozenge, Message, Modal, Money, money, useResolver, type Tone } from '../shared/ui';
import { BillingCard, CorrectEventModal, DisputeDecision, DisputeStatus, GraphCard } from './Billing';

const STATE_TONE: Record<WorkflowState, Tone>={ RUNNING: 'info', READY_TO_BILL: 'discovery', BILLED: 'default', DISPUTED: 'warning', SETTLED: 'success' };

/** Sums per-container attributions into one (each sums exactly to its gap, so the sum does too). */
function combine(list: ContainerComparison[]): Attribution | null {
  const withA=list.filter((c) => c.attribution);
  if(withA.length===0) return null;
  const byDim=new Map<string, Attribution['contributions'][number]>();
  for(const c of withA) {
    for(const k of c.attribution?.contributions ?? []) {
      const prev=byDim.get(k.dimension);
      byDim.set(k.dimension, prev ? { ...prev, contributionMinor: prev.contributionMinor + k.contributionMinor } : { ...k });
    }
  }
  // Reasons read "<what differs>: <effect>." — keep the "what", restate the effect for the total.
  const n=withA.length;
  const first=withA[0]?.attribution as NonNullable<ContainerComparison['attribution']>;
  const contributions=[...byDim.values()]
    .map((k) => {
      const what=k.humanReason.slice(0, k.humanReason.lastIndexOf(': '));
      const v=k.contributionMinor;
      const effect=v>0 ? `costs the forwarder ${money(v, first.currency)}` : v<0 ? `saves the forwarder ${money(-v, first.currency)}` : 'makes no difference';
      return { ...k, humanReason: `${what}: ${effect}${n>1 ? ` across ${n} containers` : ''}.` };
    })
    .sort((a, b) => Math.abs(b.contributionMinor) - Math.abs(a.contributionMinor));
  return { ...first, gapMinor: withA.reduce((s, c) => s + (c.attribution?.gapMinor ?? 0), 0), contributions, exact: [], evaluations: 0 };
}

/** The ledger of the shipment on this issue, or of `shipmentId` when shown outside an issue (the project page). */
export function LedgerApp({ shipmentId }: { shipmentId?: string }={}) {
  const { state, reload }=useResolver<LedgerResponse>('getContainerLedger', shipmentId ? { shipmentId } : {});
  if(state.kind==='loading') return <LoadingBlock label="Loading the evidence ledger" />;
  if(state.kind==='error') {
    if(state.code==='NOT_FOUND') {
      return (
        <EmptyState title="No shipment on this issue">
          {state.message} Load the demo from the <strong>Tidemark</strong> page in the project sidebar to see a full ledger.
        </EmptyState>
      );
    }
    return <ErrorBlock message={state.message} onRetry={reload} />;
  }
  return <Ledger data={state.data} reload={reload} />;
}


function Ledger({ data, reload }: { data: LedgerResponse; reload: () => void }) {
  const [containerId, setContainerId]=useState(data.containers[0]?.container.id ?? '');
  const [active, setActive]=useState<{ date: string } | null>(null);
  const [why, setWhy]=useState(false);
  const [selecting, setSelecting]=useState(false);
  const [selected, setSelected]=useState<Set<string>>(new Set());
  const [disputeOpen, setDisputeOpen]=useState(false);
  const [eventOpen, setEventOpen]=useState(false);
  const [busy, setBusy]=useState<string | null>(null);
  const [notice, setNotice]=useState<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null);

  const cmp=data.containers.find((c) => c.container.id===containerId) ?? data.containers[0];
  const totals=useMemo(() => data.containers.reduce((t, c) => ({ line: t.line + c.gap.lineTotalMinor, customer: t.customer + c.gap.customerTotalMinor, gap: t.gap + c.gap.gapMinor }), { line: 0, customer: 0, gap: 0 }), [data]);
  const attribution=useMemo(() => combine(data.containers), [data]);
  const strips=useMemo(() => (cmp ? rowsFromGap(cmp.gap) : { dates: [], rows: [] }), [cmp]);
  const types=[...new Set(data.containers.map((c) => c.container.type))];
  const mixedTypes=types.length>1;
  const fleet=mixedTypes ? `${data.containers.length} containers` : `${data.containers.length}×${types[0] ?? ''}`;
  const currency=cmp?.gap.currency ?? 'INR';
  const running=data.containers.some((c) => c.gap.lineLedger.charges.some((ch) => ch.status==='RUNNING'));
  // Ready to bill = every clock stopped and nothing frozen yet. A closed, uninvoiced shipment derives to
  // READY_TO_BILL before anyone has frozen it, so the state label alone cannot decide (bug-001).
  const canMarkReady=!running && !data.billing && (data.state==='RUNNING' || data.state==='READY_TO_BILL');

  if(!cmp) return <EmptyState title="This shipment has no containers yet" />;

  const onDay=(date: string, row: StripRow) => {
    const r=row.receipts.get(date) as Receipt;
    if(selecting && row.side==='customer') {
      if(r.amountMinor<=0) return;
      setSelected((prev) => {
        const next=new Set(prev);
        if(next.has(date)) next.delete(date);
        else next.add(date);
        return next;
      });
      return;
    }
    setActive({ date });
  };
  const selectedAmount=[...selected].reduce((s, d) => s + cmp.gap.customerLedger.charges.reduce((a, ch) => a + (ch.days.find((x) => x.date===d)?.amountMinor ?? 0), 0), 0);

  const markReady=async () => {
    setBusy('ready');
    try {
      const r=await call<{ billing?: { snapshot: { version: number } } }>('setWorkflowState', { shipmentId: data.shipment.id, state: 'READY_TO_BILL' });
      setNotice({ tone: 'success', text: `Marked ready to bill.${r.billing ? ` Billing snapshot v${r.billing.snapshot.version} frozen: this is what the customer will be invoiced.` : ''}` });
      reload();
    } catch(e) {
      setNotice({ tone: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="tm-app tm-stack" data-testid="ledger">
      <header className="tm-stack" style={{ gap: 8 }}>
        <div className="tm-row">
          <h1 className="tm-h1 tm-grow">
            BL {data.shipment.blNumber}
            <span className="tm-muted" style={{ fontWeight: 400 }}>
              {' '}
              · {data.customer?.name ?? data.shipment.customerId}
            </span>
          </h1>
          <span data-testid="state">
            <Lozenge tone={STATE_TONE[data.state]}>{WORKFLOW_LABEL[data.state]}</Lozenge>
          </span>
        </div>
        <span className="tm-subtlest">
          {fleet} · {data.line?.name} · {data.port?.name} · {data.shipment.vesselVoyage} · as of {instantLabel(data.asOf)} ({data.port?.timeZone})
        </span>
      </header>

      {notice && <Message tone={notice.tone}>{notice.text}</Message>}

      <section className="tm-kpis" aria-label="Totals for this shipment">
        <div className="tm-card tm-kpi" style={{ cursor: 'default' }}>
          <span className="tm-label">Line charges (paid by you)</span>
          <span className="tm-kpi__value" data-testid="total-line">
            {money(totals.line, currency)}
          </span>
        </div>
        <div className="tm-card tm-kpi" style={{ cursor: 'default' }}>
          <span className="tm-label">Recoverable from customer</span>
          <span className="tm-kpi__value" data-testid="total-customer">
            {money(totals.customer, currency)}
          </span>
        </div>
        <button type="button" className="tm-card tm-kpi tm-focus" onClick={() => setWhy(true)} disabled={!attribution || totals.gap===0} data-testid="why-open">
          <span className="tm-label">Gap you absorb · Why?</span>
          <span className={`tm-kpi__value ${totals.gap>0 ? 'tm-kpi__value--loss' : ''}`} data-testid="total-gap">
            {money(totals.gap, currency)}
          </span>
          <span className="tm-subtlest">{totals.gap>0 ? 'Click for the breakdown' : 'Terms match for this shipment'}</span>
        </button>
      </section>

      <BillingCard
        data={data}
        onChanged={(msg) => {
          setNotice({ tone: 'success', text: msg });
          reload();
        }}
      />

      <GraphCard shipmentId={data.shipment.id} />

      <section className="tm-card tm-stack">
        <div className="tm-tabs tm-tabs--inline" role="tablist" aria-label="Containers">
          {data.containers.map((c) => (
            <button
              key={c.container.id}
              role="tab"
              type="button"
              aria-selected={c.container.id===cmp.container.id}
              className="tm-tab"
              onClick={() => {
                setContainerId(c.container.id);
                setSelected(new Set());
                setActive(null);
              }}
              data-testid={`container-${c.container.id}`}
            >
              {c.container.id}
              {mixedTypes ? ` · ${c.container.type}` : ''}{' '}
              <Money minor={c.gap.gapMinor} currency={c.gap.currency} signed />
            </button>
          ))}
        </div>
        <div className="tm-row">
          <span className="tm-muted tm-grow">
            Line terms <strong>{cmp.lineTermsId}</strong> vs customer terms <strong>{cmp.customerTermsId}</strong>. Click any day for its receipt.
          </span>
          {cmp.gap.confidence==='PARTIAL' && <Lozenge tone="warning">Partial data</Lozenge>}
        </div>
        <DayStrips dates={strips.dates} rows={strips.rows} activeDate={active?.date} selected={selected} onDay={onDay} testId="strips" />
        <StripLegend />
        {(() => {
          // Both sides (bug-006): a problem in the customer's terms changes the gap just as much.
          const list=[
            ...cmp.gap.lineLedger.warnings.filter((w) => w.severity==='warn').map((w) => ({ side: 'Line terms', text: w.message })),
            ...cmp.gap.customerLedger.warnings.filter((w) => w.severity==='warn').map((w) => ({ side: 'Customer terms', text: w.message })),
            ...cmp.gap.warnings.map((w) => ({ side: 'Comparison', text: w.message })),
          ].filter((w, i, all) => all.findIndex((x) => x.text===w.text)===i);
          return list.length>0 ? (
            <Message tone="warning" title="Data problems on this container" testId="ledger-warnings">
              {list.map((w, i) => (
                <span key={i}>
                  <strong>{w.side}:</strong> {w.text}
                </span>
              ))}
            </Message>
          ) : null;
        })()}
      </section>

      <section className="tm-card tm-stack">
        <div className="tm-row">
          <h2 className="tm-h2 tm-grow">Actions</h2>
          <Button appearance="primary" onClick={markReady} disabled={busy!==null || !canMarkReady} title={running ? 'Some clocks are still running' : !canMarkReady ? (data.billing ? `Frozen as billing snapshot v${data.billing.version}` : `Already ${WORKFLOW_LABEL[data.state]}`) : undefined} testId="mark-ready">
            Mark ready to bill
          </Button>
          <Button onClick={() => setEventOpen(true)} disabled={busy!==null} testId="event-open">
            Correct an event…
          </Button>
          {!selecting ? (
            <Button onClick={() => setSelecting(true)} disabled={!cmp.charge} title={cmp.charge ? undefined : 'Disputes open once the container is billed'} testId="dispute-start">
              Raise dispute on days…
            </Button>
          ) : (
            <>
              <span className="tm-muted">
                {selected.size} day{selected.size===1 ? '' : 's'} selected · {money(selectedAmount, currency)}
              </span>
              <Button appearance="primary" disabled={selected.size===0} onClick={() => setDisputeOpen(true)} testId="dispute-continue">
                Continue
              </Button>
              <Button
                appearance="subtle"
                onClick={() => {
                  setSelecting(false);
                  setSelected(new Set());
                }}
              >
                Cancel
              </Button>
            </>
          )}
        </div>
        {selecting && <span className="tm-subtlest">Click charged days on the customer rows to select them.</span>}
        {cmp.disputes.length>0 && (
          <table className="tm-table" aria-label="Disputes on this container">
            <thead>
              <tr>
                <th>Days</th>
                <th>Reason</th>
                <th className="tm-r">Amount</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {cmp.disputes.map((d) => (
                <tr key={d.id} data-testid={`dispute-${d.id}`}>
                  <td>{d.dayDates.map(dateLabel).join(', ')}</td>
                  <td>
                    {d.reason}
                    <div className="tm-subtlest">
                      {d.origin==='PORTAL' ? `From the customer portal${d.requestKey ? ` · ${d.requestKey}` : ''}` : 'Raised by ops'}
                      {d.reply ? (
                        <>
                          {' '}
                          · <span title={d.reply}>reply sent</span>
                        </>
                      ) : null}
                    </div>
                  </td>
                  <td className="tm-r">
                    <Money minor={d.amountMinor ?? 0} currency={currency} />
                  </td>
                  <td>
                    <DisputeStatus status={d.status} />
                  </td>
                  <td>
                    <DisputeDecision
                      dispute={d}
                      onDone={(msg, tone) => {
                        setNotice({ tone: tone ?? 'success', text: msg });
                        reload();
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {active && <ReceiptDrawer cmp={cmp} date={active.date} onClose={() => setActive(null)} />}
      {eventOpen && (
        <CorrectEventModal
          cmp={cmp}
          timeZone={data.port?.timeZone ?? 'Asia/Kolkata'}
          onClose={() => setEventOpen(false)}
          onDone={(msg) => {
            setEventOpen(false);
            setNotice({ tone: 'success', text: msg });
            reload();
          }}
        />
      )}
      {why && attribution && (
        <Modal title={`Why you absorb ${money(totals.gap, currency)}`} onClose={() => setWhy(false)} testId="why">
          <p className="tm-muted" style={{ margin: 0 }}>
            The same containers priced under both sets of terms. Each bar is how much one difference in the terms adds to the gap (exact Shapley values, summing to the total).
          </p>
          <Waterfall attribution={attribution} testId="waterfall" />
        </Modal>
      )}
      {disputeOpen && (
        <DisputeModal
          chargeId={cmp.charge?.id ?? ''}
          days={[...selected].sort()}
          amount={selectedAmount}
          currency={currency}
          onClose={() => setDisputeOpen(false)}
          onDone={(msg) => {
            setDisputeOpen(false);
            setSelecting(false);
            setSelected(new Set());
            setNotice({ tone: 'success', text: msg });
            reload();
          }}
        />
      )}
    </div>
  );
}

function ReceiptDrawer({ cmp, date, onClose }: { cmp: ContainerComparison; date: string; onClose: () => void }) {
  const day=cmp.gap.days.find((d) => d.date===date);
  const all=[
    ...cmp.gap.lineLedger.charges.flatMap((c) => c.days.filter((r) => r.date===date).map((r) => ({ side: 'Line' as const, scope: c.scope, r, currency: c.currency }))),
    ...cmp.gap.customerLedger.charges.flatMap((c) => c.days.filter((r) => r.date===date).map((r) => ({ side: 'Customer' as const, scope: c.scope, r, currency: c.currency }))),
  ];
  const ev=(id: string | undefined) => cmp.events.find((e) => e.id===id);
  const kind={ DISCHARGED: 'Discharged', GATE_OUT_FULL: 'Gate-out full', GATE_IN_EMPTY: 'Empty returned', GATE_OUT_EMPTY: 'Gate-out empty', GATE_IN_FULL: 'Gate-in full', LOADED: 'Loaded' } as const;
  return (
    <Drawer title={`Receipt · ${dateLabel(date)}`} onClose={onClose} testId="receipt">
      <div className="tm-stack">
        {day && (
          <div className="tm-kpis" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
            <div>
              <div className="tm-label">Line</div>
              <Money minor={day.line.amountMinor} currency={cmp.gap.currency} />
            </div>
            <div>
              <div className="tm-label">Customer</div>
              <Money minor={day.customer.amountMinor} currency={cmp.gap.currency} />
            </div>
            <div>
              <div className="tm-label">Gap</div>
              <span data-testid="receipt-gap">
                <Money minor={day.gapMinor} currency={cmp.gap.currency} signed />
              </span>
            </div>
          </div>
        )}
        {all.map(({ side, scope, r, currency }) => {
          const start=ev(r.startEventId);
          return (
            <section key={`${side}-${scope}`} className="tm-card tm-stack" style={{ gap: 8 }} data-testid={`receipt-${side.toLowerCase()}-${scope}`}>
              <div className="tm-row">
                <strong className="tm-grow">
                  {side} · {scope.charAt(0) + scope.slice(1).toLowerCase()}
                </strong>
                <Money minor={r.amountMinor} currency={currency} />
              </div>
              <p style={{ margin: 0 }} data-testid="receipt-explanation">
                {r.explanation}
              </p>
              <dl className="tm-dl">
                <dt>Day</dt>
                <dd>{r.dayIndex ?? 'not counted'}</dd>
                {r.tierIndex!==undefined && (
                  <>
                    <dt>Tier</dt>
                    <dd>
                      {r.tierIndex} (days {r.tierFromDay}
                      {r.tierToDay===null ? '+' : `–${r.tierToDay}`}) at {money(r.rateMinor ?? 0, currency)}/day
                    </dd>
                  </>
                )}
                <dt>Clock started</dt>
                <dd>{start ? `${kind[start.kind]} · ${instantLabel(start.at)}${start.sourceRef ? ` · ${start.sourceRef}` : ''}` : r.startEventId}</dd>
                <dt>Rule</dt>
                <dd>
                  <code>{r.ruleRef}</code>
                  {r.clauseRef ? ` · ${r.clauseRef}` : ''}
                </dd>
              </dl>
            </section>
          );
        })}
        {day && day.why.length>0 && (
          <Message tone="info" title="Where the two sides differ">
            {day.why.map((w) => (
              <span key={w}>{w}</span>
            ))}
          </Message>
        )}
      </div>
    </Drawer>
  );
}

function DisputeModal(props: { chargeId: string; days: string[]; amount: number; currency: string; onClose: () => void; onDone: (msg: string) => void }) {
  const [reason, setReason]=useState('');
  const [error, setError]=useState<string | null>(null);
  const [busy, setBusy]=useState(false);
  const submit=async () => {
    setBusy(true);
    setError(null);
    try {
      await call('raiseDispute', { chargeId: props.chargeId, days: props.days, reason });
      props.onDone(`Dispute raised on ${props.days.length} day${props.days.length===1 ? '' : 's'} (${money(props.amount, props.currency)}).`);
    } catch(e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Raise a dispute"
      onClose={props.onClose}
      testId="dispute-modal"
      footer={
        <>
          <Button appearance="subtle" onClick={props.onClose}>
            Cancel
          </Button>
          <Button appearance="primary" onClick={submit} disabled={busy || reason.trim().length<5} testId="dispute-submit">
            Raise dispute
          </Button>
        </>
      }
    >
      <p style={{ margin: 0 }}>
        {props.days.map(dateLabel).join(', ')} · <strong>{money(props.amount, props.currency)}</strong>
      </p>
      <label className="tm-field">
        <span className="tm-label">Reason (shared with the customer)</span>
        <textarea className="tm-textarea" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. The depot refused the empty return on these days." data-testid="dispute-reason" />
      </label>
      {error && <span className="tm-error-text">{error}</span>}
    </Modal>
  );
}
