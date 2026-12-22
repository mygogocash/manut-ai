// Settings › Storage and the offline copy (src/offline, item 345): off by default with chats in memory only, the switch
// (Face ID asked when it turns on; a closed sheet leaves it off), the size used, Clear, turning it off and signing out each
// deleting the copy, and the copy read back read-only with an "Offline, as of" line, where an ask is shown and never
// answerable and nothing can be sent. A host with no store draws nothing.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  cloudEn,
  entriesOf,
  keepRead,
  MobileHostProvider,
  offlineEn as w,
  scopeOf,
  sizeText,
  viewOf,
  type CloudTransport,
  type MobileHost,
  type OfflineEntry,
  type OfflineRefusal,
  type OfflineResult,
  type OfflineScope,
  type OfflineStatus,
  type OfflineStore,
} from "../src";
import { CloudAccount } from "../src/cloud/CloudAccount";
import { OfflineStorage } from "../src/offline/OfflineStorage";
import { clearScopedOffline, offlineErasures, offlineErasing, offlineWritesSettled } from "../src/offline/model";

const SCOPE: OfflineScope = { person: "owner-1", workspace: "t_1" };
const NOW = Date.UTC(2026, 11, 5, 9, 0);

/** The plugin's rules in memory: off by default, nothing kept while off, a key that Clear, turning off and signing out wipe,
 *  and every call written down. `refuse` makes the next Face ID sheet answer as a person closing it would. */
function memoryStore() {
  const state = { on: false, key: false, entries: [] as OfflineEntry[], scope: null as OfflineScope | null, savedAt: 0, refuse: null as OfflineRefusal | null };
  const calls: string[] = [];
  const bytes = () => (state.entries.length === 0 ? 0 : JSON.stringify(state.entries).length + 32);
  const status = (): OfflineResult<OfflineStatus> => ({ ok: true, value: { on: state.on, bytes: bytes() } });
  const refused = (): OfflineResult<never> | null => {
    if (!state.refuse) return null;
    const refusal = state.refuse;
    state.refuse = null;
    return { ok: false, refusal };
  };
  const forget = () => {
    state.entries = [];
    state.scope = null;
    state.key = false;
  };
  const store: OfflineStore = {
    status: async () => (calls.push("status"), status()),
    turnOn: async () => {
      calls.push("turnOn");
      const no = refused();
      if (no) return no;
      state.key = true;
      state.on = true;
      return status();
    },
    turnOff: async () => (calls.push("turnOff"), forget(), (state.on = false), status()),
    clear: async () => (calls.push("clear"), forget(), status()),
    put: async (scope, entries, now) => {
      calls.push("put");
      if (!state.on) return { ok: false, refusal: "off" };
      state.key = true;
      const kept = new Map((state.scope?.workspace === scope.workspace ? state.entries : []).map((e) => [`${e.kind}:${e.id}`, e]));
      for (const e of entries) kept.set(`${e.kind}:${e.id}`, e);
      state.entries = [...kept.values()].toSorted((a, b) => b.at - a.at);
      state.scope = scope;
      state.savedAt = now;
      return status();
    },
    read: async () => {
      calls.push("read");
      if (!state.on) return { ok: false, refusal: "off" };
      const no = refused();
      if (no) return no;
      return { ok: true, value: state.scope ? { scope: state.scope, savedAt: state.savedAt, entries: state.entries } : null };
    },
  };
  return { store, state, calls };
}

function show(store: OfflineStore | null, cloud: CloudTransport | null = null) {
  const host: MobileHost = { YourMac: () => null, offline: store, cloud };
  return render(
    <MobileHostProvider host={host}>
      <CloudAccount />
      <OfflineStorage clock={() => NOW} />
    </MobileHostProvider>,
  );
}

const READ = {
  threads: [{ id: "c1", title: "Restock jasmine rice", at: NOW - 60 * 60_000 }],
  messages: [
    { id: "m1", thread: "c1", from: "Fon", text: "We're low on rice.", at: NOW - 59 * 60_000 },
    { id: "m2", thread: "c1", from: "Manut", text: "I drafted an order for 20 bags.", at: NOW - 58 * 60_000 },
  ],
  feed: [
    // The fields a caller's object may carry beyond the page's own: none of them is kept.
    Object.assign({ id: "a1", text: "Pay ฿4,000.00 to Rice Co.?", at: NOW - 57 * 60_000, ask: true }, { optionId: "approve", seenRevision: 3, link: "https://x" }),
    { id: "f1", text: "Order 1043 shipped.", at: NOW - 30 * 60_000, ask: false },
  ],
};

describe("Settings › Storage", () => {
  it("draws nothing where the host has no store (the web, practice, no plugin)", () => {
    const { container } = show(null);
    expect(container.innerHTML).toBe("");
  });

  it("is off by default: chats live in memory only, and a read is not kept", async () => {
    const s = memoryStore();
    show(s.store);
    const toggle = await screen.findByRole("switch", { name: w.switchLabel });
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
    expect(screen.getByTestId("offline-memory-only").textContent).toBe(w.memoryOnly);
    expect(screen.queryByTestId("offline-used")).toBeNull();
    expect(screen.queryByRole("button", { name: w.clear })).toBeNull();
    // What the page reads while it is off goes nowhere: the store is asked whether it is on, and never handed it.
    expect(await keepRead(s.store, SCOPE, READ, NOW, w.reason)).toBe(false);
    expect(s.calls.filter((c) => c === "put")).toEqual([]);
    expect(s.state.entries).toEqual([]);
  });

  it("lets a put already sent finish before the settled signal, so a clear sent after it cannot be overtaken", async () => {
    const s = memoryStore();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow: OfflineStore = { ...s.store, put: async (...a) => (await gate, s.store.put(...a)) };
    s.state.on = true;
    const kept = keepRead(slow, SCOPE, READ, NOW, w.reason);
    let settled = false;
    await vi.waitFor(() => expect(s.calls).toContain("status"));
    // The write is in flight now: the signal must not come until it has answered.
    void offlineWritesSettled(slow).then(() => (settled = true));
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    release();
    expect(await kept).toBe(true);
    await vi.waitFor(() => expect(settled).toBe(true));
    expect(s.calls.indexOf("put")).toBeGreaterThan(-1);
  });

  it("turns on only past Face ID, then shows the size used and keeps what is read", async () => {
    const s = memoryStore();
    show(s.store);
    const toggle = await screen.findByRole("switch", { name: w.switchLabel });
    s.state.refuse = "cancelled";
    fireEvent.click(toggle);
    expect(await screen.findByText(w.cancelled)).toBeTruthy();
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(s.state.on).toBe(false);

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    expect(screen.queryByTestId("offline-memory-only")).toBeNull();
    expect(screen.getByTestId("offline-used").textContent).toBe(w.used("0 KB", "11.0 MB"));
    expect(await keepRead(s.store, SCOPE, READ, NOW, w.reason)).toBe(true);
    expect(s.state.entries.map((e) => e.id).toSorted()).toEqual(["a1", "c1", "f1", "m1", "m2"]);
    // Only the fields the offline page draws are kept: no option id, revision or link an ask's object carried.
    const kept = JSON.stringify(s.state.entries);
    for (const gone of ["optionId", "seenRevision", "https://x"]) expect(kept).not.toContain(gone);
  });

  it("shows the copy read-only, offline as of when it was kept, with an ask that cannot be answered", async () => {
    const s = memoryStore();
    s.state.on = true;
    await keepRead(s.store, SCOPE, READ, NOW - 5 * 60_000, w.reason);
    show(s.store);
    fireEvent.click(await screen.findByRole("button", { name: w.read }));
    const copy = await screen.findByTestId("offline-copy");
    expect(within(copy).getByTestId("offline-as-of").textContent).toContain(w.offlineAsOf("5 min ago"));
    expect(within(copy).getByText(w.readOnly)).toBeTruthy();
    // The feed, newest first, the ask with the line that it is answered online.
    const feed = within(copy).getByTestId("offline-feed");
    expect(within(feed).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      `Order 1043 shipped.30 min ago`,
      `Pay ฿4,000.00 to Rice Co.?57 min ago · ${w.askOffline}`,
    ]);
    // The chat with its messages, oldest first.
    const threads = within(copy).getByTestId("offline-threads");
    expect(threads.textContent).toContain("Restock jasmine rice");
    expect(threads.textContent!.indexOf("low on rice")).toBeLessThan(threads.textContent!.indexOf("drafted an order"));
    // Nothing to act with: no box to type in, no option, and Close is its only button.
    expect(copy.querySelectorAll("input, textarea, select, form, a[href]")).toHaveLength(0);
    expect(within(copy).getAllByRole("button").map((b) => b.textContent)).toEqual([w.close]);
    const before = [...s.calls];
    fireEvent.click(within(copy).getByRole("button", { name: w.close }));
    expect(screen.queryByTestId("offline-copy")).toBeNull();
    // Closing it sent nothing and queued nothing.
    expect(s.calls).toEqual(before);
  });

  it("says when nothing is kept yet, and when the copy could not be opened", async () => {
    const s = memoryStore();
    s.state.on = true;
    show(s.store);
    fireEvent.click(await screen.findByRole("button", { name: w.read }));
    expect(await screen.findByText(w.nothingKept)).toBeTruthy();
    s.state.refuse = "locked";
    fireEvent.click(screen.getByRole("button", { name: w.read }));
    expect(await screen.findByText(w.locked)).toBeTruthy();
    expect(screen.queryByTestId("offline-copy")).toBeNull();
  });

  it("Clear deletes the copy and its key, and keeps the switch on", async () => {
    const s = memoryStore();
    s.state.on = true;
    await keepRead(s.store, SCOPE, READ, NOW, w.reason);
    show(s.store);
    fireEvent.click(await screen.findByRole("button", { name: w.read }));
    await screen.findByTestId("offline-copy");
    const clear = screen.getByRole("button", { name: w.clear });
    await waitFor(() => expect(clear.hasAttribute("disabled")).toBe(false));
    fireEvent.click(clear);
    expect(await screen.findByText(w.cleared)).toBeTruthy();
    expect(s.state).toMatchObject({ on: true, key: false, entries: [], scope: null });
    expect(screen.queryByTestId("offline-copy")).toBeNull();
    expect(screen.getByTestId("offline-used").textContent).toBe(w.used("0 KB", "11.0 MB"));
  });

  it("turning it off deletes the copy and wipes its key, and says chats live in memory again", async () => {
    const s = memoryStore();
    s.state.on = true;
    await keepRead(s.store, SCOPE, READ, NOW, w.reason);
    show(s.store);
    const toggle = await screen.findByRole("switch", { name: w.switchLabel });
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
    expect(s.calls).toContain("turnOff");
    expect(s.state).toMatchObject({ on: false, key: false, entries: [], scope: null });
    expect(screen.getByTestId("offline-memory-only")).toBeTruthy();
  });
});

describe("signing out", () => {
  const WORKSPACES = { shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "owner-1", ready: true }] };

  function cloud(signOut: () => { status: number; body: unknown } | { error: "offline" }, signedIn = true) {
    const jar = { signedIn };
    const transport: CloudTransport = {
      send: async (request) => {
        if (request.path === "/v1/web/shops") return jar.signedIn ? { status: 200, body: WORKSPACES } : { status: 401, body: { error: "signed_out" } };
        if (request.path === "/v1/web/sign-out") return signOut();
        return { error: "failed" };
      },
      forget: async () => ((jar.signedIn = false), true),
      mayHaveSession: async () => jar.signedIn,
    };
    return { transport, jar };
  }

  it("deletes the copy and wipes its key", async () => {
    const s = memoryStore();
    s.state.on = true;
    await keepRead(s.store, SCOPE, READ, NOW, w.reason);
    show(s.store, cloud(() => ({ status: 200, body: { signedOut: true } })).transport);
    fireEvent.click(await screen.findByRole("button", { name: cloudEn.signOut }));
    await screen.findByRole("button", { name: cloudEn.start });
    await waitFor(() => expect(s.calls).toContain("clear"));
    expect(s.state).toMatchObject({ key: false, entries: [], scope: null });
  });

  it("keeps the copy when the sign-out did not happen (offline, still signed in)", async () => {
    const s = memoryStore();
    s.state.on = true;
    await keepRead(s.store, SCOPE, READ, NOW, w.reason);
    show(s.store, cloud(() => ({ error: "offline" })).transport);
    fireEvent.click(await screen.findByRole("button", { name: cloudEn.signOut }));
    expect(await screen.findByText(cloudEn.signOutOffline)).toBeTruthy();
    expect(s.calls).not.toContain("clear");
    expect(s.state.entries).toHaveLength(5);
  });

  it("deletes the copy when the API says the session has ended", async () => {
    const s = memoryStore();
    s.state.on = true;
    await keepRead(s.store, SCOPE, READ, NOW, w.reason);
    const c = cloud(() => ({ status: 200, body: {} }));
    // The jar still says it may hold one, but the API has ended it.
    c.transport.send = async () => ({ status: 401, body: { error: "signed_out" } });
    await act(async () => void show(s.store, c.transport));
    await screen.findByRole("button", { name: cloudEn.start });
    await waitFor(() => expect(s.calls).toContain("clear"));
    expect(s.state.entries).toEqual([]);
  });
});

describe("the copy's model", () => {
  it("reads a copy back field by field and leaves out what it cannot draw", () => {
    const good = entriesOf(READ);
    const view = viewOf({
      savedAt: NOW,
      entries: [
        ...good,
        { kind: "feed", id: "bad-json", at: 1, body: "{" },
        { kind: "feed", id: "no-text", at: 1, body: JSON.stringify({ words: "x" }) },
        { kind: "message", id: "orphan", at: 1, body: JSON.stringify({ thread: "gone", from: "x", text: "y" }) },
        { kind: "thread", id: "", at: 1, body: JSON.stringify({ title: "no id" }) },
      ],
    });
    expect(view.feed.map((f) => f.id)).toEqual(["f1", "a1"]);
    expect(view.feed.find((f) => f.id === "a1")).toEqual({ id: "a1", text: READ.feed[0]!.text, at: READ.feed[0]!.at, ask: true });
    expect(view.threads.map((t) => [t.id, t.messages.map((m) => m.id)])).toEqual([["c1", ["m1", "m2"]]]);
  });

  it("keeps nothing without a store, a scope or anything whole to keep", async () => {
    const s = memoryStore();
    s.state.on = true;
    expect(await keepRead(null, SCOPE, READ, NOW, w.reason)).toBe(false);
    expect(await keepRead(s.store, null, READ, NOW, w.reason)).toBe(false);
    expect(await keepRead(s.store, { person: "", workspace: "t" }, READ, NOW, w.reason)).toBe(false);
    expect(await keepRead(s.store, SCOPE, { threads: [{ id: "", title: "x", at: 1 }] }, NOW, w.reason)).toBe(false);
    expect(s.calls).not.toContain("put");
  });

  it("takes the first workspace that names the person as the copy's scope", () => {
    expect(scopeOf([{ id: "t_0", you: null }, { id: "t_1", you: "owner-1" }])).toEqual(SCOPE);
    expect(scopeOf([{ id: "t_0", you: null }])).toBeNull();
    expect(scopeOf([])).toBeNull();
  });

  it("says sizes as Storage shows them", () => {
    expect(sizeText(0)).toBe("0 KB");
    expect(sizeText(10)).toBe("1 KB");
    expect(sizeText(200 * 1024)).toBe("200 KB");
    expect(sizeText(11 * 1024 * 1024)).toBe("11.0 MB");
  });
});

describe("review answers on pull request 557", () => {
  it("counts an id's UTF-8 bytes as the plugin does, so one long id never drops the batch", () => {
    const kept = (id: string) => entriesOf({ threads: [{ id, title: "x", at: 1 }] }).length;
    expect(kept("a".repeat(200))).toBe(1);
    expect(kept("é".repeat(100))).toBe(1);
    // 101 é is 101 UTF-16 units but 202 bytes, which the native side refuses.
    expect(kept("é".repeat(101))).toBe(0);
  });

  it("offers Clear while the copy is on and holds no bytes, since its key exists", async () => {
    const s = memoryStore();
    show(s.store);
    fireEvent.click(await screen.findByRole("switch", { name: w.switchLabel }));
    const clear = await screen.findByRole("button", { name: w.clear });
    await waitFor(() => expect(clear.hasAttribute("disabled")).toBe(false));
    fireEvent.click(clear);
    await waitFor(() => expect(s.calls).toContain("clear"));
    expect(s.state.key).toBe(false);
  });

  it("does not call a store that cannot say its status off: it offers a retry and a turn-off", async () => {
    const s = memoryStore();
    s.state.on = true;
    let refuse = true;
    const store: OfflineStore = {
      ...s.store,
      status: async () => (refuse ? { ok: false, refusal: "failed" } : { ok: true, value: { on: s.state.on, bytes: 0 } }),
    };
    show(store);
    expect(await screen.findByTestId("offline-unknown")).toBeTruthy();
    expect(screen.queryByTestId("offline-memory-only")).toBeNull();
    refuse = false;
    fireEvent.click(screen.getByTestId("offline-retry"));
    await waitFor(() => expect(screen.queryByTestId("offline-unknown")).toBeNull());
    expect(screen.getByRole("switch", { name: w.switchLabel }).getAttribute("aria-checked")).toBe("true");
  });

  it("turns the copy off from the unknown state", async () => {
    const s = memoryStore();
    s.state.on = true;
    const store: OfflineStore = { ...s.store, status: async () => ({ ok: false, refusal: "failed" }) };
    show(store);
    fireEvent.click(await screen.findByTestId("offline-turn-off"));
    await waitFor(() => expect(s.calls).toContain("turnOff"));
    expect(s.state.on).toBe(false);
  });

  it("ignores a status answer that a turn-off has since superseded", async () => {
    const s = memoryStore();
    s.state.on = true;
    let late: (() => void) | null = null;
    let calls = 0;
    const store: OfflineStore = {
      ...s.store,
      status: () => {
        calls += 1;
        if (calls === 1) return Promise.resolve({ ok: false, refusal: "failed" });
        // The retry's reading was taken while the copy was on, and arrives after Turn off has finished.
        return new Promise((resolve) => (late = () => resolve({ ok: true, value: { on: true, bytes: 0 } })));
      },
    };
    show(store);
    fireEvent.click(await screen.findByTestId("offline-retry"));
    await waitFor(() => expect(late).not.toBeNull());
    fireEvent.click(screen.getByTestId("offline-turn-off"));
    await waitFor(() => expect(s.state.on).toBe(false));
    await waitFor(() => expect(screen.getByTestId("offline-switch").getAttribute("aria-checked")).toBe("false"));
    await act(async () => late?.());
    expect(screen.getByRole("switch", { name: w.switchLabel }).getAttribute("aria-checked")).toBe("false");
  });

  it("does not start a status read while a turn-off is still pending", async () => {
    const s = memoryStore();
    s.state.on = true;
    let reads = 0;
    let finish: (() => void) | null = null;
    const store: OfflineStore = {
      ...s.store,
      status: () => {
        reads += 1;
        // Every read, the retry's included, would see the copy still on.
        return Promise.resolve(reads === 1 ? { ok: false, refusal: "failed" } : { ok: true, value: { on: true, bytes: 0 } });
      },
      turnOff: () => new Promise((resolve) => (finish = () => resolve({ ok: true, value: { on: false, bytes: 0 } }))),
    };
    show(store);
    fireEvent.click(await screen.findByTestId("offline-turn-off"));
    await waitFor(() => expect(finish).not.toBeNull());
    const retry = screen.getByTestId("offline-retry");
    expect(retry.hasAttribute("disabled")).toBe(true);
    fireEvent.click(retry);
    expect(reads).toBe(1);
    await act(async () => finish?.());
    await waitFor(() => expect(screen.getByTestId("offline-switch").getAttribute("aria-checked")).toBe("false"));
    expect(reads).toBe(1);
  });

  it("still wipes the copy when the workspace check answers signed out after the card has gone", async () => {
    const s = memoryStore();
    s.state.on = true;
    await keepRead(s.store, SCOPE, READ, NOW, w.reason);
    let answer: (() => void) | null = null;
    const transport: CloudTransport = {
      send: () => new Promise((resolve) => (answer = () => resolve({ status: 401, body: { error: "signed_out" } }))),
      forget: async () => true,
      mayHaveSession: async () => true,
    };
    const view = show(s.store, transport);
    await waitFor(() => expect(answer).not.toBeNull());
    view.unmount();
    await act(async () => answer?.());
    await waitFor(() => expect(s.calls).toContain("clear"));
    expect(s.state).toMatchObject({ key: false, entries: [] });
  });

  it("still wipes the copy when a dropped sign-out had emptied the jar and the card has gone", async () => {
    const s = memoryStore();
    s.state.on = true;
    await keepRead(s.store, SCOPE, READ, NOW, w.reason);
    const jar = { signedIn: true };
    let drop: (() => void) | null = null;
    const transport: CloudTransport = {
      send: (request) =>
        request.path === "/v1/web/shops"
          ? Promise.resolve({ status: 200, body: { shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "owner-1", ready: true }] } })
          : new Promise((resolve) => (drop = () => ((jar.signedIn = false), resolve({ error: "offline" })))),
      forget: async () => true,
      mayHaveSession: async () => jar.signedIn,
    };
    const view = show(s.store, transport);
    fireEvent.click(await screen.findByRole("button", { name: cloudEn.signOut }));
    await waitFor(() => expect(drop).not.toBeNull());
    view.unmount();
    await act(async () => drop?.());
    await waitFor(() => expect(s.calls).toContain("clear"));
    expect(s.state.entries).toEqual([]);
  });

  it("deletes the copy when the server ended the session though this device could not forget its cookie", async () => {
    const s = memoryStore();
    s.state.on = true;
    await keepRead(s.store, SCOPE, READ, NOW, w.reason);
    const transport: CloudTransport = {
      send: async (request) =>
        request.path === "/v1/web/shops"
          ? { status: 200, body: { shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "owner-1", ready: true }] } }
          : { status: 200, body: {} },
      forget: async () => false,
      mayHaveSession: async () => true,
    };
    show(s.store, transport);
    fireEvent.click(await screen.findByRole("button", { name: cloudEn.signOut }));
    // The server ended the session, so the card is the signed-out one at once and does not say "still signed in"
    // (CodeRabbit on #571).
    expect(await screen.findByTestId("cloud-start")).toBeTruthy();
    expect(screen.queryByText(cloudEn.signOutFailed)).toBeNull();
    expect(screen.getByText(cloudEn.signOutEnded)).toBeTruthy();
    await waitFor(() => expect(s.calls).toContain("clear"));
    expect(s.state.entries).toEqual([]);
  });

  it("serializes clearScopedOffline with matching-scope keepRead writes so older reads never restore the copy", async () => {
    // 1. keepRead paused inside status() before clearScopedOffline: clearScopedOffline invalidates it before put() runs.
    const s1 = memoryStore();
    s1.state.on = true;
    await keepRead(s1.store, SCOPE, READ, NOW, w.reason);
    let releaseStatus!: () => void;
    let enteredStatus!: () => void;
    const statusEntered = new Promise<void>((r) => (enteredStatus = r));
    const statusGate = new Promise<void>((r) => (releaseStatus = r));
    const store1: OfflineStore = {
      ...s1.store,
      status: async () => {
        enteredStatus();
        await statusGate;
        return { ok: true, value: { on: s1.state.on, bytes: 0 } };
      },
      clearScope: async (scope) => {
        s1.calls.push(`clearScope:${scope.workspace}:${scope.person ?? ""}`);
        if (s1.state.scope?.workspace === scope.workspace && (scope.person === null || s1.state.scope.person === scope.person)) {
          return s1.store.clear();
        }
        return { ok: true, value: { on: s1.state.on, bytes: 0 } };
      },
    };
    const staleRead = keepRead(store1, SCOPE, READ, NOW + 1, w.reason);
    await statusEntered;
    const cleared1 = clearScopedOffline(store1, SCOPE.person, SCOPE.workspace);
    releaseStatus();
    expect(await staleRead).toBe(false);
    expect(await cleared1).toEqual({ ok: true });
    expect(s1.state.entries).toEqual([]);

    // 2. keepRead already inside put() when clearScopedOffline is called: clearScopedOffline waits for put() to settle, then clears.
    const s2 = memoryStore();
    s2.state.on = true;
    let releasePut!: () => void;
    let enteredPut!: () => void;
    const putEntered = new Promise<void>((r) => (enteredPut = r));
    const putGate = new Promise<void>((r) => (releasePut = r));
    const store2: OfflineStore = {
      ...s2.store,
      put: async (scope, entries, now, reason) => {
        enteredPut();
        await putGate;
        return s2.store.put(scope, entries, now, reason);
      },
      clearScope: async (scope) => {
        s2.calls.push(`clearScope:${scope.workspace}:${scope.person ?? ""}`);
        if (s2.state.scope?.workspace === scope.workspace && (scope.person === null || s2.state.scope.person === scope.person)) {
          return s2.store.clear();
        }
        return { ok: true, value: { on: s2.state.on, bytes: 0 } };
      },
    };
    const inFlightPut = keepRead(store2, SCOPE, READ, NOW + 2, w.reason);
    await putEntered;
    let clearFinished = false;
    const cleared2 = clearScopedOffline(store2, SCOPE.person, SCOPE.workspace).then((res) => {
      clearFinished = true;
      return res;
    });
    await Promise.resolve();
    expect(clearFinished).toBe(false);
    releasePut();
    await inFlightPut;
    expect(await cleared2).toEqual({ ok: true });
    expect(s2.state.entries).toEqual([]);

    // 3. Another workspace's in-flight put() settles first and protects its copy from an earlier workspace's clearScopedOffline.
    const s3 = memoryStore();
    s3.state.on = true;
    const otherScope: OfflineScope = { person: "owner-1", workspace: "t_2" };
    let clearCalled = false;
    let enteredOtherPut!: () => void;
    let releaseOtherPut!: () => void;
    const otherPutEntered = new Promise<void>((r) => (enteredOtherPut = r));
    const otherPutGate = new Promise<void>((r) => (releaseOtherPut = r));
    const store3: OfflineStore = {
      ...s3.store,
      put: async (scope, entries, now, reason) => {
        enteredOtherPut();
        await otherPutGate;
        return s3.store.put(scope, entries, now, reason);
      },
      clearScope: async () => {
        clearCalled = true;
        return { ok: true, value: { on: true, bytes: 0 } };
      },
    };
    const otherWrite = keepRead(store3, otherScope, READ, NOW + 3, w.reason);
    await otherPutEntered;
    const clearedOther = clearScopedOffline(store3, SCOPE.person, SCOPE.workspace);
    releaseOtherPut();
    expect(await otherWrite).toBe(true);
    expect(await clearedOther).toEqual({ ok: true });
    expect(clearCalled).toBe(false);
    expect(s3.state.scope).toEqual(otherScope);
    expect(s3.state.entries.length).toBeGreaterThan(0);

    // 4. keepRead for workspace B queued beside workspace A (or started with a pre-clear `since` on another workspace)
    //    STILL completes put() when clearScopedOffline clears workspace A, while workspace A's read is dropped and global
    //    offlineErasing drops every workspace.
    const s4 = memoryStore();
    s4.state.on = true;
    const scopeA = SCOPE;
    const scopeB: OfflineScope = { person: "owner-1", workspace: "t_2" };
    let enteredStatusA!: () => void;
    let releaseStatusA!: () => void;
    const statusAEntered = new Promise<void>((r) => (enteredStatusA = r));
    const statusAGate = new Promise<void>((r) => (releaseStatusA = r));
    let statusCalls = 0;
    const store4: OfflineStore = {
      ...s4.store,
      status: async () => {
        statusCalls += 1;
        if (statusCalls === 1) {
          enteredStatusA();
          await statusAGate;
        }
        return { ok: true, value: { on: s4.state.on, bytes: 0 } };
      },
      clearScope: async (scope) => {
        if (s4.state.scope?.workspace === scope.workspace && (scope.person === null || s4.state.scope.person === scope.person)) {
          return s4.store.clear();
        }
        return { ok: true, value: { on: s4.state.on, bytes: 0 } };
      },
    };
    const sinceBeforeClear = offlineErasures(store4);
    const readA = keepRead(store4, scopeA, READ, NOW + 4, w.reason, sinceBeforeClear);
    await statusAEntered;
    const readBQueued = keepRead(store4, scopeB, READ, NOW + 5, w.reason, sinceBeforeClear);
    const clearedA = clearScopedOffline(store4, scopeA.person, scopeA.workspace);
    releaseStatusA();
    expect(await readA).toBe(false);
    expect(await readBQueued).toBe(true);
    expect(await clearedA).toEqual({ ok: true });
    expect(s4.state.scope).toEqual(scopeB);
    expect(s4.state.entries.length).toBeGreaterThan(0);

    // Even a read for workspace B whose `since` was captured before clearScopedOffline(A) still reaches put() afterwards.
    const readBAfter = await keepRead(store4, scopeB, READ, NOW + 6, w.reason, sinceBeforeClear);
    expect(readBAfter).toBe(true);

    // Global offlineErasing still drops pending reads across all workspaces.
    let enteredGlobalB!: () => void;
    let releaseGlobalB!: () => void;
    const globalBEntered = new Promise<void>((r) => (enteredGlobalB = r));
    const globalBGate = new Promise<void>((r) => (releaseGlobalB = r));
    const store5: OfflineStore = {
      ...s4.store,
      status: async () => {
        enteredGlobalB();
        await globalBGate;
        return { ok: true, value: { on: s4.state.on, bytes: 0 } };
      },
    };
    const readGlobalB = keepRead(store5, scopeB, READ, NOW + 6, w.reason);
    await globalBEntered;
    offlineErasing(store5);
    releaseGlobalB();
    expect(await readGlobalB).toBe(false);
  });
});
