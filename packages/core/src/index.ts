export const coreVersion='0.5.0-L5';

export * from './model/schemas';
export * from './model/money';
export * from './model/iso6346';
export * from './calendar/time';
export * from './calendar/countDays';
export * from './engine/types';
export * from './engine/explain';
export * from './engine/calculate';
export * from './engine/price';
export * from './model/fx';
export * from './engine/resolveTerms';
export * from './gap/compare';
export * from './gap/scenario';
export * from './gap/attribution';
export * from './gap/fix';
export * from './exposure/exposure';
export * from './exposure/earlyWarnings';
export * from './billing/sha256';
export * from './billing/customerView';
export * from './billing/snapshot';
export * from './billing/disputes';
export * from './billing/warningDigest';
export * from './graph/graphObjects';
export * from './seed/prng';
export * from './seed/generate';

/** Kept from Layer 0 for the hello resolver. */
export function greet(name: string): string {
  const n=name.trim();
  return n.length===0 ? 'Tidemark hello' : `Tidemark hello, ${n}`;
}
