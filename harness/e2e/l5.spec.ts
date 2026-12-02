import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { calendarFor, compareTerms, generateDemo } from '@tidemark/core';

const outDir=fileURLToPath(new URL('../../docs/screens/L5/', import.meta.url));
mkdirSync(outDir, { recursive: true });
const shot=(page: Page, name: string) => page.screenshot({ path: `${outDir}${name}.png`, fullPage: true });

const demo=generateDemo();
const hero=demo.shipments.find((s) => s.id===demo.hero.shipmentId)!;
const rupees=(minor: number) => `₹${(minor / 100).toLocaleString('en-IN')}`;
// Line-side totals of the hero shipment, computed with the core: none may ever reach the portal page.
const port=demo.ports.find((p) => p.code==='INNSA')!;
const heroGaps=hero.containerIds.map((id) => compareTerms({ container: demo.containers.find((c) => c.id===id)!, events: demo.events.filter((e) => e.containerId===id), port, holidayCalendar: calendarFor(demo, 'INNSA')!, asOf: demo.asOf, lineTerms: demo.terms.find((t) => t.id==='LT-MRD')!, customerTerms: demo.terms.find((t) => t.id==='CT-BRT')! }));
const lineTotal=heroGaps.reduce((s, g) => s + g.lineTotalMinor, 0);
const customerTotal=heroGaps.reduce((s, g) => s + g.customerTotalMinor, 0);

test.use({ viewport: { width: 1100, height: 900 } });

test.describe('customer portal', () => {
  for(const theme of ['light', 'dark'] as const) {
    test(`statement ${theme}: only the customer's shipments, reminders, no line costs`, async ({ page }) => {
      await page.goto(`/?surface=portal&theme=${theme}`);
      await expect(page.getByTestId('statement')).toBeVisible();
      await expect(page.getByRole('heading', { name: /D&D statement · Brightmart Retail/ })).toBeVisible();
      const rows=page.getByTestId('shipments').locator('tbody tr');
      await expect(rows).toHaveCount(demo.shipments.filter((s) => s.customerId==='CU-BRT').length);
      await expect(page.getByTestId('reminders')).toBeVisible();
      await shot(page, `portal-statement-${theme}`);
    });
  }

  test('viewing a shipment shows only customer-side days and totals', async ({ page }) => {
    await page.goto('/?surface=portal');
    await page.getByTestId(`open-${hero.blNumber}`).click();
    await expect(page.getByTestId('portal-total')).toHaveText(rupees(customerTotal));
    const body=await page.locator('body').innerText();
    expect(body).not.toContain(rupees(lineTotal)); // ₹2,62,500 paid to the line
    // The vessel name (on the customer's own BL) may appear; the line's terms, costs, gap and margin may not.
    expect(body).not.toMatch(/LT-MRD|Meridian Line|\bgap\b|margin|absorb/i);
    await page.locator('[data-testid="portal-strips"] button[aria-label*="tier"]').first().click();
    await expect(page.getByTestId('portal-receipt')).toBeVisible();
    await shot(page, 'portal-ledger');
  });

  test('a customer disputes two charged days: a service request is raised', async ({ page }) => {
    await page.goto('/?surface=portal');
    await page.getByTestId(`open-${hero.blNumber}`).click();
    await page.getByTestId(`pcontainer-${demo.hero.containerId}`).click();
    await page.getByTestId('portal-dispute-start').click();
    const charged=page.locator('[data-testid="portal-strips"] button[aria-label*="tier"]');
    await charged.nth(0).click();
    await charged.nth(1).click();
    await page.getByTestId('portal-reason').fill('The empty depot was closed for stocktaking on these days.');
    await shot(page, 'portal-dispute-select');
    await page.getByTestId('portal-dispute-submit').scrollIntoViewIfNeeded();
    const before=await page.evaluate(() => window.scrollY);
    expect(before).toBeGreaterThan(200);
    await page.getByTestId('portal-dispute-submit').click();
    await expect(page.getByText('Dispute raised as request TDMS-1. We will reply there.')).toBeVisible();
    // The statement refreshes in place: no loading placeholder, so the page does not jump to the top.
    await expect(page.getByTestId('portal-disputes')).toContainText('TDMS-1');
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 150);
    await expect(page.getByTestId('portal-disputes')).toContainText('Open');
  });

  test('on the request page: the dispute, its status and the receipt-based reply', async ({ page }) => {
    await page.goto('/?surface=portal&scenario=rejected&request=TDMS-1');
    await expect(page.getByTestId('portal-ledger')).toBeVisible();
    await expect(page.getByTestId('portal-disputes')).toContainText('Rejected');
    await expect(page.getByTestId('portal-reply')).toContainText('We reviewed your dispute of 2 days');
    await expect(page.getByTestId('portal-reply')).toContainText('its gate log shows other returns');
    await shot(page, 'portal-request-rejected');
  });

  test('a portal user who is not in any customer organization sees nothing private', async ({ page }) => {
    await page.goto('/?surface=portal&as=someone-else');
    await expect(page.getByTestId('portal-unlinked')).toContainText('not linked to a customer');
    await expect(page.getByTestId('shipments')).toHaveCount(0);
    await page.goto('/?surface=portal&portal=off');
    await expect(page.getByTestId('portal')).toBeVisible();
    await expect(page.getByTestId('statement')).toHaveCount(0);
  });
});

test.describe('Teamwork Graph', () => {
  test('the issue panel reads the shipment record back from the graph', async ({ page }) => {
    await page.goto('/?surface=ledger');
    await expect(page.getByTestId('graph-card')).toContainText('Searchable in Rovo');
    await expect(page.getByTestId('graph-card')).toContainText('D&D record and 3 of 3 containers, linked to this issue');
    await page.goto('/?surface=ledger&graph=off');
    await expect(page.getByTestId('ledger')).toBeVisible();
    await expect(page.getByTestId('graph-card')).toHaveCount(0);
  });

  test('setup: connected connector publishes on demand; not connected shows the admin step', async ({ page }) => {
    await page.goto('/?surface=project&tab=setup');
    await expect(page.getByTestId('graph-setup')).toContainText('Connected');
    await page.getByTestId('graph-publish').click();
    await expect(page.getByTestId('graph-last')).toContainText('Published 130 records to Teamwork Graph. (130 of 130 records)');
    await page.screenshot({ path: fileURLToPath(new URL('../../docs/screens/L6/setup-graph.png', import.meta.url)), fullPage: true });
    await page.goto('/?surface=project&tab=setup&graph=off');
    await expect(page.getByTestId('graph-setup')).toContainText('One-time step for an admin');
  });
});

test.describe('ops: exposure currencies', () => {
  test('bug-007 a charge in another currency is listed, not added to the rupee totals', async ({ page }) => {
    await page.goto('/?surface=project&tab=exposure&scenario=usdCharge');
    await expect(page.getByTestId('exposure-notes')).toContainText(/1 charge in USD \(\$[\d,.]+ outstanding\) is not included: totals are in INR/);
  });
});

test.describe('ops: ledger warnings', () => {
  test('bug-006 problems in the customer terms are shown, not only the line side', async ({ page }) => {
    await page.goto('/?surface=ledger&scenario=custNoTariff');
    await expect(page.getByTestId('ledger')).toBeVisible();
    await expect(page.getByTestId('ledger-warnings')).toContainText('no demurrage tariff for 40HC');
    await expect(page.getByTestId('ledger-warnings')).toContainText('Customer terms');
  });
});

test.describe('ops: billing and disputes', () => {
  test('billing snapshot card and history with a verified chain and a day-level diff', async ({ page }) => {
    await page.goto('/?surface=ledger&scenario=billed');
    await expect(page.getByTestId('billing')).toContainText('Billing snapshot v2');
    await expect(page.getByTestId('billing')).toContainText('Matches the ledger');
    await page.getByTestId('billing-history').click();
    await expect(page.getByTestId('snapshots')).toContainText('Chain verified');
    await expect(page.getByTestId('snapshot-v2')).toContainText('Gate-in empty corrected');
    await expect(page.getByTestId('diff-v2').locator('tbody tr').first()).toBeVisible();
    await shot(page, 'ops-billing-history');
  });

  test('correcting an event on the ledger', async ({ page }) => {
    await page.goto('/?surface=ledger');
    await page.getByTestId('event-open').click();
    await expect(page.getByTestId('event-modal')).toBeVisible();
    await page.getByTestId('event-time').fill('18:45');
    await page.getByTestId('event-note').fill('Depot EIR 4471');
    await shot(page, 'ops-correct-event');
    await page.getByTestId('event-save').click();
    await expect(page.getByText(/Gate-in empty \(returned\) corrected for/)).toBeVisible();
  });

  test('deciding a portal dispute posts the reply to the customer request', async ({ page }) => {
    await page.goto('/?surface=ledger&scenario=dispute');
    const row=page.locator('[data-testid^="dispute-DSP-"]').filter({ hasText: 'TDMS-1' });
    await expect(row).toContainText('From the customer portal · TDMS-1');
    await expect(row).toContainText('Under review');
    await row.getByRole('button', { name: 'Reject' }).click();
    await page.getByTestId('decide-note').fill('The depot gate log shows other returns on both days.');
    await shot(page, 'ops-decide-dispute');
    await page.getByTestId('decide-submit').click();
    await expect(page.getByText('Dispute rejected. The customer was told on TDMS-1.')).toBeVisible();
    await expect(row).toContainText('Rejected');
  });

  test('setup: connect the portal and preview the daily warnings', async ({ page }) => {
    await page.goto('/?surface=project&tab=setup&portal=off');
    await expect(page.getByTestId('portal-setup')).toContainText('Not connected');
    await page.getByTestId('portal-connect').click();
    await expect(page.getByTestId('portal-connected')).toContainText('Brightmart Retail');
    await page.getByTestId('warnings-dry').click();
    await expect(page.getByTestId('warnings-result')).toContainText('Preview:');
    await shot(page, 'setup-portal-warnings');
    await page.getByTestId('warnings-post').click();
    await expect(page.getByTestId('warnings-result')).toContainText('got a warning; 0 of');
    await page.getByTestId('warnings-post').click();
    await expect(page.getByTestId('warnings-result')).toContainText('0 shipments got a warning');
  });
});
