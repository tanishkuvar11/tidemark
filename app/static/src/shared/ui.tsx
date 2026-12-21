import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { formatMoney } from '@tidemark/core';
import { call, ResolverError } from './api';

// ---------- data ----------

export type Load<T>={ kind: 'loading' } | { kind: 'error'; message: string; code?: string } | { kind: 'ok'; data: T };

/**
 * Calls a resolver and tracks loading/error/data. `key` changes trigger a fresh load. `reload()` of the
 * same query keeps showing the current data while it refreshes (`refreshing`), so the page does not
 * collapse to a placeholder and jump to the top (Jira and the portal resize the iframe to its content).
 */
export function useResolver<T>(name: string, payload: Record<string, unknown> | null, key: string=JSON.stringify(payload)) {
  const [state, setState]=useState<Load<T>>({ kind: 'loading' });
  const [refreshing, setRefreshing]=useState(false);
  const [nonce, setNonce]=useState(0);
  const shown=useRef<{ query: string; ok: boolean }>({ query: '', ok: false });
  useEffect(() => {
    if(payload===null) return;
    let live=true;
    const query=`${name}|${key}`;
    const keepData=shown.current.ok && shown.current.query===query;
    if(keepData) setRefreshing(true);
    else setState({ kind: 'loading' });
    call<T>(name, payload)
      .then((data) => {
        if(!live) return;
        shown.current={ query, ok: true };
        setState({ kind: 'ok', data });
      })
      .catch((e: unknown) => {
        if(!live) return;
        shown.current={ query, ok: false };
        setState({ kind: 'error', message: e instanceof Error ? e.message : String(e), ...(e instanceof ResolverError ? { code: e.error.code } : {}) });
      })
      .finally(() => live && setRefreshing(false));
    return () => {
      live=false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, key, nonce]);
  const reload=useCallback(() => setNonce((n) => n + 1), []);
  return { state, reload, setState, refreshing };
}

// ---------- money ----------

export function money(minor: number, currency='USD'): string {
  return formatMoney(minor, currency);
}

export function Money({ minor, currency='USD', signed=false }: { minor: number; currency?: string; signed?: boolean }) {
  const cls=signed ? (minor>0 ? 'tm-loss' : minor<0 ? 'tm-gain' : '') : '';
  const text=signed && minor>0 ? `+${money(minor, currency)}` : money(minor, currency);
  return <span className={`tm-num ${cls}`}>{text}</span>;
}

// ---------- primitives ----------

export function Button(props: { children: ReactNode; onClick?: () => void; appearance?: 'primary' | 'subtle' | 'danger' | 'default'; disabled?: boolean; title?: string; type?: 'button' | 'submit'; testId?: string; ariaLabel?: string }) {
  const a=props.appearance ?? 'default';
  return (
    <button
      type={props.type ?? 'button'}
      className={`tm-btn ${a==='default' ? '' : `tm-btn--${a}`}`}
      onClick={props.onClick}
      disabled={props.disabled}
      title={props.title}
      data-testid={props.testId}
      aria-label={props.ariaLabel}
    >
      {props.children}
    </button>
  );
}

export type Tone='default' | 'success' | 'warning' | 'danger' | 'info' | 'discovery';
export function Lozenge({ children, tone='default' }: { children: ReactNode; tone?: Tone }) {
  return <span className={`tm-lozenge ${tone==='default' ? '' : `tm-lozenge--${tone}`}`}>{children}</span>;
}

export function Message({ tone='info', title, children, testId }: { tone?: 'info' | 'error' | 'warning' | 'success'; title?: string; children?: ReactNode; testId?: string }) {
  const icon={ info: 'ℹ', error: '⚠', warning: '⚠', success: '✓' }[tone];
  return (
    <div className={`tm-message ${tone==='info' ? '' : `tm-message--${tone}`}`} role={tone==='error' ? 'alert' : 'status'} data-testid={testId}>
      <span aria-hidden="true" style={{ fontWeight: 700 }}>
        {icon}
      </span>
      <div className="tm-stack" style={{ gap: 4 }}>
        {title && <strong>{title}</strong>}
        {children}
      </div>
    </div>
  );
}

export function Skeleton({ height=16, width='100%' }: { height?: number; width?: number | string }) {
  return <div className="tm-skeleton" style={{ height, width }} aria-hidden="true" />;
}

export function LoadingBlock({ label }: { label: string }) {
  return (
    <div className="tm-stack" aria-busy="true" aria-live="polite">
      <span className="tm-visually-hidden">{label}</span>
      <Skeleton height={28} width="40%" />
      <Skeleton height={64} />
      <Skeleton height={120} />
    </div>
  );
}

export function ErrorBlock({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Message tone="error" title="Tidemark couldn't load this" testId="error">
      <span>{message}</span>
      {onRetry && (
        <div>
          <Button onClick={onRetry}>Try again</Button>
        </div>
      )}
    </Message>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="tm-card tm-stack" style={{ textAlign: 'center', justifyItems: 'center', padding: 32 }} data-testid="empty">
      <svg width="64" height="40" viewBox="0 0 64 40" aria-hidden="true">
        <path d="M2 28c10-10 20-10 30 0s20 10 30 0" fill="none" stroke="var(--ds-border-brand, #1868db)" strokeWidth="3" strokeLinecap="round" />
        <path d="M32 4v18" stroke="var(--tm-tier1)" strokeWidth="3" strokeLinecap="round" />
      </svg>
      <h2 className="tm-h2">{title}</h2>
      {children && <div className="tm-muted" style={{ maxWidth: 520 }}>{children}</div>}
      {action}
    </div>
  );
}

/** Side drawer with focus management and Escape to close. */
export function Drawer({ title, onClose, children, testId }: { title: string; onClose: () => void; children: ReactNode; testId?: string }) {
  const ref=useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const onKey=(e: KeyboardEvent) => e.key==='Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <div className="tm-drawer-backdrop" onClick={onClose} />
      <div className="tm-drawer" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref} data-testid={testId}>
        <div className="tm-row" style={{ marginBottom: 16 }}>
          <h2 className="tm-h2 tm-grow">{title}</h2>
          <Button appearance="subtle" onClick={onClose} ariaLabel="Close">
            ✕
          </Button>
        </div>
        {children}
      </div>
    </>
  );
}

export function Modal({ title, onClose, children, testId, footer }: { title: string; onClose: () => void; children: ReactNode; testId?: string; footer?: ReactNode }) {
  const ref=useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const onKey=(e: KeyboardEvent) => e.key==='Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <div className="tm-drawer-backdrop" onClick={onClose} />
      <div className="tm-modal" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref} data-testid={testId}>
        <div className="tm-row" style={{ marginBottom: 16 }}>
          <h2 className="tm-h2 tm-grow">{title}</h2>
          <Button appearance="subtle" onClick={onClose} ariaLabel="Close">
            ✕
          </Button>
        </div>
        <div className="tm-stack">{children}</div>
        {footer && <div className="tm-row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>{footer}</div>}
      </div>
    </>
  );
}

export function Select<T extends string>({ label, value, options, onChange, testId }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; testId?: string }) {
  return (
    <label className="tm-field">
      <span className="tm-label">{label}</span>
      <select className="tm-select" value={value} onChange={(e) => onChange(e.target.value as T)} data-testid={testId}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function dateLabel(iso: string): string {
  const [y, m, d]=iso.split('-').map(Number) as [number, number, number];
  const names=['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const wd=['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${wd} ${d} ${names[m - 1]}`;
}

export function instantLabel(iso: string): string {
  const m=/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(iso);
  return m ? `${dateLabel(m[1] as string)}, ${m[2]}` : iso;
}

// ---------- paging ----------

/** Client-side paging for long lists. Goes back to the first page when `resetKey` changes. */
export function usePage<T>(items: readonly T[], size: number, resetKey='') {
  const [page, setPage]=useState(0);
  useEffect(() => setPage(0), [resetKey]);
  const pages=Math.max(1, Math.ceil(items.length / size));
  const current=Math.min(page, pages - 1);
  return { rows: items.slice(current * size, current * size + size), page: current, pages, total: items.length, size, setPage };
}

/** "Showing 26 to 50 of 1,095" with first, previous, next and last buttons. Hidden when one page holds everything. */
export function Pager({ pager, noun }: { pager: ReturnType<typeof usePage<unknown>>; noun: string }) {
  if(pager.total<=pager.size) return null;
  const from=pager.page * pager.size + 1;
  const to=Math.min(pager.total, from + pager.size - 1);
  const n=(x: number) => x.toLocaleString('en-US');
  const btn=(label: string, text: string, target: number, disabled: boolean) => (
    <button type="button" className="tm-btn tm-btn--subtle tm-focus" aria-label={label} disabled={disabled} onClick={() => pager.setPage(target)}>
      {text}
    </button>
  );
  return (
    <nav className="tm-row" aria-label={`Pages of ${noun}`} data-testid="pager" style={{ gap: 4 }}>
      <span className="tm-grow tm-subtlest" aria-live="polite">
        Showing {n(from)} to {n(to)} of {n(pager.total)} {noun}
      </span>
      {btn('First page', '«', 0, pager.page===0)}
      {btn('Previous page', '‹ Previous', pager.page - 1, pager.page===0)}
      <span className="tm-subtlest tm-num">
        Page {pager.page + 1} of {pager.pages}
      </span>
      {btn('Next page', 'Next ›', pager.page + 1, pager.page>=pager.pages - 1)}
      {btn('Last page', '»', pager.pages - 1, pager.page>=pager.pages - 1)}
    </nav>
  );
}
