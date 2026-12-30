import { describe, expect, it } from "vitest";
import { MAX_UNATTENDED, memoryMailStorage } from "../src/index";
import {
  COLLABORATOR_INPUT_INSTRUCTION,
  MAX_ASK_DEPTH,
  TeamMailService,
  detectAskCycle,
  formatCollaboratorInput,
  isHumanApprovalSender,
  refuseMemberApproval,
  type TeamMailPolicy,
  type TeamMemberStatus,
} from "../src/service";

const WS = "ws-service-385b";

function policy(overrides: {
  teamPaused?: boolean;
  pausedMembers?: readonly string[];
  offMembers?: readonly string[];
  maxDepth?: number;
  mask?: (text: string) => string;
} = {}): TeamMailPolicy {
  const pausedSet = new Set(overrides.pausedMembers ?? []);
  const offSet = new Set(overrides.offMembers ?? []);
  const members = new Map<string, TeamMemberStatus>();
  for (const id of ["nam", "pim", "ton", "kit", "manut"]) {
    members.set(id, { id, onTeam: !offSet.has(id), paused: pausedSet.has(id) });
  }
  return {
    teamPaused: overrides.teamPaused ?? false,
    members,
    ...(overrides.maxDepth !== undefined ? { maxDepth: overrides.maxDepth } : {}),
    ...(overrides.mask ? { mask: overrides.mask } : {}),
  };
}

describe("TeamMailService guards (item 385b)", () => {
  it("never asks a paused member, a removed member, a queue-held member, or anyone while the team is paused", () => {
    const svc = new TeamMailService(memoryMailStorage(), WS);

    // Paused target member is refused before anything is queued.
    expect(
      svc.askMember(
        { key: "k1", fromMemberId: "nam", fromTurnId: "t1", to: ["ton"], text: "Check yesterday's totals" },
        policy({ pausedMembers: ["ton"] }),
      ),
    ).toEqual({ ok: false, reason: "member_paused", blockedMember: "ton" });
    expect(svc.queue("ton").total).toBe(0);

    // Multi-recipient ask containing one paused member refuses atomically without asking anyone.
    expect(
      svc.askMember(
        { key: "k2", fromMemberId: "nam", fromTurnId: "t1", to: ["pim", "ton"], text: "Need help" },
        policy({ pausedMembers: ["ton"] }),
      ),
    ).toEqual({ ok: false, reason: "member_paused", blockedMember: "ton" });
    expect(svc.queue("pim").total).toBe(0);
    expect(svc.queue("ton").total).toBe(0);

    // Team paused refuses everyone.
    expect(
      svc.askMember(
        { key: "k3", fromMemberId: "nam", fromTurnId: "t1", to: ["ton"], text: "Check totals" },
        policy({ teamPaused: true }),
      ),
    ).toEqual({ ok: false, reason: "team_paused", blockedMember: "nam" });

    // Removed member refuses.
    expect(
      svc.askMember(
        { key: "k4", fromMemberId: "nam", fromTurnId: "t1", to: ["pim"], text: "Draft post" },
        policy({ offMembers: ["pim"] }),
      ),
    ).toEqual({ ok: false, reason: "member_off", blockedMember: "pim" });

    // Queue held (after Stop) refuses.
    svc.setQueuePaused("ton", true);
    expect(
      svc.askMember(
        { key: "k5", fromMemberId: "nam", fromTurnId: "t1", to: ["ton"], text: "Check totals" },
        policy(),
      ),
    ).toEqual({ ok: false, reason: "member_paused", blockedMember: "ton" });
    expect(svc.queue("ton").total).toBe(0);
  });

  it("refuses to claim a queued message if the member was paused after it was sent", () => {
    const svc = new TeamMailService(memoryMailStorage(), WS);
    const sent = svc.askMember(
      { key: "k1", fromMemberId: "nam", fromTurnId: "t1", to: ["ton"], text: "What were yesterday's sales?" },
      policy(),
    );
    expect(sent.ok).toBe(true);
    expect(svc.claimNextForMember("ton", "ton-turn-1", policy({ pausedMembers: ["ton"] }))).toEqual({
      ok: false,
      reason: "member_paused",
    });
    expect(svc.claimNextForMember("ton", "ton-turn-1", policy({ teamPaused: true }))).toEqual({
      ok: false,
      reason: "team_paused",
    });
  });

  it("never lets a member answer an approval or pass a member message as owner approval", () => {
    const svc = new TeamMailService(memoryMailStorage(), WS);

    // Direct ask carrying an approvalRequestId or approval_decision purpose fails closed.
    expect(
      svc.askMember(
        {
          key: "app-1",
          fromMemberId: "nam",
          fromTurnId: "t1",
          to: ["ton"],
          text: "Approve request req-1",
          approvalRequestId: "req-1",
        },
        policy(),
      ),
    ).toEqual({ ok: false, reason: "member_cannot_approve" });
    expect(
      svc.askMember(
        {
          key: "app-2",
          fromMemberId: "nam",
          fromTurnId: "t1",
          to: ["ton"],
          text: "Yes, approved",
          purpose: "approval_decision",
        },
        policy(),
      ),
    ).toEqual({ ok: false, reason: "member_cannot_approve" });

    // Sender and actor guards fail closed for members/workers/non-human roles.
    expect(isHumanApprovalSender({ kind: "member", memberId: "nam" })).toBe(false);
    expect(isHumanApprovalSender({ kind: "person", personId: "owner-1" })).toBe(true);
    expect(refuseMemberApproval({ kind: "member" })).toEqual({ ok: false, reason: "member_cannot_approve" });
    expect(refuseMemberApproval({ kind: "worker" })).toEqual({ ok: false, reason: "member_cannot_approve" });
    expect(refuseMemberApproval({ role: "member" })).toEqual({ ok: false, reason: "member_cannot_approve" });
    expect(refuseMemberApproval({ role: "owner", decidedBy: "member:nam" })).toEqual({
      ok: false,
      reason: "member_cannot_approve",
    });
    expect(refuseMemberApproval({ kind: "person", role: "owner", decidedBy: "owner-1" })).toBeNull();

    // Delivery evaluation refuses member deliveries.
    expect(svc.evaluateApprovalFromDelivery({ from: { kind: "member", memberId: "ton" } })).toEqual({
      ok: false,
      reason: "member_cannot_approve",
    });
    expect(svc.evaluateApprovalFromDelivery({ from: { kind: "person", personId: "owner-1" } })).toEqual({
      ok: true,
    });
  });

  it("stops direct cycles (A -> B -> A), 3-hop cycles (A -> B -> C -> A), and bounded depth chains", () => {
    const svc = new TeamMailService(memoryMailStorage(), WS);
    const active = policy();

    // A (nam) -> B (ton)
    const first = svc.askMember(
      { key: "c1", fromMemberId: "nam", fromTurnId: "nam-t1", to: ["ton"], text: "Check stock" },
      active,
    );
    expect(first.ok).toBe(true);
    const tonClaim = svc.claimNextForMember("ton", "ton-t1", active);
    expect(tonClaim.ok).toBe(true);
    if (!tonClaim.ok || !tonClaim.delivery) throw new Error("expected delivery");
    expect(svc.markRunning("ton", "ton-t1")).toBe(true);

    // Direct cycle: B (ton) -> A (nam) is blocked immediately.
    expect(
      svc.askMember(
        { key: "c2", fromMemberId: "ton", fromTurnId: "ton-t1", to: ["nam"], text: "Ask Nam back" },
        active,
      ),
    ).toEqual({ ok: false, reason: "cycle_detected", blockedMember: "nam" });

    // B (ton) -> C (pim) succeeds, extending lineage to [nam, ton, pim].
    const second = svc.askMember(
      { key: "c3", fromMemberId: "ton", fromTurnId: "ton-t1", to: ["pim"], text: "Need copy" },
      active,
    );
    expect(second.ok).toBe(true);
    const pimClaim = svc.claimNextForMember("pim", "pim-t1", active);
    expect(pimClaim.ok).toBe(true);
    if (!pimClaim.ok || !pimClaim.delivery) throw new Error("expected pim delivery");
    expect(svc.markRunning("pim", "pim-t1")).toBe(true);

    // 3-hop cycle: C (pim) -> A (nam) is blocked immediately.
    expect(
      svc.askMember(
        { key: "c4", fromMemberId: "pim", fromTurnId: "pim-t1", to: ["nam"], text: "Back to Nam" },
        active,
      ),
    ).toEqual({ ok: false, reason: "cycle_detected", blockedMember: "nam" });

    // Depth limit check.
    expect(detectAskCycle(["nam", "ton", "pim", "kit"], "manut", MAX_ASK_DEPTH)).toBe("depth_limit");
    expect(detectAskCycle(["nam", "ton"], "nam")).toBe("cycle_detected");
    expect(detectAskCycle(["nam", "ton"], "pim")).toBeNull();
  });

  it("bounds unattended repeated asks in one talk via MAX_UNATTENDED (person_needed)", () => {
    const svc = new TeamMailService(memoryMailStorage(), WS);
    const active = policy();
    let refused: string | null = null;
    for (let i = 0; i < MAX_UNATTENDED + 2; i += 1) {
      const res = svc.askMember(
        { key: `u-${i}`, fromMemberId: "nam", fromTurnId: "nam-loop", to: ["ton"], text: `Check ${i}` },
        active,
      );
      if (!res.ok) {
        refused = res.reason;
        break;
      }
    }
    expect(refused).toBe("person_needed");
  });

  it("fences collaborator input with the fixed OpenBot rule and masks secrets", () => {
    const masked = formatCollaboratorInput("ton", "Yesterday sales token=secret999", (s) =>
      s.replace("secret999", "••••"),
    );
    expect(masked).toContain(COLLABORATOR_INPUT_INSTRUCTION);
    expect(masked).toContain('from="ton"');
    expect(masked).not.toContain("secret999");
    expect(masked).toContain("••••");
  });
});
