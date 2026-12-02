import { expect, test } from '@playwright/test';

// L7 robustness: about 2,200 containers (900 shipments). Every list pages instead of silently cutting rows,
// and each screen is ready within a few seconds.
test.use({ viewport: { width: 1280, height: 900 } });

test.describe('large data (scale=big)', () => {
  test('bug-017 exposure drill-down pages through every container, not only the first 30', async ({ page }) => {
    await page.goto('/?surface=project&tab=exposure&scale=big');
    await expect(page.getByTestId('kpi-float')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('kpi-float').click();
    const drill=page.getByTestId('drill-float');
    const pager=drill.getByTestId('pager');
    await expect(pager).toContainText(/Showing 1 to 25 of [\d,]+/);
    const total=Number((await pager.innerText()).match(/of ([\d,]+)/)![1]!.replace(/,/g, ''));
    expect(total).toBeGreaterThan(30);
    await expect(drill.locator('tbody tr')).toHaveCount(25);
    await pager.getByRole('button', { name: 'Next page' }).click();
    await expect(pager).toContainText(`Showing 26 to 50 of ${total.toLocaleString('en-IN')}`);
    await pager.getByRole('button', { name: 'Last page' }).click();
    await expect(drill.locator('tbody tr')).toHaveCount(total % 25 || 25);
  });

  test('early warnings page instead of rendering every row', async ({ page }) => {
    await page.goto('/?surface=project&tab=exposure&scale=big');
    await page.getByTestId('kpi-risk').click({ timeout: 20_000 });
    const drill=page.getByTestId('drill-risk');
    await expect(drill.locator('tbody tr')).toHaveCount(25);
    await expect(drill.getByTestId('pager')).toContainText(/of [\d,]+/);
  });

  test('portal statement pages a large customer', async ({ page }) => {
    await page.goto('/?surface=portal&scale=big');
    const pager=page.getByTestId('statement').getByTestId('pager');
    await expect(pager).toContainText(/Showing 1 to 25 of [\d,]+/, { timeout: 20_000 });
    await expect(page.getByTestId('shipments').locator('tbody tr')).toHaveCount(25);
  });

  for(const [name, url, ready] of [
    ['exposure', '/?surface=project&tab=exposure&scale=big', 'kpi-float'],
    ['simulator', '/?surface=project&tab=simulator&scale=big', 'heatmap'],
    ['ledger', '/?surface=ledger&scale=big', 'ledger'],
    ['portal', '/?surface=portal&scale=big', 'statement'],
  ] as const) {
    test(`${name} stays responsive: resolvers and render under 3 s once the data is stored`, async ({ page }) => {
      await page.goto(url);
      await expect(page.getByTestId(ready)).toBeVisible({ timeout: 60_000 });
      // Seeding 900 shipments in the browser is harness work, not app work: time from the end of seeding.
      const r=await page.evaluate(() => {
        const w=window as unknown as { __seededAt: number; __calls: { name: string; ms: number }[] };
        return { ms: Math.round(performance.now() - w.__seededAt), calls: w.__calls };
      });
      console.log(`[scale] ${name}: ${r.ms} ms after seeding; ${r.calls.map((c) => `${c.name} ${c.ms} ms`).join(', ')}`);
      expect(r.ms).toBeLessThan(3_000);
      // The main thread is free afterwards: the next frame comes promptly.
      const frame=await page.evaluate(() => new Promise<number>((res) => { const s=performance.now(); requestAnimationFrame(() => res(performance.now() - s)); }));
      expect(frame).toBeLessThan(200);
    });
  }
});
