import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { calendarFor, compareTerms, generateDemo, heatmap, normalizeTerms, scenarioEvents } from '@tidemark/core';

const outDir=fileURLToPath(new URL('../../docs/screens/L4/', import.meta.url));
mkdirSync(outDir, { recursive: true });
const shot=(page: Page, name: string) => page.screenshot({ path: `${outDir}${name}.png`, fullPage: true });

const demo=generateDemo();
// Expected shipment total, computed with the core (independent of the UI): sum of the hero shipment's container gaps.
const heroShipmentGap=demo.containers
  .filter((c) => c.shipmentId===demo.hero.shipmentId)
  .reduce((sum, c) => {
    const port=demo.ports.find((p) => p.code==='INNSA')!;
    return sum + compareTerms({ container: c, events: demo.events.filter((e) => e.containerId===c.id), port, holidayCalendar: calendarFor(demo, 'INNSA')!, asOf: demo.asOf, lineTerms: demo.terms.find((t) => t.id==='LT-MRD')!, customerTerms: demo.terms.find((t) => t.id==='CT-BRT')! }).gapMinor;
  }, 0);
const rupees=(minor: number) => `₹${(minor / 100).toLocaleString('en-IN')}`;

test.use({ viewport: { width: 1280, height: 900 } });

test.describe('screens (light and dark)', () => {
  for(const theme of ['light', 'dark'] as const) {
    test(`ledger panel ${theme}`, async ({ page }) => {
      await page.goto(`/?surface=ledger&theme=${theme}`);
      await expect(page.getByTestId('ledger')).toBeVisible();
      await expect(page.getByTestId('total-gap')).toHaveText(rupees(heroShipmentGap));
      await shot(page, `ledger-${theme}`);
    });
    test(`simulator ${theme}`, async ({ page }) => {
      await page.goto(`/?surface=project&tab=simulator&theme=${theme}`);
      await expect(page.getByTestId('heatmap')).toBeVisible();
      await shot(page, `simulator-${theme}`);
    });
    test(`exposure ${theme}`, async ({ page }) => {
      await page.goto(`/?surface=project&tab=exposure&theme=${theme}`);
      await expect(page.getByTestId('exposure')).toBeVisible();
      await shot(page, `exposure-${theme}`);
    });
    test(`setup ${theme}`, async ({ page }) => {
      await page.goto(`/?surface=project&tab=setup&theme=${theme}`);
      await expect(page.getByTestId('tour')).toBeVisible();
      await shot(page, `setup-${theme}`);
    });
  }

  test('empty states', async ({ page }) => {
    await page.goto('/?surface=project&data=empty');
    await expect(page.getByTestId('load-demo')).toBeVisible();
    await shot(page, 'setup-empty');
    await page.goto('/?surface=ledger&data=empty&issue=KAN-1');
    await expect(page.getByTestId('empty')).toContainText('No shipment on this issue');
    await shot(page, 'ledger-empty');
    await page.goto('/?surface=project&tab=simulator&data=empty');
    await expect(page.getByTestId('empty')).toContainText('Nothing to simulate yet');
  });

  test('ledger at issue-panel width: every day fits without sideways scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 900 });
    await page.goto('/?surface=ledger');
    const strips=page.getByTestId('strips').first();
    await expect(strips).toBeVisible();
    const fit=await strips.evaluate((el) => el.scrollWidth<=el.clientWidth + 1);
    expect(fit).toBe(true);
    const tabs=page.getByRole('tablist', { name: 'Containers' });
    expect((await tabs.boundingBox())!.height).toBeLessThan(48); // one row
    await shot(page, 'ledger-narrow');
  });

  test('setup: data loaded but not linked offers to finish linking', async ({ page }) => {
    await page.goto('/?surface=project&tab=setup&data=unlinked');
    await page.getByTestId('finish-linking').click();
    await expect(page.getByText(/40 issues created, 0 existing issues linked/)).toBeVisible();
    await expect(page.getByText('Linked to 40 issues in project TDM.')).toBeVisible();
    await expect(page.getByTestId('finish-linking')).toHaveCount(0);
    await expect(page.getByTestId('open-hero')).toBeVisible();
  });

  test('loading and error states', async ({ page }) => {
    await page.goto('/?surface=ledger&state=loading');
    await expect(page.locator('[aria-busy="true"]')).toBeVisible();
    await shot(page, 'ledger-loading');
    await page.goto('/?surface=ledger&state=error');
    await expect(page.getByTestId('error')).toContainText('Simulated network failure');
    await shot(page, 'ledger-error');
    await page.goto('/?surface=project&tab=exposure&state=error');
    await expect(page.getByTestId('error')).toBeVisible();
  });
});

test.describe('interactions', () => {
  test('ledger: clicking a day opens its receipt with the explanation and amounts', async ({ page }) => {
    await page.goto('/?surface=ledger');
    const heroTab=page.getByTestId(`container-${demo.hero.containerId}`);
    await heroTab.click();
    // Hero line demurrage day 5 (Fri 30 Oct 2026) is the first tier-2 day at Rs 6,500.
    await page.getByTestId('day-line:DEMURRAGE-2026-10-30').click();
    const drawer=page.getByTestId('receipt');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId('receipt-line-DEMURRAGE').getByTestId('receipt-explanation')).toHaveText('Day 5 of demurrage (Fri 30 Oct 2026): tier 2 (days 5–10) at ₹6,500/day under Meridian Line D&D tariff 2026 §4.2.');
    await expect(drawer.getByTestId('receipt-customer-DEMURRAGE').getByTestId('receipt-explanation')).toContainText('Day 5 of demurrage (Fri 30 Oct 2026): free');
    await expect(drawer.getByTestId('receipt-gap')).toHaveText('+₹6,500');
    await expect(drawer).toContainText('Discharged · Mon 26 Oct, 09:30 · MRDN-NSA-24117/D');
    await shot(page, 'ledger-receipt');
  });

  test('ledger: the "Why?" waterfall sums exactly to the gap', async ({ page }) => {
    await page.goto('/?surface=ledger');
    await page.getByTestId('why-open').click();
    const why=page.getByTestId('waterfall');
    await expect(why).toBeVisible();
    const parse=(s: string) => Number(s.replace(/[^\d-−]/g, '').replace('−', '-'));
    const parts=await why.locator('[data-testid^="why-"]:not([data-testid="why-total"]) text[text-anchor="end"]').allTextContents();
    const total=parse((await page.getByTestId('total-gap').textContent()) ?? '');
    expect(parts.length).toBeGreaterThanOrEqual(3);
    expect(parts.map(parse).reduce((a, b) => a + b, 0)).toBe(total);
    await expect(page.getByTestId('why-total')).toContainText(rupees(heroShipmentGap));
    await shot(page, 'ledger-why');
  });

  test('ledger: raise a dispute on selected customer days', async ({ page }) => {
    await page.goto('/?surface=ledger');
    await page.getByTestId(`container-${demo.hero.containerId}`).click();
    await page.getByTestId('dispute-start').click();
    await page.getByTestId('day-customer:DEMURRAGE-2026-11-06').click();
    await page.getByTestId('day-customer:DEMURRAGE-2026-11-07').click();
    await page.getByTestId('dispute-continue').click();
    await page.getByTestId('dispute-reason').fill('Truck strike at the port gate on these days.');
    await shot(page, 'ledger-dispute');
    await page.getByTestId('dispute-submit').click();
    await expect(page.getByText('Dispute raised on 2 days (₹10,000).')).toBeVisible();
    await expect(page.getByRole('table', { name: 'Disputes on this container' })).toContainText('Truck strike');
  });

  // bug-001: this test used to skip when no shipment qualified, and never clicked the button.
  test('bug-001 ledger: mark ready to bill moves the state chip and freezes billing snapshot v1', async ({ page }) => {
    // A shipment whose containers are all returned (clocks stopped) and not yet invoiced: state RUNNING.
    const ready=demo.shipments.find((s) => demo.containers.filter((c) => c.shipmentId===s.id).every((c) => demo.events.some((e) => e.containerId===c.id && e.kind==='GATE_IN_EMPTY')) && demo.charges.some((ch) => ch.shipmentId===s.id && !ch.invoicedToCustomerAt));
    expect(ready, 'the demo must contain a closed, uninvoiced shipment').toBeDefined();
    await page.goto(`/?surface=ledger&issue=TDM-${demo.shipments.indexOf(ready!) + 1}`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(ready!.blNumber);
    // Derived from the data (closed, not invoiced), but nothing frozen yet: the button must be usable.
    await expect(page.getByTestId('state')).toHaveText('D&D: Ready to bill');
    await expect(page.getByTestId('billing')).toContainText('Not frozen for billing yet');
    await page.getByTestId('mark-ready').click();
    await expect(page.getByText(/Marked ready to bill\. Billing snapshot v1 frozen/)).toBeVisible();
    await expect(page.getByTestId('state')).toHaveText('D&D: Ready to bill');
    await expect(page.getByTestId('billing')).toContainText('Billing snapshot v1');
    await expect(page.getByTestId('mark-ready')).toBeDisabled();
  });

  test('simulator: editing customer free days changes the heatmap to the core-computed value', async ({ page }) => {
    await page.goto('/?surface=project&tab=simulator');
    const cell=page.getByTestId('cell-12-14');
    const before=Number(await cell.getAttribute('data-gap'));
    await page.getByTestId('editor-customer-DEMURRAGE-free').fill('4');
    await expect(cell).not.toHaveAttribute('data-gap', String(before));
    const after=Number(await cell.getAttribute('data-gap'));

    // Recompute in the test with the core, independently of the UI.
    const line=normalizeTerms(demo.terms.find((t) => t.id==='LT-MRD')!);
    const cust=normalizeTerms(demo.terms.find((t) => t.id==='CT-BRT')!);
    const edited={ ...cust, rules: cust.rules.map((r) => (r.scope==='DEMURRAGE' ? { ...r, freeDays: 4 } : r)) };
    const base={ dischargeAt: '2026-12-14T09:30:00+05:30', containerType: '40HC', port: demo.ports[0]!, holidayCalendar: calendarFor(demo, 'INNSA')! };
    const hm=heatmap(line, edited, base);
    expect(after).toBe(hm.gap[14]![12]);
    const s=scenarioEvents({ ...base, pickupOffsetDays: 12, returnOffsetDays: 14 });
    expect(after).toBe(compareTerms({ container: s.container, events: s.events, port: base.port, holidayCalendar: base.holidayCalendar, asOf: s.asOf, lineTerms: line, customerTerms: edited }).gapMinor);
    expect(after).toBeLessThan(before);
  });

  test('simulator: hover shows the gap and top reasons; click opens the scenario ledger', async ({ page }) => {
    await page.goto('/?surface=project&tab=simulator');
    await page.getByTestId('cell-12-14').hover();
    const tip=page.getByTestId('heatmap-tooltip');
    await expect(tip).toContainText('Pickup day 12, return after 14 days');
    await expect(tip).toContainText('Free days');
    await shot(page, 'simulator-hover');
    await page.getByTestId('cell-12-14').click();
    await expect(page.getByTestId('scenario')).toBeVisible();
    await expect(page.getByTestId('scenario-gap')).toHaveText(/^\+₹/);
    await shot(page, 'simulator-scenario');
  });

  test('simulator: keyboard navigation across cells', async ({ page }) => {
    await page.goto('/?surface=project&tab=simulator');
    await page.getByTestId('heatmap').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('heatmap-tooltip')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('scenario')).toBeVisible();
  });

  test('simulator: fix the quote suggests changes that close the gap, and applying one does', async ({ page }) => {
    await page.goto('/?surface=project&tab=simulator');
    await page.getByTestId('fix-run').click();
    const first=page.locator('[data-testid^="fix-apply-"]').first();
    await expect(first).toBeVisible();
    await shot(page, 'simulator-fix');
    await first.click();
    await expect(page.getByTestId('target-gap')).toContainText(/: (₹0|−₹)/);
    await expect(page.getByTestId('save-terms')).toBeEnabled();
  });

  test('bug-013 simulator: saving twice in a row works (each save carries the new revision)', async ({ page }) => {
    await page.goto('/?surface=project&tab=simulator');
    for(const free of ['8', '9']) {
      await page.getByTestId('editor-customer-DEMURRAGE-free').fill(free);
      await page.getByTestId('save-terms').click();
      await page.getByTestId('save-confirm').click();
      await expect(page.getByText(/^Saved as /)).toBeVisible();
      await expect(page.getByTestId('save-terms')).toBeDisabled(); // nothing unsaved after a save
    }
  });

  test('exposure: KPIs drill down; aging bars filter by customer', async ({ page }) => {
    await page.goto('/?surface=project&tab=exposure');
    await expect(page.getByTestId('drill-risk')).toContainText('Early warnings');
    await page.getByTestId('kpi-float').click();
    await expect(page.getByTestId('drill-float')).toContainText('Containers holding float');
    await page.getByTestId('aging-CU-LTS').click();
    await expect(page.getByTestId('drill-float')).toContainText('Lotus Home Textiles');
    await page.getByTestId('kpi-disputed').click();
    await expect(page.getByTestId('drill-disputed')).toContainText('Disputed amounts');
  });

  test('setup: first run loads the demo and creates issues', async ({ page }) => {
    await page.goto('/?surface=project&data=empty');
    await page.getByTestId('load-demo').click();
    await expect(page.getByText(/Created project TDM\. 40 issues created, 0 existing issues linked/)).toBeVisible();
    await expect(page.getByTestId('tour')).toBeVisible();
  });
});
