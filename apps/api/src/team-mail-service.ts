/// Live service integration for member-to-member asks (`packages/team-mail`, item 385b).
///
/// Storage lives inside each workspace's `TenantObject` under `/team-mail/*` (guarded by `x-team-mail: 1`),
/// reading authoritative team state (`routineStateKey(tenant)`) from the same Durable Object so pause
/// holds and roster removals are checked in one place with zero duplicated state.
///
/// Guarantees:
/// - A paused member (or paused team or removed member) is never asked and never starts a delivery.
/// - The member asked answers strictly under its own powers (`@manut/member-grants` `decide`): one
///   member never escalates privileges through another, and no approval is ever bypassed.
/// - A member can never answer an approval (`member_cannot_approve`).
/// - Cycles (`A -> B -> A`, `A -> B -> C -> A`) and deep chains stop fail-closed (`cycle_detected`,
///   `depth_limit`, `person_needed`).

import { maskSecrets } from "@manut/mask-secrets";
import { decide, DEFAULT_ROSTER, ownerOf } from "@manut/member-grants";
import { SHOP_JOBS } from "@manut/shop-jobs";
import { buildLiveStepEnd, buildLiveStepStart } from "../../../packages/agent-events/src/liveSteps";
import {
  COLLABORATOR_INPUT_INSTRUCTION,
  formatCollaboratorInput,
  refuseMemberApproval,
  TEAM_MAIL_TOOLS,
  TeamMailService,
  wipeTeamMailStorage,
  type MemberAskResult,
  type TeamMailPolicy,
  type TeamMemberStatus,
} from "../../../packages/team-mail/src/service";
import type { MailStorage } from "../../../packages/team-mail/src/storage";
import type { Exchange, FinishResult, Queue, TurnEnd } from "../../../packages/team-mail/src/types";
import { appendAudit, type AuditActor } from "./audit-log";
import { readJsonBody } from "./body";
import { isValidTenant } from "./companies";
import {
  decideRequest,
  workGate,
  type DecisionInput,
  type JobFlowEnv,
  type JobOptions,
  type Refused,
  type WorkerPort,
} from "./job-flow";
import { pauseHold, routineStateKey, type RoutineState } from "./routine-store";
import { TEAM_ROSTER } from "./team-roster";
import { tenantCall } from "./tenant-data";
import { runWorker, type WorkerJob, type WorkerMember, type WorkerRun } from "./workers";

export { COLLABORATOR_INPUT_INSTRUCTION, TEAM_MAIL_TOOLS, formatCollaboratorInput, refuseMemberApproval };

const MAX_BODY_BYTES = 64 * 1024;
const enc = encodeURIComponent;
const tombKey = (tenant: string) => `tomb:${tenant}`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isWorkerMember(value: unknown): value is WorkerMember {
  return typeof value === "string" && (TEAM_ROSTER as readonly string[]).includes(value);
}

/// One-line Durable Object storage adapter proven by `apps/api/test/team-mail-storage.test.ts`.
export const onDurableObject = (storage: DurableObjectStorage): MailStorage => ({
  transaction: (step) => storage.transactionSync(() => step(storage.kv)),
});

/// Builds authoritative `TeamMailPolicy` from `RoutineState` stored inside the same `TenantObject`.
function policyFromStorage(storage: DurableObjectStorage, tenant: string): TeamMailPolicy {
  const state = storage.kv.get<RoutineState>(routineStateKey(tenant));
  const team = state?.team ?? { paused: false, since: null, members: null };
  const members = new Map<string, TeamMemberStatus>();
  for (const memberId of TEAM_ROSTER) {
    const hold = pauseHold(team, memberId);
    members.set(memberId, {
      id: memberId,
      onTeam: hold !== "member_off",
      paused: hold === "member_paused" || hold === "team_paused",
    });
  }
  return {
    teamPaused: team.paused === true,
    members,
    mask: maskSecrets,
  };
}

/// Wipes all team-mail records and ask-chain lineage for `tenant` during tenant deletion.
/// Runs inside `TenantObject`'s existing synchronous transaction, so it writes directly to `storage.kv`.
export function wipeTeamMailTenant(storage: DurableObjectStorage, tenant: string): void {
  wipeTeamMailStorage(storage.kv, tenant);
}

/// Internal `TenantObject` routes under `/team-mail/*` (requires `x-team-mail: 1`).
export async function teamMailTenantRoute(
  storage: DurableObjectStorage,
  request: Request,
  url: URL,
): Promise<Response> {
  if (request.headers.get("x-team-mail") !== "1") {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  const mailStorage = onDurableObject(storage);

  if (request.method === "GET" && url.pathname === "/team-mail/exchanges") {
    const tenant = url.searchParams.get("tenant") ?? "";
    const member = url.searchParams.get("member") ?? "";
    if (!isValidTenant(tenant) || !isWorkerMember(member)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const service = new TeamMailService(mailStorage, tenant);
    return Response.json({ exchanges: service.exchanges(member), queue: service.queue(member) });
  }

  if (request.method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 });
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
  const body = parsed.value;
  if (!isRecord(body) || !isValidTenant(body.tenant)) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  const tenant = body.tenant;
  // Post-wipe guard (L1): deleted tenants refuse late writes atomically.
  if (storage.kv.get(tombKey(tenant)) !== undefined) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  const service = new TeamMailService(mailStorage, tenant);

  if (url.pathname === "/team-mail/ask") {
    const { key, fromMemberId, fromTurnId, to, text, chain, approvalRequestId, purpose } = body;
    if (
      typeof key !== "string" ||
      !isWorkerMember(fromMemberId) ||
      typeof fromTurnId !== "string" ||
      !Array.isArray(to) ||
      !to.every((item): item is string => typeof item === "string") ||
      typeof text !== "string"
    ) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    // Fail closed on malformed approval fields instead of silently stripping them (H3 / M4).
    if (approvalRequestId !== undefined && typeof approvalRequestId !== "string") {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    if (purpose !== undefined && purpose !== "question" && purpose !== "approval_decision") {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const safeChain = Array.isArray(chain) ? chain.filter((c): c is string => typeof c === "string") : undefined;
    const result = service.askMember(
      {
        key,
        fromMemberId,
        fromTurnId,
        to,
        text,
        ...(safeChain ? { chain: safeChain } : {}),
        ...(approvalRequestId !== undefined ? { approvalRequestId } : {}),
        ...(purpose !== undefined ? { purpose } : {}),
      },
      policyFromStorage(storage, tenant),
    );
    return Response.json(result, {
      status: result.ok ? 200 : result.reason === "member_cannot_approve" ? 403 : 409,
    });
  }

  if (url.pathname === "/team-mail/start") {
    const { memberId, turnId, expectedDeliveryId } = body;
    if (
      !isWorkerMember(memberId) ||
      typeof turnId !== "string" ||
      (expectedDeliveryId !== undefined && (typeof expectedDeliveryId !== "string" || expectedDeliveryId.length === 0))
    ) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const claimed = service.claimNextForMember(
      memberId,
      turnId,
      policyFromStorage(storage, tenant),
      expectedDeliveryId,
    );
    return Response.json(claimed, { status: claimed.ok ? 200 : 409 });
  }

  if (url.pathname === "/team-mail/running") {
    const { memberId, turnId } = body;
    if (!isWorkerMember(memberId) || typeof turnId !== "string") {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    return Response.json({ running: service.markRunning(memberId, turnId) });
  }

  if (url.pathname === "/team-mail/finish") {
    const { memberId, turnId, end } = body;
    if (!isWorkerMember(memberId) || typeof turnId !== "string" || !isRecord(end)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    let turnEnd: TurnEnd;
    if (end.status === "completed" && typeof end.text === "string") {
      turnEnd = { status: "completed", text: end.text };
    } else if ((end.status === "failed" || end.status === "interrupted") && typeof end.reason === "string") {
      turnEnd = { status: end.status, reason: end.reason };
    } else {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    return Response.json(service.finishTurn(memberId, turnId, turnEnd));
  }

  if (url.pathname === "/team-mail/cancel") {
    const { memberId, deliveryId } = body;
    if (!isWorkerMember(memberId) || typeof deliveryId !== "string") {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    return Response.json(service.cancel(memberId, deliveryId));
  }

  return Response.json({ error: "not_found" }, { status: 404 });
}

export interface ColleagueAskInput {
  readonly tenant: string;
  readonly key: string;
  readonly fromMember: WorkerMember;
  readonly fromTurnId: string;
  readonly toMember: WorkerMember;
  readonly question: string;
  readonly job: WorkerJob;
  readonly startedBy: AuditActor;
  /// Optional active port of the asking member so `ask_member` live steps appear on its task.
  readonly fromPort?: WorkerPort;
  /// Optional upstream member chain for cycle detection across nested asks.
  readonly chain?: readonly string[];
  /// Passing an approvalRequestId is always refused fail-closed (`member_cannot_approve`).
  readonly approvalRequestId?: string;
}

export type ColleagueAskResult =
  | {
      readonly ok: true;
      readonly outcome: "answered";
      readonly mailMessageId: string;
      readonly talkId: string;
      readonly deliveryId: string;
      readonly toTurnId: string;
      readonly taskId: string;
      readonly answer: string;
      readonly chain: readonly string[];
    }
  | {
      readonly ok: true;
      readonly outcome: "asked";
      readonly mailMessageId: string;
      readonly talkId: string;
      readonly deliveryId: string;
      readonly toTurnId: string;
      readonly taskId: string;
      readonly requestId: string;
      readonly kind: string;
      readonly chain: readonly string[];
    }
  | {
      readonly ok: false;
      readonly status: number;
      readonly error: string;
      readonly feature?: string;
    };

async function mailCall<T>(env: JobFlowEnv, tenant: string, path: string, body?: unknown): Promise<{ ok: true; status: number; data: T } | null> {
  try {
    const response = await tenantCall(env, tenant, path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "x-team-mail": "1",
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const data = (await response.json()) as T;
    return { ok: true, status: response.status, data };
  } catch {
    return null;
  }
}

/// Checks whether `toMember` owns the requested job's capability on the roster. A member asked by a
/// colleague answers strictly under its own powers and never silently escalates or re-routes back.
function memberOwnsJob(member: WorkerMember, job: WorkerJob): boolean {
  const capability = SHOP_JOBS[job.kind].capability;
  const owner = ownerOf(DEFAULT_ROSTER, capability);
  if (owner?.id !== member) return false;
  const verdict = decide(member, capability, null, Date.now());
  return verdict.answer !== "not_my_job" && verdict.answer !== "refused";
}

/// Executes one live member-to-member ask on the service:
/// 1. Enforces cloud work switches + owner consent (`workGate`).
/// 2. Enforces team/member pauses, approval boundary, and cycle/depth guards inside `TenantObject`'s `TeamMail`.
/// 3. Enforces the asked member's own powers (`memberOwnsJob` + `runWorker`).
/// 4. Records an `ask_member` live step on the asking member's task when `fromPort` is supplied.
/// 5. Relays the colleague's answer back once through `TeamMail.finishTurn`.
export async function askColleague(
  env: JobFlowEnv,
  input: ColleagueAskInput,
  options: JobOptions,
): Promise<ColleagueAskResult> {
  if (input.approvalRequestId !== undefined) {
    return { ok: false, status: 403, error: "member_cannot_approve" };
  }

  const refused = await workGate(env, input.tenant, options.flags, false);
  if (refused) return refused;

  // Send through TenantObject's TeamMailService first (authoritative pause, roster, cycle, and approval guards).
  const asked = await mailCall<MemberAskResult>(env, input.tenant, "/team-mail/ask", {
    tenant: input.tenant,
    key: input.key,
    fromMemberId: input.fromMember,
    fromTurnId: input.fromTurnId,
    to: [input.toMember],
    text: maskSecrets(input.question),
    ...(input.chain ? { chain: input.chain } : {}),
  });
  if (!asked) return { ok: false, status: 503, error: "mail_unavailable" };
  if (!asked.data.ok) {
    const status = asked.data.reason === "member_cannot_approve" ? 403 : 409;
    return { ok: false, status, error: asked.data.reason };
  }

  const deliveryId = asked.data.receipt.deliveries[0]?.id ?? "";
  const mailMessageId = asked.data.receipt.messageId;
  const stepId = `step:ask_member:${input.toMember}:${mailMessageId.slice(0, 16)}`;

  if (input.fromPort) {
    await input.fromPort.report([
      buildLiveStepStart({
        stepId,
        kind: "ask_member",
        title: `Asking ${input.toMember}`,
        member: input.fromMember,
        page: "member_ask",
        refId: mailMessageId,
        askedMember: input.toMember,
        mailMessageId,
        mask: { mask: maskSecrets },
      }),
    ]);
  }

  const finishDelivery = async (turnId: string, end: TurnEnd) => {
    await mailCall<FinishResult>(env, input.tenant, "/team-mail/finish", {
      tenant: input.tenant,
      memberId: input.toMember,
      turnId,
      end,
    });
  };

  const cancelQueuedDelivery = async () => {
    if (!deliveryId) return;
    await mailCall(env, input.tenant, "/team-mail/cancel", {
      tenant: input.tenant,
      memberId: input.toMember,
      deliveryId,
    });
  };

  const closeAskingStep = async (status: "done" | "failed" | "waiting", reason?: string) => {
    if (!input.fromPort) return;
    await input.fromPort.report([
      buildLiveStepEnd({
        stepId,
        kind: "ask_member",
        status,
        title: status === "done" ? `Heard back from ${input.toMember}` : `Asked ${input.toMember}`,
        member: input.fromMember,
        page: "member_ask",
        refId: mailMessageId,
        askedMember: input.toMember,
        mailMessageId,
        ...(reason ? { reason } : {}),
        mask: { mask: maskSecrets },
      }),
    ]);
  };

  // Claim the exact deliveryId enqueued above (re-checks pauses in the same DO; never pops an unrelated head).
  const toTurnId = `mail-turn-${crypto.randomUUID()}`;
  const claimed = await mailCall<
    { ok: true; delivery: { id: string; text: string; talkId: string } | null; chain: string[] } | { ok: false; reason: string }
  >(env, input.tenant, "/team-mail/start", {
    tenant: input.tenant,
    memberId: input.toMember,
    turnId: toTurnId,
    ...(deliveryId ? { expectedDeliveryId: deliveryId } : {}),
  });
  if (!claimed) {
    await cancelQueuedDelivery();
    await closeAskingStep("failed", "mail_unavailable");
    return { ok: false, status: 503, error: "mail_unavailable" };
  }
  if (!claimed.data.ok) {
    await cancelQueuedDelivery();
    await closeAskingStep("failed", claimed.data.reason);
    return { ok: false, status: 409, error: claimed.data.reason };
  }
  if (!claimed.data.delivery) {
    await cancelQueuedDelivery();
    await closeAskingStep("failed", "delivery_unavailable");
    return { ok: false, status: 409, error: "delivery_unavailable" };
  }

  // Verify delivery transitioned to `running` BEFORE spending any model budget (M4).
  const markedRunning = await mailCall<{ running: boolean }>(env, input.tenant, "/team-mail/running", {
    tenant: input.tenant,
    memberId: input.toMember,
    turnId: toTurnId,
  });
  if (!markedRunning || markedRunning.status !== 200 || markedRunning.data.running !== true) {
    await finishDelivery(toTurnId, { status: "failed", reason: "mail_unavailable" });
    await cancelQueuedDelivery();
    await closeAskingStep("failed", "mail_unavailable");
    return { ok: false, status: 503, error: "mail_unavailable" };
  }

  const talkId = claimed.data.delivery.talkId;
  let deliverySettled = false;
  const settleDelivery = async (
    end: TurnEnd,
    stepStatus: "done" | "failed" | "waiting",
    stepReason?: string,
  ) => {
    if (deliverySettled) return;
    deliverySettled = true;
    await finishDelivery(toTurnId, end);
    await closeAskingStep(stepStatus, stepReason);
  };

  try {
    // Strict power check: the asked member answers ONLY under its own powers.
    if (!memberOwnsJob(input.toMember, input.job)) {
      await settleDelivery({ status: "failed", reason: "not_allowed_for_member" }, "failed", "not_allowed_for_member");
      await appendAudit(env, input.tenant, {
        actor: { kind: "system" },
        action: "attempt.ended",
        subject: {},
        outcome: "refused",
        reason: "not_allowed_for_member",
      });
      return { ok: false, status: 403, error: "not_allowed_for_member" };
    }

    // Pass colleague text through the dedicated untrusted user-role collaboratorNote channel — NEVER
    // via `asked` / `ownerAsk` (system prompt) and NEVER with `x-asked: 1`.
    const workerResult: WorkerRun = await runWorker(
      env,
      {
        tenant: input.tenant,
        member: input.toMember,
        job: input.job,
        startedBy: input.startedBy,
        collaboratorNote: {
          fromMember: input.fromMember,
          text: claimed.data.delivery.text,
          mailTurnId: toTurnId,
          talkId,
          chain: claimed.data.chain,
        },
        quiet: true,
      },
      options,
    );

    if (!workerResult.ok) {
      await settleDelivery({ status: "failed", reason: workerResult.error }, "failed", workerResult.error);
      return workerResult;
    }

    if (workerResult.outcome === "done") {
      const answerText = maskSecrets(workerResult.draft.text);
      await settleDelivery({ status: "completed", text: answerText }, "done");
      return {
        ok: true,
        outcome: "answered",
        mailMessageId,
        talkId,
        deliveryId,
        toTurnId,
        taskId: workerResult.taskId,
        answer: answerText,
        chain: claimed.data.chain,
      };
    }

    if (workerResult.outcome === "asked") {
      // External write still needs the owner's approval: never approved by the asking member!
      await settleDelivery(
        {
          status: "completed",
          text: `Waiting for owner approval (${workerResult.requestId}).`,
        },
        "waiting",
      );
      return {
        ok: true,
        outcome: "asked",
        mailMessageId,
        talkId,
        deliveryId,
        toTurnId,
        taskId: workerResult.taskId,
        requestId: workerResult.requestId,
        kind: workerResult.kind,
        chain: claimed.data.chain,
      };
    }

    const reason = workerResult.reason;
    await settleDelivery({ status: "failed", reason }, "failed", reason);
    return { ok: false, status: workerResult.outcome === "cancelled" ? 409 : 500, error: reason };
  } finally {
    // Never leave `toMember`'s mail queue wedged in `running` if an unexpected error throws mid-turn.
    if (!deliverySettled) {
      await settleDelivery({ status: "failed", reason: "worker_exception" }, "failed", "worker_exception").catch(
        () => undefined,
      );
    }
  }
}

/// Reads a member's team-mail exchanges and queue from `TenantObject` (used by tests and item 385c).
export async function readMemberExchanges(
  env: JobFlowEnv,
  tenant: string,
  member: WorkerMember,
): Promise<{ exchanges: Exchange[]; queue: Queue } | null> {
  const res = await mailCall<{ exchanges: Exchange[]; queue: Queue }>(
    env,
    tenant,
    `/team-mail/exchanges?tenant=${enc(tenant)}&member=${enc(member)}`,
  );
  return res && res.status === 200 ? res.data : null;
}

/// Fail-closed entry point proving that a team member or member mail message can NEVER settle an
/// approval-core request. Only verified human callers (`owner` / `helper`) may pass through to
/// `decideRequest`.
export async function decideApprovalFromActor(
  env: JobFlowEnv,
  actor: { readonly kind: "member" | "worker" | "person"; readonly id: string; readonly role?: "owner" | "helper" | "member" },
  decision: Omit<DecisionInput, "decidedBy" | "role">,
  options: JobOptions,
): Promise<Awaited<ReturnType<typeof decideRequest>> | Refused> {
  const blocked = refuseMemberApproval({
    kind: actor.kind,
    ...(actor.role !== undefined ? { role: actor.role } : {}),
    decidedBy: actor.kind === "member" ? `member:${actor.id}` : actor.id,
  });
  if (blocked) {
    return { ok: false, status: 403, error: blocked.reason };
  }
  if (actor.kind !== "person" || (actor.role !== "owner" && actor.role !== "helper")) {
    return { ok: false, status: 403, error: "member_cannot_approve" };
  }
  return decideRequest(
    env,
    {
      ...decision,
      decidedBy: actor.id,
      role: actor.role,
    },
    options,
  );
}
