// Setup tab, after the demo is loaded: connect the JSM customer portal, and run the daily early warnings
// on demand (the scheduled trigger runs the same code every day).
import { useState } from 'react';
import type { EarlyWarningRun, GraphStatusResponse, GraphSyncResponse, PortalSetupResponse } from '@tidemark/contracts';
import { call } from '../shared/api';
import { openIssue } from '../shared/nav';
import { Button, ErrorBlock, LoadingBlock, Lozenge, Message, Select, useResolver } from '../shared/ui';

export function PortalSetupCard() {
  const status=useResolver<PortalSetupResponse>('portalSetupStatus', {});
  const [deskId, setDeskId]=useState('');
  const [busy, setBusy]=useState(false);
  const [error, setError]=useState<string | null>(null);
  const [done, setDone]=useState<PortalSetupResponse | null>(null);
  if(status.state.kind==='loading') return <LoadingBlock label="Checking the customer portal" />;
  if(status.state.kind==='error') return <ErrorBlock message={status.state.message} onRetry={status.reload} />;
  const s=done ?? status.state.data;
  const desk=deskId || s.serviceDeskId || s.serviceDesks[0]?.id || '';
  const connect=async () => {
    setBusy(true);
    setError(null);
    try {
      setDone(await call<PortalSetupResponse>('portalSetup', desk ? { serviceDeskId: desk } : {}));
    } catch(e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const preview=s.organizations.find((o) => o.customerId===s.previewAs);
  return (
    <section className="tm-card tm-stack" data-testid="portal-setup">
      <div className="tm-row">
        <h2 className="tm-h2 tm-grow">Customer portal</h2>
        {s.ok ? <Lozenge tone="success">Connected</Lozenge> : <Lozenge>Not connected</Lozenge>}
      </div>
      <p style={{ margin: 0 }}>
        Customers see their own D&amp;D days in your Jira Service Management portal (never your line costs) and can dispute specific days. A dispute becomes a request in the service space, and your decision is posted back to it.
      </p>
      {s.serviceDesks.length===0 ? (
        <Message tone="warning" title="No service space yet">
          {s.message} In Jira, choose <strong>Spaces → Create space → Service management</strong>, then come back and connect it.
        </Message>
      ) : (
        <div className="tm-row" style={{ alignItems: 'flex-end' }}>
          <Select label="Service space" value={desk} options={s.serviceDesks.map((d) => ({ value: d.id, label: `${d.projectName} (${d.projectKey})` }))} onChange={setDeskId} testId="portal-desk" />
          <Button appearance={s.ok ? 'default' : 'primary'} onClick={connect} disabled={busy || !desk} testId="portal-connect">
            {busy ? 'Connecting…' : s.ok ? 'Reconnect' : 'Connect portal'}
          </Button>
        </div>
      )}
      {error && <ErrorBlock message={error} />}
      {s.ok && (
        <div className="tm-stack" style={{ gap: 4 }} data-testid="portal-connected">
          <span>
            {s.message} Disputes are raised as <strong>{s.requestTypeName}</strong> requests. One organization per customer:{' '}
            {s.organizations.map((o) => o.customerName).join(', ')}.
          </span>
          {preview && (
            <span className="tm-subtlest">
              You were added to <strong>{preview.customerName}</strong>&apos;s organization, so the portal shows you their statement. Add each customer&apos;s people to their organization in the service space.
            </span>
          )}
        </div>
      )}
    </section>
  );
}

export function WarningsCard() {
  const [busy, setBusy]=useState<'dry' | 'post' | null>(null);
  const [run, setRun]=useState<EarlyWarningRun | null>(null);
  const [error, setError]=useState<string | null>(null);
  const go=async (dryRun: boolean) => {
    setBusy(dryRun ? 'dry' : 'post');
    setError(null);
    try {
      setRun(await call<EarlyWarningRun>('runEarlyWarnings', { horizonDays: 3, dryRun }));
    } catch(e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="tm-card tm-stack" data-testid="warnings-card">
      <h2 className="tm-h2">Daily early warnings</h2>
      <p style={{ margin: 0 }}>
        Every day Tidemark comments on each shipment issue whose containers will start costing money within 72 hours, with the line&apos;s cost per day. A warning is posted once. If the customer has an open portal request on that shipment, they get a reminder there too.
      </p>
      <div className="tm-row">
        <Button onClick={() => go(true)} disabled={busy!==null} testId="warnings-dry">
          {busy==='dry' ? 'Checking…' : 'Preview today’s warnings'}
        </Button>
        <Button appearance="primary" onClick={() => go(false)} disabled={busy!==null} testId="warnings-post">
          {busy==='post' ? 'Posting…' : 'Post now'}
        </Button>
      </div>
      {error && <ErrorBlock message={error} />}
      {run && (
        <div className="tm-stack" style={{ gap: 8 }} data-testid="warnings-result">
          <Message tone={run.errors.length ? 'warning' : 'success'}>
            {run.dryRun ? 'Preview: ' : ''}
            {run.posted.length} shipment{run.posted.length===1 ? '' : 's'} {run.dryRun ? 'would get' : 'got'} a warning; {run.alreadyPosted} of {run.warnings} warnings were posted before.
            {run.errors.length ? ` ${run.errors.length} problem(s): ${run.errors.join('; ')}` : ''}
          </Message>
          {run.posted.slice(0, 5).map((p) => (
            <div key={p.shipmentId} className="tm-card tm-stack" style={{ gap: 4 }}>
              <div className="tm-row">
                <strong className="tm-grow">{p.issueKey ?? p.shipmentId}</strong>
                {p.customerNotified && <Lozenge tone="info">Customer reminded</Lozenge>}
                {p.issueKey && (
                  <Button appearance="subtle" onClick={() => openIssue(p.issueKey as string)}>
                    Open
                  </Button>
                )}
              </div>
              <span className="tm-subtlest" style={{ whiteSpace: 'pre-wrap' }}>
                {p.text}
              </span>
            </div>
          ))}
          {run.posted.length>5 && <span className="tm-subtlest">and {run.posted.length - 5} more.</span>}
        </div>
      )}
    </section>
  );
}

export function GraphSetupCard() {
  const status=useResolver<GraphStatusResponse>('graphStatus', {});
  const [busy, setBusy]=useState(false);
  const [run, setRun]=useState<GraphSyncResponse | null>(null);
  const [error, setError]=useState<string | null>(null);
  if(status.state.kind==='loading') return <LoadingBlock label="Checking Teamwork Graph" />;
  if(status.state.kind==='error') return <ErrorBlock message={status.state.message} onRetry={status.reload} />;
  const s=status.state.data;
  const last=run ?? s.lastSync;
  const publish=async () => {
    setBusy(true);
    setError(null);
    try {
      setRun(await call<GraphSyncResponse>('graphSync', {}));
      status.reload();
    } catch(e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="tm-card tm-stack" data-testid="graph-setup">
      <div className="tm-row">
        <h2 className="tm-h2 tm-grow">Teamwork Graph</h2>
        {s.connected ? <Lozenge tone="success">Connected</Lozenge> : <Lozenge>Not connected</Lozenge>}
      </div>
      <p style={{ margin: 0 }}>
        Tidemark publishes each shipment and container as a record linked to its Jira issue, so Rovo Search, Rovo Chat and Smart Links can find them. Only metadata is published (bill of lading, customer, line, port, vessel, containers and D&amp;D status). Amounts, rates and contract terms stay in Tidemark.
      </p>
      {!s.connected ? (
        <Message tone="info" title="One-time step for an admin">
          In Atlassian Administration open <strong>Apps → your site → Connected apps → Tidemark → Connections</strong>, find <strong>Tidemark D&amp;D records</strong> under Teamwork Graph connectors, and choose <strong>Connect</strong>. Tidemark publishes the records straight away. Connectors need Rovo on the site; without it the connector shows as not available, and the rest of Tidemark works as usual.
        </Message>
      ) : (
        <div className="tm-row">
          <span className="tm-grow tm-subtlest" data-testid="graph-last">
            {s.connectionName ? `Connection "${s.connectionName}". ` : ''}
            {last ? `${last.message} ${last.objects ? `(${last.accepted} of ${last.objects} records)` : ''}` : 'Nothing published yet.'}
          </span>
          <Button appearance="primary" onClick={publish} disabled={busy} testId="graph-publish">
            {busy ? 'Publishing…' : 'Publish now'}
          </Button>
        </div>
      )}
      {error && <ErrorBlock message={error} />}
    </section>
  );
}
