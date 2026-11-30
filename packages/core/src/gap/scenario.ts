import { DateTime } from 'luxon';
import { countDays, makeClassifier } from '../calendar/countDays';
import { dateOfEpochDay, epochDayOf, inZone, localDate, weekdayOfEpochDay } from '../calendar/time';
import { ruleProblem } from '../engine/calculate';
import { priceDay } from '../engine/price';
import { convertMinor, type FxTable } from '../model/fx';
import { makeIso6346 } from '../model/iso6346';
import { mulDivRound } from '../model/money';
import type { ChargeRule, Container, ContainerEvent, EventKind, HolidayCalendar, Port, Terms } from '../model/schemas';

export interface ScenarioBase {
  /** Discharge instant (its weekday and time of day matter). */
  dischargeAt: string;
  containerType: string;
  port: Port;
  holidayCalendar?: HolidayCalendar;
  fx?: FxTable;
  comparisonCurrency?: string;
  /** Date used for FX conversion (INVOICE_DATE rule). Defaults to the discharge instant. */
  fxAsOf?: string;
}

export interface Scenario extends ScenarioBase {
  /** Whole days from discharge to gate-out full. */
  pickupOffsetDays: number;
  /** Whole days from gate-out full to empty return. */
  returnOffsetDays: number;
}

export const SCENARIO_CONTAINER_ID=makeIso6346('SCN', 'U', 1);

/** Synthetic container + events for a scenario (same local time of day for every event). */
export function scenarioEvents(s: Scenario): { container: Container; events: ContainerEvent[]; asOf: string } {
  const d=inZone(s.dischargeAt, s.port.timeZone);
  const go=d.plus({ days: s.pickupOffsetDays });
  const gi=go.plus({ days: s.returnOffsetDays });
  const id=SCENARIO_CONTAINER_ID;
  const ev=(k: EventKind, t: DateTime): ContainerEvent=>({ id: `scn-${k}`, containerId: id, kind: k, at: t.toISO() as string, source: 'manual' });
  return {
    container: { id, type: s.containerType, shipmentId: 'scenario' },
    events: [ev('DISCHARGED', d), ev('GATE_OUT_FULL', go), ev('GATE_IN_EMPTY', gi)],
    asOf: gi.plus({ days: 1 }).toISO() as string,
  };
}

// ---------- fast path ----------

type Convert=(amountMinor: number, currency: string, date: string) => number;

/** An instant as the fast path needs it: epoch ms and the last local day it touches (FULL_DAY). */
interface EndPoint {
  ms: number;
  lastEpoch: number;
}

function endPoint(t: DateTime): EndPoint {
  const epoch=epochDayOf(t.toISODate() as string);
  const midnight=t.toMillis()===t.startOf('day').toMillis();
  return { ms: t.toMillis(), lastEpoch: midnight ? epoch - 1 : epoch };
}

/**
 * FULL_DAY curve: converted per-day amounts as prefix sums over integer day numbers, so any end
 * instant costs O(1). Uses the same classifier and pricing as the engine.
 */
interface DayCurve {
  kind: 'day';
  startMs: number;
  firstEpoch: number;
  prefix: number[];
}

/** PRORATE_HOURS curve: per-step amounts from countDays (rare; kept general). */
interface StepCurve {
  kind: 'step';
  from: number[];
  den: number[];
  full: number[];
  date: string[];
  currency: string;
}

type Curve=DayCurve | StepCurve;

function buildCurve(rule: ChargeRule, base: ScenarioBase, start: DateTime, maxEpoch: number, holidays: ReadonlySet<string>, convert: Convert): Curve {
  const tiers=rule.tiersByContainerType[base.containerType];
  if(rule.partialDay==='FULL_DAY') {
    const firstEpoch=epochDayOf(start.toISODate() as string) + (rule.firstDayConvention==='NEXT_DAY_COUNTS' ? 1 : 0);
    const classify=makeClassifier(rule, holidays);
    const prefix=[0];
    let sum=0;
    for(let n=firstEpoch; n<=maxEpoch; n++) {
      const date=dateOfEpochDay(n);
      const c=classify(date, weekdayOfEpochDay(n));
      const p=priceDay(rule, tiers, { status: c.status, index: c.index, fraction: { num: 1, den: 1 } });
      sum+=p.fullDayMinor===0 ? 0 : convert(p.fullDayMinor, rule.currency, date);
      prefix.push(sum);
    }
    return { kind: 'day', startMs: start.toMillis(), firstEpoch, prefix };
  }
  const endAt=DateTime.fromISO(dateOfEpochDay(maxEpoch + 1), { zone: base.port.timeZone }).toISO() as string;
  const res=countDays({ rule, timeZone: base.port.timeZone, holidays, startAt: start.toISO() as string, endAt, asOf: endAt });
  const c: StepCurve={ kind: 'step', from: [], den: [], full: [], date: [], currency: rule.currency };
  for(const d of res.days) {
    const p=priceDay(rule, tiers, { status: d.status, index: d.index, fraction: { num: 1, den: 1 } });
    c.from.push(Date.parse(d.from));
    c.den.push(d.fraction.den);
    c.full.push(p.fullDayMinor);
    c.date.push(d.date);
  }
  return c;
}

function curveAmount(c: Curve, end: EndPoint, convert: Convert): number {
  if(c.kind==='day') {
    if(end.ms<=c.startMs) return 0;
    const k=end.lastEpoch - c.firstEpoch + 1;
    if(k<=0) return 0;
    return c.prefix[Math.min(k, c.prefix.length - 1)] as number;
  }
  let sum=0;
  for(let i=0; i<c.from.length; i++) {
    const from=c.from[i] as number;
    if(from>=end.ms) break;
    let amt=c.full[i] as number;
    const den=c.den[i] as number;
    if(end.ms<from + den) amt=mulDivRound(amt, end.ms - from, den);
    sum+=amt===0 ? 0 : convert(amt, c.currency, c.date[i] as string);
  }
  return sum;
}

export interface Heatmap {
  x: number[];
  y: number[];
  currency: string;
  /** gap[yi][xi] = line − customer for pickup x[xi], return y[yi]. Positive = forwarder loses money. */
  gap: number[][];
  line: number[][];
  customer: number[][];
  stats: {
    totalCells: number;
    lossCells: number;
    /** Share of cells where the forwarder loses money, in basis points (integer). */
    lossShareBp: number;
    worst: { x: number; y: number; gapMinor: number };
    best: { x: number; y: number; gapMinor: number };
    /** Per pickup day: the first return day with a loss, or null (the break-even boundary). */
    firstLossY: (number | null)[];
  };
  missingFx: boolean;
  /** Rules skipped because their numbers or settings are invalid (they count as no charge, as in calculate). */
  invalidRules: { party: Terms['party']; scope: ChargeRule['scope']; message: string }[];
}

export interface Range {
  from: number;
  to: number;
}

/**
 * Gap between line and customer terms over a grid of pickup (x) and return (y) offsets. Exactly equal
 * to running compareTerms on each cell (tested), but each curve is priced once per clock start.
 */
export function heatmap(lineTerms: Terms, customerTerms: Terms, base: ScenarioBase, xRange: Range={ from: 0, to: 30 }, yRange: Range={ from: 0, to: 30 }): Heatmap {
  const zone=base.port.timeZone;
  const d0=inZone(base.dischargeAt, zone);
  const xs: number[]=[];
  const ys: number[]=[];
  for(let x=xRange.from; x<=xRange.to; x++) xs.push(x);
  for(let y=yRange.from; y<=yRange.to; y++) ys.push(y);
  const maxEnd=d0.plus({ days: xRange.to + yRange.to + 1 }).toISO() as string;
  const firstRule=lineTerms.rules[0];
  const currency=base.comparisonCurrency ?? firstRule?.currency ?? 'XXX';
  const fxDate=localDate(base.fxAsOf ?? base.dischargeAt, zone);
  let missingFx=false;

  const converterFor=(terms: Terms): Convert => (amt, from, date) => {
    if(from===currency) return amt;
    const r=convertMinor(amt, from, currency, terms.fx?.rateDateRule==='EVENT_DATE' ? date : fxDate, base.fx);
    if(!r) {
      missingFx=true;
      return 0;
    }
    return r.amountMinor;
  };

  const holidays=new Set(base.holidayCalendar?.dates ?? []);
  const maxEpoch=epochDayOf(d0.toISODate() as string) + xRange.to + yRange.to + 2;
  const goAt=xs.map((x) => d0.plus({ days: x }));
  const points={
    D: { t: d0, end: endPoint(d0) },
    GO: goAt.map((t) => ({ t, end: endPoint(t) })),
    GI: goAt.map((t) => ys.map((y) => endPoint(t.plus({ days: y })))),
  };

  const invalidRules: Heatmap['invalidRules']=[];
  const evaluator=(terms: Terms) => {
    const conv=converterFor(terms);
    const cache=new Map<string, Curve>();
    const curve=(ri: number, rule: ChargeRule, key: string, start: DateTime) => {
      const k=`${ri}:${key}`;
      let c=cache.get(k);
      if(!c) {
        c=buildCurve(rule, base, start, maxEpoch, holidays, conv);
        cache.set(k, c);
      }
      return c;
    };
    const rules=terms.rules.filter((r) => {
      const problem=ruleProblem(r);
      if(problem) invalidRules.push({ party: terms.party, scope: r.scope, message: problem });
      return problem===null && (r.startEvent==='DISCHARGED' || r.startEvent==='GATE_OUT_FULL');
    });
    return (xi: number, yi: number): number => {
      let total=0;
      rules.forEach((rule, ri) => {
        const start=rule.startEvent==='DISCHARGED' ? { key: 'D', t: points.D.t } : { key: `GO${xi}`, t: (points.GO[xi] as { t: DateTime }).t };
        const end: EndPoint | null=
          rule.endEvent==='GATE_OUT_FULL' ? (points.GO[xi] as { end: EndPoint }).end : rule.endEvent==='GATE_IN_EMPTY' ? ((points.GI[xi] as EndPoint[])[yi] as EndPoint) : null;
        if(!end) return; // export-side clocks are not simulated
        total+=curveAmount(curve(ri, rule, start.key, start.t), end, conv);
      });
      return total;
    };
  };

  const lineEval=evaluator(lineTerms);
  const custEval=customerTerms.mode==='AT_ACTUALS' ? null : evaluator(customerTerms);
  const gap: number[][]=[];
  const line: number[][]=[];
  const customer: number[][]=[];
  let worst={ x: xs[0] as number, y: ys[0] as number, gapMinor: -Infinity };
  let best={ x: xs[0] as number, y: ys[0] as number, gapMinor: Infinity };
  let lossCells=0;
  const firstLossY: (number | null)[]=xs.map(() => null);

  ys.forEach((y, yi) => {
    const gRow: number[]=[];
    const lRow: number[]=[];
    const cRow: number[]=[];
    xs.forEach((x, xi) => {
      const l=lineEval(xi, yi);
      const c=custEval ? custEval(xi, yi) : l;
      const g=l - c;
      lRow.push(l);
      cRow.push(c);
      gRow.push(g);
      if(g>worst.gapMinor) worst={ x, y, gapMinor: g };
      if(g<best.gapMinor) best={ x, y, gapMinor: g };
      if(g>0) {
        lossCells++;
        if(firstLossY[xi]===null) firstLossY[xi]=y;
      }
    });
    gap.push(gRow);
    line.push(lRow);
    customer.push(cRow);
  });

  const totalCells=xs.length * ys.length;
  return {
    x: xs,
    y: ys,
    currency,
    gap,
    line,
    customer,
    stats: { totalCells, lossCells, lossShareBp: Math.floor((lossCells * 10000) / totalCells), worst, best, firstLossY },
    missingFx,
    invalidRules,
  };
}
