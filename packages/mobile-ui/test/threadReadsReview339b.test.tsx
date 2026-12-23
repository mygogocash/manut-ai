// CodeRabbit's rounds on #760 (item 339b): a chat-list read refreshes the drawer (and drops overtaken results) without
// proving absence past the 50-thread cap; only `GET /v1/web/chat/threads/{id}?shop=` returning 404 `thread_not_found`
// confirms a chat is gone.
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { cloudClient, threadPresenceOf, useWorkspaceReads, type CloudReply, type CloudRequest, type CloudWorkspace } from "../src";

const OWNER: CloudWorkspace = { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
const row = (id: string, title: string) => ({ id, title, createdAt: "2026-12-05T01:00:00Z", updatedAt: "2026-12-05T01:00:00Z" });

describe("threadPresenceOf", () => {
  it("treats only 404 thread_not_found as gone and valid 200 pages matching the requested threadId as exists", () => {
    expect(threadPresenceOf({ ok: true, value: { status: 404, body: { error: "thread_not_found" } } }, "cht-1")).toBe("gone");
    expect(
      threadPresenceOf(
        {
          ok: true,
          value: { status: 200, body: { thread: { id: "cht-1" }, messages: [], next: null } },
        },
        "cht-1",
      ),
    ).toBe("exists");
    expect(
      threadPresenceOf(
        {
          ok: true,
          value: { status: 200, body: { messages: [], next: null } },
        },
        "cht-1",
      ),
    ).toBe("unknown");
    expect(
      threadPresenceOf(
        {
          ok: true,
          value: { status: 200, body: { thread: { id: "cht-other" }, messages: [], next: null } },
        },
        "cht-1",
      ),
    ).toBe("unknown");
  });

  it("treats other 404s, malformed 200s, 5xx, transport errors as unknown, and 401/non-owner_only 403 as ended", () => {
    expect(threadPresenceOf({ ok: true, value: { status: 404, body: { error: "not_found" } } })).toBe("unknown");
    expect(threadPresenceOf({ ok: true, value: { status: 404, body: null } })).toBe("unknown");
    expect(threadPresenceOf({ ok: true, value: { status: 200, body: null } })).toBe("unknown");
    expect(threadPresenceOf({ ok: true, value: { status: 200, body: {} } })).toBe("unknown");
    expect(threadPresenceOf({ ok: true, value: { status: 200, body: { thread: { id: "cht-1" }, messages: [null], next: null } } })).toBe("unknown");
    expect(threadPresenceOf({ ok: true, value: { status: 503, body: { error: "chat_unavailable" } } })).toBe("unknown");
    expect(threadPresenceOf({ ok: true, value: { status: 403, body: { error: "owner_only" } } })).toBe("unknown");
    expect(threadPresenceOf({ ok: false, refusal: { kind: "offline" } })).toBe("unknown");
    expect(threadPresenceOf({ ok: true, value: { status: 401, body: { error: "session_ended" } } })).toBe("ended");
    expect(threadPresenceOf({ ok: true, value: { status: 403, body: { error: "session_ended" } } })).toBe("ended");
  });
});

describe("retryThreads and checkThread (useWorkspaceReads)", () => {
  function setup(opts?: { onThread?: (id: string, req: CloudRequest) => Promise<CloudReply> | CloudReply; onEnded?: () => void }) {
    const held: Array<(r: CloudReply) => void> = [];
    let reads = 0;
    const sent: CloudRequest[] = [];
    const client = cloudClient({
      send: (r: CloudRequest) => {
        sent.push(r);
        if (r.method === "GET" && r.path === "/v1/web/chat/threads") {
          reads += 1;
          // The first read (the load's) answers at once; the ones after it wait to be released.
          if (reads === 1) return Promise.resolve({ status: 200, body: { threads: [] } });
          return new Promise<CloudReply>((resolve) => held.push(resolve));
        }
        if (r.method === "GET" && r.path.startsWith("/v1/web/chat/threads/")) {
          const id = r.path.slice("/v1/web/chat/threads/".length);
          if (opts?.onThread) return Promise.resolve(opts.onThread(id, r));
          return Promise.resolve({ status: 404, body: { error: "thread_not_found" } });
        }
        return Promise.resolve({ status: 200, body: { posts: [], approvals: [], next: null } });
      },
      forget: async () => true,
    });
    const hook = renderHook(
      ({ ws }: { ws: CloudWorkspace }) =>
        useWorkspaceReads({
          client,
          workspace: ws,
          ended: opts?.onEnded ?? (() => undefined),
          offline: null,
          keepWords: { you: "You", manut: "Manut" },
          feedWords: null,
          reason: "r",
        }),
      { initialProps: { ws: OWNER } },
    );
    return { hook, held, sent };
  }

  it("publishes nothing for a threads list read a newer read overtook, however late it answers", async () => {
    const { hook, held } = setup();
    await waitFor(() => expect(hook.result.current.threads.state).toBe("ok"));
    let older: boolean | undefined;
    let newer: boolean | undefined;
    act(() => void hook.result.current.retryThreads().then((v) => (older = v)));
    act(() => void hook.result.current.retryThreads().then((v) => (newer = v)));
    await waitFor(() => expect(held).toHaveLength(2));
    // The newer read answers first, and the older one last, with a list that is out of date.
    await act(async () => held[1]!({ status: 200, body: { threads: [row("cht-2", "Newer")] } }));
    await waitFor(() => expect(newer).toBe(true));
    await act(async () => held[0]!({ status: 200, body: { threads: [row("cht-1", "Older")] } }));
    await waitFor(() => expect(older).toBe(false));
    expect(hook.result.current.threads).toEqual({ state: "ok", value: [expect.objectContaining({ id: "cht-2" })] });
  });

  it("checks GET /v1/web/chat/threads/{id}?shop= rather than the capped threads list, and drops stale workspace results", async () => {
    const onEnded = vi.fn();
    let gateResolve!: (r: CloudReply) => void;
    const { hook, sent } = setup({
      onEnded,
      onThread: (id) => {
        if (id === "cht-live") return { status: 200, body: { thread: { id }, messages: [], next: null } };
        if (id === "cht-bad-at") return { status: 200, body: { thread: { id }, messages: [{ id: "m1", from: "owner", text: "hi", at: "not-a-timestamp" }], next: null } };
        if (id === "cht-wrong-id") return { status: 200, body: { thread: { id: "cht-other" }, messages: [], next: null } };
        if (id === "cht-gone") return { status: 404, body: { error: "thread_not_found" } };
        if (id === "cht-other-404") return { status: 404, body: { error: "not_found" } };
        if (id === "cht-ended") return { status: 401, body: { error: "session_ended" } };
        if (id === "cht-forbidden") return { status: 403, body: { error: "forbidden" } };
        return new Promise<CloudReply>((resolve) => {
          gateResolve = resolve;
        });
      },
    });
    await waitFor(() => expect(hook.result.current.threads.state).toBe("ok"));

    // Even when the capped list is empty, a 200 on the chat itself reports "exists"; malformed message.at or wrong thread.id reports "unknown".
    expect(await hook.result.current.checkThread("t_1", "cht-live")).toBe("exists");
    expect(await hook.result.current.checkThread("t_1", "cht-bad-at")).toBe("unknown");
    expect(await hook.result.current.checkThread("t_1", "cht-wrong-id")).toBe("unknown");
    expect(await hook.result.current.checkThread("t_1", "cht-gone")).toBe("gone");
    expect(await hook.result.current.checkThread("t_1", "cht-other-404")).toBe("unknown");
    expect(await hook.result.current.checkThread("t_1", "cht-ended")).toBe("unknown");
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(sent.find((r) => r.path === "/v1/web/chat/threads/cht-gone")?.query).toEqual({ shop: "t_1" });

    // A fresh hook verifies a non-owner_only 403 also triggers the account check (since `over()` is one-shot per load).
    const onForbiddenEnded = vi.fn();
    const forbiddenSetup = setup({
      onEnded: onForbiddenEnded,
      onThread: () => ({ status: 403, body: { error: "forbidden" } }),
    });
    await waitFor(() => expect(forbiddenSetup.hook.result.current.threads.state).toBe("ok"));
    expect(await forbiddenSetup.hook.result.current.checkThread("t_1", "cht-forbidden")).toBe("unknown");
    expect(onForbiddenEnded).toHaveBeenCalledTimes(1);

    // A probe from t_1 that resolves after switching to t_2 returns "unknown".
    let late: string | undefined;
    act(() => void hook.result.current.checkThread("t_1", "cht-slow").then((v) => (late = v)));
    await waitFor(() => expect(gateResolve).toBeTruthy());
    hook.rerender({ ws: { ...OWNER, id: "t_2", name: "Other" } });
    await act(async () => gateResolve({ status: 404, body: { error: "thread_not_found" } }));
    await waitFor(() => expect(late).toBe("unknown"));
  });
});
