// Money is always an integer number of minor units (paise, cents). Never a float.
// Amounts stay far below 2^53, but products are computed in bigint so rounding is exact.

const EXPONENTS: Readonly<Record<string, number>>={ JPY: 0, KRW: 0, VND: 0, BHD: 3, KWD: 3, OMR: 3, JOD: 3 };
const SYMBOLS: Readonly<Record<string, string>>={ INR: '₹', USD: '$', EUR: '€', GBP: '£', SGD: 'S$', JPY: '¥', CNY: 'CN¥' };

export function currencyExponent(currency: string): number {
  return EXPONENTS[currency] ?? 2;
}

export function assertMinor(n: number, label='amount'): number {
  if(!Number.isSafeInteger(n)) throw new RangeError(`${label} must be a safe integer in minor units, got ${n}`);
  return n;
}

/**
 * Exact (a*b)/c rounded half away from zero. This is the only rounding point for
 * pro-rated days and financing cost. c must be positive.
 */
export function mulDivRound(a: number, b: number, c: number): number {
  assertMinor(a, 'a');
  assertMinor(b, 'b');
  assertMinor(c, 'c');
  if(c<=0) throw new RangeError('mulDivRound: divisor must be positive');
  const num=BigInt(a) * BigInt(b);
  const den=BigInt(c);
  const neg=num<0n;
  const abs=neg ? -num : num;
  let q=abs / den;
  if((abs % den) * 2n>=den) q+=1n;
  return Number(neg ? -q : q);
}

function group(intPart: string, indian: boolean): string {
  if(intPart.length<=3) return intPart;
  if(!indian) return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const last3=intPart.slice(-3);
  const rest=intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest},${last3}`;
}

/** "$", "₹", or the ISO code when the currency has no common symbol. */
export function currencySymbol(currency: string): string {
  return SYMBOLS[currency] ?? currency;
}

/** Deterministic display formatting (no Intl, so Node and browsers agree). Drops ".00". */
export function formatMoney(minor: number, currency: string): string {
  assertMinor(minor);
  const exp=currencyExponent(currency);
  const neg=minor<0;
  const abs=Math.abs(minor);
  const base=10 ** exp;
  const intPart=group(String(Math.floor(abs / base)), currency==='INR');
  const frac=exp===0 ? '' : String(abs % base).padStart(exp, '0');
  const body=frac==='' || /^0+$/.test(frac) ? intPart : `${intPart}.${frac}`;
  const sym=SYMBOLS[currency];
  const text=sym ? `${sym}${body}` : `${currency} ${body}`;
  return neg ? `−${text}` : text;
}
