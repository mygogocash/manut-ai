/// A removed member's asks end (item 373, docs/pilot-api.md "A removed member's asks"). When the owner removes a team
/// member (routine-store.ts `POST /routines/team/remove`), every request the member asked that may still be open ends:
/// approval-core withdraws it in the task that holds it (`withdrawTransition`), so no surface can decide it any more.
/// The approvals list and the decision answers carry why (`withdrawal`), and the surfaces that read it say the ask ended
/// because the member was removed (the redesign's approvals flow, `#ask-ends`): the desktop and the owner's link page so
/// far; docs/decisions/373-removed-member-asks.md lists the ones left.
///
/// The team lives in the shop's TenantObject and each request in its own task's object, so no one write can do both.
/// The removal writes, in its own transaction, an outbox record for each open request the member may have asked
/// (approval-index.ts `endAsksOnRemovalSync`). Then three things end them:
/// - this sweep (`endRemovedAsks`), run by the removal right after it and by every approvals read while the outbox holds
///   anything, asks each task to withdraw the requests named (task-object.ts `POST /requests/withdraw`) and reports
///   what each task found; the report removes the record and logs the ask once, in one transaction, so a sweep cut off
///   and run again withdraws nothing twice and logs nothing twice;
/// - until its record is gone, a decision on a member's ask reads the outbox before it decides (task-object.ts
///   `removalsFor`; an allowance's settle reads it just before the allowance, which it reads last), and the task
///   withdraws the request in the decision's own transaction, which approval-core then refuses: a decision that reads
///   after the removal committed never settles the ask, whatever became of the sweep;
/// - and a member off the team asks nothing new (`/approvals/asked` refuses `member_off`), so nothing opens after the
///   snapshot that the outbox would miss; nor does a night reply whose routine was deleted before it opened
///   (`routine_gone`), whose member can no longer be known.
///
/// The owner's LINE card reads the outbox too (owner-line.ts `pushCard`), so no card goes out for an ask a removal had
/// named by the time of that read, even when the sweep has not reached its task yet. A decision that read the outbox before the removal committed may
/// still settle the ask: the request settles once, and the sweep then finds it decided and leaves it. An allowance's
/// settle also reads the allowance after the outbox, and a removed member's routine has none that holds, so it settles
/// after the removal only when that read came before the removal too, or after the member was added again.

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
import type { ActionProposalJSON } from "./task-types";
import type { TenantDataEnv } from "./tenant-data";

type SweepEnv = Pick<TenantDataEnv, "TENANT" | "TASK">;

/// Who asked a request, as its action records it: the asker the shop's lookup bound as it opened, and the routine's
/// claim on a night reply.
type AskedFields = Pick<ActionProposalJSON, "askedBy" | "claim">;

/// Whether a team member may have asked a request, so that a removal could end it: the asker the shop's lookup bound as
/// it opened (`askedBy`, null when no member asked) or, on an action from before askers were bound, any request an
/// attempt asked (`attemptId`, the attempt its record names; approval-core never stores a null one) or a routine claimed.
/// Only such a request is looked up in the outbox, by a decision (task-object.ts `removalsFor`) and by the owner's card
/// (owner-line.ts `pushCard`).
export function mayBeMembers(action: AskedFields, attemptId: string | null | undefined): boolean {
  if (action.askedBy !== undefined) return action.askedBy !== null;
  return attemptId != null || action.claim !== undefined;
}

/// Whether `removal` ends a request by who asked it: the asker the shop's lookup bound as it opened (`askedBy`), so a
/// night reply stays its member's ask after the routine that claimed it is deleted; or, on an action from before askers
/// were bound, the member whose attempt asked it (`executorOf` reads that attempt's executor, and is left out for a
/// request no attempt asked) or one of whose routines claimed it at the removal. The task that withdraws the request
/// (task-object.ts `withdrawForRemovalSync`) and the owner's card (owner-line.ts `pushCard`) both decide by it.
export function endsAsk(removal: Removal, action: AskedFields, executorOf?: () => string | undefined): boolean {
  if (action.askedBy !== undefined) return action.askedBy === removal.member;
  if (executorOf !== undefined) return executorOf() === removal.member;
  return action.claim !== undefined && removal.routineIds.includes(action.claim.routineId);
}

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

/// One step of the sweep for `tenant`: the next `ENDING_PAGE` requests of the outbox in its round (approval-index.ts
/// `endingRound`), each withdrawn by its task for every removal that names it, and what each task found reported back
/// with the step's move past the page. Answers how many were withdrawn now and whether the outbox holds more, or
/// undefined when the outbox could not be read or the report not sent; either way the outbox still names what was not
/// reported, and a later step asks again. A task that cannot be read is left for the next round: its requests stay
/// named, the decision guard holds them meanwhile, and the step still moves past them, so they never hold up the
/// requests after them.
export async function endRemovedAsks(env: SweepEnv, tenant: string):
  Promise<{ withdrawn: number; more: boolean } | undefined> {
  const page = await endingPage(env, tenant);
  if (!page) return undefined;
  // One call per task and removal, since a task checks each request against the removal it is given. The page holds at
  // most `ENDING_PAGE` requests, fewer than one call may name, so a call is never split.
  const items = page.ending.slice(0, Math.min(ENDING_PAGE, MAX_NAMED_REQUESTS));
  const last = items.at(-1);
  if (last === undefined) return { withdrawn: 0, more: false };
  const calls = new Map<string, WithdrawCall>();
  for (const item of items) {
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
      reports.push({ requestId, member: call.removal.member, at: call.removal.at, outcome });
      if (outcome === "withdrawn") withdrawn += 1;
    }
  }
  // Sent even with nothing found, so the place moves past a page whose tasks could not be read.
  if (!(await reportEnded(env, tenant, reports, { from: page.from ?? null, to: last.requestId }))) return undefined;
  return { withdrawn, more: page.more };
}
