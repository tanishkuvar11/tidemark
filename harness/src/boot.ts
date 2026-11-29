const surface=new URLSearchParams(location.search).get('surface') ?? 'ledger';
const entries: Record<string, () => Promise<unknown>>={
  ledger: () => import('../../app/static/src/ledger/main.js'),
  project: () => import('../../app/static/src/project/main.js'),
  portal: () => import('../../app/static/src/portal/main.js'),
};
const load=entries[surface];
if(load) void load();
else document.body.textContent=`Unknown surface "${surface}". Try ?surface=${Object.keys(entries).join('|')}`;
