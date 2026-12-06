import type { ModelUsage, ReplyAction, Routine, RoutinesView } from "../src/api";

/// A shop's month of model spend, in whole satang, with the rest of the meter at rest. Both console test files read the Shops page
/// and one shop from the same few shapes, so they are made here once.
export function usage(tenant: string, spentSatang: number, capSatang: number): ModelUsage {
  return {
    tenant, month: "2026-12", capSatang, capSource: "default", capOverride: null, spentSatang,
    spentMillisatang: spentSatang * 1000, heldSatang: 0, heldMillisatang: 0, remainingSatang: capSatang - spentSatang,
    counts: { ok: spentSatang > 0 ? 1 : 0, failed: 0, unreadable: 0, abandoned: 0, refused: 0 },
    tokens: { input: 0, output: 0 }, calls: [], holds: [],
  };
}

/// A daily routine whose newest run ended as `status` at 08:00 Bangkok on 4 December 2026, with the reason code a failed or held
/// run may carry.
export function routine(id: string, status: "done" | "failed", reason?: string): Routine {
  return {
    id, name: `Routine ${id}`, action: "brief", trigger: { kind: "daily", at: "08:00" }, timeZone: "Asia/Bangkok",
    asksFirst: false, member: "ton", when: "Every day at 08:00", paused: false, next: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    lastRun: {
      routineId: id, instant: "2026-12-04T01:00:00.000Z", status, ...(reason ? { reason } : {}), member: "ton",
      at: "2026-12-04T01:00:00.000Z",
    },
  };
}

/// A shop's routines with its whole team on and no routine, unless a test says otherwise.
export function routinesView(tenant: string, overrides: Partial<RoutinesView> = {}): RoutinesView {
  return { tenant, team: { paused: false, since: null, members: ["nam", "pim", "ton"] }, routines: [], ...overrides };
}

/// A reply the team proposed. Its words are what the console must never draw, so a test can look for them and find none.
export function reply(state: ReplyAction["state"], proposedAt: string, replyText = "ขออภัยที่พัสดุล่าช้านะคะ"): ReplyAction {
  return { taskId: "k", actionId: `a-${proposedAt}`, messageId: "m", replyText, state, proposedAt, approvalUrl: "https://web.test/approve/x" };
}
