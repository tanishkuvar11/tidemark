import { useEffect, useState } from 'react';
import type { SetupStatus } from '@tidemark/contracts';
import { call } from '../shared/api';
import { LedgerApp } from '../ledger/LedgerApp';
import { EmptyState, ErrorBlock, LoadingBlock, useResolver } from '../shared/ui';
import { Exposure } from './Exposure';
import { Setup } from './Setup';
import { Simulator } from './Simulator';

type Tab='simulator' | 'ledger' | 'exposure' | 'setup';
const TABS: { id: Tab; label: string }[]=[
  { id: 'simulator', label: 'Gap Simulator' },
  { id: 'ledger', label: 'Evidence Ledger' },
  { id: 'exposure', label: 'Exposure' },
  { id: 'setup', label: 'Setup' },
];

export function ProjectApp({ initialTab }: { initialTab?: Tab }) {
  const [tab, setTab]=useState<Tab | null>(initialTab ?? null);
  const [version, setVersion]=useState(0);
  useEffect(() => {
    if(tab) return;
    // First run: go straight to setup until demo data exists.
    call<SetupStatus>('setupStatus', {})
      .then((s) => setTab(s.demoLoaded ? 'simulator' : 'setup'))
      .catch(() => setTab('setup'));
  }, [tab]);
  if(!tab) return <LoadingBlock label="Opening Tidemark" />;
  return (
    <div className="tm-app">
      <div className="tm-row" style={{ marginBottom: 4 }}>
        <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true">
          <rect width="24" height="24" rx="5" fill="var(--ds-background-brand-bold, #1868db)" />
          <path d="M3 15c3-3 6-3 9 0s6 3 9 0" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" />
          <path d="M12 4v8" stroke="#ffd5a1" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <div className="tm-grow">
          <h1 className="tm-h1">Tidemark</h1>
          <span className="tm-subtlest">Every D&amp;D day has a receipt.</span>
        </div>
      </div>
      <div className="tm-tabs" role="tablist" aria-label="Tidemark">
        {TABS.map((t) => (
          <button key={t.id} role="tab" type="button" className="tm-tab" aria-selected={tab===t.id} onClick={() => setTab(t.id)} data-testid={`tab-${t.id}`}>
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" key={tab==='setup' ? 'setup' : `${tab}-${version}`}>
        {tab==='simulator' && <Simulator onNeedSetup={() => setTab('setup')} />}
        {tab==='ledger' && <HeroLedger onNeedSetup={() => setTab('setup')} />}
        {tab==='exposure' && <Exposure onNeedSetup={() => setTab('setup')} />}
        {tab==='setup' && <Setup onGo={setTab} onLoaded={() => setVersion((v) => v + 1)} />}
      </div>
    </div>
  );
}

/**
 * The demo's hero shipment ledger, right on the project page (L7: a judge reaches the story without
 * opening an issue and adding its panel, which takes two more clicks in Jira).
 */
function HeroLedger({ onNeedSetup }: { onNeedSetup: () => void }) {
  const status=useResolver<SetupStatus>('setupStatus', {});
  if(status.state.kind==='loading') return <LoadingBlock label="Loading the evidence ledger" />;
  if(status.state.kind==='error') return <ErrorBlock message={status.state.message} onRetry={status.reload} />;
  const id=status.state.data.heroShipmentId;
  if(!status.state.data.demoLoaded || !id) {
    return (
      <EmptyState title="No shipments yet" action={<button type="button" className="tm-btn tm-btn--primary tm-focus" onClick={onNeedSetup}>Go to Setup</button>}>
        Load the demo in Setup to see a full ledger: every charged day with its receipt.
      </EmptyState>
    );
  }
  return (
    <div className="tm-stack">
      <span className="tm-subtlest">
        The demo&apos;s featured shipment{status.state.data.heroIssueKey ? ` (${status.state.data.heroIssueKey})` : ''}. Every shipment issue shows the same ledger in its Tidemark Evidence Ledger panel.
      </span>
      <LedgerApp shipmentId={id} />
    </div>
  );
}
