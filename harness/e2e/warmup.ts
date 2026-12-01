// The dev server compiles each surface on its first request, which can take longer than a test's
// 5 s wait on a cold start. Load every surface once before the tests run (flaky first tests otherwise).
import { chromium, type FullConfig } from '@playwright/test';

export default async function warmup(config: FullConfig): Promise<void> {
  const base=config.projects[0]?.use.baseURL ?? 'http://localhost:5199';
  const browser=await chromium.launch();
  const page=await browser.newPage();
  for(const surface of ['ledger', 'project', 'portal']) {
    await page.goto(`${base}/?surface=${surface}`, { timeout: 120_000 });
    await page.waitForLoadState('networkidle', { timeout: 120_000 });
  }
  await browser.close();
}
