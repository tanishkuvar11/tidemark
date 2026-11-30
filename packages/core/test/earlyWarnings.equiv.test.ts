// bug-009: earlyWarnings was optimised (one line calculation instead of two, customer side lazily).
// It must give exactly the same warnings as the frozen pre-optimisation version.
import { describe, expect, it } from 'vitest';
import { calendarFor, earlyWarnings, generateDemo, localDate, resolveTerms, type ContainerEvent, type DemoDataset, type WarningContext } from '../src/index';
import { earlyWarningsV1 } from './reference/earlyWarnings.v1';

function contexts(d: DemoDataset, extraEvents: (c: string) => ContainerEvent[]=() => []): WarningContext[] {
  const byContainer=new Map<string, ContainerEvent[]>();
  for(const e of d.events) (byContainer.get(e.containerId) ?? byContainer.set(e.containerId, []).get(e.containerId)!).push(e);
  const closed=new Set(d.events.filter((e) => e.kind==='GATE_IN_EMPTY').map((e) => e.containerId));
  return d.containers
    .filter((c) => !closed.has(c.id))
    .flatMap((c) => {
      const s=d.shipments.find((x) => x.id===c.shipmentId)!;
      const port=d.ports.find((p) => p.code===s.portCode)!;
      const events=[...(byContainer.get(c.id) ?? []), ...extraEvents(c.id)];
      const dis=events.find((e) => e.kind==='DISCHARGED');
      const onDate=localDate(dis?.at ?? d.asOf, port.timeZone);
      const line=resolveTerms(d.terms, { party: 'LINE', counterpartyId: s.lineId, portCode: s.portCode, onDate }).terms;
      const cust=resolveTerms(d.terms, { party: 'CUSTOMER', counterpartyId: s.customerId, portCode: s.portCode, onDate }).terms;
      if(!line) return [];
      const cal=calendarFor(d, s.portCode);
      return [{ container: c, events, port, lineTerms: line, ...(cust ? { customerTerms: cust } : {}), ...(cal ? { holidayCalendar: cal } : {}) }];
    });
}

describe('bug-009 earlyWarnings optimisation is exactly equivalent', () => {
  it('on the default demo, for several horizons and clocks', () => {
    const d=generateDemo();
    const ctx=contexts(d);
    for(const horizon of [0, 1, 3, 7]) {
      for(const asOf of [d.asOf, '2026-12-15T23:59:00+05:30', '2026-12-16T00:00:00+05:30']) {
        const v1=earlyWarningsV1(ctx, asOf, horizon);
        expect(earlyWarnings(ctx, asOf, horizon), `${asOf} +${horizon}`).toEqual(v1);
      }
    }
    expect(earlyWarnings(ctx, d.asOf, 3).length).toBeGreaterThan(5);
  });

  it('on about 2,200 containers', () => {
    const d=generateDemo({ shipments: 900 });
    const ctx=contexts(d);
    const v1=earlyWarningsV1(ctx, d.asOf, 3);
    expect(v1.length).toBeGreaterThan(50);
    expect(earlyWarnings(ctx, d.asOf, 3)).toEqual(v1);
  }, 120_000);

  it('when events are dated inside the horizon (a recorded future gate-out), via the fallback path', () => {
    const d=generateDemo();
    // A gate-out / empty return recorded for tomorrow on every open container.
    const future=(cid: string): ContainerEvent[]=>[
      { id: `f-go-${cid}`, containerId: cid, kind: 'GATE_OUT_FULL', at: '2026-12-16T11:00:00+05:30', source: 'manual' },
      { id: `f-gi-${cid}`, containerId: cid, kind: 'GATE_IN_EMPTY', at: '2026-12-17T15:00:00+05:30', source: 'manual' },
    ];
    const ctx=contexts(d, future);
    expect(earlyWarnings(ctx, d.asOf, 3)).toEqual(earlyWarningsV1(ctx, d.asOf, 3));
  });
});
