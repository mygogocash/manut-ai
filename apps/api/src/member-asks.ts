/// A removed member's asks end (item 373, docs/pilot-api.md "A removed member's asks"). When the owner removes a team
/// member (routine-store.ts `POST /routines/team/remove`), every request the member asked that may still be open ends:
/// approval-core withdraws it in the task that holds it (`withdrawTransition`), so no surface can decide it any more,
/// and every surface shows it ended because the member was removed (the redesign's approvals flow, `#ask-ends`).
///
/// The team lives in the shop's TenantObject and each request in its own task's object, so no one write can do both.
/// The removal writes, in its own transaction, an outbox record for each open request the member may have asked
/// (approval-index.ts `endAsksOnRemovalSync`). Then three things end them:
/// - this sweep (`endRemovedAsks`), run by the removal right after it and by every approvals read while the outbox holds
///   anything, asks each task to withdraw the requests named (task-object.ts `POST /requests/withdraw`) and reports
///   what each task found; the report removes the record and logs the ask once, in one transaction, so a sweep cut off
///   and run again withdraws nothing twice and logs nothing twice;
/// - until its record is gone, a decision on a member's ask reads the outbox first (task-object.ts `removalsFor`), and
///   the task withdraws the request in the decision's own transaction, which approval-core then refuses: a decision
///   that reads after the removal committed never settles the ask, whatever became of the sweep;
/// - and a member off the team asks nothing new (`/approvals/asked` refuses `member_off`), so nothing opens after the
///   snapshot that the outbox would miss.
///
/// A decision that read the outbox before the removal committed may still settle the ask: the request settles once,
/// and the sweep then finds it decided and leaves it.

import {
  endingPage,
  ENDING_PAGE,
  reportEnded,
  WITHDRAW_OUTCOMES,
  type EndedReport,
  type Removal,
  type WithdrawOutcome,
} from "./approval-index";
import { MAX_NAMED_REQUESTS } from "./task-limits";
import type { TenantDataEnv } from "./tenant-data";

type SweepEnv = Pick<TenantDataEnv, "TENANT" | "TASK">;

/// The requests one task is asked to withdraw for one removal.
type WithdrawCall = { taskId: string; removal: Removal; requestIds: string[] };

/// What the task found for each request it was asked about, or undefined when it could not be read. A task that does
/// not exist for the shop holds none of them. Only the requests asked about, with outcomes the route gives, are taken.
async function withdrawIn(env: SweepEnv, tenant: string, call: WithdrawCall):
  Promise<Map<string, WithdrawOutcome> | undefined> {
  try {
    const response = await env.TASK.get(env.TASK.idFromName(call.taskId)).fetch(new Request(
      "https://task/requests/withdraw", {
        method: "POST",
        headers: { "content-type": "application/json", "x-tenant": tenant, "x-control": "1" },
        body: JSON.stringify({ member: call.removal.member, routineIds: call.removal.routineIds,
          removedAt: call.removal.at, requestIds: call.requestIds }),
      }));
    if (response.status === 404) {
      await response.body?.cancel();
      return new Map(call.requestIds.map((id) => [id, "missing"]));
    }
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    const { outcomes } = (await response.json()) as { outcomes?: Record<string, unknown> };
    const found = new Map<string, WithdrawOutcome>();
    for (const requestId of call.requestIds) {
      const outcome = outcomes?.[requestId];
      if ((WITHDRAW_OUTCOMES as readonly unknown[]).includes(outcome)) found.set(requestId, outcome as WithdrawOutcome);
    }
    return found;
  } catch {
    return undefined;
  }
}

/// One step of the sweep for `tenant`: the first `ENDING_PAGE` requests of the outbox, each withdrawn by its task for
/// every removal that names it, and what each task found reported back. Answers how many were withdrawn now and whether
/// the outbox holds more, or undefined when the outbox could not be read or the report not sent; either way the outbox
/// still names what was not reported, and the next step asks again. A task that cannot be read is left for the next
/// step too: its requests stay named, and the decision guard holds them meanwhile.
export async function endRemovedAsks(env: SweepEnv, tenant: string):
  Promise<{ withdrawn: number; more: boolean } | undefined> {
  const page = await endingPage(env, tenant);
  if (!page) return undefined;
  // One call per task and removal, since a task checks each request against the removal it is given. The page holds at
  // most `ENDING_PAGE` requests, fewer than one call may name, so a call is never split.
  const calls = new Map<string, WithdrawCall>();
  for (const item of page.ending.slice(0, Math.min(ENDING_PAGE, MAX_NAMED_REQUESTS))) {
    for (const removal of item.removals) {
      const key = JSON.stringify([item.taskId, removal.member, removal.at]);
      const call = calls.get(key) ?? { taskId: item.taskId, removal, requestIds: [] };
      call.requestIds.push(item.requestId);
      calls.set(key, call);
    }
  }
  const answers = await Promise.all([...calls.values()].map(async (call) => ({ call,
    found: await withdrawIn(env, tenant, call) })));
  const reports: EndedReport[] = [];
  let withdrawn = 0;
  for (const { call, found } of answers) {
    if (!found) continue;
    for (const [requestId, outcome] of found) {
      reports.push({ requestId, member: call.removal.member, outcome });
      if (outcome === "withdrawn") withdrawn += 1;
    }
  }
  if (reports.length > 0 && !(await reportEnded(env, tenant, reports))) return undefined;
  return { withdrawn, more: page.more };
}
