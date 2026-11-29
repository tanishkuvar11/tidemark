/** Small deterministic PRNG (mulberry32). Same seed → same sequence on every platform. */
export function mulberry32(seed: number): () => number {
  let a=seed >>> 0;
  return () => {
    a=(a + 0x6d2b79f5) >>> 0;
    let t=a;
    t=Math.imul(t ^ (t >>> 15), t | 1);
    t^=t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Rng {
  private readonly next: () => number;
  constructor(seed: number) {
    this.next=mulberry32(seed);
  }
  float(): number {
    return this.next();
  }
  /** Integer in [min, max], inclusive. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }
  pick<T>(items: readonly T[]): T {
    return items[this.int(0, items.length - 1)] as T;
  }
  chance(p: number): boolean {
    return this.next()<p;
  }
}
