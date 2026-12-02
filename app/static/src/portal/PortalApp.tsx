// Customer portal (JSM). One bundle for two modules: the portal subheader (statement of the customer's
// shipments) and the request detail panel (the shipment a dispute request is about). Everything comes
// from the portal resolvers, which only ever return the customer's own, customer-side numbers.
import { useEffect, useMemo, useRef, useState } from 'react';
import { view } from '@forge/bridge';
import { DISPUTE_LABEL, type CustomerContainerView, type CustomerDay, type Dispute } from '@tidemark/core';
import type { PortalContextResponse, PortalDispute, PortalDisputeResponse, PortalLedgerResponse, PortalShipmentsResponse } from '@tidemark/contracts';
import { call } from '../shared/api';
import { DayStrips, rowsFromCustomerView, StripLegend } from '../shared/charts';
import { Button, dateLabel, EmptyState, ErrorBlock, instantLabel, LoadingBlock, Lozenge, Message, Money, money, Pager, usePage, useResolver, type Tone } from '../shared/ui';

const TONE: Record<Dispute['status'], Tone>={ OPEN: 'warning', UNDER_REVIEW: 'info', ACCEPTED: 'success', REJECTED: 'default' };

export function PortalApp() {
  const [requestKey, setRequestKey]=useState<string | null | undefined>(undefined);
  useEffect(() => {
    view
      .getContext()
      .then((c) => setRequestKey((c as { extension?: { request?: { key?: string } } }).extension?.request?.key ?? null))
      .catch(() => setRequestKey(null));
  }, []);
  if(requestKey===undefined) return <LoadingBlock label="Loading" />;
  return <div className="tm-app tm-stack" data-testid="portal">{requestKey ? <CustomerLedger payload={{}} onRequest /> : <Statement />}</div>;
}

function Statement() {
  const ctx=useResolver<PortalContextResponse>('portalContext', {});
  if(ctx.state.kind==='loading') return <LoadingBlock label="Loading your D&D statement" />;
  if(ctx.state.kind==='error') return <ErrorBlock message={ctx.state.message} onRetry={ctx.reload} />;
  const c=ctx.state.data;
  if(!c.configured) return null; // the forwarder does not use Tidemark on this portal
  if(c.customers.length===0) return <span className="tm-subtlest" data-testid="portal-unlinked">{c.message}</span>;
  return <Shipments />;
}

function Shipments() {
  const { state, reload }=useResolver<PortalShipmentsResponse>('portalShipments', {});
  const [open, setOpen]=useState<string | null>(null);
  const [allReminders, setAllReminders]=useState(false);
  // Rows keep the order of the first load: re-sorting after a refresh (e.g. a new dispute moves a
  // shipment up) would shift the page under the reader and the browser's scroll anchoring jumps.
  const order=useRef(new Map<string, number>());
  if(state.kind==='loading') return <LoadingBlock label="Loading your shipments" />;
  if(state.kind==='error') return <ErrorBlock message={state.message} onRetry={reload} />;
  for(const s of state.data.shipments) if(!order.current.has(s.shipmentId)) order.current.set(s.shipmentId, order.current.size);
  const d={ ...state.data, shipments: [...state.data.shipments].sort((a, b) => (order.current.get(a.shipmentId) ?? 0) - (order.current.get(b.shipmentId) ?? 0)) };
  const reminders=d.shipments.flatMap((s) => s.reminders.map((r) => ({ bl: s.blNumber, r })));
  return (
    <div className="tm-stack" data-testid="statement">
      <div className="tm-row">
        <h2 className="tm-h2 tm-grow">D&amp;D statement · {d.customers.map((c) => c.name).join(', ')}</h2>
        <span className="tm-subtlest">as of {instantLabel(d.asOf)}</span>
      </div>
      {reminders.length>0 && (
        <Message tone="warning" title="Avoid charges in the next 3 days" testId="reminders">
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {(allReminders ? reminders : reminders.slice(0, 4)).map((x, i) => (
              <li key={i}>
                BL {x.bl}: {x.r}
              </li>
            ))}
          </ul>
          {reminders.length>4 && (
            <div>
              <Button appearance="subtle" onClick={() => setAllReminders(!allReminders)} testId="reminders-all">
                {allReminders ? 'Show fewer' : `Show all ${reminders.length}`}
              </Button>
            </div>
          )}
        </Message>
      )}
      {d.shipments.length===0 ? (
        <EmptyState title="No shipments with D&D yet" />
      ) : (
        <ShipmentsTable shipments={d.shipments} open={open} setOpen={setOpen} />
      )}
      {open && <CustomerLedger key={open} payload={{ shipmentId: open }} onChanged={reload} />}
    </div>
  );
}

/** The customer's shipments, 25 to a page (a large customer can have hundreds). */
function ShipmentsTable({ shipments, open, setOpen }: { shipments: PortalShipmentsResponse['shipments']; open: string | null; setOpen: (id: string | null) => void }) {
  const page=usePage(shipments, 25);
  return (
    <>
          <table className="tm-table" aria-label="Your shipments" data-testid="shipments">
            <thead>
              <tr>
                <th>Bill of lading</th>
                <th>Vessel · port</th>
                <th className="tm-r">Containers</th>
                <th className="tm-r">D&amp;D to date</th>
                <th>Disputes</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {page.rows.map((s) => (
                <tr key={s.shipmentId}>
                  <td>
                    <strong>{s.blNumber}</strong>
                  </td>
                  <td>
                    {s.vesselVoyage} · {s.portName}
                  </td>
                  <td className="tm-r">{s.containers}</td>
                  <td className="tm-r">
                    <Money minor={s.totalMinor} currency={s.currency} />
                  </td>
                  <td>{s.openDisputes>0 ? <Lozenge tone="warning">{s.openDisputes} open</Lozenge> : <span className="tm-subtlest">none</span>}</td>
                  <td>
                    <Button appearance="subtle" onClick={() => setOpen(open===s.shipmentId ? null : s.shipmentId)} testId={`open-${s.blNumber}`}>
                      {open===s.shipmentId ? 'Hide days' : 'View days'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
      <Pager pager={page} noun="shipments" />
    </>
  );
}

function CustomerLedger({ payload, onRequest, onChanged }: { payload: { shipmentId?: string }; onRequest?: boolean; onChanged?: () => void }) {
  const { state, reload }=useResolver<PortalLedgerResponse>('portalLedger', payload);
  if(state.kind==='loading') return <LoadingBlock label="Loading the D&D days" />;
  if(state.kind==='error') {
    if(onRequest && state.code==='NOT_FOUND') return null; // a request that is not about D&D
    return <ErrorBlock message={state.message} onRetry={reload} />;
  }
  return (
    <Ledger
      data={state.data}
      reload={() => {
        reload();
        onChanged?.();
      }}
    />
  );
}

function Ledger({ data, reload }: { data: PortalLedgerResponse; reload: () => void }) {
  const focus=data.disputes.find((d) => d.id===data.focusDisputeId);
  const [containerId, setContainerId]=useState(focus?.containerId ?? data.containers[0]?.containerId ?? '');
  const [active, setActive]=useState<string | null>(null);
  const [selecting, setSelecting]=useState(false);
  const [selected, setSelected]=useState<Set<string>>(new Set());
  const [reason, setReason]=useState('');
  const [busy, setBusy]=useState(false);
  const [notice, setNotice]=useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const v=data.containers.find((c) => c.containerId===containerId) ?? data.containers[0];
  const strips=useMemo(() => (v ? rowsFromCustomerView(v) : { dates: [], rows: [] }), [v]);
  if(!v) return <EmptyState title="No containers on this shipment yet" />;
  const disputable=data.disputableContainerIds.includes(v.containerId);
  const charged=(date: string) => v.days.filter((d) => d.date===date && d.amountMinor>0);
  const amount=[...selected].reduce((s, d) => s + charged(d).reduce((a, x) => a + x.amountMinor, 0), 0);
  const total=data.containers.reduce((s, c) => s + c.totalMinor, 0);
  const disputes=data.disputes.filter((d) => d.containerId===v.containerId);

  const onDay=(date: string) => {
    if(selecting) {
      if(charged(date).length===0) return;
      setSelected((prev) => {
        const next=new Set(prev);
        if(next.has(date)) next.delete(date);
        else next.add(date);
        return next;
      });
      return;
    }
    setActive(active===date ? null : date);
  };
  const submit=async () => {
    setBusy(true);
    setNotice(null);
    try {
      const r=await call<PortalDisputeResponse>('portalRaiseDispute', { containerId: v.containerId, days: [...selected].sort(), reason });
      setNotice({ tone: 'success', text: r.message });
      setSelecting(false);
      setSelected(new Set());
      setReason('');
      reload();
    } catch(e) {
      setNotice({ tone: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="tm-card tm-stack" data-testid="portal-ledger">
      <div className="tm-row">
        <h2 className="tm-h2 tm-grow">
          BL {data.shipment.blNumber} <span className="tm-muted" style={{ fontWeight: 400 }}>· {data.customerName}</span>
        </h2>
        <span className="tm-subtlest">
          {data.shipment.vesselVoyage} · {data.shipment.portName} · as of {instantLabel(data.asOf)} ({data.shipment.timeZone})
        </span>
      </div>
      <div className="tm-row">
        <span className="tm-grow">
          D&amp;D on this shipment under your agreed terms: <strong data-testid="portal-total">{money(total, v.currency)}</strong>
        </span>
        {data.billed && (
          <span className="tm-subtlest" data-testid="portal-billed">
            Invoiced as version {data.billed.version} ({money(data.billed.totalMinor, v.currency)}) · reference <code>{data.billed.hash.slice(0, 8)}</code>
          </span>
        )}
      </div>
      {notice && <Message tone={notice.tone}>{notice.text}</Message>}
      <div className="tm-tabs tm-tabs--inline" role="tablist" aria-label="Containers">
        {data.containers.map((c) => (
          <button
            key={c.containerId}
            role="tab"
            type="button"
            className="tm-tab"
            aria-selected={c.containerId===v.containerId}
            onClick={() => {
              setContainerId(c.containerId);
              setSelected(new Set());
              setActive(null);
              setSelecting(false);
            }}
            data-testid={`pcontainer-${c.containerId}`}
          >
            {c.containerId} <Money minor={c.totalMinor} currency={c.currency} />
          </button>
        ))}
      </div>
      <span className="tm-muted">
        {v.termsName}. {selecting ? 'Click charged days to select them.' : 'Click any day to see why it was charged.'}
      </span>
      <DayStrips dates={strips.dates} rows={strips.rows} activeDate={active ?? undefined} selected={selected} onDay={(d) => onDay(d)} testId="portal-strips" />
      <StripLegend />
      {active && <DayReceipts days={v.days.filter((d) => d.date===active)} view={v} />}

      <div className="tm-row">
        {!selecting ? (
          <Button onClick={() => setSelecting(true)} disabled={!disputable} title={disputable ? undefined : 'These charges are still running. You can dispute them once they are invoiced.'} testId="portal-dispute-start">
            Dispute days…
          </Button>
        ) : (
          <>
            <span className="tm-muted">
              {selected.size} day{selected.size===1 ? '' : 's'} selected · {money(amount, v.currency)}
            </span>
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
        {!disputable && <span className="tm-subtlest">Charges on this container are still running; you can dispute them once they are invoiced.</span>}
      </div>
      {selecting && selected.size>0 && (
        <div className="tm-stack" style={{ gap: 8 }}>
          <label className="tm-field">
            <span className="tm-label">Why are these days not payable?</span>
            <textarea className="tm-textarea" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. The depot refused our empty return on these days." data-testid="portal-reason" />
          </label>
          <div>
            <Button appearance="primary" onClick={submit} disabled={busy || reason.trim().length<5} testId="portal-dispute-submit">
              Raise dispute ({money(amount, v.currency)})
            </Button>
          </div>
        </div>
      )}
      {disputes.length>0 && <DisputeList disputes={disputes} currency={v.currency} focusId={data.focusDisputeId} />}
    </section>
  );
}

function DayReceipts({ days, view }: { days: CustomerDay[]; view: CustomerContainerView }) {
  return (
    <div className="tm-stack" style={{ gap: 8 }} data-testid="portal-receipt">
      {days.map((d) => (
        <div key={`${d.scope}-${d.date}`} className="tm-card tm-stack" style={{ gap: 4 }}>
          <div className="tm-row">
            <strong className="tm-grow">
              {dateLabel(d.date)} · {d.scope.charAt(0) + d.scope.slice(1).toLowerCase()}
            </strong>
            <Money minor={d.amountMinor} currency={view.currency} />
          </div>
          <span>{d.explanation}</span>
        </div>
      ))}
    </div>
  );
}

function DisputeList({ disputes, currency, focusId }: { disputes: PortalDispute[]; currency: string; focusId?: string }) {
  return (
    <div className="tm-stack" style={{ gap: 8 }} data-testid="portal-disputes">
      <h3 className="tm-h3" style={{ margin: 0 }}>
        Your disputes
      </h3>
      {disputes.map((d) => (
        <div key={d.id} className="tm-card tm-stack" style={{ gap: 4, ...(d.id===focusId ? { outline: '2px solid var(--ds-border-selected, #1868db)' } : {}) }} data-testid={`pdispute-${d.id}`}>
          <div className="tm-row">
            <span className="tm-grow">
              {d.dayDates.map(dateLabel).join(', ')} · <strong>{money(d.amountMinor, currency)}</strong>
              {d.requestKey ? <span className="tm-subtlest"> · {d.requestKey}</span> : null}
            </span>
            <Lozenge tone={TONE[d.status]}>{DISPUTE_LABEL[d.status]}</Lozenge>
          </div>
          <span className="tm-muted">{d.reason}</span>
          {d.reply && (
            <div className="tm-muted" style={{ whiteSpace: 'pre-wrap' }} data-testid="portal-reply">
              {d.reply}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
