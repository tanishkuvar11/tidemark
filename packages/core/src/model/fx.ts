import { z } from 'zod';
import { CurrencySchema, ISODateSchema } from './schemas';
import { currencyExponent, mulDivRound } from './money';

/** 1 unit of `from` = num/den units of `to`, effective from `date`. Integers only (e.g. 83.25 = 8325/100). */
export const FxRateSchema=z.object({
  from: CurrencySchema,
  to: CurrencySchema,
  date: ISODateSchema,
  num: z.number().int().positive(),
  den: z.number().int().positive(),
});
export type FxRate=z.infer<typeof FxRateSchema>;

export const FxTableSchema=z.object({ rates: z.array(FxRateSchema) });
export type FxTable=z.infer<typeof FxTableSchema>;

export interface Converted {
  amountMinor: number;
  rate?: FxRate;
  inverted?: boolean;
}

/**
 * Converts minor units between currencies using the latest rate effective on or before `onDate`.
 * Uses the inverse of a to→from rate when no direct rate exists. Returns null when no rate applies.
 */
export function convertMinor(amountMinor: number, from: string, to: string, onDate: string, table?: FxTable): Converted | null {
  if(from===to) return { amountMinor };
  if(!table) return null;
  const pick=(a: string, b: string) =>
    table.rates
      .filter((r) => r.from===a && r.to===b && r.date<=onDate)
      .sort((x, y) => (x.date<y.date ? 1 : x.date>y.date ? -1 : 0))[0];
  const direct=pick(from, to);
  const inverse=direct ? undefined : pick(to, from);
  const rate=direct ?? inverse;
  if(!rate) return null;
  const [num, den]=direct ? [rate.num, rate.den] : [rate.den, rate.num];
  const shift=currencyExponent(to) - currencyExponent(from);
  const n=shift>=0 ? num * 10 ** shift : num;
  const d=shift>=0 ? den : den * 10 ** -shift;
  return { amountMinor: mulDivRound(amountMinor, n, d), rate, ...(inverse ? { inverted: true } : {}) };
}
