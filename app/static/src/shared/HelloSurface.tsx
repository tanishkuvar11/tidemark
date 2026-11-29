import { useEffect, useState } from 'react';
import { view } from '@forge/bridge';
import { call } from './api.js';
import { HelloCard, type HelloCardProps, type HelloResponse } from '@tidemark/ui-shared';

export function HelloSurface({ title, surface }: { title: string; surface: string }) {
  const [state, setState]=useState<HelloCardProps['state']>({ kind: 'loading' });
  useEffect(() => {
    view.theme.enable().catch(() => undefined);
    call<HelloResponse>('hello', { surface })
      .then((data) => setState({ kind: 'ok', data }))
      .catch((e: unknown) => setState({ kind: 'error', message: e instanceof Error ? e.message : String(e) }));
  }, [surface]);
  return <HelloCard title={title} state={state} />;
}
