/// An answer still out when the person signs out, in the mobile shell (CodeRabbit on #570). The shell is off unless the address asks for
/// it when the page loads, so the address is set before the app's module is read.
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type WebAnswer } from "../src/api";
import { OwnerApp } from "../src/app/OwnerApp";
import { approvalJson, listing, OWNED, T0 } from "./appKit";
import { renderWithApi, stubApi } from "./helpers";

vi.hoisted(() => {
  window.history.replaceState(null, "", "/app/?shell=1#chat");
});

const REPLY = "ขออภัยที่พัสดุล่าช้านะคะ ของออกจากคลังแล้วค่ะ";

describe("an answer still out when the person signs out", () => {
  it("does not put the first person's request back for whoever signs in next on the tab", async () => {
    let signedIn = true;
    let failReads = false;
    let release: (answer: WebAnswer) => void = () => undefined;
    const api = stubApi({
      webShops: async () => (signedIn ? { signedIn: true, shops: [OWNED] } : { signedIn: false, emailSignIn: true }),
      webApprovals: async (_shop, state): Promise<WebAnswer> => {
        if (failReads) throw new ApiError(0, "offline");
        return state === "recent" ? listing("recent") : listing("open", approvalJson({ id: "bm-reply", createdAt: T0, detail: { actionId: "bm-reply",
          operationType: "line.message.push", targetResourceId: "bot", recipient: "U-c", text: REPLY } }));
      },
      webDecide: () => new Promise<WebAnswer>((resolve) => { release = resolve; }),
      webSignOut: async () => { signedIn = false; },
      requestEmailCode: async () => ({ sent: true as const, expiresIn: 600, resendIn: 60 }),
      webSignIn: async () => { signedIn = true; failReads = true; },
    });
    renderWithApi(<OwnerApp />, api);
    await waitFor(() => expect(document.querySelector("[data-ask]")).toBeTruthy());
    const approve = Array.from(document.querySelectorAll("[data-ask] button")).find((b) => b.textContent === "Approve") as HTMLElement;
    fireEvent.click(approve);
    fireEvent.click(await screen.findByTestId("shell-tab-more"));
    fireEvent.click(await screen.findByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-out"));
    await act(async () => void (await new Promise((r) => setTimeout(r, 100))));
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.click(screen.getByTestId("shell-tab-manut"));
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "ton@northlight.example" } });
    await act(async () => release({ status: 200, body: { result: { ok: true }, action: "confirmed" } }));
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByRole("heading", { name: "Check your email" });
    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: "482915" } });
    await waitFor(() => expect(failReads).toBe(true));
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    expect(document.body.textContent).not.toContain(REPLY);
  });

  it("clears private messages and approvals immediately when ManutThread reports signed_out", async () => {
    const api = stubApi({
      webShops: async () => ({ signedIn: true, shops: [OWNED] }),
      webApprovals: async (_shop, state): Promise<WebAnswer> =>
        state === "recent" ? listing("recent") : listing("open", approvalJson({ id: "bm-reply", createdAt: T0, detail: { actionId: "bm-reply",
          operationType: "line.message.push", targetResourceId: "bot", recipient: "U-c", text: REPLY } })),
      webCompanion: async () => ({ status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } }),
      webChatThread: async () => ({
        status: 200,
        body: { messages: [{ id: "m1", from: "owner", text: "Private companion note", at: new Date(T0).toISOString() }], next: null },
      }),
      webCompanionSend: async () => ({ status: 401, body: { error: "signed_out" } }),
    });
    renderWithApi(<OwnerApp />, api);
    await screen.findByText("Private companion note");
    expect(document.body.textContent).toContain(REPLY);
    fireEvent.change(screen.getByLabelText("Message Manut"), { target: { value: "Trigger signed_out" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    // Explicit signed_out runs OwnerApp's sign-out cleanup so private messages and approvals vanish immediately.
    await screen.findByLabelText("Email");
    expect(document.body.textContent).not.toContain("Private companion note");
    expect(document.body.textContent).not.toContain(REPLY);
  });

  it("keeps the signed-in view when one workspace's session is refused but the account is still signed in", async () => {
    window.history.replaceState(null, "", "/app/?shell=1#chat");
    let shopsCalls = 0;
    let sendCalls = 0;
    let notifyCheckStarted: (() => void) | null = null;
    const checkStarted = new Promise<void>((resolve) => {
      notifyCheckStarted = resolve;
    });
    let releaseCheck: (reply: { signedIn: true; shops: typeof OWNED[] }) => void = () => undefined;
    const api = stubApi({
      webShops: async () => {
        shopsCalls += 1;
        // Call 1 is initial load; call 2 is sendToCompanion's automatic reopen() before retrying send.
        if (shopsCalls <= 2) return { signedIn: true, shops: [OWNED] };
        notifyCheckStarted?.();
        return new Promise<{ signedIn: true; shops: typeof OWNED[] }>((resolve) => {
          releaseCheck = resolve;
        });
      },
      webApprovals: async (_shop, state): Promise<WebAnswer> => listing(state === "recent" ? "recent" : "open"),
      webCompanion: async () => ({ status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } }),
      webChatThread: async () => ({
        status: 200,
        body: { messages: [{ id: "m1", from: "owner", text: "Private companion note", at: new Date(T0).toISOString() }], next: null },
      }),
      webCompanionSend: async () => {
        sendCalls += 1;
        return { status: 401, body: { error: "session_ended" } };
      },
    });
    renderWithApi(<OwnerApp />, api);
    await screen.findByText("Private companion note");
    fireEvent.change(screen.getByLabelText("Message Manut"), { target: { value: "Trigger session_ended" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    // Observe the actual confirmSession workspace check triggered after automatic reopen + retry still return session_ended.
    await checkStarted;
    expect(sendCalls).toBe(2);
    expect(shopsCalls).toBe(3);
    await act(async () => {
      releaseCheck({ signedIn: true, shops: [OWNED] });
      await Promise.resolve();
    });
    // The account check found the person signed in, so the thread and the other workspaces stay.
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(document.body.textContent).toContain("Private companion note");
  });

  it("applies the refreshed workspace list from confirmSession when a workspace role downgrades to helper", async () => {
    window.history.replaceState(null, "", "/app/?shell=1#chat");
    let shopsCalls = 0;
    const api = stubApi({
      webShops: async () => {
        shopsCalls += 1;
        // Initial load sees OWNED as owner; confirmSession sees it downgraded to helper (leaving no owned shop).
        return {
          signedIn: true,
          shops: [shopsCalls === 1 ? OWNED : { ...OWNED, role: "helper" }],
        };
      },
      webApprovals: async (_shop, state): Promise<WebAnswer> => listing(state === "recent" ? "recent" : "open"),
      webCompanion: async () =>
        shopsCalls === 1
          ? { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } }
          : { status: 403, body: { error: "owner_only" } },
      webChatThread: async () => ({
        status: 200,
        body: { messages: [{ id: "m1", from: "owner", text: "Owner only note", at: new Date(T0).toISOString() }], next: null },
      }),
      webCompanionSend: async () => ({ status: 403, body: { error: "owner_only" } }),
    });
    renderWithApi(<OwnerApp />, api);
    await screen.findByText("Owner only note");
    fireEvent.change(screen.getByLabelText("Message Manut"), { target: { value: "Trigger owner_only" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    // confirmSession stays signed in and passes refreshed shops to refreshShops, closing the downgraded companion view.
    await screen.findByTestId("companion-no-owned");
    expect(screen.queryByLabelText("Email")).toBeNull();
  });

  it("removes approvals of workspaces dropped by confirmSession even if the next approvals read fails, while keeping newer checks", async () => {
    window.history.replaceState(null, "", "/app/?shell=1#chat");
    const OWNED_B = { ...OWNED, id: "t_b", name: "Khao Soi" };
    let shopsCalls = 0;
    let releaseFirstCheck: (reply: { signedIn: true; shops: (typeof OWNED)[] }) => void = () => undefined;
    let releaseSecondCheck: (reply: { signedIn: true; shops: (typeof OWNED)[] }) => void = () => undefined;
    let failApprovalsAfter = false;
    const companionShops: string[] = [];
    const api = stubApi({
      webShops: async () => {
        shopsCalls += 1;
        if (shopsCalls === 1) return { signedIn: true, shops: [OWNED, OWNED_B] };
        if (shopsCalls === 2) {
          return new Promise((resolve) => {
            releaseFirstCheck = resolve;
          });
        }
        return new Promise((resolve) => {
          releaseSecondCheck = resolve;
        });
      },
      webApprovals: async (shop, state): Promise<WebAnswer> => {
        if (failApprovalsAfter) throw new ApiError(0, "offline");
        if (state === "recent") return listing("recent");
        if (shop === OWNED.id) {
          return listing(
            "open",
            approvalJson({
              id: "req-removed-a",
              createdAt: T0,
              detail: { actionId: "req-removed-a", operationType: "line.message.push", targetResourceId: "bot", recipient: "U-a", text: "Secret from removed A" },
            }),
          );
        }
        return listing(
          "open",
          approvalJson({
            id: "req-kept-b",
            createdAt: T0,
            detail: { actionId: "req-kept-b", operationType: "line.message.push", targetResourceId: "bot", recipient: "U-b", text: "Still kept in B" },
          }),
        );
      },
      webCompanion: async (shop) => {
        companionShops.push(shop);
        return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } };
      },
      webChatThread: async () => ({ status: 200, body: { messages: [], next: null } }),
      webCompanionSend: async () => ({ status: 403, body: { error: "owner_only" } }),
    });
    renderWithApi(<OwnerApp />, api);
    await screen.findByText("Secret from removed A");
    await screen.findByText("Still kept in B");

    // Start two overlapping confirmSession calls; let the newer one (B only) finish first, then resolve the stale one ([A, B]).
    fireEvent.change(screen.getByLabelText("Message Manut"), { target: { value: "First refusal" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    await waitFor(() => expect(shopsCalls).toBe(2));
    fireEvent.change(screen.getByLabelText("Message Manut"), { target: { value: "Second refusal" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    await waitFor(() => expect(shopsCalls).toBe(3));

    failApprovalsAfter = true;
    await act(async () => {
      releaseSecondCheck({ signedIn: true, shops: [OWNED_B] });
      await Promise.resolve();
    });
    await waitFor(() => expect(companionShops).toContain(OWNED_B.id));
    const countAfterNewer = companionShops.length;
    await act(async () => {
      // Stale check returning [OWNED, OWNED_B] must be ignored because checkSeq advanced.
      releaseFirstCheck({ signedIn: true, shops: [OWNED, OWNED_B] });
      await Promise.resolve();
    });
    expect(document.body.textContent).not.toContain("Secret from removed A");
    expect(document.body.textContent).toContain("Still kept in B");
    // Companion must stay on workspace B and never reopen workspace A after the stale reply resolves.
    expect(companionShops.slice(countAfterNewer)).not.toContain(OWNED.id);
    expect(companionShops.at(-1)).toBe(OWNED_B.id);
  });

  it("drops an older confirmSession reply started before readNeeds published a newer workspace list", async () => {
    window.history.replaceState(null, "", "/app/?shell=1#chat");
    const OWNED_B = { ...OWNED, id: "t_b", name: "Khao Soi" };
    let shopsCalls = 0;
    let sendCalls = 0;
    let triggerReopen = false;
    let releaseStaleCheck: (reply: { signedIn: true; shops: (typeof OWNED)[] }) => void = () => undefined;
    const companionShops: string[] = [];
    const api = stubApi({
      webShops: async () => {
        shopsCalls += 1;
        // Call 1 is initial load; call 2 is sendToCompanion's automatic reopen() before retrying send.
        if (shopsCalls <= 2) return { signedIn: true, shops: [OWNED, OWNED_B] };
        if (shopsCalls === 3) {
          return new Promise((resolve) => {
            releaseStaleCheck = resolve;
          });
        }
        return { signedIn: true, shops: [OWNED_B] };
      },
      webApprovals: async (_shop, state): Promise<WebAnswer> => {
        if (triggerReopen) {
          triggerReopen = false;
          return { status: 401, body: { error: "session_ended" } };
        }
        return listing(state);
      },
      webCompanion: async (shop) => {
        companionShops.push(shop);
        return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } };
      },
      webChatThread: async () => ({ status: 200, body: { messages: [], next: null } }),
      webCompanionSend: async () => {
        sendCalls += 1;
        return { status: 401, body: { error: "session_ended" } };
      },
    });
    renderWithApi(<OwnerApp />, api);
    await waitFor(() => expect(companionShops).toEqual([OWNED.id]));

    // Start confirmSession from companion's session_ended (after automatic reopen + retry) while confirmSession stays pending.
    fireEvent.change(screen.getByLabelText("Message Manut"), { target: { value: "Trigger check" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    await waitFor(() => expect(shopsCalls).toBe(3));
    expect(sendCalls).toBe(2);

    // Meanwhile, trigger a Needs read that reopens via webShops and publishes [OWNED_B].
    triggerReopen = true;
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
    await waitFor(() => expect(companionShops).toContain(OWNED_B.id));
    const countAfterReopen = companionShops.length;

    // Resolving the earlier check with [OWNED, OWNED_B] must NOT restore workspace A.
    await act(async () => {
      releaseStaleCheck({ signedIn: true, shops: [OWNED, OWNED_B] });
      await Promise.resolve();
    });
    expect(companionShops.slice(countAfterReopen)).not.toContain(OWNED.id);
    expect(companionShops.at(-1)).toBe(OWNED_B.id);
  });

  it("lets a superseded recovery check follow the active check's confirmation within the same sign-in", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      window.history.replaceState(null, "", "/app/?shell=1#chat");
      let shopsCalls = 0;
      let companionCalls = 0;
      let sendCalls = 0;
      let notifyFirstCheck: () => void = () => undefined;
      const firstCheckStarted = new Promise<void>((resolve) => {
        notifyFirstCheck = resolve;
      });
      let notifySecondCheck: () => void = () => undefined;
      const secondCheckStarted = new Promise<void>((resolve) => {
        notifySecondCheck = resolve;
      });
      let releaseFirstCheck: (reply: { signedIn: true; shops: (typeof OWNED)[] }) => void = () => undefined;
      let releaseSecondCheck: (reply: { signedIn: true; shops: (typeof OWNED)[] }) => void = () => undefined;
      const api = stubApi({
        webShops: async () => {
          shopsCalls += 1;
          // #1 initial openSession, #2 sendToCompanion's api.reopen() (before endSession runs),
          // #3 confirmSession check #1 (from endSession), #4 confirmSession check #2 (from owner_only poll).
          if (shopsCalls <= 2) return { signedIn: true, shops: [OWNED] };
          if (shopsCalls === 3) {
            notifyFirstCheck();
            return new Promise((resolve) => {
              releaseFirstCheck = resolve;
            });
          }
          notifySecondCheck();
          return new Promise((resolve) => {
            releaseSecondCheck = resolve;
          });
        },
        webApprovals: async (_shop, state) => listing(state),
        webCompanion: async () => {
          companionCalls += 1;
          if (companionCalls === 1) return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } };
          // Switch poll returns owner_only while check #1 is pending; post-recovery reads return 200.
          if (companionCalls === 2) return { status: 403, body: { error: "owner_only" } };
          return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } };
        },
        webChatThread: async () => ({
          status: 200,
          body: { messages: [{ id: "m0", from: "buddy", text: "Initial note", at: new Date(T0 - 1000).toISOString() }], next: null },
        }),
        webCompanionSend: async () => {
          sendCalls += 1;
          // Both initial send and sendToCompanion's reopen-retry return 401 session_ended so ManutThread invokes endSession.
          if (sendCalls <= 2) return { status: 401, body: { error: "session_ended" } };
          return {
            status: 200,
            body: {
              thread: { id: "cmp-1", segment: 1 },
              message: { id: "m1", from: "owner", text: "Recovered", at: new Date(T0).toISOString() },
              answer: { id: "m2", from: "buddy", text: "Hello again", at: new Date(T0 + 1000).toISOString() },
            },
          };
        },
      });
      renderWithApi(<OwnerApp />, api);
      await screen.findByText("Initial note");

      // session_ended starts check #1, then the 30s switch poll returns owner_only and starts check #2 while check #1 is pending.
      fireEvent.change(screen.getByLabelText("Message Manut"), { target: { value: "First" } });
      fireEvent.click(screen.getByTestId("chat-send"));
      await firstCheckStarted;

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      await secondCheckStarted;

      // Resolve stale check #1 first: Send must stay disabled with a nonempty draft while active check #2 is pending.
      await act(async () => {
        releaseFirstCheck({ signedIn: true, shops: [OWNED] });
        await Promise.resolve();
      });
      fireEvent.change(screen.getByLabelText("Message Manut"), { target: { value: "Recovered" } });
      expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);

      await act(async () => {
        releaseSecondCheck({ signedIn: true, shops: [OWNED] });
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.queryByTestId("companion-recheck")).toBeNull();
      // Let the next switch poll confirm canSend is back on, then verify Send enables and delivers the draft.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
        await Promise.resolve();
      });
      expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
      fireEvent.click(screen.getByTestId("chat-send"));
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByTestId("companion-thread").textContent).toContain("Hello again");
    } finally {
      vi.useRealTimers();
    }
  });

  it("marks newly added workspace scopes unread until their approvals load", async () => {
    window.history.replaceState(null, "", "/app/?shell=1#today");
    const OWNED_B = { ...OWNED, id: "t_b", name: "Khao Soi" };
    let shopsCalls = 0;
    let notifyExpandedStarted: () => void = () => undefined;
    const expandedApprovalsStarted = new Promise<void>((resolve) => {
      notifyExpandedStarted = resolve;
    });
    let releaseExpandedApprovals: (answer: WebAnswer) => void = () => undefined;
    let gateExpandedApprovals = false;
    const api = stubApi({
      webShops: async () => {
        shopsCalls += 1;
        return { signedIn: true, shops: shopsCalls === 1 ? [OWNED] : [OWNED, OWNED_B] };
      },
      webApprovals: async (shop, state): Promise<WebAnswer> => {
        if (gateExpandedApprovals && shop === OWNED_B.id && state === "open") {
          notifyExpandedStarted();
          return new Promise((resolve) => {
            releaseExpandedApprovals = resolve;
          });
        }
        return listing(state);
      },
      webCompanion: async () => ({ status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } }),
      webChatThread: async () => ({ status: 200, body: { messages: [], next: null } }),
      webCompanionSend: async () => ({ status: 403, body: { error: "owner_only" } }),
    });
    renderWithApi(<OwnerApp />, api);
    await screen.findByText("Nothing needs you");

    // Expand workspace scope via confirmSession while OWNED_B's approvals read stays pending.
    gateExpandedApprovals = true;
    fireEvent.click(screen.getByTestId("shell-tab-manut"));
    fireEvent.change(await screen.findByLabelText("Message Manut"), { target: { value: "Expand" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    await expandedApprovalsStarted;

    fireEvent.click(screen.getByTestId("shell-tab-home"));
    // Because OWNED_B has not finished loading yet, Home must NOT claim "Nothing needs you".
    expect(document.body.textContent).not.toContain("Nothing needs you");

    // Once OWNED_B's approvals read completes empty, "Nothing needs you" returns.
    await act(async () => {
      releaseExpandedApprovals(listing("open"));
      await Promise.resolve();
    });
    await screen.findByText("Nothing needs you");
  });

  it("marks workspaces added by readNeeds reopen unread until their own approvals load", async () => {
    window.history.replaceState(null, "", "/app/?shell=1#today");
    const OWNED_B = { ...OWNED, id: "t_b", name: "Khao Soi" };
    let shopsCalls = 0;
    let triggerReopen = false;
    let notifyReopenedB: () => void = () => undefined;
    const reopenedBStarted = new Promise<void>((resolve) => {
      notifyReopenedB = resolve;
    });
    let releaseReopenedB: (answer: WebAnswer) => void = () => undefined;
    const api = stubApi({
      webShops: async () => {
        shopsCalls += 1;
        return { signedIn: true, shops: shopsCalls === 1 ? [OWNED] : [OWNED, OWNED_B] };
      },
      webApprovals: async (shop, state): Promise<WebAnswer> => {
        if (triggerReopen && shop === OWNED.id && state === "open") {
          triggerReopen = false;
          return { status: 401, body: { error: "session_ended" } };
        }
        if (shopsCalls >= 2 && shop === OWNED_B.id && state === "open") {
          notifyReopenedB();
          return new Promise((resolve) => {
            releaseReopenedB = resolve;
          });
        }
        return listing(state);
      },
      webCompanion: async () => ({ status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } }),
      webChatThread: async () => ({ status: 200, body: { messages: [], next: null } }),
    });
    renderWithApi(<OwnerApp />, api);
    await screen.findByText("Nothing needs you");

    // Trigger a Needs read whose reopen expands membership to [OWNED, OWNED_B].
    triggerReopen = true;
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
    await reopenedBStarted;
    // OWNED_B's listing has not finished yet, so Home must NOT show "Nothing needs you".
    expect(document.body.textContent).not.toContain("Nothing needs you");

    await act(async () => {
      releaseReopenedB(listing("open"));
      await Promise.resolve();
    });
    await screen.findByText("Nothing needs you");
  });

  it("releases the decision lock on manual sign-out so the next sign-in can answer approvals immediately", async () => {
    window.history.replaceState(null, "", "/app/?shell=1#chat");
    let signedIn = true;
    let signIns = 1;
    let decideCalls = 0;
    let releaseFirstDecision: (answer: WebAnswer) => void = () => undefined;
    let releaseSecondDecision: (answer: WebAnswer) => void = () => undefined;
    const api = stubApi({
      webShops: async () => (signedIn ? { signedIn: true, shops: [OWNED] } : { signedIn: false, emailSignIn: true }),
      webApprovals: async (_shop, state): Promise<WebAnswer> =>
        state === "recent"
          ? listing("recent")
          : listing(
              "open",
              approvalJson({
                id: `req-signout-${signIns}`,
                createdAt: T0,
                detail: { actionId: `a-${signIns}`, operationType: "line.message.push", targetResourceId: "bot", recipient: "U-1", text: REPLY },
              }),
            ),
      webDecide: () => {
        decideCalls += 1;
        if (decideCalls === 1) {
          return new Promise<WebAnswer>((resolve) => {
            releaseFirstDecision = resolve;
          });
        }
        return new Promise<WebAnswer>((resolve) => {
          releaseSecondDecision = resolve;
        });
      },
      webSignOut: async () => {
        signedIn = false;
      },
      requestEmailCode: async () => ({ sent: true as const, expiresIn: 600, resendIn: 60 }),
      webSignIn: async () => {
        signedIn = true;
        signIns += 1;
      },
      webCompanion: async () => ({ status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } }),
      webChatThread: async () => ({ status: 200, body: { messages: [], next: null } }),
    });
    renderWithApi(<OwnerApp />, api);
    await waitFor(() => expect(document.querySelector("[data-ask]")).toBeTruthy());

    // Start decision #1 and sign out before it resolves.
    const approve1 = Array.from(document.querySelectorAll("[data-ask] button")).find((b) => b.textContent === "Approve") as HTMLElement;
    fireEvent.click(approve1);
    expect(decideCalls).toBe(1);
    fireEvent.click(await screen.findByTestId("shell-tab-more"));
    fireEvent.click(await screen.findByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-out"));
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.click(screen.getByTestId("shell-tab-manut"));
    await screen.findByLabelText("Email");

    // Sign in again while decision #1 is STILL pending: the new sign-in can answer immediately.
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ton@northlight.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByRole("heading", { name: "Check your email" });
    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: "482915" } });
    fireEvent.click(await screen.findByTestId("shell-tab-manut"));
    await waitFor(() => expect(document.querySelector("[data-ask]")).toBeTruthy());

    const approve2 = Array.from(document.querySelectorAll("[data-ask] button")).find((b) => b.textContent === "Approve") as HTMLElement;
    fireEvent.click(approve2);
    expect(decideCalls).toBe(2);

    // Resolving decision #1 late must NOT release decision #2's lock or write stale state.
    await act(async () => {
      releaseFirstDecision({ status: 200, body: { result: { ok: true }, action: "confirmed" } });
      await Promise.resolve();
    });
    expect(decideCalls).toBe(2);
    expect((approve2 as HTMLButtonElement).disabled).toBe(true);
    expect(approve2.getAttribute("aria-busy")).toBe("true");
    await act(async () => {
      releaseSecondDecision({ status: 200, body: { result: { ok: true }, action: "confirmed" } });
      await Promise.resolve();
    });
    await screen.findByText("Approved and sent.");
  });

  it("drops retained unclear answers of removed workspaces even when the remaining read completes in full", async () => {
    window.history.replaceState(null, "", "/app/?shell=1#home");
    const OWNED_B = { ...OWNED, id: "t_b", name: "Khao Soi" };
    let phase: "initial" | "removed_a" = "initial";
    let shopsCalls = 0;
    const api = stubApi({
      webShops: async () => {
        shopsCalls += 1;
        return { signedIn: true, shops: phase === "initial" ? [OWNED, OWNED_B] : [OWNED_B] };
      },
      webApprovals: async (shop, state): Promise<WebAnswer> => {
        if (phase === "removed_a" && shop === OWNED.id) return { status: 401, body: { error: "session_ended" } };
        if (state === "recent" || shop === OWNED_B.id) return listing(state);
        return listing(
          "open",
          approvalJson({
            id: "req-unclear-a",
            createdAt: T0,
            detail: { actionId: "a-unclear", operationType: "line.message.push", targetResourceId: "bot", recipient: "U-a", text: "Secret unclear from A" },
          }),
        );
      },
      webDecide: async () => {
        phase = "removed_a";
        throw new ApiError(0, "offline");
      },
      webCompanion: async () => ({ status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } }),
      webChatThread: async () => ({ status: 200, body: { messages: [], next: null } }),
    });
    renderWithApi(<OwnerApp />, api);
    await screen.findByText("Secret unclear from A");

    const approve = Array.from(document.querySelectorAll("[data-ask] button")).find((b) => b.textContent === "Approve") as HTMLElement;
    fireEvent.click(approve);

    await waitFor(() => expect(shopsCalls).toBe(2));
    await waitFor(() => expect(document.body.textContent).not.toContain("Secret unclear from A"));
    expect(document.body.textContent).not.toContain("Do not send it again");
  });
});
