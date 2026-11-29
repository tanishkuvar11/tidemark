export const coreVersion='0.1.0-L1';

export * from './model/schemas';
export * from './model/money';
export * from './model/iso6346';
export * from './calendar/time';
export * from './calendar/countDays';
export * from './engine/types';
export * from './engine/explain';
export * from './engine/calculate';
export * from './engine/resolveTerms';

/** Kept from Layer 0 for the hello resolver. */
export function greet(name: string): string {
  const n=name.trim();
  return n.length===0 ? 'Tidemark hello' : `Tidemark hello, ${n}`;
}
