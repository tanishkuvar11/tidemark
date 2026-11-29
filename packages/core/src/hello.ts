// Layer 0 placeholder: proves core is importable from Forge resolvers, the UI and the harness.
export const coreVersion='0.0.0-L0';

export function greet(name: string): string {
  const n=name.trim();
  return n.length===0 ? 'Tidemark hello' : `Tidemark hello, ${n}`;
}
