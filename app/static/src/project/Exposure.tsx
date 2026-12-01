import { useMemo, useState } from 'react';
import type { EarlyWarningsResponse, ExposureResponse } from '@tidemark/contracts';
import { AgingBars } from '../shared/charts';
import { openIssue } from '../shared/nav';
import { Button, dateLabel, EmptyState, ErrorBlock, LoadingBlock, Lozenge, Message, Money, money, useResolver } from '../shared/ui';

type Drill='float' | 'financing' | 'disputed' | 'risk';

export function Exposure({ onNeedSetup }: { onNeedSetup: () => void }) {
  const ex=useResolver<ExposureResponse>('getExposure', {});
  const ew=useResolver<EarlyWarningsResponse>('listEarlyWarnings', { horizonDays: 3 });
  const [drill, setDrill]=useState<Drill>('risk');
  const [customer, setCustomer]=useState<string | null>(null);
  if(ex.state.kind==='loading' || ew.state.kind==='loading') return <LoadingBlock label="Loading exposure" />;
  if(ex.state.kind==='error') return <ErrorBlock message={ex.state.message} onRetry={ex.reload} />;
  if(ew.state.kind==='error') return <ErrorBlock message={ew.state.message} onRetry={ew.reload} />;
  const { exposure: e, links, window }=ex.state.data;
  const warnings=ew.state.data.warnings;
  if(e.byCharge.length===0 && warnings.length===0) {
    return (
      <EmptyState title="No money in flight yet" action={<Button appearance="primary" onClick={onNeedSetup}>Go to setup</Button>}>
        Exposure appears once containers are billed by a line. Load the demo data to explore it.
      </EmptyState>
    );
  }
  return <ExposureBody data={ex.state.data} warnings={warnings} drill={drill} setDrill={setDrill} customer={customer} setCustomer={setCustomer} window={window} links={links} e={e} />;
}

function ExposureBody(props: {
  data: ExposureResponse;
  e: ExposureResponse['exposure'];
  warnings: EarlyWarningsResponse['warnings'];
  links: ExposureResponse['links'];
  window: ExposureResponse['window'];
  drill: Drill;
  setDrill: (d: Drill) => void;
  customer: string | null;
  setCustomer: (c: string | null) => void;
}) {
  const { e, warnings, links, drill, customer }=props;
  const [allWarnings, setAllWarnings]=useState(false);
  const cur=e.currency ?? 'INR';
  const expiring=warnings.filter((w) => w.state==='EXPIRING');
  const riskPerDay=expiring.reduce((s, w) => s + w.lineCostPerDayMinor, 0);
  const names=new Map(props.data.customers.map((c) => [c.id, c.name]));
  const rows=useMemo(
    () =>
      e.byCharge
        .filter((c) => !customer || c.customerId===customer)
        .filter((c) => (drill==='float' ? c.outstandingMinor>0 : drill==='financing' ? c.financingCostInWindowMinor>0 : drill==='disputed' ? c.disputedMinor>0 : false))
        .sort((a, b) => (drill==='financing' ? b.financingCostInWindowMinor - a.financingCostInWindowMinor : drill==='disputed' ? b.disputedMinor - a.disputedMinor : b.outstandingMinor - a.outstandingMinor)),
    [e, drill, customer],
  );
  const kpi=(id: Drill, label: string, value: React.ReactNode, sub: string, loss=false) => (
    <button type="button" className={`tm-card tm-kpi tm-focus ${drill===id ? 'tm-kpi--active' : ''}`} onClick={() => props.setDrill(id)} aria-pressed={drill===id} data-testid={`kpi-${id}`}>
      <span className="tm-label">{label}</span>
      <span className={`tm-kpi__value ${loss ? 'tm-kpi__value--loss' : ''}`}>{value}</span>
      <span className="tm-subtlest">{sub}</span>
    </button>
  );
  const q=`${dateLabel(props.window.from)} – ${dateLabel(props.window.to)}`;
  return (
    <div className="tm-stack" data-testid="exposure">
      {e.notes.length>0 && (
        <Message tone="warning" title="Read these numbers with care" testId="exposure-notes">
          {e.notes.map((n) => (
            <span key={n}>{n}</span>
          ))}
        </Message>
      )}
      <section className="tm-kpis" aria-label="Key figures">
        {kpi('float', 'Float: paid to lines, not yet recovered', money(e.totals.outstandingMinor, cur), `${e.byCharge.filter((c) => c.outstandingMinor>0).length} containers`)}
        {kpi('financing', 'Financing cost this quarter', money(e.totals.financingCostInWindowMinor, cur), `${q} · 12% p.a.`)}
        {kpi('disputed', 'Disputed by customers', money(e.totals.disputedMinor, cur), `${e.byCharge.filter((c) => c.disputedMinor>0).length} containers`)}
        {kpi('risk', 'At risk in the next 72 hours', `${expiring.length} containers`, `${money(riskPerDay, cur)}/day once charging starts`, expiring.length>0)}
      </section>

      <div className="tm-grid-2" style={{ gridTemplateColumns: 'minmax(320px, 1fr) minmax(320px, 1.4fr)' }}>
        <section className="tm-card tm-stack">
          <div className="tm-row">
            <h2 className="tm-h2 tm-grow">Float by customer and age</h2>
            {customer && (
              <Button appearance="subtle" onClick={() => props.setCustomer(null)}>
                Show all
              </Button>
            )}
          </div>
          <AgingBars
            currency={cur}
            rows={e.byCustomer.filter((c) => c.outstandingMinor>0).map((c) => ({ id: c.customerId, name: c.customerName, aging: c.aging, total: c.outstandingMinor }))}
            onPick={(id) => {
              props.setCustomer(id);
              if(drill==='risk') props.setDrill('float');
            }}
          />
          <div className="tm-subtlest">
            Expected float if customers pay undisputed invoices on their due dates:{' '}
            {e.projection
              .filter((_p, i) => i % 4===0 || i===e.projection.length - 1)
              .map((p) => `${dateLabel(p.date)} ${money(p.outstandingMinor, cur)}`)
              .join(' → ')}
          </div>
        </section>

        <section className="tm-card tm-stack" data-testid={`drill-${drill}`}>
          {drill==='risk' ? (
            <>
              <h2 className="tm-h2">Early warnings · next 72 hours</h2>
              {warnings.length===0 ? (
                <span className="tm-muted">No containers are about to run past their free time.</span>
              ) : (
                <table className="tm-table">
                  <thead>
                    <tr>
                      <th>Container</th>
                      <th>Customer</th>
                      <th>Charging from</th>
                      <th className="tm-r">Line / day</th>
                      <th className="tm-r">You lose / day</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {warnings.slice(0, allWarnings ? warnings.length : 10).map((w) => (
                      <tr key={`${w.containerId}-${w.scope}`}>
                        <td>
                          <div>{w.containerId}</div>
                          <div className="tm-subtlest">
                            {w.blNumber} · {w.scope.toLowerCase()}
                          </div>
                        </td>
                        <td>{w.customerName}</td>
                        <td>
                          {w.state==='EXPIRING' ? <Lozenge tone="warning">in {w.hoursLeft}h</Lozenge> : <Lozenge tone="danger">charging</Lozenge>} <span className="tm-subtlest">{dateLabel(w.chargeableFrom)}</span>
                        </td>
                        <td className="tm-r">
                          <Money minor={w.lineCostPerDayMinor} currency={w.currency} />
                        </td>
                        <td className="tm-r">
                          <Money minor={w.gapPerDayMinor} currency={w.currency} signed />
                        </td>
                        <td>
                          {w.issueKey ? (
                            <button type="button" className="tm-link" style={{ whiteSpace: 'nowrap' }} onClick={() => openIssue(w.issueKey as string)}>
                              {w.issueKey}
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {warnings.length>10 && (
                <div>
                  <button type="button" className="tm-link" onClick={() => setAllWarnings((v) => !v)} data-testid="warnings-toggle">
                    {allWarnings ? 'Show fewer' : `Show all ${warnings.length}`}
                  </button>
                </div>
              )}
              <span className="tm-subtlest">Every day Tidemark comments on the shipment issue before free time runs out, and reminds the customer on their open portal request.</span>
            </>
          ) : (
            <>
              <h2 className="tm-h2">
                {drill==='float' ? 'Containers holding float' : drill==='financing' ? 'Financing cost this quarter' : 'Disputed amounts'}
                {customer ? ` · ${names.get(customer)}` : ''}
              </h2>
              <table className="tm-table">
                <thead>
                  <tr>
                    <th>Container</th>
                    <th>Customer</th>
                    <th className="tm-r">{drill==='financing' ? 'Cost (quarter)' : drill==='disputed' ? 'Disputed' : 'Float'}</th>
                    <th className="tm-r">Age</th>
                    <th>Due</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 30).map((c) => {
                    const link=links[c.chargeId];
                    return (
                      <tr key={c.chargeId}>
                        <td>
                          <div>{c.containerId}</div>
                          <div className="tm-subtlest">{link?.blNumber}</div>
                        </td>
                        <td>{names.get(c.customerId)}</td>
                        <td className="tm-r">
                          <Money minor={drill==='financing' ? c.financingCostInWindowMinor : drill==='disputed' ? c.disputedMinor : c.outstandingMinor} currency={cur} />
                        </td>
                        <td className="tm-r tm-num">{c.agingDays===null ? 'n/a' : `${c.agingDays}d`}</td>
                        <td>{c.dueDate ? dateLabel(c.dueDate) : <span className="tm-subtlest">not billed</span>}</td>
                        <td>
                          {link?.issueKey ? (
                            <button type="button" className="tm-link" style={{ whiteSpace: 'nowrap' }} onClick={() => openIssue(link.issueKey as string)}>
                              {link.issueKey}
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {rows.length===0 && <span className="tm-muted">Nothing here.</span>}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
