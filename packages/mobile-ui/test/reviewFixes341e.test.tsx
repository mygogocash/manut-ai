// CodeRabbit's review of pull request #571 (item 341e), each point that was a real fault pinned by a test that fails
// without its fix: a refused session handed back instead of opened again by the adapter, a draft kept when a send fails,
// receipts kept per workspace and revision, an operation Retry invalidated no longer leaving its control busy, a helper's
// workspace showing nothing of an owner's, the earlier-page read and the send never erasing each other, sign-out
// invalidating a check on its way, a refused wipe asked again, and a read begun before sign-out never writing after it.
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  askKey,
  cloudClient,
  cloudEn,
  companionApi,
  keepRead,
  offlineErasing,
  openCompanion,
  useWorkspaceReads,
  type CloudReply,
  type CloudRequest,
  type CloudWorkspace,
  type OfflineStore,
} from "../src";
import { Composer } from "../src/chat/Composer";
import { useCloudAccount } from "../src/cloud/CloudAccount";

const OWNER: CloudWorkspace = { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
const HELPER: CloudWorkspace = { id: "t_2", name: "Khao Soi", ownerName: "Lek", role: "helper", you: "h-1", ready: true };
const iso = (n: number) => new Date(Date.UTC(2026, 11, 5, 3, n)).toISOString();

function messagesOf(n: number, word: string) {
  return Array.from({ length: n }, (_, i) => ({ id: `m${i + 1}`, from: i % 2 === 0 ? "owner" : "buddy", text: `${word} ${i + 1}`, at: iso(i) }));
}

/** An API for one workspace whose answers a test can hold back, so it can finish them in the order it wants. */
function gated(handler: (r: CloudRequest) => CloudReply) {
  const sent: CloudRequest[] = [];
  const held = new Map<string, (() => void)[]>();
  const hold = new Set<string>();
  const client = cloudClient({
    send: async (r) => {
      sent.push(r);
      const key = `${r.method} ${r.path}`;
      if (hold.has(key)) await new Promise<void>((go) => held.set(key, [...(held.get(key) ?? []), go]));
      return handler(r);
    },
    forget: async () => true,
  });
  const release = (key: string) => (held.get(key) ?? []).splice(0).forEach((go) => go());
  return { client, sent, hold, release };
}

/** A page of `list` as the API answers one: the newest `limit` before `before`, oldest first, and the id to ask before. */
function pageOf(list: ReturnType<typeof messagesOf>, query: Record<string, string>) {
  const limit = Number(query.limit ?? 50);
  const end = query.before ? list.findIndex((m) => m.id === query.before) : list.length;
  const from = Math.max(0, end - limit);
  const page = list.slice(from, end);
  return { messages: page, next: from > 0 ? page[0]!.id : null };
}

const companionRoutes = (r: CloudRequest): CloudReply => {
  const q = r.query ?? {};
  switch (`${r.method} ${r.path}`) {
    case "GET /v1/web/chat/threads":
      return { status: 200, body: { threads: [] } };
    case "GET /v1/web/chat/companion":
      return { status: 200, body: { current: { id: "cmp-2", segment: 2, companion: true }, earlier: [{ id: "cmp-1", segment: 1, companion: true }] } };
    case "GET /v1/web/chat/threads/cmp-2":
      return { status: 200, body: { thread: { id: "cmp-2" }, messages: messagesOf(2, "Live"), next: null } };
    case "GET /v1/web/chat/threads/cmp-1":
      return { status: 200, body: { thread: { id: "cmp-1" }, ...pageOf(messagesOf(90, "Old"), q) } };
    case "POST /v1/web/chat/messages":
      return {
        status: 200,
        body: {
          thread: { id: "cmp-2", segment: 2 },
          message: { id: "m3", from: "owner", text: "Hello", at: iso(5) },
          answer: { id: "m4", from: "buddy", text: "Done", at: iso(6) },
        },
      };
    default:
      return { status: 200, body: { posts: [], approvals: [], next: null } };
  }
};

function reads(client: ReturnType<typeof cloudClient>, workspace: CloudWorkspace | null, ended = () => undefined) {
  return renderHook(({ ws }) => useWorkspaceReads({ client, workspace: ws, ended, offline: null, keepWords: { you: "You", manut: "Manut" }, feedWords: null, reason: "r" }), {
    initialProps: { ws: workspace },
  });
}

describe("the adapter hands a refused session back (reads.ts)", () => {
  it("does not open the workspace again and read twice: the first refusal is the answer", async () => {
    const sent: string[] = [];
    const client = cloudClient({
      send: async (r) => (sent.push(r.path), r.path === "/v1/web/chat/companion" ? { status: 401, body: { error: "session_ended" } } : { status: 200, body: {} }),
      forget: async () => true,
    });
    expect(await openCompanion(companionApi(client), "t_1")).toEqual({ ok: false, why: "session_ended" });
    expect(sent).toEqual(["/v1/web/chat/companion"]);
  });
});

describe("the composer keeps the words of a send that did not go", () => {
  it("clears after a send that went, keeps them after one that failed, whether it answers at once or later", async () => {
    const outcomes: (boolean | Promise<boolean>)[] = [false, Promise.resolve(false), Promise.resolve(true)];
    render(<Composer label="Message" sendLabel="Send" locked={false} send={() => outcomes.shift()!} />);
    const box = screen.getByLabelText("Message") as HTMLTextAreaElement;
    for (const expected of ["keep me", "keep me", ""]) {
      fireEvent.change(box, { target: { value: "keep me" } });
      fireEvent.click(screen.getByTestId("chat-send"));
      await waitFor(() => expect(box.value).toBe(expected));
    }
  });
});

describe("what a Retry invalidates is free again (useWorkspaceReads)", () => {
  it("frees Show earlier messages when Retry runs while an earlier page is on its way", async () => {
    const api = gated(companionRoutes);
    const { result } = reads(api.client, OWNER);
    await waitFor(() => expect(result.current.companion.state).toBe("ok"));
    api.hold.add("GET /v1/web/chat/threads/cmp-1");
    act(() => void result.current.readEarlier());
    await waitFor(() => expect(result.current.older).toBe("busy"));
    await act(async () => void result.current.retry());
    expect(result.current.older).toBe("idle");
    api.release("GET /v1/web/chat/threads/cmp-1");
  });

  it("frees the composer when Retry runs while a send is on its way", async () => {
    const api = gated(companionRoutes);
    const { result } = reads(api.client, OWNER);
    await waitFor(() => expect(result.current.companion.state).toBe("ok"));
    api.hold.add("POST /v1/web/chat/messages");
    act(() => void result.current.send("Hello"));
    await waitFor(() => expect(result.current.sending).toBe(true));
    await act(async () => void result.current.retry());
    expect(result.current.sending).toBe(false);
    api.release("POST /v1/web/chat/messages");
  });
});

describe("one operation never erases the other's result", () => {
  it("does not start a send while an earlier page is being read, nor a page while a send is on its way", async () => {
    const api = gated(companionRoutes);
    const { result } = reads(api.client, OWNER);
    await waitFor(() => expect(result.current.companion.state).toBe("ok"));
    api.hold.add("GET /v1/web/chat/threads/cmp-1");
    act(() => void result.current.readEarlier());
    await waitFor(() => expect(result.current.older).toBe("busy"));
    let went = true;
    await act(async () => void (went = await result.current.send("Hello")));
    expect(went).toBe(false);
    expect(api.sent.some((r) => r.path === "/v1/web/chat/messages")).toBe(false);
    api.release("GET /v1/web/chat/threads/cmp-1");
    await waitFor(() => expect(result.current.older).toBe("idle"));
    api.hold.add("POST /v1/web/chat/messages");
    act(() => void result.current.send("Hello"));
    await waitFor(() => expect(result.current.sending).toBe(true));
    const before = api.sent.length;
    await act(async () => void result.current.readEarlier());
    expect(api.sent.length).toBe(before);
    api.release("POST /v1/web/chat/messages");
    await waitFor(() => expect(result.current.sending).toBe(false));
  });
});

describe("a helper's workspace shows nothing of an owner's", () => {
  it("clears the conversations and the Manut thread when the workspace changes from an owner's to a helper's", async () => {
    const api = gated(companionRoutes);
    const { result, rerender } = reads(api.client, OWNER);
    await waitFor(() => expect(result.current.companion.state).toBe("ok"));
    expect(result.current.threads.state).toBe("ok");
    rerender({ ws: HELPER });
    await waitFor(() => expect(result.current.owner).toBe(false));
    expect(result.current.threads.state).toBe("none");
    expect(result.current.companion.state).toBe("none");
  });
});

describe("a receipt belongs to the revision it answered", () => {
  it("is keyed by workspace, request and revision", () => {
    const one = (revision: number) => ({ record: { request: { id: "a1", revision } } }) as never;
    expect(askKey("t_1", one(1))).not.toBe(askKey("t_1", one(2)));
    expect(askKey("t_1", one(1))).not.toBe(askKey("t_2", one(1)));
    expect(askKey("t_1", one(2))).toBe(askKey("t_1", one(2)));
  });
});

describe("the offline copy of a session that is over", () => {
  function counting() {
    const calls: string[] = [];
    const gate: { go: () => void } = { go: () => undefined };
    const status = { ok: true, value: { on: true, bytes: 0 } } as const;
    const store: OfflineStore = {
      status: async () => {
        calls.push("status");
        await new Promise<void>((go) => (gate.go = go));
        return status;
      },
      turnOn: async () => status,
      turnOff: async () => status,
      clear: async () => status,
      put: async () => (calls.push("put"), status),
      read: async () => ({ ok: true, value: null }),
    };
    return { store, calls, gate };
  }
  const read = { threads: [{ id: "c1", title: "T", at: 1 }], messages: [], feed: [] };

  it("is not written by a read that began before the sign-out erased it", async () => {
    const { store, calls, gate } = counting();
    const kept = keepRead(store, { person: "o-1", workspace: "t_1" }, read, 1, "r");
    await waitFor(() => expect(calls).toEqual(["status"]));
    offlineErasing(store);
    gate.go();
    expect(await kept).toBe(false);
    expect(calls).toEqual(["status"]);
  });

  it("is written by a read that no erase came between", async () => {
    const { store, calls, gate } = counting();
    const kept = keepRead(store, { person: "o-1", workspace: "t_1" }, read, 1, "r");
    await waitFor(() => expect(calls).toEqual(["status"]));
    gate.go();
    expect(await kept).toBe(true);
    expect(calls).toEqual(["status", "put"]);
  });
});

describe("the account card around sign-out", () => {
  function account(forgetCopy: () => Promise<unknown>) {
    const state = { signedIn: true, holdChecks: false, release: [] as (() => void)[], shops: 0, outRefused: false };
    const client = cloudClient({
      send: async (r) => {
        if (r.path === "/v1/web/shops") {
          state.shops += 1;
          const signedIn = state.signedIn;
          if (state.holdChecks && state.shops > 1) await new Promise<void>((go) => state.release.push(go));
          return signedIn ? { status: 200, body: { shops: [{ id: "t_1", name: "B", ownerName: "F", role: "owner", you: "o-1", ready: true }] } } : { status: 401, body: { error: "signed_out", emailSignIn: true } };
        }
        if (r.path === "/v1/web/sign-out") return { status: 200, body: { signedOut: true } };
        return { status: 200, body: {} };
      },
      forget: async () => true,
    });
    return { state, client, hook: renderHook(() => useCloudAccount(client, cloudEn, Date.now, forgetCopy)) };
  }

  it("does not let a check that began before the sign-out put the card back to signed in", async () => {
    const { state, hook } = account(async () => ({ ok: true, value: { on: false, bytes: 0 } }));
    await waitFor(() => expect(hook.result.current.phase.name).toBe("in"));
    state.holdChecks = true;
    act(() => void hook.result.current.check());
    await waitFor(() => expect(state.release.length).toBe(1));
    await act(async () => {
      await hook.result.current.signOut();
    });
    expect(hook.result.current.phase.name).toBe("out");
    await act(async () => state.release.splice(0).forEach((go) => go()));
    expect(hook.result.current.phase.name).toBe("out");
  });

  it("asks again for a wipe the store refused, at the next check", async () => {
    let refuse = true;
    let wipes = 0;
    const { state, hook } = account(async () => (wipes += 1, refuse ? { ok: false, refusal: "failed" } : { ok: true, value: { on: false, bytes: 0 } }));
    await waitFor(() => expect(hook.result.current.phase.name).toBe("in"));
    await act(async () => {
      await hook.result.current.signOut();
    });
    expect(wipes).toBe(1);
    state.signedIn = false;
    refuse = false;
    await act(async () => {
      await hook.result.current.check();
    });
    // The retry follows the API's word that the device is signed out; it is not made before the read.
    expect(wipes).toBe(2);
    await act(async () => {
      await hook.result.current.check();
    });
    expect(wipes).toBe(3);
  });

  it("does not retry a refused wipe against a newer session the API reports as signed in (CodeRabbit on #766)", async () => {
    let wipes = 0;
    const { hook } = account(async () => (wipes += 1, { ok: false, refusal: "failed" }));
    await waitFor(() => expect(hook.result.current.phase.name).toBe("in"));
    await act(async () => {
      await hook.result.current.signOut();
    });
    expect(wipes).toBe(1);
    // The person signed in again: the account is signed in at the next check, and the copy kept now belongs to it.
    await act(async () => {
      await hook.result.current.check();
    });
    expect(hook.result.current.phase.name).toBe("in");
    expect(wipes).toBe(1);
  });
});

describe("a second round of review of pull request #571", () => {
  it("retrying the requests leaves a send on its way alone, and its answer still lands", async () => {
    const api = gated(companionRoutes);
    const { result } = reads(api.client, OWNER);
    await waitFor(() => expect(result.current.companion.state).toBe("ok"));
    api.hold.add("POST /v1/web/chat/messages");
    act(() => void result.current.send("Hello"));
    await waitFor(() => expect(result.current.sending).toBe(true));
    await act(async () => void result.current.retryAsks());
    expect(result.current.sending).toBe(true);
    api.release("POST /v1/web/chat/messages");
    await waitFor(() => expect(result.current.sending).toBe(false));
    const kept = result.current.companion.state === "ok" ? result.current.companion.value.messages.map((m) => m.text) : [];
    expect(kept).toContain("Done");
  });

  it("checks the account when the history reread after a committed send finds the session over, and keeps the sent messages", async () => {
    let sentOnce = false;
    const api = gated((r) => {
      if (r.path === "/v1/web/chat/messages") {
        sentOnce = true;
        // Another device wrote m3 and m4 first, so this send's m5 and m6 leave a hole and the missing tail is read again.
        return { status: 200, body: { thread: { id: "cmp-2", segment: 2 }, message: { id: "m5", from: "owner", text: "Hello", at: iso(5) }, answer: { id: "m6", from: "buddy", text: "Done", at: iso(6) } } };
      }
      if (sentOnce && r.path.startsWith("/v1/web/chat/threads/")) return { status: 401, body: { error: "signed_out" } };
      return companionRoutes(r);
    });
    let asked = 0;
    const { result } = reads(api.client, OWNER, () => void (asked += 1));
    await waitFor(() => expect(result.current.companion.state).toBe("ok"));
    const before = asked;
    await act(async () => { await result.current.send("Hello"); });
    expect(asked).toBe(before + 1);
    const shown = result.current.companion;
    expect(shown.state === "ok" && shown.value.messages.some((one) => one.text === "Hello")).toBe(true);
  });

  it("lets each Show earlier attempt check the account again after a refusal", async () => {
    let refuse = false;
    const api = gated((r) => (refuse && r.path === "/v1/web/chat/threads/cmp-1" ? { status: 401, body: { error: "signed_out" } } : companionRoutes(r)));
    let asked = 0;
    const { result } = reads(api.client, OWNER, () => void (asked += 1));
    await waitFor(() => expect(result.current.companion.state).toBe("ok"));
    refuse = true;
    await act(async () => void result.current.readEarlier());
    await waitFor(() => expect(result.current.older).toBe("failed"));
    const first = asked;
    expect(first).toBeGreaterThan(0);
    await act(async () => void result.current.readEarlier());
    await waitFor(() => expect(asked).toBe(first + 1));
  });

  it("leaves Checking your account when the server ended the session but this device could not forget its cookie", async () => {
    const state = { holdChecks: false, release: [] as (() => void)[], shops: 0 };
    const client = cloudClient({
      send: async (r) => {
        if (r.path === "/v1/web/shops") {
          state.shops += 1;
          if (state.holdChecks && state.shops > 1) await new Promise<void>((go) => state.release.push(go));
          return { status: 200, body: { shops: [{ id: "t_1", name: "B", ownerName: "F", role: "owner", you: "o-1", ready: true }] } };
        }
        return { status: 200, body: { signedOut: true } };
      },
      forget: async () => false,
    });
    const hook = renderHook(() => useCloudAccount(client, cloudEn, Date.now, async () => ({ ok: true, value: { on: false, bytes: 0 } })));
    await waitFor(() => expect(hook.result.current.phase.name).toBe("in"));
    state.holdChecks = true;
    act(() => void hook.result.current.check());
    await waitFor(() => expect(state.release.length).toBe(1));
    expect(hook.result.current.phase.name).toBe("checking");
    await act(async () => {
      await hook.result.current.signOut();
    });
    expect(hook.result.current.phase.name).not.toBe("checking");
    expect(hook.result.current.signOutError).not.toBeNull();
    await act(async () => state.release.splice(0).forEach((go) => go()));
  });
});
