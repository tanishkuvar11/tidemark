import { token } from '@atlaskit/tokens';
import type { HelloResponse } from './contracts.js';

export interface HelloCardProps {
  title: string;
  state: { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ok'; data: HelloResponse };
}

export function HelloCard({ title, state }: HelloCardProps) {
  return (
    <section
      style={{
        fontFamily: token('font.family.body'),
        color: token('color.text'),
        background: token('elevation.surface.raised'),
        boxShadow: token('elevation.shadow.raised'),
        borderRadius: token('radius.large', '8px'),
        padding: token('space.300'),
        maxWidth: 520,
      }}
    >
      <h2 style={{ font: token('font.heading.medium'), margin: 0 }}>{title}</h2>
      {state.kind==='loading' && <p style={{ color: token('color.text.subtlest') }}>Loading…</p>}
      {state.kind==='error' && (
        <p role="alert" style={{ color: token('color.text.danger') }}>
          Couldn't reach Tidemark: {state.message}
        </p>
      )}
      {state.kind==='ok' && (
        <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: `${token('space.050')} ${token('space.200')}`, margin: `${token('space.200')} 0 0` }}>
          <dt style={{ color: token('color.text.subtle') }}>Resolver says</dt>
          <dd data-testid="hello-message" style={{ margin: 0, fontWeight: 600 }}>{state.data.message}</dd>
          <dt style={{ color: token('color.text.subtle') }}>Surface</dt>
          <dd style={{ margin: 0 }}>{state.data.surface}</dd>
          <dt style={{ color: token('color.text.subtle') }}>Storage pings</dt>
          <dd data-testid="ping-count" style={{ margin: 0 }}>{state.data.pingCount}</dd>
          <dt style={{ color: token('color.text.subtle') }}>Core</dt>
          <dd style={{ margin: 0 }}>{state.data.coreVersion}</dd>
        </dl>
      )}
    </section>
  );
}
