import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// One Custom UI bundle per surface: `vite build --mode <surface>` -> build/<surface>/index.html
export const SURFACES=['ledger', 'project', 'portal'] as const;

export default defineConfig(({ mode }) => {
  const surface=(SURFACES as readonly string[]).includes(mode) ? mode : 'ledger';
  return {
    root: resolve(__dirname, 'src', surface),
    base: './',
    publicDir: resolve(__dirname, 'public'),
    plugins: [react()],
    build: {
      outDir: resolve(__dirname, 'build', surface),
      emptyOutDir: true,
    },
  };
});
