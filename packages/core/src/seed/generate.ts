import { DateTime } from 'luxon';
import { inZone } from '../calendar/time';
import { compareTerms } from '../gap/compare';
import { resolveTerms } from '../engine/resolveTerms';
import { makeIso6346 } from '../model/iso6346';
import type { FxTable } from '../model/fx';
import {
  DEFAULT_SCOPE_EVENTS,
  TermsSchema,
  type ChargeRuleInput,
  type ChargeScope,
  type Container,
  type ContainerCharge,
  type ContainerEvent,
  type Customer,
  type Dispute,
  type HolidayCalendar,
  type Line,
  type Payment,
  type Port,
  type Shipment,
  type TariffTier,
  type Terms,
  type TermsInput,
} from '../model/schemas';
import { Rng } from './prng';

// All names are fictional. Ports and time zones are real places; holiday tables are illustrative.

export const DEMO_DEFAULT_AS_OF='2026-12-15T09:00:00-08:00';
export const DEMO_DEFAULT_SEED=20261222;

export interface DemoDataset {
  seed: number;
  asOf: string;
  ports: Port[];
  holidayCalendars: HolidayCalendar[];
  lines: Line[];
  customers: Customer[];
  terms: Terms[];
  shipments: Shipment[];
  containers: Container[];
  events: ContainerEvent[];
  charges: ContainerCharge[];
  payments: Payment[];
  disputes: Dispute[];
  fx: FxTable;
  costOfCapitalAnnualBp: number;
  assignments: { shipmentId: string; lineTermsId: string; customerTermsId: string; lineReason: string; customerReason: string }[];
  profiles: Record<string, Profile>;
  hero: { shipmentId: string; containerId: string; lineTermsId: string; customerTermsId: string; customerId: string; lineId: string; portCode: string };
}

export type Profile=
  | 'HERO'
  | 'IN_FREE_TIME'
  | 'EXPIRING'
  | 'DEM_TIER1'
  | 'DEM_DEEP'
  | 'DET_RUNNING'
  | 'DET_EXPIRING'
  | 'READY_TO_BILL'
  | 'BILLED_UNPAID'
  | 'COLLECTED';

// ---------- reference data ----------

const PORTS: Port[]=[
  { code: 'USLAX', name: 'Los Angeles', timeZone: 'America/Los_Angeles', holidayCalendarId: 'HOL-USLAX' },
  { code: 'NLRTM', name: 'Rotterdam', timeZone: 'Europe/Amsterdam', holidayCalendarId: 'HOL-NLRTM' },
  { code: 'SGSIN', name: 'Singapore', timeZone: 'Asia/Singapore', holidayCalendarId: 'HOL-SGSIN' },
];
const PORT_SHORT: Record<string, string>={ USLAX: 'LAX', NLRTM: 'RTM', SGSIN: 'SIN' };

/** Public holidays near the demo period. Illustrative: a real deployment uses each port's published calendar. */
const HOLIDAYS: Record<string, [string, string][]>={
  USLAX: [['2026-09-07', 'Labor Day'], ['2026-11-11', 'Veterans Day'], ['2026-11-26', 'Thanksgiving Day'], ['2026-12-25', 'Christmas Day'], ['2027-01-01', "New Year's Day"]],
  NLRTM: [['2026-12-25', 'Christmas Day'], ['2026-12-26', 'Second Christmas Day'], ['2027-01-01', "New Year's Day"], ['2027-03-29', 'Easter Monday']],
  SGSIN: [['2026-08-10', 'National Day (observed)'], ['2026-12-25', 'Christmas Day'], ['2027-01-01', "New Year's Day"]],
};

function holidayCalendars(): HolidayCalendar[] {
  return PORTS.map((p) => {
    const all=HOLIDAYS[p.code] ?? [];
    return { id: p.holidayCalendarId as string, name: `${p.name} holidays (illustrative)`, dates: all.map((h) => h[0]), names: Object.fromEntries(all), illustrative: true };
  });
}

const LINES: (Line & { owner: string; vessel: string })[]=[
  { id: 'LN-MRD', name: 'Meridian Line', code: 'MRDN', owner: 'MRD', vessel: 'Meridian Aurora' },
  { id: 'LN-CBS', name: 'Coral Bay Shipping', code: 'CRLB', owner: 'CBX', vessel: 'Coral Spirit' },
  { id: 'LN-NST', name: 'Northstar Container Lines', code: 'NSTR', owner: 'NSL', vessel: 'Northstar Vega' },
];

const CUSTOMERS: Customer[]=[
  { id: 'CU-BRT', name: 'Brightmart Retail', creditDays: 60 },
  { id: 'CU-KST', name: 'Kestrel Pharma', creditDays: 30 },
  { id: 'CU-LTS', name: 'Lotus Home Textiles', creditDays: 180 },
  { id: 'CU-HRV', name: 'Harborview Electronics', creditDays: 45 },
];

/** Rate multipliers relative to a 40HC (×10). */
const TYPE_MULT: Record<string, number>={ '20GP': 5, '40GP': 10, '40HC': 10, '45HC': 12, '20RF': 13, '40RF': 20 };

/** Tier table for all six types from 40HC rates in US cents: free days, then [length|null, cents/day] segments (6500 is $65 a day). */
function tariff(freeDays: number, segments: [number | null, number][]): Record<string, TariffTier[]> {
  const out: Record<string, TariffTier[]>={};
  for(const [type, mult] of Object.entries(TYPE_MULT)) {
    const tiers: TariffTier[]=[];
    let from=1;
    if(freeDays>0) {
      tiers.push({ fromDay: 1, toDay: freeDays, ratePerDayMinor: 0 });
      from=freeDays + 1;
    }
    for(const [len, cents] of segments) {
      const r=Math.round((cents * mult) / 10 / 50) * 50; // nearest half dollar
      tiers.push({ fromDay: from, toDay: len===null ? null : from + len - 1, ratePerDayMinor: r });
      if(len!==null) from+=len;
    }
    out[type]=tiers;
  }
  return out;
}

function rule(scope: ChargeScope, freeDays: number, segments: [number | null, number][], extra: Partial<ChargeRuleInput>={}): ChargeRuleInput {
  return { scope, ...DEFAULT_SCOPE_EVENTS[scope], freeDays, currency: 'USD', tiersByContainerType: tariff(freeDays, segments), ...extra };
}

const BILLING=(creditDays: number, invoiceTrigger: 'ON_EMPTY_RETURN' | 'ON_GATE_OUT'='ON_EMPTY_RETURN')=>({ creditDays, invoiceTrigger });

const STANDARD_RULES=[
  rule('DEMURRAGE', 4, [[6, 7000], [null, 10000]]),
  rule('DETENTION', 7, [[7, 3000], [null, 4500]]),
];

const TERMS: TermsInput[]=[
  {
    id: 'LT-MRD',
    name: 'Meridian Line D&D tariff 2026',
    party: 'LINE',
    kind: 'CONTRACT',
    counterpartyId: 'LN-MRD',
    validFrom: '2026-01-01',
    billing: BILLING(0),
    rules: [rule('DEMURRAGE', 4, [[6, 6500], [null, 9000]]), rule('DETENTION', 7, [[7, 2500], [null, 4000]])],
    clauseRefs: { 'DEMURRAGE.freeDays': '§4.1', 'DEMURRAGE.tiers': '§4.2', 'DETENTION.freeDays': '§5.1', 'DETENTION.tiers': '§5.2' },
  },
  {
    id: 'LT-CBS',
    name: 'Coral Bay merged free-time tariff',
    party: 'LINE',
    kind: 'CONTRACT',
    counterpartyId: 'LN-CBS',
    validFrom: '2026-01-01',
    billing: BILLING(0),
    rules: [rule('COMBINED', 10, [[7, 5000], [null, 8000]])],
    clauseRefs: { COMBINED: 'Sch. 2' },
  },
  {
    id: 'LT-NST',
    name: 'Northstar D&D schedule',
    party: 'LINE',
    kind: 'CONTRACT',
    counterpartyId: 'LN-NST',
    validFrom: '2026-01-01',
    billing: BILLING(0),
    rules: [rule('DEMURRAGE', 5, [[5, 6000], [null, 8500]], { dayCounting: 'WORKING' }), rule('DETENTION', 10, [[10, 2200], [null, 3500]])],
    clauseRefs: { DEMURRAGE: 'Cl. 7', DETENTION: 'Cl. 8' },
  },
  {
    id: 'CT-STD',
    name: 'Standard customer D&D tariff',
    party: 'CUSTOMER',
    kind: 'DEFAULT',
    validFrom: '2026-01-01',
    billing: BILLING(30),
    rules: STANDARD_RULES,
    clauseRefs: { 'DEMURRAGE.freeDays': 'T&C 3.1', 'DEMURRAGE.tiers': 'T&C 3.2', 'DETENTION.freeDays': 'T&C 4.1', 'DETENTION.tiers': 'T&C 4.2' },
  },
  {
    id: 'CT-BRT',
    name: 'Brightmart negotiated D&D terms',
    party: 'CUSTOMER',
    kind: 'CONTRACT',
    counterpartyId: 'CU-BRT',
    validFrom: '2026-04-01',
    billing: BILLING(60),
    rules: [
      rule('DEMURRAGE', 7, [[7, 5000], [null, 7000]], { dayCounting: 'WORKING' }),
      rule('DETENTION', 10, [[10, 2000], [null, 3000]], { dayCounting: 'WORKING' }),
    ],
    clauseRefs: { 'DEMURRAGE.freeDays': 'Annex A §2.1', 'DEMURRAGE.tiers': 'Annex A §2.3', 'DEMURRAGE.dayCounting': 'Annex A §2.2', 'DETENTION.freeDays': 'Annex A §3.1', 'DETENTION.tiers': 'Annex A §3.3', 'DETENTION.dayCounting': 'Annex A §3.2' },
  },
  { id: 'CT-KST', name: 'Kestrel at-actuals terms', party: 'CUSTOMER', kind: 'CONTRACT', counterpartyId: 'CU-KST', validFrom: '2026-01-01', billing: BILLING(30), mode: 'AT_ACTUALS', rules: [] },
  { id: 'CT-LTS', name: 'Lotus standard terms, 180-day credit', party: 'CUSTOMER', kind: 'CONTRACT', counterpartyId: 'CU-LTS', validFrom: '2026-01-01', billing: BILLING(180), rules: STANDARD_RULES },
  { id: 'CT-HRV', name: 'Harborview standard terms, 45-day credit', party: 'CUSTOMER', kind: 'CONTRACT', counterpartyId: 'CU-HRV', validFrom: '2026-01-01', billing: BILLING(45), rules: STANDARD_RULES },
];

// ---------- shipment plan ----------

const CUSTOMER_CYCLE=['CU-BRT', 'CU-LTS', 'CU-HRV', 'CU-KST', 'CU-BRT', 'CU-HRV', 'CU-LTS', 'CU-BRT', 'CU-KST', 'CU-HRV'];
const PROFILE_CYCLE: Profile[]=['BILLED_UNPAID', 'EXPIRING', 'READY_TO_BILL', 'DEM_TIER1', 'DET_RUNNING', 'COLLECTED', 'IN_FREE_TIME', 'DEM_DEEP', 'DET_EXPIRING', 'BILLED_UNPAID', 'EXPIRING', 'COLLECTED', 'BILLED_UNPAID'];
const TYPES_BY_CUSTOMER: Record<string, string[]>={
  'CU-BRT': ['40HC', '40HC', '40HC', '40GP'],
  'CU-KST': ['20RF', '40RF', '20RF'],
  'CU-LTS': ['40GP', '40HC', '20GP'],
  'CU-HRV': ['20GP', '40HC', '45HC'],
};

/** Hero schedule: discharged on a Monday, gated out on day 13 (Sat), empty returned 15 days later. */
export const HERO_SCHEDULE={ dischargeDaysBefore: 46, pickupDays: 12, returnDays: 14, hour: 9, minute: 30 } as const;

interface Timeline {
  dischargeDaysAgo: number;
  pickupAfter: number | null;
  returnAfter: number | null;
}

function freeDaysOf(t: Terms, scope: 'start' | 'det'): number {
  const r=scope==='start' ? t.rules.find((x) => x.scope!=='DETENTION') : t.rules.find((x) => x.scope==='DETENTION') ?? t.rules[0];
  return r?.freeDays ?? 5;
}

function timelineFor(p: Profile, lineTerms: Terms, customerId: string, rng: Rng): Timeline {
  const free=freeDaysOf(lineTerms, 'start');
  const detFree=freeDaysOf(lineTerms, 'det');
  const closed=(daysAgo: number): Timeline => {
    const pickupAfter=rng.int(3, 13);
    const returnAfter=rng.int(4, 16);
    return { dischargeDaysAgo: daysAgo + pickupAfter + returnAfter, pickupAfter, returnAfter };
  };
  switch(p) {
    case 'IN_FREE_TIME':
      return { dischargeDaysAgo: rng.int(1, 2), pickupAfter: null, returnAfter: null };
    case 'EXPIRING':
      return { dischargeDaysAgo: Math.max(1, free - rng.int(1, 2)), pickupAfter: null, returnAfter: null };
    case 'DEM_TIER1':
      return { dischargeDaysAgo: free + rng.int(2, 4), pickupAfter: null, returnAfter: null };
    case 'DEM_DEEP':
      return { dischargeDaysAgo: rng.int(22, 30), pickupAfter: null, returnAfter: null };
    case 'DET_RUNNING': {
      const pickupAfter=rng.int(3, 6);
      return { dischargeDaysAgo: pickupAfter + rng.int(5, 12), pickupAfter, returnAfter: null };
    }
    case 'DET_EXPIRING': {
      const pickupAfter=rng.int(2, 4);
      const lineCombined=lineTerms.rules.some((r) => r.scope==='COMBINED');
      const since=lineCombined ? Math.max(1, free - pickupAfter - 1) : Math.max(1, detFree - rng.int(1, 2));
      return { dischargeDaysAgo: pickupAfter + since, pickupAfter, returnAfter: null };
    }
    case 'READY_TO_BILL':
      return closed(rng.int(2, 8));
    case 'BILLED_UNPAID':
      return closed(customerId==='CU-LTS' ? rng.int(40, 165) : rng.int(15, 50));
    case 'COLLECTED':
      return closed(rng.int(100, 140));
    case 'HERO':
      throw new Error('hero timeline is fixed');
  }
}

// ---------- generator ----------

export interface GenerateOptions {
  seed?: number;
  /** The demo clock. Everything is placed relative to it. */
  asOf?: string;
  /** Number of shipments (default 40, about 90 containers). Larger values are for stress tests. */
  shipments?: number;
}

export function generateDemo(opts: GenerateOptions={}): DemoDataset {
  const seed=opts.seed ?? DEMO_DEFAULT_SEED;
  const asOf=opts.asOf ?? DEMO_DEFAULT_AS_OF;
  const rng=new Rng(seed);
  const terms=TERMS.map((t) => TermsSchema.parse(t));
  const calendars=holidayCalendars();
  const calById=new Map(calendars.map((c) => [c.id, c]));

  const shipments: Shipment[]=[];
  const containers: Container[]=[];
  const events: ContainerEvent[]=[];
  const charges: ContainerCharge[]=[];
  const payments: Payment[]=[];
  const disputes: Dispute[]=[];
  const assignments: DemoDataset['assignments']=[];
  const profiles: Record<string, Profile>={};
  const usedSerials=new Set<number>();
  let payN=0;
  let dspN=0;

  const SHIPMENTS=opts.shipments ?? 40;
  for(let i=0; i<SHIPMENTS; i++) {
    const hero=i===0;
    const customerId=hero ? 'CU-BRT' : (CUSTOMER_CYCLE[i % CUSTOMER_CYCLE.length] as string);
    const line=hero ? (LINES[0] as (typeof LINES)[number]) : customerId==='CU-BRT' ? (rng.chance(0.7) ? LINES[0] : LINES[1]) as (typeof LINES)[number] : rng.pick(LINES);
    const port=hero ? (PORTS[0] as Port) : rng.pick(PORTS);
    // Each port keeps its own local time: events happen on that port's calendar.
    const now=inZone(asOf, port.timeZone);
    const today=now.startOf('day');
    const at=(day: DateTime, hour: number, minute: number): string => {
      let t=day.set({ hour, minute, second: 0, millisecond: 0 });
      if(t.toMillis()>now.toMillis()) t=now.minus({ minutes: 30 });
      return t.toISO({ suppressMilliseconds: true }) as string;
    };
    const cycled=PROFILE_CYCLE[i % PROFILE_CYCLE.length] as Profile;
    // A 180-day-credit customer has rarely paid yet: its closed containers sit in the float.
    const profile: Profile=hero ? 'HERO' : customerId==='CU-LTS' && cycled==='COLLECTED' ? 'BILLED_UNPAID' : cycled;
    const shipmentId=`SHP-${String(i + 1).padStart(3, '0')}`;
    const bl=hero ? 'MRDN-LAX-24117' : `${line.code}-${PORT_SHORT[port.code]}-${rng.int(20000, 29999)}`;
    const voyage=`${line.vessel} ${rng.int(201, 248)}${rng.pick(['W', 'E'])}`;

    const lineRes=resolveTerms(terms, { party: 'LINE', counterpartyId: line.id, portCode: port.code, onDate: today.minus({ days: 60 }).toISODate() as string });
    const custRes=resolveTerms(terms, { party: 'CUSTOMER', counterpartyId: customerId, portCode: port.code, onDate: today.minus({ days: 60 }).toISODate() as string });
    const lineTerms=lineRes.terms as Terms;
    const customerTerms=custRes.terms as Terms;
    assignments.push({ shipmentId, lineTermsId: lineTerms.id, customerTermsId: customerTerms.id, lineReason: lineRes.reason, customerReason: custRes.reason });

    const count=hero ? 3 : rng.int(1, 4);
    const typeList=TYPES_BY_CUSTOMER[customerId] as string[];
    const base: Timeline=hero
      ? { dischargeDaysAgo: 0, pickupAfter: HERO_SCHEDULE.pickupDays, returnAfter: HERO_SCHEDULE.returnDays }
      : timelineFor(profile, lineTerms, customerId, rng);

    // Discharge day: the hero is snapped to a Monday so its weekday pattern never changes.
    let dischargeDay=today.minus({ days: base.dischargeDaysAgo });
    if(hero) {
      const d=today.minus({ days: HERO_SCHEDULE.dischargeDaysBefore });
      dischargeDay=d.minus({ days: (d.weekday + 6) % 7 });
    }
    const dischargeHour=hero ? HERO_SCHEDULE.hour : rng.int(6, 20);
    const dischargeMinute=hero ? HERO_SCHEDULE.minute : rng.pick([0, 15, 30, 45]);

    const ids: string[]=[];
    for(let c=0; c<count; c++) {
      let serial=rng.int(100000, 999999);
      while(usedSerials.has(serial)) serial=rng.int(100000, 999999);
      usedSerials.add(serial);
      const id=makeIso6346(line.owner, 'U', serial);
      ids.push(id);
      const type=hero ? '40HC' : rng.pick(typeList);
      containers.push({ id, type, shipmentId });
      profiles[id]=profile;

      const evs: ContainerEvent[]=[];
      const mk=(kind: ContainerEvent['kind'], when: string, suffix: string) => evs.push({ id: `EV-${id}-${suffix}`, containerId: id, kind, at: when, source: 'demo-seed', sourceRef: `${bl}/${suffix}` });
      mk('DISCHARGED', at(dischargeDay, dischargeHour, dischargeMinute), 'D');
      const jitter=hero ? (c===0 ? 0 : c===1 ? 1 : -1) : rng.int(-1, 1);
      let goDay: DateTime | null=null;
      if(base.pickupAfter!==null) {
        goDay=dischargeDay.plus({ days: Math.max(0, base.pickupAfter + (c===0 ? 0 : jitter)) });
        if(goDay.toMillis()>today.toMillis()) goDay=null;
      }
      if(goDay) {
        mk('GATE_OUT_FULL', at(goDay, hero ? 14 : rng.int(8, 19), hero ? 0 : rng.pick([0, 30])), 'GO');
        if(base.returnAfter!==null) {
          const giDay=goDay.plus({ days: Math.max(1, base.returnAfter + (c===0 ? 0 : jitter)) });
          if(giDay.toMillis()<=today.toMillis()) mk('GATE_IN_EMPTY', at(giDay, hero ? 11 : rng.int(8, 19), hero ? 0 : rng.pick([0, 30])), 'GI');
        }
      }
      events.push(...evs);

      // Money for closed containers.
      const gi=evs.find((e) => e.kind==='GATE_IN_EMPTY');
      if(!gi) continue;
      const cmp=compareTerms({
        container: { id, type, shipmentId },
        events: evs,
        port,
        holidayCalendar: calById.get(port.holidayCalendarId as string) as HolidayCalendar,
        lineTerms,
        customerTerms,
        asOf,
      });
      if(cmp.lineTotalMinor===0 && cmp.customerTotalMinor===0) continue;
      const giAt=DateTime.fromISO(gi.at, { setZone: true });
      const chargeId=`CHG-${id}`;
      const daysSinceClose=Math.floor(now.diff(giAt, 'days').days);
      const invoiced=profile!=='READY_TO_BILL' && daysSinceClose>=2;
      const invoiceAt=giAt.plus({ days: 2 }).set({ hour: 16, minute: 0 });
      const creditDays=customerTerms.billing.creditDays;
      charges.push({
        id: chargeId,
        containerId: id,
        shipmentId,
        customerId,
        lineId: line.id,
        currency: 'USD',
        lineAmountMinor: cmp.lineTotalMinor,
        customerAmountMinor: cmp.customerTotalMinor,
        closedAt: gi.at,
        ...(invoiced ? { invoicedToCustomerAt: invoiceAt.toISO({ suppressMilliseconds: true }) as string } : {}),
        customerCreditDays: creditDays,
      });
      // The line wants its money now: paid 0–2 days after the empty return.
      const linePaidAt=giAt.plus({ days: hero ? 1 : rng.int(0, 2) }).set({ hour: 12, minute: 0 });
      if(cmp.lineTotalMinor>0 && linePaidAt.toMillis()<=now.toMillis()) {
        payments.push({ id: `PAY-${++payN}`, chargeRef: chargeId, party: 'LINE', amountMinor: cmp.lineTotalMinor, currency: 'USD', paidAt: linePaidAt.toISO({ suppressMilliseconds: true }) as string });
      }

      // Harborview disputes its last chargeable days.
      let disputedMinor=0;
      if(customerId==='CU-HRV' && invoiced && cmp.customerTotalMinor>0 && profile!=='COLLECTED') {
        const custDays=cmp.customerLedger.charges.flatMap((ch) => ch.days).filter((d) => d.status==='CHARGEABLE');
        const picked=custDays.slice(-2);
        disputedMinor=picked.reduce((s, d) => s + d.amountMinor, 0);
        dspN++;
        disputes.push({
          id: `DSP-${dspN}`,
          chargeId,
          dayDates: picked.map((d) => d.date),
          reason: dspN % 2===1 ? 'Container was ready on the previous day; the line depot refused the empty return.' : 'Truck strike at the port: these days were outside our control.',
          status: dspN % 3===0 ? 'UNDER_REVIEW' : 'OPEN',
          amountMinor: disputedMinor,
          raisedAt: invoiceAt.plus({ days: 3 }).toISO({ suppressMilliseconds: true }) as string,
        });
      }

      // Customer payments: collected profiles pay around the due date; Harborview pays the undisputed part.
      if(invoiced) {
        const due=invoiceAt.plus({ days: creditDays });
        if(profile==='COLLECTED') {
          const paidAt=due.plus({ days: rng.int(-5, 10) });
          const when=paidAt.toMillis()>now.toMillis() ? now.minus({ days: 1 }) : paidAt;
          payments.push({ id: `PAY-${++payN}`, chargeRef: chargeId, party: 'CUSTOMER', amountMinor: cmp.customerTotalMinor, currency: 'USD', paidAt: when.toISO({ suppressMilliseconds: true }) as string });
        } else if(disputedMinor>0 && due.toMillis()<=now.toMillis()) {
          payments.push({ id: `PAY-${++payN}`, chargeRef: chargeId, party: 'CUSTOMER', amountMinor: cmp.customerTotalMinor - disputedMinor, currency: 'USD', paidAt: due.toISO({ suppressMilliseconds: true }) as string });
        }
      }
    }

    shipments.push({ id: shipmentId, blNumber: bl, customerId, lineId: line.id, portCode: port.code, vesselVoyage: voyage, containerIds: ids });
  }

  const heroShipment=shipments[0] as Shipment;
  return {
    seed,
    asOf,
    ports: PORTS.map((p) => ({ ...p })),
    holidayCalendars: calendars,
    lines: LINES.map(({ id, name, code }) => ({ id, name, code })),
    customers: CUSTOMERS.map((c) => ({ ...c })),
    terms,
    shipments,
    containers,
    events,
    charges,
    payments,
    disputes,
    fx: { rates: [] },
    costOfCapitalAnnualBp: 1200,
    assignments,
    profiles,
    hero: {
      shipmentId: heroShipment.id,
      containerId: heroShipment.containerIds[0] as string,
      lineTermsId: 'LT-MRD',
      customerTermsId: 'CT-BRT',
      customerId: 'CU-BRT',
      lineId: 'LN-MRD',
      portCode: 'USLAX',
    },
  };
}

/** Convenience for callers that need a port's holiday calendar. */
export function calendarFor(d: DemoDataset, portCode: string): HolidayCalendar | undefined {
  const p=d.ports.find((x) => x.code===portCode);
  return p?.holidayCalendarId ? d.holidayCalendars.find((c) => c.id===p.holidayCalendarId) : undefined;
}
