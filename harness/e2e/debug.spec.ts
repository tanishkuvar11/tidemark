// Debug pass, Phase 4: a full sweep of every surface (themes, widths, states) with accessibility
// (axe-core) and console checks, UI-vs-core consistency, and hostile interaction tests.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { calendarFor, compareTerms, exposure, formatMoney, generateDemo, heatmap, localDate, normalizeTerms, resolveTerms, type Terms } from '@tidemark/core';

const outDir=fileURLToPath(new URL('../../docs/screens/debug/', import.meta.url));
mkdirSync(outDir, { recursive: true });
const demo=generateDemo();
// The simulator's synthetic discharge time (same constant as the L4 simulator test).
const SIM_DISCHARGE='2026-12-14T09:30:00+05:30';

const VIEWS: [string, string][]=[
  ['ledger', '/?surface=ledger'],
  ['simulator', '/?surface=project&tab=simulator'],
  ['exposure', '/?surface=project&tab=exposure'],
  ['setup', '/?surface=project&tab=setup'],
  ['portal-statement', '/?surface=portal'],
  ['portal-request', '/?surface=portal&scenario=rejected&request=TDMS-1'],
  ['ledger-billed', '/?surface=ledger&scenario=billed'],
  ['project-ledger', '/?surface=project&tab=ledger'],
];
const READY: Record<string, string>={ ledger: 'ledger', simulator: 'heatmap', exposure: 'exposure', setup: 'setup', 'portal-statement': 'statement', 'portal-request': 'portal-ledger', 'ledger-billed': 'billing', 'project-ledger': 'ledger' };

/** Records console errors and React warnings for the whole page life. */
function watchConsole(page: Page): string[] {
  const problems: string[]=[];
  page.on('console', (m: ConsoleMessage) => {
    const t=m.text();
    if(m.type()==='error' || (m.type()==='warning' && /React|key|act\(|Warning:/.test(t))) problems.push(`${m.type()}: ${t.slice(0, 200)}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  return problems;
}

async function axe(page: Page): Promise<string[]> {
  const r=await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact==='serious' || v.impact==='critical').map((v) => `${v.id} (${v.impact}): ${v.nodes.length} node(s), e.g. ${v.nodes[0]?.target.join(' ')}`);
}

test.describe('sweep: every surface, both themes, two widths', () => {
  for(const theme of ['light', 'dark'] as const) {
    for(const width of [1024, 1440]) {
      for(const [name, url] of VIEWS) {
        test(`${name} ${theme} ${width}px: renders, no console problems, no serious a11y issues`, async ({ page }) => {
          const problems=watchConsole(page);
          await page.setViewportSize({ width, height: 900 });
          await page.goto(`${url}&theme=${theme}`);
          await expect(page.getByTestId(READY[name]!)).toBeVisible();
          await page.waitForLoadState('networkidle');
          // Nothing spills sideways at this width (the page itself never scrolls horizontally).
          expect(await page.evaluate(() => document.documentElement.scrollWidth<=document.documentElement.clientWidth + 1), 'horizontal overflow').toBe(true);
          await page.screenshot({ path: `${outDir}${name}-${theme}-${width}.png`, fullPage: true });
          expect(await axe(page), 'axe serious/critical').toEqual([]);
          expect(problems, 'console').toEqual([]);
        });
      }
    }
  }

  for(const [state, suffix] of [['empty', '&data=empty'], ['loading', '&state=loading'], ['error', '&state=error']] as const) {
    test(`states: ${state} on every surface`, async ({ page }) => {
      const problems=watchConsole(page);
      for(const [name, url] of [['ledger', '/?surface=ledger&issue=KAN-1'], ['simulator', '/?surface=project&tab=simulator'], ['exposure', '/?surface=project&tab=exposure'], ['setup', '/?surface=project&tab=setup'], ['portal', '/?surface=portal']] as const) {
        await page.goto(`${url}${suffix}`);
        await page.waitForTimeout(400);
        const body=await page.locator('body').innerText();
        if(state==='error') expect(body, `${name} error`).toMatch(/Simulated network failure/);
        if(state==='loading' && name!=='portal') expect(await page.locator('[aria-busy="true"]').count(), `${name} loading`).toBeGreaterThan(0);
        expect(body, `${name} ${state}`).not.toMatch(/undefined|NaN|\[object Object\]/);
        await page.screenshot({ path: `${outDir}state-${state}-${name}.png`, fullPage: true });
      }
      // The error state legitimately logs the simulated failure; nothing else may.
      expect(problems.filter((p) => !/Simulated network failure/.test(p)), 'console').toEqual([]);
    });
  }
});

// ---------- UI equals core ----------

function termsFor(lineId: string, customerId: string, portCode: string, onDate: string): { line: Terms; cust: Terms } {
  const line=resolveTerms(demo.terms, { party: 'LINE', counterpartyId: lineId, portCode, onDate }).terms!;
  const cust=resolveTerms(demo.terms, { party: 'CUSTOMER', counterpartyId: customerId, portCode, onDate }).terms!;
  return { line, cust };
}

function shipmentTotals(i: number) {
  const s=demo.shipments[i]!;
  const port=demo.ports.find((p) => p.code===s.portCode)!;
  const cal=calendarFor(demo, s.portCode);
  const t={ line: 0, customer: 0, gap: 0 };
  for(const cid of s.containerIds) {
    const c=demo.containers.find((x) => x.id===cid)!;
    const events=demo.events.filter((e) => e.containerId===cid);
    const dis=events.find((e) => e.kind==='DISCHARGED');
    const { line, cust }=termsFor(s.lineId, s.customerId, s.portCode, localDate(dis?.at ?? demo.asOf, port.timeZone));
    const g=compareTerms({ container: c, events, port, asOf: demo.asOf, lineTerms: line, customerTerms: cust, ...(cal ? { holidayCalendar: cal } : {}) });
    t.line+=g.lineTotalMinor;
    t.customer+=g.customerTotalMinor;
    t.gap+=g.gapMinor;
  }
  return { s, t };
}

test.describe('UI equals core', () => {
  test('ledger totals for 20 random shipments equal the engine', async ({ page }) => {
    const picks=[...Array(demo.shipments.length).keys()].sort((a, b) => ((a * 7919) % 41) - ((b * 7919) % 41)).slice(0, 20);
    for(const i of picks) {
      const { s, t }=shipmentTotals(i);
      await page.goto(`/?surface=ledger&issue=TDM-${i + 1}`);
      await expect(page.getByRole('heading', { level: 1 })).toContainText(s.blNumber);
      await expect(page.getByTestId('total-line'), s.blNumber).toHaveText(formatMoney(t.line, 'INR'));
      await expect(page.getByTestId('total-customer'), s.blNumber).toHaveText(formatMoney(t.customer, 'INR'));
      await expect(page.getByTestId('total-gap'), s.blNumber).toHaveText(formatMoney(t.gap, 'INR'));
    }
  });

  test('a receipt shows the engine amounts for that day', async ({ page }) => {
    await page.goto('/?surface=ledger');
    const first=page.locator('[data-testid^="day-line:"]').nth(6);
    const id=(await first.getAttribute('data-testid'))!;
    const date=id.slice(-10);
    await first.click();
    const { s }=shipmentTotals(0);
    const c=demo.containers.find((x) => x.id===s.containerIds[0])!;
    const port=demo.ports.find((p) => p.code===s.portCode)!;
    const events=demo.events.filter((e) => e.containerId===c.id);
    const { line, cust }=termsFor(s.lineId, s.customerId, s.portCode, localDate(events.find((e) => e.kind==='DISCHARGED')!.at, port.timeZone));
    const g=compareTerms({ container: c, events, port, asOf: demo.asOf, lineTerms: line, customerTerms: cust, holidayCalendar: calendarFor(demo, s.portCode)! });
    const day=g.days.find((d) => d.date===date)!;
    await expect(page.getByTestId('receipt-gap')).toHaveText((day.gapMinor>0 ? '+' : day.gapMinor<0 ? '−' : '') + formatMoney(Math.abs(day.gapMinor), 'INR'));
  });

  test('exposure KPIs equal core exposure()', async ({ page }) => {
    const e=exposure({ charges: demo.charges, payments: demo.payments, disputes: demo.disputes, customers: demo.customers, asOf: demo.asOf, costOfCapitalAnnualBp: 1200 });
    await page.goto('/?surface=project&tab=exposure');
    await expect(page.getByTestId('kpi-float')).toContainText(formatMoney(e.totals.outstandingMinor, 'INR'));
    await expect(page.getByTestId('kpi-disputed')).toContainText(formatMoney(e.totals.disputedMinor, 'INR'));
  });

  test('heatmap cells equal core heatmap() on 8 random cells', async ({ page }) => {
    await page.goto('/?surface=project&tab=simulator');
    await expect(page.getByTestId('heatmap')).toBeVisible();
    const s=demo.shipments.find((x) => x.id===demo.hero.shipmentId)!;
    const port=demo.ports.find((p) => p.code===s.portCode)!;
    const { line, cust }=termsFor(s.lineId, s.customerId, s.portCode, localDate(demo.asOf, port.timeZone));
    const discharge=SIM_DISCHARGE;
    const hm=heatmap(line, cust, { dischargeAt: discharge, containerType: '40HC', port, holidayCalendar: calendarFor(demo, s.portCode)! });
    for(const [x, y] of [[0, 0], [3, 7], [12, 14], [30, 30], [5, 22], [18, 2], [9, 9], [27, 11]] as const) {
      await expect(page.getByTestId(`cell-${x}-${y}`), `cell ${x},${y}`).toHaveAttribute('data-gap', String(hm.gap[y]![x]));
    }
  });
});

// ---------- hostile interaction ----------

test.describe('interaction', () => {
  test('keyboard only: day strips open receipts; Escape closes', async ({ page }) => {
    await page.goto('/?surface=ledger');
    await expect(page.getByTestId('strips')).toBeVisible();
    await page.locator('[data-testid^="day-line:"]').first().focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('receipt')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('receipt')).toHaveCount(0);
  });

  test('invalid edits never crash or produce NaN', async ({ page }) => {
    const problems=watchConsole(page);
    await page.goto('/?surface=project&tab=simulator');
    const free=page.getByTestId('editor-customer-DEMURRAGE-free');
    // Letters cannot be typed into a number field at all; these are what a user can enter.
    for(const v of ['-5', '99999', '', '1e9', '3.7', '0']) {
      await free.fill(v);
      await expect(page.getByTestId('heatmap')).toBeVisible();
      const gaps=await page.locator('[data-testid^="cell-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-gap')));
      expect(gaps.every((g) => g!==null && /^-?\d+$/.test(g)), `free days "${v}"`).toBe(true);
    }
    expect(await page.locator('body').innerText()).not.toMatch(/NaN|undefined/);
    expect(problems).toEqual([]);
  });

  test('20 edits in under 2 seconds leave the final state correct', async ({ page }) => {
    await page.goto('/?surface=project&tab=simulator');
    const free=page.getByTestId('editor-customer-DEMURRAGE-free');
    const t0=Date.now();
    for(let i=0; i<20; i++) await free.fill(String(i % 9));
    expect(Date.now() - t0).toBeLessThan(2000);
    await free.fill('5');
    const s=demo.shipments.find((x) => x.id===demo.hero.shipmentId)!;
    const port=demo.ports.find((p) => p.code===s.portCode)!;
    const { line, cust }=termsFor(s.lineId, s.customerId, s.portCode, localDate(demo.asOf, port.timeZone));
    // The editor works on normalised terms (as the L4 simulator test does).
    const n=normalizeTerms(cust);
    const edited={ ...n, rules: n.rules.map((r) => (r.scope==='DEMURRAGE' ? { ...r, freeDays: 5 } : r)) };
    const discharge=SIM_DISCHARGE;
    const hm=heatmap(normalizeTerms(line), edited, { dischargeAt: discharge, containerType: '40HC', port, holidayCalendar: calendarFor(demo, s.portCode)! });
    await expect(page.getByTestId('cell-12-14')).toHaveAttribute('data-gap', String(hm.gap[14]![12]));
  });
});
