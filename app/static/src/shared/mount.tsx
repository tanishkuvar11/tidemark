import { createRoot } from 'react-dom/client';
import type { ReactElement } from 'react';

export function mount(el: ReactElement) {
  const root=document.getElementById('root');
  if(!root) throw new Error('#root missing');
  createRoot(root).render(el);
}
