// CodeRabbit's round on #760 (item 339b): a chat-list read that a newer one overtook is never published or returned as
// current, and only a whole list counts as evidence that a chat is gone.
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { cloudClient, threadsWhole, useWorkspaceReads, type CloudReply, type CloudRequest, type CloudWorkspace } from "../src";

const OWNER: CloudWorkspace = { id: "t_1", name: "Baan Mali", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
const row = (id: string, title: string) => ({ id, title, createdAt: "2026-12-05T01:00:00Z", updatedAt: "2026-12-05T01:00:00Z" });

describe("threadsWhole", () => {
  it("accepts a list whose every entry could be read, an empty one, and a companion segment", () => {
    expect(threadsWhole({ threads: [] })).toBe(true);
    expect(threadsWhole({ threads: [row("cht-1", "A"), { id: "cmp-1", companion: true }] })).toBe(true);
  });

  it("refuses a list with an entry that could not be read, and anything that is not a list", () => {
    expect(threadsWhole({ threads: [null] })).toBe(false);
    expect(threadsWhole({ threads: [row("cht-1", "A"), { id: "cht-2", title: "No time" }] })).toBe(false);
    expect(threadsWhole({})).toBe(false);
    expect(threadsWhole(null)).toBe(false);
  });
});

describe("retryThreads (useWorkspaceReads)", () => {
  function setup() {
    const held: Array<(r: CloudReply) => void> = [];
    let reads = 0;
    const client = cloudClient({
      send: (r: CloudRequest) => {
        if (r.method === "GET" && r.path === "/v1/web/chat/threads") {
          reads += 1;
          // The first read (the load's) answers at once; the ones after it wait to be released.
          if (reads === 1) return Promise.resolve({ status: 200, body: { threads: [] } });
          return new Promise<CloudReply>((resolve) => held.push(resolve));
        }
        return Promise.resolve({ status: 200, body: { posts: [], approvals: [], next: null } });
      },
      forget: async () => true,
    });
    const hook = renderHook(() => useWorkspaceReads({ client, workspace: OWNER, ended: () => undefined, offline: null, keepWords: { you: "You", manut: "Manut" }, feedWords: null, reason: "r" }));
    return { hook, held };
  }

  it("returns nothing and publishes nothing for a read a newer read overtook, however late it answers", async () => {
    const { hook, held } = setup();
    await waitFor(() => expect(hook.result.current.threads.state).toBe("ok"));
    let older: Awaited<ReturnType<typeof hook.result.current.retryThreads>> | undefined;
    let newer: Awaited<ReturnType<typeof hook.result.current.retryThreads>> | undefined;
    act(() => void hook.result.current.retryThreads().then((v) => (older = v)));
    act(() => void hook.result.current.retryThreads().then((v) => (newer = v)));
    await waitFor(() => expect(held).toHaveLength(2));
    // The newer read answers first, and the older one last, with a list that is out of date.
    await act(async () => held[1]!({ status: 200, body: { threads: [row("cht-2", "Newer")] } }));
    await waitFor(() => expect(newer?.map((t) => t.id)).toEqual(["cht-2"]));
    await act(async () => held[0]!({ status: 200, body: { threads: [row("cht-1", "Older")] } }));
    await waitFor(() => expect(older).toBeNull());
    expect(hook.result.current.threads).toEqual({ state: "ok", value: [expect.objectContaining({ id: "cht-2" })] });
  });

  it("returns nothing when an entry of the answer could not be read, though the list shown is a lenient one", async () => {
    const { hook, held } = setup();
    await waitFor(() => expect(hook.result.current.threads.state).toBe("ok"));
    let got: Awaited<ReturnType<typeof hook.result.current.retryThreads>> | undefined;
    act(() => void hook.result.current.retryThreads().then((v) => (got = v)));
    await waitFor(() => expect(held).toHaveLength(1));
    await act(async () => held[0]!({ status: 200, body: { threads: [null] } }));
    await waitFor(() => expect(got).toBeNull());
  });
});
