// Cross-device cloud approval consistency and explicit unsupported-route tests (UX X03, #1127).
// Verifies active revision and permission recheck before answering, monotonic settled-revision watermarks,
// visibilitychange freshness reload, offline/removed/wrong-workspace fail-closed behavior, and explicit
// unsupported-route notice in PhoneFrame without premature deep-link activation (#1006/#1007/#1012).
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  appEn,
  cloudClient,
  cloudNeedsApi,
  decideAskWithRecheck,
  decodeApprovals,
  MobileHostProvider,
  practiceBackend,
  recheckAskBeforeAnswer,
  scopedAskKey,
  useCloudNeeds,
  verifyAskFreshness,
  type Ask,
  type CloudReply,
  type CloudRequest,
  type CloudWorkspace,
  type MobileHost,
} from "../src";
import { PhoneFrame } from "../src/frame";
import { phoneStrings, phoneWords } from "./words";

const T0 = Date.UTC(2026, 11, 22, 10, 0, 0);

const WS_OWNER: CloudWorkspace = { id: "shop-a", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "owner-1", ready: true };
const WS_HELPER: CloudWorkspace = { id: "shop-a", name: "Northlight Studio", ownerName: "Fon", role: "helper", you: "helper-1", ready: true };
const WS_OTHER: CloudWorkspace = { id: "shop-b", name: "Khao Soi", ownerName: "Lek", role: "owner", you: "owner-1", ready: true };

function approvalEntry(over: {
  id?: string;
  revision?: number;
  kind?: string;
  status?: string;
  standing?: Record<string, unknown>;
  text?: string;
} = {}) {
  const id = over.id ?? "req-1";
  const revision = over.revision ?? 1;
  const status = over.status ?? "pending";
  return {
    taskId: "task-1",
    record: {
      status,
      request: {
        id,
        revision,
        kind: over.kind ?? "reply",
        createdAt: T0,
        options: [
          { id: "opt-yes", label: "Approve", effect: "approve" },
          { id: "opt-no", label: "Decline", effect: "decline" },
        ],
        detail: {
          actionId: id,
          operationType: "line.message.push",
          targetResourceId: "bot",
          recipient: "U-1",
          text: over.text ?? "Thank you for waiting",
        },
      },
      ...(status === "decided"
        ? {
            decision: {
              requestId: id,
              revision,
              optionId: "opt-yes",
              decidedBy: "owner-1",
              role: "owner",
              decidedAt: T0 + 60_000,
            },
          }
        : {}),
    },
    standing: over.standing ?? (status === "decided"
      ? {
          state: "decided",
          reason: "decided",
          decision: {
            requestId: id,
            revision,
            optionId: "opt-yes",
            decidedBy: "owner-1",
            role: "owner",
            decidedAt: T0 + 60_000,
          },
        }
      : { state: "open" }),
    passedOn: null,
  };
}

function makeAsk(shop: CloudWorkspace = WS_OWNER, over: Parameters<typeof approvalEntry>[0] = {}): Ask {
  return { shop, approval: decodeApprovals({ approvals: [approvalEntry(over)] }, [])[0]! };
}

describe("verifyAskFreshness and recheckAskBeforeAnswer (#1127)", () => {
  it("classifies active, revised, already-decided, expired, superseded, and gone asks cleanly", () => {
    const rev1 = makeAsk(WS_OWNER, { id: "req-1", revision: 1 }).approval;
    const rev2 = makeAsk(WS_OWNER, { id: "req-1", revision: 2 }).approval;
    const settled = makeAsk(WS_OWNER, { id: "req-1", revision: 1, status: "decided" }).approval;
    const expired = makeAsk(WS_OWNER, { id: "req-1", revision: 1, standing: { state: "expired", reason: "expired", expiredAt: T0 + 1000 } }).approval;

    expect(verifyAskFreshness(rev1, [rev1])).toMatchObject({ state: "fresh", activeRevision: 1 });
    expect(verifyAskFreshness(rev1, [rev2])).toMatchObject({ state: "changed", activeRevision: 2 });
    expect(verifyAskFreshness(rev1, [], [settled])).toMatchObject({ state: "already_decided" });
    expect(verifyAskFreshness(rev1, [], [expired])).toMatchObject({ state: "expired" });
    expect(verifyAskFreshness(rev1, [], [])).toEqual({ state: "gone" });
  });

  it("rechecks revision, permission, workspace scope, and online state before dispatching decideAsk", async () => {
    let decideCalls = 0;
    let openEntries = [approvalEntry({ id: "req-1", revision: 2 })];
    let recentEntries: ReturnType<typeof approvalEntry>[] = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/approvals") {
          return { status: 200, body: { state: r.query?.state, approvals: r.query?.state === "open" ? openEntries : recentEntries } };
        }
        if (r.path.includes("/decision")) {
          decideCalls += 1;
          return { status: 200, body: { result: { ok: true }, action: "confirmed" } };
        }
        return { status: 404, body: {} };
      },
      forget: async () => true,
    });
    const api = cloudNeedsApi(client);
    const staleRev1 = makeAsk(WS_OWNER, { id: "req-1", revision: 1 });

    // Offline fails closed with zero network calls.
    expect(await recheckAskBeforeAnswer(api, staleRev1, { online: false, workspaces: [WS_OWNER] })).toEqual({
      ok: false,
      reason: "offline",
      outcome: { kind: "unclear" },
    });

    // Wrong workspace fails closed with zero network calls.
    expect(await recheckAskBeforeAnswer(api, staleRev1, { online: true, workspaces: [WS_OTHER] })).toEqual({
      ok: false,
      reason: "wrong_workspace",
      outcome: { kind: "gone" },
    });

    // Helper on money request fails closed via approval-core mayDecide.
    const helperMoney = makeAsk(WS_HELPER, { id: "req-m", kind: "money", revision: 1 });
    expect(await recheckAskBeforeAnswer(api, helperMoney, { online: true, workspaces: [WS_HELPER] })).toEqual({
      ok: false,
      reason: "not_permitted",
      outcome: { kind: "not_permitted" },
    });

    // Active revision drifted from 1 to 2: decideAskWithRecheck stops before calling POST /decision!
    const changed = await decideAskWithRecheck(api, staleRev1, "approve", { online: true, workspaces: [WS_OWNER] });
    expect(changed).toEqual({ kind: "changed" });
    expect(decideCalls).toBe(0);

    // Already decided on desktop: recheck reads recent and surfaces `already` without calling POST /decision!
    openEntries = [];
    recentEntries = [approvalEntry({ id: "req-1", revision: 1, status: "decided" })];
    const late = await decideAskWithRecheck(api, staleRev1, "approve", { online: true, workspaces: [WS_OWNER] });
    expect(late.kind).toBe("already");
    expect(decideCalls).toBe(0);

    // Fresh active revision 2 succeeds and dispatches strictly once.
    openEntries = [approvalEntry({ id: "req-1", revision: 2 })];
    recentEntries = [];
    const freshRev2 = makeAsk(WS_OWNER, { id: "req-1", revision: 2 });
    const ok = await decideAskWithRecheck(api, freshRev2, "approve", { online: true, workspaces: [WS_OWNER] });
    expect(ok).toEqual({ kind: "decided", approved: true, action: "confirmed" });
    expect(decideCalls).toBe(1);
  });
});

describe("useCloudNeeds freshness, anti-resurrection, and visibility recheck (#1127)", () => {
  it("rechecks on visibilitychange, blocks stale revision dispatch, and never resurrects settled asks", async () => {
    let openCalls = 0;
    let decideCalls = 0;
    let openList = [approvalEntry({ id: "req-1", revision: 1 })];
    let recentList: ReturnType<typeof approvalEntry>[] = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/approvals") {
          if (r.query?.state === "open") {
            openCalls += 1;
            return { status: 200, body: { state: "open", approvals: openList } };
          }
          return { status: 200, body: { state: "recent", approvals: recentList } };
        }
        if (r.path.includes("/decision")) {
          decideCalls += 1;
          return { status: 200, body: { result: { ok: true }, action: "confirmed" } };
        }
        return { status: 404, body: {} };
      },
      forget: async () => true,
    });

    const hook = renderHook(() =>
      useCloudNeeds({
        client,
        workspaces: [WS_OWNER],
        live: true,
        s: appEn,
        ended: () => undefined,
        offline: null,
        keepWords: { you: "You", manut: "Manut" },
        reason: "test",
      }),
    );

    await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.asks.length).toBe(1));
    expect(hook.result.current.lastSyncedAt).not.toBeNull();
    const initialAsk = hook.result.current.needs!.ok ? hook.result.current.needs!.asks[0]! : null;
    expect(initialAsk).not.toBeNull();

    // Another device revises req-1 to revision 2 while the app is backgrounded, then user returns to foreground.
    openList = [approvalEntry({ id: "req-1", revision: 2, text: "Updated message" })];
    const beforeVis = openCalls;
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
    await waitFor(() => expect(openCalls).toBeGreaterThan(beforeVis));
    await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.asks[0]?.approval.record.request.revision).toBe(2));

    // Attempting to submit stale revision 1 fails closed locally with zero POST /decision call and records changed outcome.
    await act(async () => {
      await hook.result.current.answer(initialAsk!, "approve");
    });
    expect(decideCalls).toBe(0);
    expect(hook.result.current.answered.get(scopedAskKey(initialAsk!))?.outcome).toEqual({ kind: "changed" });

    // Explicit recheck on revision 2 confirms it is fresh and permitted.
    const rev2Ask = hook.result.current.needs!.ok ? hook.result.current.needs!.asks[0]! : null;
    const checked = await hook.result.current.recheck(rev2Ask!);
    expect(checked.ok).toBe(true);

    // Settle revision 2; even if a subsequent open listing erroneously echoes revision 2 open, watermark suppresses resurrection.
    openList = [approvalEntry({ id: "req-1", revision: 2, text: "Updated message" })];
    recentList = [];
    await act(async () => {
      await hook.result.current.answer(rev2Ask!, "approve");
    });
    expect(decideCalls).toBe(1);
    await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.asks).toEqual([]));
  });

  it("keeps open asks visible when server returns not_permitted so helpers can still inspect or pass them on", async () => {
    const entry = approvalEntry({ id: "req-owner-only", revision: 1, kind: "reply" });
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/approvals") {
          return { status: 200, body: { state: r.query?.state, approvals: r.query?.state === "open" ? [entry] : [] } };
        }
        if (r.path.includes("/decision")) {
          return { status: 403, body: { error: "not_permitted" } };
        }
        return { status: 404, body: {} };
      },
      forget: async () => true,
    });
    const hook = renderHook(() =>
      useCloudNeeds({
        client,
        workspaces: [WS_HELPER],
        live: true,
        s: appEn,
        ended: () => undefined,
        offline: null,
        keepWords: { you: "You", manut: "Manut" },
        reason: "test",
      }),
    );
    await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.asks.length).toBe(1));
    const ask = hook.result.current.needs!.ok ? hook.result.current.needs!.asks[0]! : null;
    await act(async () => {
      await hook.result.current.answer(ask!, "approve");
    });
    expect(hook.result.current.answered.get(scopedAskKey(ask!))?.outcome).toEqual({ kind: "not_permitted" });
    // Reloading open asks must keep the request visible rather than hiding it behind a settled watermark.
    await act(async () => {
      await hook.result.current.retry();
    });
    expect(hook.result.current.needs?.ok && hook.result.current.needs.asks.length).toBe(1);
  });
});

describe("PhoneFrame explicit unsupported-route UI (#1127)", () => {
  it("renders a calm unsupported-route notice without activating deferred deep links and returns safely to Home", async () => {
    const pretend = practiceBackend();
    const onDismiss = vi.fn();
    const host: MobileHost = {
      YourMac: () => <div data-testid="mac-stub" />,
      cloud: null,
      offline: null,
    };
    const s = phoneStrings();
    render(
      <MobileHostProvider host={host}>
        <PhoneFrame
          s={s}
          words={phoneWords}
          backend={pretend}
          practice
          unsupportedRoute="#approval/req-42?token=secret-tok"
          onDismissUnsupportedRoute={onDismiss}
        />
      </MobileHostProvider>,
    );

    const notice = await screen.findByTestId("phone-unsupported-route");
    expect(notice.textContent).not.toContain("secret-tok");
    expect(notice.textContent).toMatch(/isn't supported|not supported|isn't available|not available/i);
    const homeBtn = within(notice).getByRole("button", { name: phoneWords.frame["phone.home"] });
    fireEvent.click(homeBtn);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
