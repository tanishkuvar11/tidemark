// ISO 6346 container identification: owner code (3 letters) + category (U/J/Z) + 6-digit serial + check digit.

const LETTER_VALUES: Readonly<Record<string, number>>=(() => {
  const out: Record<string, number>={};
  let v=10;
  for(const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    if(v % 11===0) v++;
    out[ch]=v;
    v++;
  }
  return out;
})();

const BODY=/^[A-Z]{3}[UJZ]\d{6}$/;
const FULL=/^[A-Z]{3}[UJZ]\d{7}$/;

/** Check digit for the first 10 characters, or null if they are malformed. */
export function iso6346CheckDigit(first10: string): number | null {
  if(!BODY.test(first10)) return null;
  let sum=0;
  for(let i=0; i<10; i++) {
    const ch=first10[i] as string;
    const val=i<4 ? (LETTER_VALUES[ch] as number) : Number(ch);
    sum+=val * 2 ** i;
  }
  return (sum % 11) % 10;
}

export function isValidIso6346(id: string): boolean {
  if(!FULL.test(id)) return false;
  return iso6346CheckDigit(id.slice(0, 10))===Number(id[10]);
}

export function makeIso6346(owner: string, category: 'U' | 'J' | 'Z', serial: number): string {
  const body=`${owner}${category}${String(serial).padStart(6, '0')}`;
  const cd=iso6346CheckDigit(body);
  if(cd===null) throw new RangeError(`Invalid ISO 6346 parts: ${body}`);
  return `${body}${cd}`;
}
