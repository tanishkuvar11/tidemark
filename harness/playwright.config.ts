import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/warmup.ts',
  use: { baseURL: 'http://localhost:5199', viewport: { width: 900, height: 420 } },
  webServer: { command: 'npm run dev', url: 'http://localhost:5199', reuseExistingServer: true, timeout: 60_000 },
});
