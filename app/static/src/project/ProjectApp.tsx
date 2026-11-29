import { useEffect, useState } from 'react';
import type { SetupStatus } from '@tidemark/contracts';
import { call } from '../shared/api';
import { LoadingBlock } from '../shared/ui';
import { Exposure } from './Exposure';
import { Setup } from './Setup';
import { Simulator } from './Simulator';

type Tab='simulator' | 'exposure' | 'setup';
const TABS: { id: Tab; label: string }[]=[
  { id: 'simulator', label: 'Gap Simulator' },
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
        {tab==='exposure' && <Exposure onNeedSetup={() => setTab('setup')} />}
        {tab==='setup' && <Setup onGo={setTab} onLoaded={() => setVersion((v) => v + 1)} />}
      </div>
    </div>
  );
}
