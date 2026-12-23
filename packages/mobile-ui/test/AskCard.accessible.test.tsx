import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { cloudClient, scopedAskKey, useCloudNeeds, type CloudReply, type CloudRequest, type CloudWorkspace } from "../src";
import { AskCard } from "../src/cloud/AskCard";
import type { Ask } from "../src/cloud/needs";
import { en as s } from "../src/strings/app";

function makeAsk(over: { revision?: number; text?: string; role?: "owner" | "helper"; kind?: "reply" | "money" } = {}): Ask {
  return {
    shop: { id: "pilot:shop-a", name: "Northlight Studio", ownerName: "Fon", role: over.role ?? "owner", you: "u-1", ready: true },
    approval: {
      taskId: "task-1",
      passedOn: null,
      record: {
        status: "pending",
        request: {
          id: "req-1",
          kind: over.kind ?? "reply",
          revision: over.revision ?? 1,
          createdAt: Date.now() - 60_000,
          expiresAt: Date.now() + 3_600_000,
          options: [
            { id: "approve", label: "Approve", effect: "approve" },
            { id: "decline", label: "Decline", effect: "decline" },
          ],
          detail: {
            actionId: "req-1",
            operationType: "line.message.push",
            targetResourceId: "bot-1",
            recipient: "Ploy",
            text: over.text ?? "Pickup at 17.00",
          },
        },
      },
      standing: { state: "open", reason: "waiting" },
    },
  };
}

describe("AskCard accessible confirmation (#1152)", () => {
  it("shows recipient check cue, disarms when revision changes, and confirms once via two-step control", () => {
    const onAnswer = vi.fn();
    const { rerender } = render(
      <AskCard s={s} ask={makeAsk({ revision: 1, text: "Pickup at 17.00" })} outcome={null} busy={null} live onAnswer={onAnswer} />,
    );

    expect(screen.getByTestId("ask-check-recipient").textContent).toContain("Check recipient before sending");
    fireEvent.click(screen.getByTestId("ask-two-step-summary"));

    // Arm Step 1 at revision 1, then bump to revision 2 (edited text) -> synchronously disarms.
    fireEvent.click(screen.getByTestId("ask-confirm-step1"));
    expect(screen.getByTestId("ask-confirm-step2")).toBeTruthy();

    rerender(
      <AskCard s={s} ask={makeAsk({ revision: 2, text: "Pickup at 17.30 น." })} outcome={null} busy={null} live onAnswer={onAnswer} />,
    );
    expect(screen.queryByTestId("ask-confirm-step2")).toBeNull();
    expect(onAnswer).not.toHaveBeenCalled();

    // Confirm on revision 2 via two-step button calls onAnswer("approve") once.
    fireEvent.click(screen.getByTestId("ask-confirm-step1"));
    fireEvent.click(screen.getByTestId("ask-confirm-step2"));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith("approve");
  });

  it("never renders accessible confirm controls when a helper is not permitted or when offline", () => {
    const onAnswer = vi.fn();
    const { rerender } = render(
      <AskCard s={s} ask={makeAsk({ role: "helper", kind: "money" })} outcome={null} busy={null} live onAnswer={onAnswer} />,
    );
    expect(screen.queryByTestId("ask-two-step-summary")).toBeNull();

    rerender(
      <AskCard s={s} ask={makeAsk({ role: "owner", kind: "reply" })} outcome={null} busy={null} live={false} onAnswer={onAnswer} />,
    );
    expect(screen.queryByTestId("ask-two-step-summary")).toBeNull();
  });

  it("offers read-only Check status on unclear/unknown outcomes and separates accepted vs delivered vs read on confirmed replies (#1153)", () => {
    const onAnswer = vi.fn();
    const onCheckStatus = vi.fn();
    const ask = makeAsk({ revision: 2, text: "รับของได้เวลา 17.30 น." });
    const { rerender } = render(
      <AskCard
        s={s}
        ask={ask}
        outcome={{ outcome: { kind: "unclear" }, tone: "warn", text: s.unclear }}
        busy={null}
        live
        holdUnclear
        onAnswer={onAnswer}
        onCheckStatus={onCheckStatus}
      />,
    );

    const checkBtn = screen.getByTestId("ask-check-status");
    expect(checkBtn.textContent).toBe("Check status");
    fireEvent.click(checkBtn);
    expect(onCheckStatus).toHaveBeenCalledTimes(1);
    expect(onAnswer).not.toHaveBeenCalled();

    // After late reconciliation converges to confirmed, stages separate accepted, delivered, and read (not reported).
    rerender(
      <AskCard
        s={s}
        ask={ask}
        outcome={{ outcome: { kind: "decided", approved: true, action: "confirmed" }, tone: "ok", text: s.sent }}
        busy={null}
        live
        onAnswer={onAnswer}
        onCheckStatus={onCheckStatus}
      />,
    );
    expect(screen.queryByTestId("ask-check-status")).toBeNull();
    expect(screen.getByTestId("ask-delivery-stages").textContent).toBe("Accepted · Delivered · Read: not reported");
  });
});

describe("useCloudNeeds recent-listing reconciliation honesty (#1153)", () => {
  const WS: CloudWorkspace = { id: "shop-a", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "owner-1", ready: true };
  const T0 = Date.UTC(2026, 11, 22, 10, 0, 0);

  function rawApproval(opts: { id: string; status: "pending" | "decided"; optionId?: "opt-yes" | "opt-no" }) {
    const decision =
      opts.status === "decided"
        ? {
            requestId: opts.id,
            revision: 1,
            optionId: opts.optionId ?? "opt-yes",
            decidedBy: "owner-1",
            role: "owner",
            decidedAt: T0 + 10_000,
          }
        : undefined;
    return {
      taskId: "task-1",
      passedOn: null,
      record: {
        status: opts.status,
        request: {
          id: opts.id,
          revision: 1,
          kind: "reply",
          createdAt: T0,
          options: [
            { id: "opt-yes", label: "Approve", effect: "approve" },
            { id: "opt-no", label: "Decline", effect: "decline" },
          ],
          detail: {
            actionId: opts.id,
            operationType: "line.message.push",
            targetResourceId: "bot-1",
            recipient: "U-may",
            text: "คุณเมย์ รับของได้เวลา 17.30 น.",
          },
        },
        ...(decision ? { decision } : {}),
      },
      standing: decision ? { state: "decided", reason: "decided", decision } : { state: "open" },
    };
  }

  it("never inflates action: 'unknown' or unclear approve to 'confirmed' from GET /v1/approvals?state=recent alone, while converging unclear decline cleanly", async () => {
    let openList = [
      rawApproval({ id: "req-unknown", status: "pending" }),
      rawApproval({ id: "req-unclear-approve", status: "pending" }),
      rawApproval({ id: "req-unclear-decline", status: "pending" }),
    ];
    let recentList: ReturnType<typeof rawApproval>[] = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/approvals") {
          return { status: 200, body: { state: r.query?.state, approvals: r.query?.state === "open" ? openList : recentList } };
        }
        if (r.path === "/v1/web/approvals/req-unknown/decision") {
          openList = openList.filter((e) => e.record.request.id !== "req-unknown");
          recentList = [...recentList, rawApproval({ id: "req-unknown", status: "decided", optionId: "opt-yes" })];
          return { status: 200, body: { result: { ok: true }, action: "unknown" } };
        }
        if (r.path === "/v1/web/approvals/req-unclear-approve/decision") {
          openList = openList.filter((e) => e.record.request.id !== "req-unclear-approve");
          recentList = [...recentList, rawApproval({ id: "req-unclear-approve", status: "decided", optionId: "opt-yes" })];
          return { status: 503, body: { error: "upstream_timeout" } };
        }
        if (r.path === "/v1/web/approvals/req-unclear-decline/decision") {
          openList = openList.filter((e) => e.record.request.id !== "req-unclear-decline");
          recentList = [...recentList, rawApproval({ id: "req-unclear-decline", status: "decided", optionId: "opt-no" })];
          return { status: 503, body: { error: "upstream_timeout" } };
        }
        return { status: 404, body: {} };
      },
      forget: async () => true,
    });

    const hook = renderHook(() =>
      useCloudNeeds({
        client,
        workspaces: [WS],
        live: true,
        s,
        ended: () => undefined,
        offline: null,
        keepWords: { you: "You", manut: "Manut" },
        reason: "test",
      }),
    );

    await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.asks.length).toBe(3));
    const asks = hook.result.current.needs!.ok ? hook.result.current.needs!.asks : [];
    const askUnknown = asks.find((a) => a.approval.record.request.id === "req-unknown")!;
    const askUnclearApprove = asks.find((a) => a.approval.record.request.id === "req-unclear-approve")!;
    const askUnclearDecline = asks.find((a) => a.approval.record.request.id === "req-unclear-decline")!;

    // 1. action: "unknown" followed by immediate read() of ?state=recent MUST remain action: "unknown" (never "confirmed" / "Sent").
    await act(async () => {
      await hook.result.current.answer(askUnknown, "approve");
    });
    const entryUnknown = hook.result.current.answered.get(scopedAskKey(askUnknown));
    expect(entryUnknown?.outcome).toEqual({ kind: "decided", approved: true, action: "unknown" });
    expect(entryUnknown?.tone).toBe("warn");
    expect(entryUnknown?.text).toBe(s.sendUnknown);

    // 2. Transport 503 ("unclear") where ?state=recent shows approved converges to action: "unknown" (NOT "confirmed"!).
    await act(async () => {
      await hook.result.current.answer(askUnclearApprove, "approve");
    });
    const entryUnclearApprove = hook.result.current.answered.get(scopedAskKey(askUnclearApprove));
    expect(entryUnclearApprove?.outcome).toEqual({ kind: "decided", approved: true, action: "unknown" });
    expect(entryUnclearApprove?.tone).toBe("warn");
    expect(entryUnclearApprove?.text).toBe(s.sendUnknown);

    // 3. Transport 503 ("unclear") where ?state=recent shows declined converges cleanly to { approved: false, action: null }.
    await act(async () => {
      await hook.result.current.answer(askUnclearDecline, "decline");
    });
    const entryUnclearDecline = hook.result.current.answered.get(scopedAskKey(askUnclearDecline));
    expect(entryUnclearDecline?.outcome).toEqual({ kind: "decided", approved: false, action: null });
    expect(entryUnclearDecline?.tone).toBe("info");
    expect(entryUnclearDecline?.text).toBe(s.declined);
  });
});
