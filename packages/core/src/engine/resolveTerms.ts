import type { Terms } from '../model/schemas';

export interface ResolveQuery {
  party: Terms['party'];
  counterpartyId?: string;
  portCode: string;
  /** Port-local date the clock started (YYYY-MM-DD). */
  onDate: string;
}

export type ResolutionLevel='CONTRACT_FOR_PORT' | 'CONTRACT_ALL_PORTS' | 'PORT_TARIFF' | 'DEFAULT';

export interface Considered {
  termsId: string;
  termsName: string;
  eligible: boolean;
  level?: ResolutionLevel;
  why: string;
}

export interface Resolution {
  terms?: Terms;
  level?: ResolutionLevel;
  /** One sentence a human can read: which terms were chosen and why. */
  reason: string;
  considered: Considered[];
}

const RANK: Readonly<Record<ResolutionLevel, number>>={ CONTRACT_FOR_PORT: 0, CONTRACT_ALL_PORTS: 1, PORT_TARIFF: 2, DEFAULT: 3 };
const LEVEL_TEXT: Readonly<Record<ResolutionLevel, string>>={
  CONTRACT_FOR_PORT: 'a contract with this counterparty for this port',
  CONTRACT_ALL_PORTS: 'a contract with this counterparty covering all ports',
  PORT_TARIFF: 'the port tariff',
  DEFAULT: 'the default terms',
};

function assess(t: Terms, q: ResolveQuery): Considered {
  const base={ termsId: t.id, termsName: t.name };
  if(t.party!==q.party) return { ...base, eligible: false, why: `for party ${t.party}, not ${q.party}` };
  if(q.onDate<t.validFrom) return { ...base, eligible: false, why: `not valid until ${t.validFrom}` };
  if(t.validTo!==undefined && q.onDate>t.validTo) return { ...base, eligible: false, why: `expired on ${t.validTo}` };
  const coversPort=t.portCodes.length===0 || t.portCodes.includes(q.portCode);
  if(!coversPort) return { ...base, eligible: false, why: `covers ${t.portCodes.join(', ')}, not ${q.portCode}` };
  const counterpartyOk=t.counterpartyId===undefined || t.counterpartyId===q.counterpartyId;
  if(!counterpartyOk) return { ...base, eligible: false, why: `is for counterparty ${t.counterpartyId}` };

  let level: ResolutionLevel;
  if(t.kind==='CONTRACT') level=t.portCodes.length>0 ? 'CONTRACT_FOR_PORT' : 'CONTRACT_ALL_PORTS';
  else if(t.kind==='PORT_TARIFF') level='PORT_TARIFF';
  else level='DEFAULT';
  return { ...base, eligible: true, level, why: `eligible as ${LEVEL_TEXT[level]}` };
}

/**
 * Picks the applicable Terms. Precedence: contract for this port > contract for all ports >
 * port tariff > default. Ties go to the latest validFrom, then the lowest id (deterministic).
 */
export function resolveTerms(candidates: readonly Terms[], q: ResolveQuery): Resolution {
  const assessed=candidates.map((t) => ({ t, c: assess(t, q) }));
  const eligible=assessed
    .filter((a) => a.c.eligible)
    .sort((a, b) => {
      const r=RANK[a.c.level as ResolutionLevel] - RANK[b.c.level as ResolutionLevel];
      if(r!==0) return r;
      if(a.t.validFrom!==b.t.validFrom) return a.t.validFrom>b.t.validFrom ? -1 : 1;
      return a.t.id<b.t.id ? -1 : a.t.id>b.t.id ? 1 : 0;
    });
  const considered=assessed.map((a) => a.c);
  const winner=eligible[0];
  if(!winner) {
    return { considered, reason: `No ${q.party.toLowerCase()} terms apply at ${q.portCode} on ${q.onDate} (checked ${candidates.length}).` };
  }
  const level=winner.c.level as ResolutionLevel;
  const others=eligible.length - 1;
  const validity=`valid ${winner.t.validFrom} → ${winner.t.validTo ?? 'open'}`;
  const reason=`Chose "${winner.t.name}": ${LEVEL_TEXT[level]} (${validity})` + (others>0 ? `, ranked above ${others} other eligible terms.` : '.');
  return { terms: winner.t, level, reason, considered };
}
