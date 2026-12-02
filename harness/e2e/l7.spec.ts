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

test.describe('inline validation of terms', () => {
  test('a bad value is explained next to the field, keeps the last valid value, and blocks saving', async ({ page }) => {
    await page.goto('/?surface=project&tab=simulator');
    const free=page.getByTestId('editor-customer-DEMURRAGE-free');
    await free.fill('4');
    const before=await page.getByTestId('cell-12-14').getAttribute('data-gap');
    await expect(page.getByTestId('save-terms')).toBeEnabled();
    for(const [v, msg] of [['400', 'At most 365'], ['-2', 'At least 0'], ['2.5', 'Whole days only'], ['', 'Enter a number']] as const) {
      await free.fill(v);
      await expect(free).toHaveAttribute('aria-invalid', 'true');
      const err=page.getByTestId('editor-customer-DEMURRAGE-free-error');
      await expect(err).toContainText(msg);
      expect(await free.getAttribute('aria-describedby')).toBe(await err.getAttribute('id'));
      // The loss map keeps the last valid value (4), and saving is blocked with the reason.
      await expect(page.getByTestId('cell-12-14')).toHaveAttribute('data-gap', before!);
      await expect(page.getByTestId('save-terms')).toBeDisabled();
      await expect(page.getByTestId('terms-invalid')).toContainText('Fix the highlighted field');
    }
    await free.fill('4');
    await expect(free).not.toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByTestId('terms-invalid')).toHaveCount(0);
    await expect(page.getByTestId('save-terms')).toBeEnabled();
  });

  test('rates: negative, too many decimals and too large are explained; Reset clears the error', async ({ page }) => {
    await page.goto('/?surface=project&tab=simulator');
    const rate=page.getByTestId('editor-customer-DEMURRAGE-rate-0');
    const err=page.getByTestId('editor-customer-DEMURRAGE-rate-0-error');
    for(const [v, msg] of [['-1', 'At least 0'], ['10.555', 'Up to 2 decimal places'], ['2000000000', 'At most ₹1,00,00,00,000']] as const) {
      await rate.fill(v);
      await expect(err).toContainText(msg);
    }
    await page.getByRole('button', { name: 'Reset edits' }).click();
    await expect(err).toHaveCount(0);
    await expect(rate).not.toHaveAttribute('aria-invalid', 'true');
  });
});

test.describe('when Teamwork Graph or Jira Service Management is down', () => {
  test('ledger: the graph card says it could not read the graph; the ledger still works', async ({ page }) => {
    await page.goto('/?surface=ledger&graph=down');
    await expect(page.getByTestId('ledger')).toBeVisible();
    await expect(page.getByTestId('graph-card')).toContainText('Could not read the graph just now');
    await expect(page.getByTestId('strips')).toBeVisible();
  });

  test('setup: publishing while the graph is down explains the failure', async ({ page }) => {
    await page.goto('/?surface=project&tab=setup&graph=down');
    await page.getByTestId('graph-publish').click();
    await expect(page.getByTestId('graph-setup')).toContainText(/unavailable|could not/i);
    await expect(page.getByTestId('graph-publish')).toBeEnabled();
  });

  test('portal: the statement explains that the service desk is unavailable and offers a retry', async ({ page }) => {
    await page.goto('/?surface=portal&jsm=down');
    await expect(page.getByRole('button', { name: /try again|retry/i })).toBeVisible();
    await expect(page.locator('body')).toContainText(/unavailable|try again/i);
    expect(await page.locator('body').innerText()).not.toMatch(/JiraError|stack|undefined|\[object/);
  });

  test('ops: a dispute decision is saved even when the reply cannot be posted to the request', async ({ page }) => {
    await page.goto('/?surface=ledger&scenario=dispute&jsm=down');
    const row=page.locator('[data-testid^="dispute-DSP-"]').filter({ hasText: 'TDMS-1' });
    await row.getByRole('button', { name: 'Reject' }).click();
    await page.getByTestId('decide-note').fill('The depot gate log shows other returns on both days.');
    await page.getByTestId('decide-submit').click();
    await expect(row).toContainText('Rejected');
    await expect(page.getByText(/^Dispute rejected\. The reply could not be posted to TDMS-1 \(Jira Service Management is unavailable\), so tell the customer another way\.$/)).toBeVisible();
  });

  test('ops: daily warnings still comment on issues and list the reminders that failed', async ({ page }) => {
    await page.goto('/?surface=project&tab=setup&jsm=down');
    await expect(page.getByTestId('portal-setup')).toBeVisible();
    await page.getByTestId('warnings-post').click();
    await expect(page.getByTestId('warnings-result')).toContainText(/got a warning/);
  });
});

test.describe('resolver timeouts', () => {
  test("Forge's 25 s timeout is explained in words, with a retry", async ({ page }) => {
    await page.goto('/?surface=project&tab=exposure&state=timeout');
    await expect(page.getByText(/Tidemark took too long to answer\. Try again in a moment/).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /try again|retry/i }).first()).toBeVisible();
    expect(await page.locator('body').innerText()).not.toContain('Function invocation');
  });

  test('a call that never answers gives up after 30 s instead of loading forever', async ({ page }) => {
    await page.clock.install();
    await page.goto('/?surface=ledger&state=loading');
    await expect(page.locator('.tm-skeleton').first()).toBeVisible();
    await page.clock.runFor(31_000);
    await expect(page.getByText(/Tidemark took too long to answer/).first()).toBeVisible();
  });
});

test.describe('accessibility', () => {
  test('day strips: one tab stop per strip; arrows, Home and End move between days', async ({ page }) => {
    await page.goto('/?surface=ledger');
    const strips=page.getByTestId('strips');
    await expect(strips).toBeVisible();
    const rows=await strips.locator('[role="group"]').count();
    await expect(strips.locator('button[tabindex="0"]')).toHaveCount(rows);
    const first=strips.locator('[data-testid^="day-line:"]').first();
    await first.focus();
    const id=async () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '');
    const start=await id();
    await page.keyboard.press('ArrowRight');
    const next=await id();
    expect(next.startsWith('day-line:')).toBe(true);
    expect(next.slice(-10)>start.slice(-10)).toBe(true);
    await page.keyboard.press('ArrowLeft');
    expect(await id()).toBe(start);
    await page.keyboard.press('End');
    const end=await id();
    expect(end.slice(-10)>next.slice(-10)).toBe(true);
    await page.keyboard.press('Home');
    expect(await id()).toBe(start);
    // Down moves to the next strip (line detention, then the customer strips), keeping the date when it can.
    let moved=start;
    for(let i=0; i<rows && !moved.startsWith('day-customer:'); i++) {
      await page.keyboard.press('ArrowDown');
      const now=await id();
      expect(now.replace(/-d{4}-d{2}-d{2}$/, '')).not.toBe(moved.replace(/-d{4}-d{2}-d{2}$/, ''));
      moved=now;
    }
    expect(moved).toMatch(/^day-customer:/);
    // The focused day is the strip's tab stop now, and Enter opens its receipt.
    await expect(page.locator(':focus')).toHaveAttribute('tabindex', '0');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('receipt')).toBeVisible();
  });

  test('day cells say why a day is not counted, not only that it is', async ({ page }) => {
    await page.goto('/?surface=ledger');
    await expect(page.getByTestId('strips')).toBeVisible();
    const labels=await page.locator('[data-testid^="day-"]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
    expect(labels.some((l) => /not counted \((weekly off day|holiday)/.test(l))).toBe(true);
    expect(labels.some((l) => /, not counted(,|$)/.test(l))).toBe(false);
  });
});

test.describe('first run: the hero story in five clicks or fewer', () => {
  test('from an empty install: Load demo data, then Open the ledger shows the hero shipment (2 clicks in the app)', async ({ page }) => {
    await page.goto('/?surface=project&data=empty');
    await page.getByTestId('load-demo').click(); // click 3 (after opening the space and the Tidemark tab)
    await expect(page.getByTestId('tour')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('open-ledger').click(); // click 4
    const ledger=page.getByTestId('ledger');
    await expect(ledger).toBeVisible();
    await expect(ledger).toContainText('MRDN-NSA-24117');
    await expect(page.getByTestId('strips')).toBeVisible();
    await expect(page.getByTestId('tab-ledger')).toHaveAttribute('aria-selected', 'true');
  });

  test('the Evidence Ledger tab before any data points to Setup', async ({ page }) => {
    await page.goto('/?surface=project&tab=ledger&data=empty');
    await expect(page.getByTestId('empty')).toContainText('Load the demo');
  });
});
