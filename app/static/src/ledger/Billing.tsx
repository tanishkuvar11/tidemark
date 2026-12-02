// Ops -> Billing pieces of the issue panel: the billing snapshot card and its history, dispute decisions,
// and correcting a container event.
import { useState } from 'react';
import { DISPUTE_LABEL, instantFromLocal, localDateTime, type Dispute, type SnapshotDiff } from '@tidemark/core';
import type { ContainerComparison, DisputeResponse, FreezeResponse, GraphRecordResponse, LedgerResponse, RecordEventResponse, SnapshotsResponse } from '@tidemark/contracts';
import { call } from '../shared/api';
import { Button, dateLabel, Drawer, ErrorBlock, instantLabel, LoadingBlock, Lozenge, Message, Modal, Money, money, Select, useResolver, type Tone } from '../shared/ui';

const short=(hash: string) => `${hash.slice(0, 8)}…`;

export function BillingCard({ data, onChanged }: { data: LedgerResponse; onChanged: (msg: string) => void }) {
  const [history, setHistory]=useState(false);
  const [busy, setBusy]=useState(false);
  const [error, setError]=useState<string | null>(null);
  const b=data.billing;
  const freeze=async () => {
    setBusy(true);
    setError(null);
    try {
      const r=await call<FreezeResponse>('freezeSnapshot', { shipmentId: data.shipment.id, reason: b ? 'Re-frozen after the ledger changed' : 'Frozen for billing' });
      onChanged(r.created ? `Billing snapshot v${r.snapshot.version} frozen${r.diff ? ` (${r.diff.totalDeltaMinor>=0 ? '+' : '−'}${money(Math.abs(r.diff.totalDeltaMinor), r.snapshot.content.currency)} vs v${r.diff.fromVersion})` : ''}.` : `Nothing changed since v${r.snapshot.version}.`);
    } catch(e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  if(!b) {
    return (
      <section className="tm-card tm-row" data-testid="billing" aria-label="Billing snapshot">
        <span className="tm-grow tm-muted">Not frozen for billing yet. "Mark ready to bill" freezes what the customer will be invoiced, with a tamper-evident hash.</span>
        {error && <span className="tm-error-text">{error}</span>}
      </section>
    );
  }
  return (
    <section className="tm-card tm-stack" style={{ gap: 8 }} data-testid="billing" aria-label="Billing snapshot">
      <div className="tm-row">
        <strong>Billing snapshot v{b.version}</strong>
        <Lozenge tone={b.matchesLatest ? 'success' : 'warning'}>{b.matchesLatest ? 'Matches the ledger' : 'Ledger changed'}</Lozenge>
        <span className="tm-grow tm-subtlest">
          {b.reason} · {instantLabel(b.createdAt)} · <code title={b.hash}>{short(b.hash)}</code>
        </span>
        <Money minor={b.totalMinor} currency={b.currency} />
      </div>
      <div className="tm-row">
        {!b.matchesLatest && (
          <Button appearance="primary" onClick={freeze} disabled={busy} testId="freeze">
            Freeze v{b.version + 1}
          </Button>
        )}
        <Button appearance="subtle" onClick={() => setHistory(true)} testId="billing-history">
          Versions and changes
        </Button>
        {error && <span className="tm-error-text">{error}</span>}
      </div>
      {history && <SnapshotHistory shipmentId={data.shipment.id} onClose={() => setHistory(false)} />}
    </section>
  );
}

function DiffTable({ diff, currency, testId }: { diff: SnapshotDiff; currency: string; testId?: string }) {
  if(diff.changes.length===0) return <span className="tm-subtlest">No day changed.</span>;
  const cell=(d?: { amountMinor: number; tierIndex?: number; status: string }) => (d ? `${money(d.amountMinor, currency)}${d.tierIndex ? ` · tier ${d.tierIndex}` : d.status==='FREE' ? ' · free' : ''}` : 'none');
  return (
    <table className="tm-table" data-testid={testId}>
      <thead>
        <tr>
          <th>Container · day</th>
          <th className="tm-r">Before</th>
          <th className="tm-r">After</th>
          <th className="tm-r">Change</th>
        </tr>
      </thead>
      <tbody>
        {diff.changes.map((c) => (
          <tr key={`${c.containerId}-${c.scope}-${c.date}`}>
            <td>
              {c.containerId} · {c.scope.toLowerCase()} · {dateLabel(c.date)}
            </td>
            <td className="tm-r">{cell(c.before)}</td>
            <td className="tm-r">{cell(c.after)}</td>
            <td className="tm-r">
              <Money minor={c.deltaMinor} currency={currency} signed />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SnapshotHistory({ shipmentId, onClose }: { shipmentId: string; onClose: () => void }) {
  const { state, reload }=useResolver<SnapshotsResponse>('listSnapshots', { shipmentId });
  return (
    <Drawer title="Billing snapshots" onClose={onClose} testId="snapshots">
      {state.kind==='loading' && <LoadingBlock label="Loading snapshots" />}
      {state.kind==='error' && <ErrorBlock message={state.message} onRetry={reload} />}
      {state.kind==='ok' && (
        <div className="tm-stack">
          {state.data.verified.ok ? (
            <Message tone="success" title="Chain verified">
              Every version&apos;s content matches its hash, and each version links to the one before it.
            </Message>
          ) : (
            <Message tone="error" title="Chain broken">
              Version {state.data.verified.version}: {state.data.verified.problem}.
            </Message>
          )}
          {state.data.pending && (
            <section className="tm-card tm-stack" style={{ gap: 8 }}>
              <strong>Not frozen yet: today&apos;s ledger vs v{state.data.pending.fromVersion}</strong>
              <DiffTable diff={state.data.pending} currency={state.data.versions.at(-1)?.content.currency ?? 'INR'} testId="pending-diff" />
            </section>
          )}
          {[...state.data.versions].reverse().map((v) => {
            const diff=state.data.diffs.find((d) => d.toVersion===v.version);
            return (
              <section key={v.id} className="tm-card tm-stack" style={{ gap: 8 }} data-testid={`snapshot-v${v.version}`}>
                <div className="tm-row">
                  <strong className="tm-grow">
                    v{v.version} · {v.reason}
                  </strong>
                  <Money minor={v.content.totalMinor} currency={v.content.currency} />
                </div>
                <span className="tm-subtlest">
                  {instantLabel(v.createdAt)} · hash <code>{short(v.hash)}</code>
                  {v.prevHash ? (
                    <>
                      {' '}
                      · after <code>{short(v.prevHash)}</code>
                    </>
                  ) : null}
                </span>
                {diff && <DiffTable diff={diff} currency={v.content.currency} testId={`diff-v${v.version}`} />}
              </section>
            );
          })}
        </div>
      )}
    </Drawer>
  );
}

const DISPUTE_TONE: Record<Dispute['status'], Tone>={ OPEN: 'warning', UNDER_REVIEW: 'info', ACCEPTED: 'success', REJECTED: 'default' };

export function DisputeStatus({ status }: { status: Dispute['status'] }) {
  return <Lozenge tone={DISPUTE_TONE[status]}>{DISPUTE_LABEL[status]}</Lozenge>;
}

/** Review / accept / reject buttons for one dispute; the decision note goes to the customer. */
export function DisputeDecision({ dispute, onDone }: { dispute: Dispute; onDone: (msg: string, tone?: 'success' | 'warning') => void }) {
  const [deciding, setDeciding]=useState<'ACCEPTED' | 'REJECTED' | null>(null);
  const [note, setNote]=useState('');
  const [busy, setBusy]=useState(false);
  const [error, setError]=useState<string | null>(null);
  const move=async (status: 'UNDER_REVIEW' | 'ACCEPTED' | 'REJECTED', n?: string) => {
    setBusy(true);
    setError(null);
    try {
      const r=await call<DisputeResponse>('resolveDispute', { disputeId: dispute.id, status, ...(n?.trim() ? { note: n.trim() } : {}) });
      setDeciding(null);
      // The decision is saved either way; if the reply did not reach the request, say so plainly (L7).
      const told=r.notified ? ` The customer was told on ${dispute.requestKey}.` : r.notified===false ? ` The reply could not be posted to ${dispute.requestKey} (${r.notifyError ?? 'no answer from the service desk'}), so tell the customer another way.` : '';
      onDone(`Dispute ${DISPUTE_LABEL[status].toLowerCase()}.${told}`, r.notified===false ? 'warning' : 'success');
    } catch(e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  if(dispute.status==='ACCEPTED' || dispute.status==='REJECTED') return null;
  return (
    <span className="tm-row" style={{ gap: 4 }}>
      {dispute.status==='OPEN' && (
        <Button appearance="subtle" onClick={() => move('UNDER_REVIEW')} disabled={busy} testId={`review-${dispute.id}`}>
          Start review
        </Button>
      )}
      <Button appearance="subtle" onClick={() => setDeciding('ACCEPTED')} disabled={busy} testId={`accept-${dispute.id}`}>
        Accept
      </Button>
      <Button appearance="subtle" onClick={() => setDeciding('REJECTED')} disabled={busy} testId={`reject-${dispute.id}`}>
        Reject
      </Button>
      {error && <span className="tm-error-text">{error}</span>}
      {deciding && (
        <Modal
          title={deciding==='ACCEPTED' ? 'Accept and credit the customer' : 'Reject with the receipts'}
          onClose={() => setDeciding(null)}
          testId="decide-modal"
          footer={
            <>
              <Button appearance="subtle" onClick={() => setDeciding(null)}>
                Cancel
              </Button>
              <Button appearance={deciding==='ACCEPTED' ? 'primary' : 'danger'} onClick={() => move(deciding, note)} disabled={busy} testId="decide-submit">
                {deciding==='ACCEPTED' ? 'Accept' : 'Reject'}
              </Button>
            </>
          }
        >
          <p style={{ margin: 0 }}>
            {dispute.dayDates.map(dateLabel).join(', ')} · <strong>{money(dispute.amountMinor ?? 0)}</strong>
          </p>
          <p className="tm-muted" style={{ margin: 0 }}>
            {deciding==='ACCEPTED' ? 'The amount becomes a credit: Exposure moves it from disputed to unrecoverable.' : 'Tidemark replies with the receipt of every disputed day under the customer’s own terms. Add a note if you want.'}
            {dispute.requestKey ? ` The reply is posted on ${dispute.requestKey}.` : ''}
          </p>
          <label className="tm-field">
            <span className="tm-label">Note to the customer (optional)</span>
            <textarea className="tm-textarea" value={note} onChange={(e) => setNote(e.target.value)} data-testid="decide-note" />
          </label>
        </Modal>
      )}
    </span>
  );
}

const KINDS=[
  { value: 'DISCHARGED', label: 'Discharged' },
  { value: 'GATE_OUT_FULL', label: 'Gate-out full' },
  { value: 'GATE_IN_EMPTY', label: 'Gate-in empty (returned)' },
] as const;

/** Record or correct a container event in the port's local time (as gate logs show it). */
export function CorrectEventModal({ cmp, timeZone, onClose, onDone }: { cmp: ContainerComparison; timeZone: string; onClose: () => void; onDone: (msg: string) => void }) {
  const initial=cmp.events.find((e) => e.kind==='GATE_IN_EMPTY') ? 'GATE_IN_EMPTY' : cmp.events.find((e) => e.kind==='GATE_OUT_FULL') ? 'GATE_IN_EMPTY' : 'GATE_OUT_FULL';
  const [kind, setKind]=useState<(typeof KINDS)[number]['value']>(initial);
  const existing=cmp.events.find((e) => e.kind===kind);
  const start=existing ? localDateTime(existing.at, timeZone) : { date: '', time: '10:00' };
  const [date, setDate]=useState(start.date);
  const [time, setTime]=useState(start.time);
  const [note, setNote]=useState('');
  const [busy, setBusy]=useState(false);
  const [error, setError]=useState<string | null>(null);
  const pick=(k: (typeof KINDS)[number]['value']) => {
    setKind(k);
    const e=cmp.events.find((x) => x.kind===k);
    const lt=e ? localDateTime(e.at, timeZone) : { date: '', time: '10:00' };
    setDate(lt.date);
    setTime(lt.time);
  };
  const save=async () => {
    setBusy(true);
    setError(null);
    try {
      const r=await call<RecordEventResponse>('recordEvent', { containerId: cmp.container.id, kind, at: instantFromLocal(date, time, timeZone), ...(note.trim() ? { note: note.trim() } : {}) });
      const b=r.billing;
      onDone(`${KINDS.find((k) => k.value===kind)?.label} ${r.replaced ? 'corrected' : 'recorded'} for ${cmp.container.id}.${b?.created ? ` Billing snapshot v${b.snapshot.version} created (${b.diff ? `${b.diff.totalDeltaMinor>=0 ? '+' : '−'}${money(Math.abs(b.diff.totalDeltaMinor), b.snapshot.content.currency)}` : 'new'}).` : ''}`);
    } catch(e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Correct an event · ${cmp.container.id}`}
      onClose={onClose}
      testId="event-modal"
      footer={
        <>
          <Button appearance="subtle" onClick={onClose}>
            Cancel
          </Button>
          <Button appearance="primary" onClick={save} disabled={busy || !date || !time} testId="event-save">
            Save
          </Button>
        </>
      }
    >
      <Select label="Event" value={kind} options={KINDS.map((k) => ({ value: k.value, label: `${k.label}${cmp.events.some((e) => e.kind===k.value) ? '' : ' (not recorded yet)'}` }))} onChange={pick} testId="event-kind" />
      <div className="tm-row" style={{ alignItems: 'flex-end' }}>
        <label className="tm-field">
          <span className="tm-label">Date ({timeZone})</span>
          <input className="tm-input" type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="event-date" />
        </label>
        <label className="tm-field">
          <span className="tm-label">Time</span>
          <input className="tm-input" type="time" value={time} onChange={(e) => setTime(e.target.value)} data-testid="event-time" />
        </label>
      </div>
      <label className="tm-field">
        <span className="tm-label">Source or note (kept on the event)</span>
        <input className="tm-input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Depot EIR 4471" data-testid="event-note" />
      </label>
      <span className="tm-subtlest">If this shipment was frozen for billing, saving creates a new snapshot version and shows what changed.</span>
      {error && <span className="tm-error-text">{error}</span>}
    </Modal>
  );
}

/** What Teamwork Graph holds for this shipment, read back from the graph (metadata only). */
export function GraphCard({ shipmentId }: { shipmentId: string }) {
  const { state }=useResolver<GraphRecordResponse>('graphRecord', { shipmentId });
  if(state.kind!=='ok' || !state.data.connected) return null;
  const r=state.data;
  return (
    <section className="tm-card tm-row" data-testid="graph-card" aria-label="Teamwork Graph">
      <strong>Teamwork Graph</strong>
      {r.found ? (
        <>
          <Lozenge tone={r.indexStatus==='INDEXED' ? 'success' : 'default'}>{r.indexStatus==='INDEXED' ? 'Searchable in Rovo' : 'Published'}</Lozenge>
          <span className="tm-grow tm-subtlest">
            D&amp;D record and {r.containersFound} of {r.containersTotal} containers, linked to this issue{r.lastUpdatedAt ? ` · updated ${instantLabel(r.lastUpdatedAt)}` : ''}. Metadata only: no amounts or terms.
          </span>
        </>
      ) : (
        <span className="tm-grow tm-subtlest">{r.error ? `Could not read the graph just now (${r.error}).` : 'Not published yet. It will be on the next sync.'}</span>
      )}
    </section>
  );
}
