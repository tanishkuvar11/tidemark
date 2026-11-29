import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// Renders the real static/* surfaces with @forge/bridge swapped for an in-memory mock
// that runs the real resolver handlers against MemoryKv.
export default defineConfig({
  root: resolve(__dirname, 'src'),
  plugins: [react()],
  resolve: {
    alias: {
      '@forge/bridge': resolve(__dirname, 'src/mockBridge.ts'),
    },
  },
  server: { fs: { allow: [resolve(__dirname, '..')] } },
});
