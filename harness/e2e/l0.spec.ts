import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir=fileURLToPath(new URL('../../docs/screens/L0/', import.meta.url));
mkdirSync(outDir, { recursive: true });

for(const surface of ['ledger', 'simulator']) {
  for(const theme of ['light', 'dark']) {
    test(`${surface} renders resolver output (${theme})`, async ({ page }) => {
      await page.goto(`/?surface=${surface}&theme=${theme}`);
      await expect(page.getByTestId('hello-message')).toHaveText('Tidemark hello');
      await expect(page.getByTestId('ping-count')).toHaveText('1');
      await page.screenshot({ path: resolve(outDir, `${surface}-${theme}.png`) });
    });
  }
  test(`${surface} shows a friendly error`, async ({ page }) => {
    await page.goto(`/?surface=${surface}&state=error`);
    await expect(page.getByRole('alert')).toContainText('Simulated resolver failure');
    await page.screenshot({ path: resolve(outDir, `${surface}-error.png`) });
  });
}
