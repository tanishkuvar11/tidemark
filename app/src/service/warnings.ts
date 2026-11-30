// Daily early warnings (scheduled trigger): one comment per shipment on its Jira issue for warnings not
// posted before, tracked in the issue property `tidemark-warnings` so reruns never repeat a warning.
// If the customer has an open portal request on that shipment, they get a public reminder there too.
import { warningDigests, warningId } from '@tidemark/core';
import type { EarlyWarningRun } from '@tidemark/contracts';
import { listEarlyWarnings, type Ctx } from './services';

export const WARNING_PROPERTY='tidemark-warnings';
const KEEP=300;

interface Posted {
  posted: string[];
  lastRunAt?: string;
}

/** Posted ids for shipments without a Jira issue: one app-storage document, read and written once per run. */
const POSTED_META='warnings:posted';

/** Runs `fn` over items with at most `n` in flight (keeps Jira calls quick without flooding it). */
async function pool<T>(items: readonly T[], n: number, fn: (t: T) => Promise<void>): Promise<void> {
  let i=0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while(i<items.length) await fn(items[i++] as T);
  }));
}

export async function runEarlyWarnings(ctx: Ctx, input: { asOf?: string; horizonDays: number; dryRun?: boolean }): Promise<EarlyWarningRun> {
  const res=await listEarlyWarnings(ctx, { horizonDays: input.horizonDays, ...(input.asOf ? { asOf: input.asOf } : {}) });
  const jira=ctx.jiraApp ?? ctx.jira;
  const issueOf=new Map(res.warnings.map((w) => [w.shipmentId, w.issueKey]));
  const errors: string[]=[];
  // What was posted before: the Jira issue property when there is an issue, else one shared document.
  // Each is read once (was: once per shipment twice over, plus a storage key per shipment: bug-009).
  const stored=(await ctx.repo.getMeta<Record<string, string[]>>(POSTED_META)) ?? {};
  const postedBy=new Map<string, string[]>();
  await pool([...issueOf.keys()], 4, async (sid) => {
    const issueKey=issueOf.get(sid);
    try {
      const fromIssue=jira && issueKey ? ((await jira.getProperty(issueKey, WARNING_PROPERTY)) as Posted | undefined)?.posted : undefined;
      postedBy.set(sid, fromIssue ?? stored[sid] ?? []);
    } catch(e) {
      errors.push(`${issueKey ?? sid}: could not read posted warnings (${e instanceof Error ? e.message : String(e)})`);
      postedBy.set(sid, stored[sid] ?? []);
    }
  });
  const already=new Set([...postedBy.values()].flat());
  const alreadyPosted=res.warnings.filter((w) => already.has(warningId(w))).length;
  const digests=warningDigests(res.warnings, already, input.horizonDays * 24);
  const openRequests=new Map<string, string>();
  if(!input.dryRun) {
    const disputes=(await ctx.repo.disputes.list()).filter((d) => d.requestKey && (d.status==='OPEN' || d.status==='UNDER_REVIEW'));
    const charges=new Map((await ctx.repo.charges.getMany([...new Set(disputes.map((d) => d.chargeId))])).map((c) => [c.id, c]));
    for(const d of disputes) {
      const charge=charges.get(d.chargeId);
      if(charge && !openRequests.has(charge.shipmentId)) openRequests.set(charge.shipmentId, d.requestKey as string);
    }
  }
  const posted: EarlyWarningRun['posted']=[];
  let storedChanged=false;
  await pool(digests, 4, async (d) => {
    const issueKey=issueOf.get(d.shipmentId);
    let customerNotified=false;
    if(!input.dryRun) {
      try {
        const value: Posted={ posted: [...new Set([...(postedBy.get(d.shipmentId) ?? []), ...d.warningIds])].slice(-KEEP), lastRunAt: res.asOf };
        if(jira && issueKey) {
          await jira.addComment(issueKey, d.internalText);
          await jira.setProperty(issueKey, WARNING_PROPERTY, value);
        } else {
          stored[d.shipmentId]=value.posted;
          storedChanged=true;
        }
        const req=openRequests.get(d.shipmentId);
        if(jira && req && d.customerText) {
          await jira.addRequestComment(req, d.customerText, true);
          customerNotified=true;
        }
      } catch(e) {
        errors.push(`${issueKey ?? d.shipmentId}: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
    }
    posted.push({ shipmentId: d.shipmentId, ...(issueKey ? { issueKey } : {}), warningIds: d.warningIds, text: d.internalText, customerNotified });
  });
  if(storedChanged) await ctx.repo.setMeta(POSTED_META, stored);
  posted.sort((a, b) => (a.issueKey ?? a.shipmentId).localeCompare(b.issueKey ?? b.shipmentId, 'en', { numeric: true }));
  return { asOf: res.asOf, horizonDays: input.horizonDays, warnings: res.warnings.length, posted, alreadyPosted, dryRun: input.dryRun ?? false, errors };
}
