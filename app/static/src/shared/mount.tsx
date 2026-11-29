import './app.css';
import { createRoot } from 'react-dom/client';
import type { ReactElement } from 'react';
import { view } from '@forge/bridge';

/** Mounts a surface after enabling the host (Jira) theme so tokens resolve in light and dark. */
export function mount(el: ReactElement) {
  const root=document.getElementById('root');
  if(!root) throw new Error('#root missing');
  view.theme.enable().catch(() => undefined).finally(() => createRoot(root).render(el));
}
