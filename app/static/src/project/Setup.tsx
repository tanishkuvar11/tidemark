import { useState } from 'react';
import type { BootstrapDemoResponse, JiraLinkResult, JiraProjectOption, SetupStatus } from '@tidemark/contracts';
import { call } from '../shared/api';
import { openIssue } from '../shared/nav';
import { Button, ErrorBlock, LoadingBlock, Lozenge, Message, Modal, Select, useResolver } from '../shared/ui';
import { GraphSetupCard, PortalSetupCard, WarningsCard } from './Operations';

export function Setup({ onGo, onLoaded }: { onGo: (tab: 'simulator' | 'ledger' | 'exposure') => void; onLoaded: () => void }) {
  const status=useResolver<SetupStatus>('setupStatus', {});
  const [running, setRunning]=useState(false);
  const [result, setResult]=useState<BootstrapDemoResponse | null>(null);
  const [error, setError]=useState<string | null>(null);
  const [projects, setProjects]=useState<JiraProjectOption[] | null>(null);
  const [projectKey, setProjectKey]=useState('');
  const [confirmReset, setConfirmReset]=useState(false);
  const [progress, setProgress]=useState<string>('');

  const load=async (key?: string) => {
    setRunning(true);
    setError(null);
    try {
      setProgress('Writing shipments, containers and terms, and preparing the Jira project…');
      const r=await call<BootstrapDemoResponse>('bootstrapDemo', key ? { projectKey: key } : {});
      // Link or create issues in small batches (each call stays far inside Forge's time limit).
      if(r.jira?.ok) {
        let created=0;
        let reused=0;
        let step: JiraLinkResult=r.jira;
        for(let i=0; i<20 && (step.remaining ?? 0)>0; i++) {
          setProgress(`Creating Jira issues… ${step.linked ?? 0} of ${step.total ?? '?'} shipments linked`);
          step=await call<JiraLinkResult>('linkDemoIssues', { projectKey: r.jira.projectKey, batch: 20 });
          if(!step.ok) break;
          created+=step.issuesCreated;
          reused+=step.issuesExisting;
        }
        r.jira=step.ok ? { ...step, projectCreated: r.jira.projectCreated ?? false, issuesCreated: created, issuesExisting: reused } : step;
      }
      setResult(r);
      if(r.jira?.needsProjectChoice) {
        const ps=await call<JiraProjectOption[]>('listJiraProjects', {});
        setProjects(ps);
        setProjectKey(ps[0]?.key ?? '');
      } else setProjects(null);
      status.reload();
      onLoaded();
    } catch(e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };
  const reset=async () => {
    setConfirmReset(false);
    setRunning(true);
    try {
      await call('resetDemo', { confirm: true });
      setResult(null);
      status.reload();
      onLoaded();
    } catch(e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  if(status.state.kind==='loading') return <LoadingBlock label="Checking setup" />;
  if(status.state.kind==='error') return <ErrorBlock message={status.state.message} onRetry={status.reload} />;
  const s=status.state.data;

  return (
    <div className="tm-stack" data-testid="setup" style={{ maxWidth: 860 }}>
      <section className="tm-card tm-stack">
        <div className="tm-row">
          <h2 className="tm-h2 tm-grow">{s.demoLoaded ? 'Demo data is loaded' : 'See Tidemark with realistic data'}</h2>
          {s.demoLoaded ? <Lozenge tone="success">Ready</Lozenge> : <Lozenge>Not loaded</Lozenge>}
        </div>
        {!s.demoLoaded ? (
          <>
            <p style={{ margin: 0 }}>
              Loads 40 shipments (about 100 containers) at Los Angeles, Rotterdam and Singapore, with fictional lines and customers, and creates one Jira issue per shipment in a <strong>TDM</strong> project. Takes about 20 seconds.
            </p>
            <div>
              <Button appearance="primary" onClick={() => load()} disabled={running} testId="load-demo">
                {running ? 'Loading demo data…' : 'Load demo data'}
              </Button>
            </div>
          </>
        ) : (
          <div className="tm-stack" style={{ gap: 6 }}>
            <span>
              {s.counts.shipments} shipments · {s.counts.containers} containers · {s.counts.terms} sets of terms · demo clock {s.asOf?.slice(0, 10)}
            </span>
            <span>{s.projectKey ? `Linked to ${s.linkedIssues} issues in project ${s.projectKey}.` : 'Not linked to Jira issues yet.'}</span>
            {s.linkedIssues<(s.counts.shipments ?? 0) && !running && !result?.jira && (
              <Message tone="warning" title={`${(s.counts.shipments ?? 0)-s.linkedIssues} shipments have no Jira issue yet`}>
                <span>Issues that already exist in Jira are reused, so nothing is duplicated.</span>
                <div>
                  <Button appearance="primary" onClick={() => load(s.projectKey ?? undefined)} testId="finish-linking">
                    Finish linking Jira issues
                  </Button>
                </div>
              </Message>
            )}
          </div>
        )}
        {running && (
          <div aria-live="polite" className="tm-stack" style={{ gap: 4 }}>
            <div className="tm-skeleton" style={{ height: 6 }} />
            <span className="tm-subtlest" data-testid="progress">{progress}</span>
          </div>
        )}
        {error && <ErrorBlock message={error} />}
        {result?.jira && !result.jira.ok && (
          <Message tone="warning" title="The data is loaded, but Jira issues were not created">
            <span>{result.jira.message}</span>
            {projects && projects.length>0 && (
              <div className="tm-row" style={{ alignItems: 'flex-end' }}>
                <Select label="Use an existing project" value={projectKey} options={projects.map((p) => ({ value: p.key, label: `${p.name} (${p.key})` }))} onChange={setProjectKey} testId="pick-project" />
                <Button appearance="primary" disabled={!projectKey || running} onClick={() => load(projectKey)} testId="use-project">
                  Create issues there
                </Button>
              </div>
            )}
          </Message>
        )}
        {result?.jira?.ok && (
          <Message tone="success">
            {result.jira.projectCreated ? `Created project ${result.jira.projectKey}. ` : ''}
            {result.jira.issuesCreated} issues created, {result.jira.issuesExisting} existing issues linked.
          </Message>
        )}
      </section>

      {s.demoLoaded && (
        <section className="tm-card tm-stack" data-testid="tour">
          <h2 className="tm-h2">A four-step tour</h2>
          <ol className="tm-stack" style={{ margin: 0, paddingLeft: 18, gap: 10 }}>
            <li>
              <strong>Gap Simulator.</strong> Brightmart&apos;s negotiated terms against Meridian Line&apos;s tariff. Edit a free day or a rate and watch the loss map move.{' '}
              <Button appearance="subtle" onClick={() => onGo('simulator')}>
                Open
              </Button>
            </li>
            <li>
              <strong>Evidence Ledger.</strong> Every charged day on BL MRDN-LAX-24117 with its receipt, and a &ldquo;Why?&rdquo; that explains the $1,755 loss.{' '}
              <Button appearance="primary" onClick={() => onGo('ledger')} testId="open-ledger">
                Open the ledger
              </Button>
              {s.heroIssueKey && (
                <Button appearance="subtle" onClick={() => openIssue(s.heroIssueKey as string)} testId="open-hero">
                  Open {s.heroIssueKey} in Jira
                </Button>
              )}
            </li>
            <li>
              <strong>Dispute.</strong> On the same issue, select two charged customer days and raise a dispute; the receipts travel with it.
            </li>
            <li>
              <strong>Exposure.</strong> Money paid to lines but not yet recovered, its financing cost, and containers about to start costing money.{' '}
              <Button appearance="subtle" onClick={() => onGo('exposure')}>
                Open
              </Button>
            </li>
          </ol>
          <div className="tm-row">
            <span className="tm-grow tm-subtlest">Tip: in Jira, open an issue&apos;s apps menu (⬡ under the title) and choose Tidemark to see its ledger.</span>
            <Button appearance="subtle" onClick={() => load()} disabled={running}>
              Reload demo
            </Button>
            <Button appearance="subtle" onClick={() => setConfirmReset(true)} disabled={running}>
              Remove demo data
            </Button>
          </div>
        </section>
      )}

      {s.demoLoaded && <PortalSetupCard />}
      {s.demoLoaded && <WarningsCard />}
      {s.demoLoaded && <GraphSetupCard />}

      {confirmReset && (
        <Modal
          title="Remove the demo data?"
          onClose={() => setConfirmReset(false)}
          footer={
            <>
              <Button appearance="subtle" onClick={() => setConfirmReset(false)}>
                Cancel
              </Button>
              <Button appearance="danger" onClick={reset} testId="reset-confirm">
                Remove
              </Button>
            </>
          }
        >
          <p style={{ margin: 0 }}>This deletes Tidemark&apos;s shipments, terms, charges and disputes from app storage. Jira issues are left as they are, so you can delete them yourself if you want.</p>
        </Modal>
      )}
    </div>
  );
}
