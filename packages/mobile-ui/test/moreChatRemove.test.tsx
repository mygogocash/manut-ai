// Item 339c (#1010): Remove on a chat in More.
// Verifies MoreHub's workspace cloud chat list reuses the exact Drawer row menu (ChatItem), settle-once approval-core
// RemoveChatSheet flow, pending/uncertain step-3 reconciliation, owner-vs-helper scoping, offline refusal, tablet live-region
// deduplication, focus restoration on every close/removal/switch path, and zero regression to Drawer removal.
import { InMemoryApprovalStore, encodeDecision, encodeRequest } from "@manut/approval-core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MobileHostProvider,
  cloudReadsEn,
  createCloudControlsFactory,
  practiceBackend,
  removeChatEn,
  type CloudReply,
  type CloudRequest,
  type CloudTransport,
  type MobileHost,
  type OfflineEntry,
  type OfflineScope,
  type OfflineStatus,
  type OfflineStore,
} from "../src";
import { PhoneFrame } from "../src/frame";
import { MoreHub, type MoreCloudChats, type MoreTile } from "../src/more";
import { createMemoryPrefsStore } from "../src/prefsSchema";
import { moreWordsOf } from "../src/strings/frame";
import { phoneStrings, phoneWords } from "./words";

const T0 = Date.UTC(2026, 11, 20, 4, 0, 0);
const iso = (ms: number) => new Date(ms).toISOString();
const f = phoneWords.frame;
const moreWords = moreWordsOf(f);
const NoMac = () => null;

const originalMatchMedia = window.matchMedia;
function stubMedia(wide: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("min-width") ? wide : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function setOnline(value: boolean) {
  Object.defineProperty(window.navigator, "onLine", { value, configurable: true });
  window.dispatchEvent(new Event(value ? "online" : "offline"));
}

function sampleTiles(open: (id: string) => void = vi.fn()): MoreTile[] {
  return [
    { id: "needs", title: f["phone.needsYou"], hue: "arm", icon: <i />, open: () => open("needs") },
    { id: "machines", title: f["phone.yourMac"], hue: "kit", icon: <i />, open: () => open("machines") },
    { id: "shops", title: "Workspaces", hue: "nok", icon: <i />, open: () => open("shops") },
  ];
}

function fakeOffline(): { store: OfflineStore; clear: ReturnType<typeof vi.fn>; clearScope: ReturnType<typeof vi.fn> } {
  let kept: OfflineEntry[] = [];
  let savedScope: OfflineScope | null = null;
  let on = true;
  const statusOf = (): OfflineStatus => ({ on, bytes: kept.length * 10 });
  const clear = vi.fn(async () => {
    kept = [];
    savedScope = null;
    return { ok: true as const, value: statusOf() };
  });
  const clearScope = vi.fn(async () => {
    kept = [];
    savedScope = null;
    return { ok: true as const, value: statusOf() };
  });
  const store: OfflineStore = {
    status: async () => ({ ok: true, value: statusOf() }),
    turnOn: async () => {
      on = true;
      return { ok: true, value: statusOf() };
    },
    turnOff: async () => {
      on = false;
      kept = [];
      savedScope = null;
      return { ok: true, value: statusOf() };
    },
    put: async (scope, entries) => {
      savedScope = scope;
      kept = [...entries];
      return { ok: true, value: statusOf() };
    },
    read: async () => ({ ok: true, value: savedScope ? { scope: savedScope, savedAt: T0, entries: kept } : null }),
    clear,
    clearScope,
  };
  return { store, clear, clearScope };
}

interface ThreadSeed {
  id: string;
  title: string;
}

function cloudServer(opts: {
  role?: "owner" | "helper";
  threads?: ThreadSeed[];
  workspaces?: { id: string; name: string; role: "owner" | "helper"; threads: ThreadSeed[] }[];
  dropStep3?: boolean;
  serverDeletesOnDrop?: boolean;
  probeOverride?: (threadId: string, count: number) => CloudReply | null;
  threadsStatus?: number;
} = {}) {
  const role = opts.role ?? "owner";
  const shops = opts.workspaces ?? [
    {
      id: "t_1",
      name: "Northlight Studio",
      role,
      threads: opts.threads ?? [
        { id: "cht-1", title: "Restock jasmine rice" },
        { id: "cht-2", title: "Confirm Friday shift" },
      ],
    },
  ];
  const byShop = new Map(shops.map((s) => [s.id, { ...s, threads: [...s.threads] }]));
  const sent: CloudRequest[] = [];
  const store = new InMemoryApprovalStore({ now: () => T0 });
  const asks = new Map<string, { shop: string; threadId: string; title: string; spent: boolean }>();
  let seq = 0;
  let probeCount = 0;
  let threadsStatus = opts.threadsStatus ?? 200;

  const transport: CloudTransport = {
    send: async (r: CloudRequest): Promise<CloudReply> => {
      sent.push(r);
      const shopId = String(r.query?.shop ?? (r.body as { shop?: string } | undefined)?.shop ?? shops[0]!.id);
      const shop = byShop.get(shopId) ?? shops[0]!;
      const key = `${r.method} ${r.path}`;
      if (key === "POST /v1/web/shops") {
        return {
          status: 200,
          body: {
            shops: shops.map((s) => ({
              id: s.id,
              name: s.name,
              ownerName: "Fon",
              role: s.role,
              you: s.role === "owner" ? "o-1" : "h-1",
              ready: true,
            })),
          },
        };
      }
      if (key === "GET /v1/web/chat/threads") {
        if (shop.role !== "owner") return { status: 403, body: { error: "owner_only" } };
        if (threadsStatus !== 200) return { status: threadsStatus, body: { error: "unavailable" } };
        return {
          status: 200,
          body: {
            threads: [
              ...shop.threads.map((t, i) => ({
                id: t.id,
                title: t.title,
                createdAt: iso(T0 - (i + 2) * 60_000),
                updatedAt: iso(T0 - (i + 1) * 60_000),
                messageCount: 2,
              })),
              { id: `cmp-${shop.id}`, title: "Live", createdAt: iso(T0), updatedAt: iso(T0), messageCount: 1, companion: true, segment: 1 },
            ],
          },
        };
      }
      if (key === "GET /v1/web/chat/companion") {
        return { status: 200, body: { current: { id: `cmp-${shop.id}`, segment: 1, companion: true }, earlier: [] } };
      }
      if (r.method === "GET" && r.path.startsWith("/v1/web/chat/threads/")) {
        const tid = r.path.slice("/v1/web/chat/threads/".length);
        if (tid.startsWith("cmp-")) {
          return { status: 200, body: { thread: { id: tid }, messages: [{ id: "m1", from: "buddy", text: "Hello", at: iso(T0) }], next: null } };
        }
        probeCount += 1;
        if (opts.probeOverride) {
          const custom = opts.probeOverride(tid, probeCount);
          if (custom) return custom;
        }
        const found = shop.threads.find((t) => t.id === tid);
        if (!found) return { status: 404, body: { error: "thread_not_found" } };
        return {
          status: 200,
          body: {
            thread: { id: found.id, title: found.title },
            messages: [{ id: `m-${found.id}`, from: "buddy", text: `Body of ${found.title}`, at: iso(T0 - 30_000) }],
            next: null,
          },
        };
      }
      if (key === "GET /v1/web/feed") return { status: 200, body: { posts: [], next: null } };
      if (key === "GET /v1/web/approvals") return { status: 200, body: { state: r.query?.state ?? "open", approvals: [] } };
      if (key === "GET /v1/web/chat-links") return { status: 200, body: { publishing: "on", links: [] } };
      if (key === "POST /v1/web/chat-links/ask") {
        const body = r.body as { thread: string };
        const found = shop.threads.find((t) => t.id === body.thread);
        return {
          status: 200,
          body: {
            request: {
              id: "share-ask-1",
              revision: 1,
              expiresAt: T0 + 600_000,
              kind: "public_post",
              detail: {
                action: "chat.link.create",
                threadId: body.thread,
                title: found?.title ?? "Chat",
                includeDetails: false,
                messages: 1,
                copiesNewest: 200,
                linkLastsMs: 7 * 24 * 3600_000,
              },
            },
          },
        };
      }
      if (key === "POST /v1/web/chat/threads/removal") {
        if (shop.role !== "owner") return { status: 403, body: { error: "owner_only" } };
        const body = r.body as { shop: string; id: string; title: string };
        const target = shop.threads.find((t) => t.id === body.id);
        if (!target) return { status: 404, body: { error: "thread_not_found" } };
        if (target.title !== body.title) return { status: 409, body: { error: "thread_changed" } };
        const id = `rem-${++seq}`;
        const opened = await store.open({
          id,
          kind: "command",
          options: [
            { id: "remove", label: "Remove conversation", effect: "approve" },
            { id: "keep", label: "Cancel", effect: "decline" },
          ],
          expiresAt: T0 + 10 * 60_000,
          detail: { action: "chat.thread.remove", tenant: shop.id, shopName: shop.name, threadId: body.id, title: body.title },
        });
        if (!opened.ok) return { status: 409, body: { error: "approval_mismatch" } };
        asks.set(id, { shop: shop.id, threadId: body.id, title: body.title, spent: false });
        return { status: 200, body: { request: encodeRequest(opened.request) } };
      }
      if (key === "POST /v1/web/chat/threads/removal/decision") {
        if (shop.role !== "owner") return { status: 403, body: { error: "owner_only" } };
        const body = r.body as { approval: string; seenRevision: number; approve: boolean };
        const decided = await store.decide(
          {
            requestId: body.approval,
            optionId: body.approve ? "remove" : "keep",
            seenRevision: body.seenRevision,
            decidedBy: "o-1",
            role: "owner",
          },
          { running: {} },
        );
        if (!decided.ok) return { status: 409, body: { error: decided.refused === "expired" ? "approval_expired" : decided.refused } };
        return { status: 200, body: { decision: encodeDecision(decided.decision) } };
      }
      if (key === "POST /v1/web/chat/threads/remove") {
        if (shop.role !== "owner") return { status: 403, body: { error: "owner_only" } };
        const body = r.body as { id: string; approval: string };
        const entry = asks.get(body.approval);
        if (!entry || entry.threadId !== body.id) return { status: 404, body: { error: "approval_not_found" } };
        if (entry.spent) return { status: 409, body: { error: "approval_consumed" } };
        entry.spent = true;
        if (opts.dropStep3) {
          if (opts.serverDeletesOnDrop) {
            shop.threads = shop.threads.filter((t) => t.id !== body.id);
          }
          return { error: "offline" };
        }
        shop.threads = shop.threads.filter((t) => t.id !== body.id);
        return { status: 200, body: { removed: true, id: body.id } };
      }
      return { status: 404, body: { error: "not_found" } };
    },
    forget: async () => true,
    mayHaveSession: async () => true,
  };

  return {
    transport,
    sent,
    paths: () => sent.map((r) => `${r.method} ${r.path}`),
    setThreadsStatus: (code: number) => {
      threadsStatus = code;
    },
    removeThreadOnServer: (shopId: string, tid: string) => {
      const s = byShop.get(shopId);
      if (s) s.threads = s.threads.filter((t) => t.id !== tid);
    },
  };
}

function renderFrame(transport: CloudTransport, offline?: OfflineStore, prefs = createMemoryPrefsStore()) {
  const host: MobileHost = { YourMac: NoMac, prefs, cloud: transport, ...(offline ? { offline } : {}) };
  return render(
    <MobileHostProvider host={host}>
      <PhoneFrame s={phoneStrings()} words={phoneWords} backend={practiceBackend({ paired: false })} practice={false} clock={() => T0} />
    </MobileHostProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(async () => {
  cleanup();
  await act(async () => {
    await Promise.resolve();
  });
  window.matchMedia = originalMatchMedia;
  localStorage.clear();
  sessionStorage.clear();
  setOnline(true);
});

describe("MoreHub cloud chats section (item 339c)", () => {
  const baseChats = [
    { id: "cht-1", title: "Restock jasmine rice" },
    { id: "cht-2", title: "Confirm Friday shift" },
  ];

  function drawMore(cloud?: MoreCloudChats | null, store = createMemoryPrefsStore()) {
    return render(
      <MobileHostProvider host={{ YourMac: NoMac, prefs: store }}>
        <MoreHub words={moreWords} tiles={sampleTiles()} cloud={cloud} />
      </MobileHostProvider>,
    );
  }

  it("omits the cloud chats section when cloud is null or empty with no error or pending state", () => {
    const { rerender } = drawMore(null);
    expect(screen.queryByTestId("more-cloud-chats")).toBeNull();
    rerender(
      <MobileHostProvider host={{ YourMac: NoMac, prefs: createMemoryPrefsStore() }}>
        <MoreHub words={moreWords} tiles={sampleTiles()} cloud={{ where: cloudReadsEn.inCloud, chats: [], open: vi.fn() }} />
      </MobileHostProvider>,
    );
    expect(screen.queryByTestId("more-cloud-chats")).toBeNull();
  });

  it("renders workspace cloud chats with the shared row menu (Remove and Share), opens on tap, and never says shop", () => {
    const open = vi.fn();
    const remove = vi.fn();
    const share = vi.fn();
    drawMore({ where: cloudReadsEn.inCloud, chats: baseChats, open, remove, share, workspace: "ws-1" });

    const section = screen.getByTestId("more-cloud-chats");
    expect(within(section).getByRole("heading", { level: 2, name: "Chats" })).toBeTruthy();
    expect(section.textContent).not.toMatch(/shop/i);

    const rows = within(section).getAllByTestId("more-cloud-chat");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.getAttribute("data-actions")).toBe("2");

    // Tapping opens the chat.
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /^Restock jasmine rice/ }));
    expect(open).toHaveBeenCalledWith("cht-1");

    // ArrowLeft opens the tray and focuses the first enabled action; Escape closes and returns focus to the row.
    const rowBtn = within(rows[0]!).getByRole("button", { name: /^Restock jasmine rice/ });
    rowBtn.focus();
    fireEvent.keyDown(rows[0]!, { key: "ArrowLeft" });
    expect(rows[0]!.getAttribute("data-open")).toBe("true");
    expect(document.activeElement).toBe(within(rows[0]!).getByTestId("more-chat-share"));

    fireEvent.keyDown(rows[0]!, { key: "Escape" });
    expect(rows[0]!.hasAttribute("data-open")).toBe(false);
    expect(document.activeElement).toBe(rowBtn);

    // Actions SR button opens the tray; clicking Remove invokes the removal handler with the exact chat.
    fireEvent.click(within(rows[0]!).getByRole("button", { name: "Actions for Restock jasmine rice" }));
    fireEvent.click(within(rows[0]!).getByTestId("more-chat-remove"));
    expect(remove).toHaveBeenCalledWith({ id: "cht-1", title: "Restock jasmine rice" });
  });

  it("restores focus when switching open swipe trays between two rows in More", () => {
    drawMore({ where: cloudReadsEn.inCloud, chats: baseChats, open: vi.fn(), remove: vi.fn(), workspace: "ws-1" });
    const rows = screen.getAllByTestId("more-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: "Actions for Restock jasmine rice" }));
    const firstRemove = within(rows[0]!).getByTestId("more-chat-remove");
    expect(document.activeElement).toBe(firstRemove);

    // Opening the second row's tray moves focus out of the first tray before setting it inert.
    fireEvent.click(within(rows[1]!).getByRole("button", { name: "Actions for Confirm Friday shift" }));
    expect(rows[0]!.hasAttribute("data-open")).toBe(false);
    expect(rows[1]!.getAttribute("data-open")).toBe("true");
    expect(document.activeElement).toBe(within(rows[1]!).getByTestId("more-chat-remove"));
  });

  it("hides Remove, Share, and Actions completely for helpers / read-only lists and lets pointerDown propagate", () => {
    const parentDown = vi.fn();
    render(
      <div onPointerDown={parentDown}>
        <MobileHostProvider host={{ YourMac: NoMac, prefs: createMemoryPrefsStore() }}>
          <MoreHub words={moreWords} tiles={sampleTiles()} cloud={{ where: cloudReadsEn.inCloud, chats: baseChats, open: vi.fn() }} />
        </MobileHostProvider>
      </div>,
    );
    const rows = screen.getAllByTestId("more-cloud-chat");
    expect(screen.queryByTestId("more-chat-remove")).toBeNull();
    expect(screen.queryByTestId("more-chat-share")).toBeNull();
    expect(screen.queryByRole("button", { name: /Actions for/ })).toBeNull();
    fireEvent.pointerDown(within(rows[0]!).getByRole("button", { name: /^Restock jasmine rice/ }));
    expect(parentDown).toHaveBeenCalledTimes(1);
  });

  it("disables Remove when offline, moves focus off a focused Remove button back to the row, and refuses clicks", () => {
    const remove = vi.fn();
    const { rerender } = drawMore({ where: cloudReadsEn.inCloud, chats: baseChats, open: vi.fn(), remove, offline: false, workspace: "ws-1" });
    const row = screen.getAllByTestId("more-cloud-chat")[0]!;
    fireEvent.click(within(row).getByRole("button", { name: "Actions for Restock jasmine rice" }));
    const removeBtn = within(row).getByTestId("more-chat-remove");
    expect(document.activeElement).toBe(removeBtn);

    rerender(
      <MobileHostProvider host={{ YourMac: NoMac, prefs: createMemoryPrefsStore() }}>
        <MoreHub
          words={moreWords}
          tiles={sampleTiles()}
          cloud={{ where: cloudReadsEn.inCloud, chats: baseChats, open: vi.fn(), remove, offline: true, workspace: "ws-1" }}
        />
      </MobileHostProvider>,
    );
    expect((removeBtn as HTMLButtonElement).disabled).toBe(true);
    expect(document.activeElement).toBe(within(row).getByRole("button", { name: /^Restock jasmine rice/ }));
    fireEvent.click(removeBtn);
    expect(remove).not.toHaveBeenCalled();
  });

  it("resets open swipe tray across workspace switches even when the new workspace shares a chat id and evacuates focus off the closing tray", () => {
    const { rerender } = drawMore({ where: cloudReadsEn.inCloud, chats: baseChats, open: vi.fn(), remove: vi.fn(), workspace: "ws-1" });
    const row = screen.getAllByTestId("more-cloud-chat")[0]!;
    fireEvent.click(within(row).getByRole("button", { name: "Actions for Restock jasmine rice" }));
    expect(row.getAttribute("data-open")).toBe("true");
    const actsBox = row.querySelector<HTMLElement>(".pf-swipe-acts")!;
    expect(actsBox.contains(document.activeElement)).toBe(true);

    rerender(
      <MobileHostProvider host={{ YourMac: NoMac, prefs: createMemoryPrefsStore() }}>
        <MoreHub
          words={moreWords}
          tiles={sampleTiles()}
          cloud={{ where: cloudReadsEn.inCloud, chats: baseChats, open: vi.fn(), remove: vi.fn(), workspace: "ws-2" }}
        />
      </MobileHostProvider>,
    );
    const updatedRow = screen.getAllByTestId("more-cloud-chat")[0]!;
    const updatedActs = updatedRow.querySelector<HTMLElement>(".pf-swipe-acts")!;
    expect(updatedRow.hasAttribute("data-open")).toBe(false);
    expect(updatedActs.hasAttribute("inert")).toBe(true);
    expect(updatedActs.contains(document.activeElement)).toBe(false);
    expect(document.activeElement?.getAttribute("data-cloud")).toBe("cht-1");
  });

  it("marks cloud chats inert and closes any open swipe tray while the pin-replace dialog is open", () => {
    const store = createMemoryPrefsStore({ pinnedTabs: ["needs", "machines"] });
    drawMore({ where: cloudReadsEn.inCloud, chats: baseChats, open: vi.fn(), remove: vi.fn(), workspace: "ws-1" }, store);
    const row = screen.getAllByTestId("more-cloud-chat")[0]!;
    fireEvent.click(within(row).getByRole("button", { name: "Actions for Restock jasmine rice" }));
    expect(row.getAttribute("data-open")).toBe("true");

    fireEvent.click(screen.getByTestId("more-options-shops"));
    fireEvent.click(screen.getByTestId("more-pin-shops"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByTestId("more-cloud-chats").hasAttribute("inert")).toBe(true);
    expect(row.hasAttribute("data-open")).toBe(false);
  });

  it("deduplicates live region roles when announceStatus is false (tablet sidebar visible)", () => {
    const retry = vi.fn();
    const { rerender } = drawMore({
      where: cloudReadsEn.inCloud,
      chats: baseChats,
      open: vi.fn(),
      pending: { text: cloudReadsEn.removalUnsettled, retryLabel: cloudReadsEn.retry, retry },
      announceStatus: true,
    });
    const pendingBox = screen.getByTestId("more-cloud-chats-pending");
    expect(within(pendingBox).getByRole("status").textContent).toBe(cloudReadsEn.removalUnsettled);

    rerender(
      <MobileHostProvider host={{ YourMac: NoMac, prefs: createMemoryPrefsStore() }}>
        <MoreHub
          words={moreWords}
          tiles={sampleTiles()}
          cloud={{
            where: cloudReadsEn.inCloud,
            chats: baseChats,
            open: vi.fn(),
            pending: { text: cloudReadsEn.removalUnsettled, retryLabel: cloudReadsEn.retry, retry },
            announceStatus: false,
          }}
        />
      </MobileHostProvider>,
    );
    expect(within(screen.getByTestId("more-cloud-chats-pending")).queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByTestId("more-cloud-chats-retry"));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe("PhoneFrame + More cloud chat removal integration (item 339c)", () => {
  // A closed sheet leaves the page in one step of React's and gives the focus back in a later one, so a test that has just seen it
  // go waits for the focus too. Looking at once was a race that a busy machine lost now and then.
  async function goToMore(wide = false) {
    if (wide) {
      const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
      fireEvent.click(within(side).getByTestId("phone-row-more"));
    } else {
      fireEvent.click(await screen.findByTestId("shell-tab-more"));
    }
    return await screen.findByTestId("more-cloud-chats");
  }

  it("walks an owner through RemoveChatSheet from More, clears offline copy, removes from More and Drawer, and focuses the surviving row", async () => {
    stubMedia(false);
    const server = cloudServer();
    const { store, clearScope } = fakeOffline();
    renderFrame(server.transport, store);

    const moreChats = await goToMore(false);
    const firstRow = within(moreChats).getAllByTestId("more-cloud-chat")[0]!;
    fireEvent.click(within(firstRow).getByRole("button", { name: "Actions for Restock jasmine rice" }));
    fireEvent.click(within(firstRow).getByTestId("more-chat-remove"));

    const sheet = await screen.findByTestId("phone-remove-sheet");
    expect(sheet.className).toContain("pf-sheet");
    expect(sheet.className).toContain("mo-fade");
    expect(within(sheet).getByTestId("phone-remove-title").textContent).toContain("Restock jasmine rice");

    fireEvent.click(await within(sheet).findByTestId("phone-remove-confirm"));

    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    await waitFor(() => expect(within(screen.getByTestId("more-cloud-chats")).getAllByTestId("more-cloud-chat")).toHaveLength(1));
    expect(clearScope).toHaveBeenCalledTimes(1);
    expect(server.paths().filter((p) => p.includes("/chat/threads/remov"))).toEqual([
      "POST /v1/web/chat/threads/removal",
      "POST /v1/web/chat/threads/removal/decision",
      "POST /v1/web/chat/threads/remove",
    ]);

    // Focus moved onto the surviving cloud chat row in More (never body or menu button).
    await waitFor(() => expect(document.activeElement?.getAttribute("data-cloud")).toBe("cht-2"));

    // Drawer reflects the exact same removal.
    fireEvent.click(screen.getByTestId("phone-menu"));
    const drawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    const drawerRows = within(drawer).getAllByTestId("phone-cloud-chat");
    expect(drawerRows).toHaveLength(1);
    expect(drawerRows[0]!.textContent).toContain("Confirm Friday shift");
  });

  it("focuses a surviving More tile when removing the last cloud chat removes the section", async () => {
    stubMedia(false);
    const server = cloudServer({ threads: [{ id: "cht-1", title: "Only chat" }] });
    const { store } = fakeOffline();
    renderFrame(server.transport, store);

    const moreChats = await goToMore(false);
    const onlyRow = within(moreChats).getByTestId("more-cloud-chat");
    fireEvent.click(within(onlyRow).getByRole("button", { name: "Actions for Only chat" }));
    fireEvent.click(within(onlyRow).getByTestId("more-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));

    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    await waitFor(() => expect(screen.queryByTestId("more-cloud-chats")).toBeNull());
    await waitFor(() => expect(screen.getByTestId("more-grid").contains(document.activeElement)).toBe(true));
  });

  it("restores focus to the exact More chat row on Cancel / Keep it / Escape (both phone and tablet)", async () => {
    for (const wide of [false, true]) {
      stubMedia(wide);
      const server = cloudServer();
      const view = renderFrame(server.transport);

      const moreChats = await goToMore(wide);
      const secondRow = within(moreChats).getAllByTestId("more-cloud-chat")[1]!;
      fireEvent.click(within(secondRow).getByRole("button", { name: "Actions for Confirm Friday shift" }));
      fireEvent.click(within(secondRow).getByTestId("more-chat-remove"));
      await screen.findByTestId("phone-remove-confirm");

      // Answer later restores focus to cht-2 in More.
      fireEvent.click(screen.getByTestId("phone-remove-later"));
      await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
      expect(screen.getByTestId("more-cloud-chats").contains(document.activeElement)).toBe(true);
      expect(document.activeElement?.getAttribute("data-cloud")).toBe("cht-2");

      // Keep it settles decline and leaves both chats intact, restoring focus to cht-2 in More.
      fireEvent.click(within(secondRow).getByRole("button", { name: "Actions for Confirm Friday shift" }));
      fireEvent.click(within(secondRow).getByTestId("more-chat-remove"));
      fireEvent.click(await screen.findByTestId("phone-remove-keep"));
      await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
      await waitFor(() => expect(document.activeElement?.getAttribute("data-cloud")).toBe("cht-2"));
      expect(server.paths().some((p) => p.endsWith("/remove"))).toBe(false);
      expect(within(screen.getByTestId("more-cloud-chats")).getAllByTestId("more-cloud-chat")).toHaveLength(2);

      // Escape closes without answering and restores focus to cht-2 in More.
      fireEvent.click(within(secondRow).getByRole("button", { name: "Actions for Confirm Friday shift" }));
      fireEvent.click(within(secondRow).getByTestId("more-chat-remove"));
      const escapeSheet = await screen.findByTestId("phone-remove-sheet");
      await screen.findByTestId("phone-remove-confirm");
      fireEvent.keyDown(escapeSheet, { key: "Escape" });
      await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
      expect(screen.getByTestId("more-cloud-chats").contains(document.activeElement)).toBe(true);
      expect(document.activeElement?.getAttribute("data-cloud")).toBe("cht-2");

      view.unmount();
    }
  });

  it("never shows cloud chat Remove in More for a helper and hits no removal routes", async () => {
    stubMedia(false);
    const server = cloudServer({ role: "helper" });
    renderFrame(server.transport);

    fireEvent.click(await screen.findByTestId("shell-tab-more"));
    await screen.findByTestId("more-grid");
    await waitFor(() => expect(server.sent.some((r) => r.path === "/v1/web/feed" || r.path === "/v1/web/approvals")).toBe(true));
    expect(screen.queryByTestId("more-cloud-chats")).toBeNull();
    expect(screen.queryByTestId("more-chat-remove")).toBeNull();
    expect(server.paths().some((p) => p.includes("/removal") || p.endsWith("/remove"))).toBe(false);
  });

  it("refuses removal when offline in More, moves focus back to the row, and re-enables online", async () => {
    stubMedia(false);
    const server = cloudServer();
    renderFrame(server.transport);

    const moreChats = await goToMore(false);
    const firstRow = within(moreChats).getAllByTestId("more-cloud-chat")[0]!;
    fireEvent.click(within(firstRow).getByRole("button", { name: "Actions for Restock jasmine rice" }));
    const removeBtn = within(firstRow).getByTestId<HTMLButtonElement>("more-chat-remove");
    removeBtn.focus();
    expect(document.activeElement).toBe(removeBtn);

    act(() => setOnline(false));
    expect(removeBtn.disabled).toBe(true);
    expect(document.activeElement).toBe(within(firstRow).getByRole("button", { name: /^Restock jasmine rice/ }));
    fireEvent.click(removeBtn);
    expect(screen.queryByTestId("phone-remove-sheet")).toBeNull();
    expect(server.paths().some((p) => p.includes("/removal"))).toBe(false);

    act(() => setOnline(true));
    expect(removeBtn.disabled).toBe(false);
  });

  it("handles uncertain step-3 outcome from More, shows polite pending status with Retry, and evacuates focus when Retry settles gone", async () => {
    stubMedia(false);
    let allowGone = false;
    const server = cloudServer({
      dropStep3: true,
      serverDeletesOnDrop: true,
      probeOverride: (tid) => {
        if (tid !== "cht-1") return null;
        if (!allowGone) return { status: 503, body: { error: "unavailable" } };
        return null;
      },
    });
    const { store, clearScope } = fakeOffline();
    renderFrame(server.transport, store);

    const moreChats = await goToMore(false);
    const firstRow = within(moreChats).getAllByTestId("more-cloud-chat")[0]!;
    fireEvent.click(within(firstRow).getByRole("button", { name: "Actions for Restock jasmine rice" }));
    fireEvent.click(within(firstRow).getByTestId("more-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));

    await waitFor(() => expect(screen.getByTestId("phone-remove-error").textContent).toBe(removeChatEn.uncertain));
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());

    const pendingBox = await screen.findByTestId("more-cloud-chats-pending");
    expect(within(pendingBox).getByRole("status").textContent).toBe(cloudReadsEn.removalUnsettled);

    const retryBtn = screen.getByTestId("more-cloud-chats-retry");
    retryBtn.focus();
    expect(document.activeElement).toBe(retryBtn);

    allowGone = true;
    fireEvent.click(retryBtn);

    await waitFor(() => expect(screen.queryByTestId("more-cloud-chats-retry")).toBeNull());
    await waitFor(() => expect(clearScope).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(screen.getByTestId("more-cloud-chats")).getAllByTestId("more-cloud-chat")).toHaveLength(1));
    // Focus evacuated cleanly from vanishing Retry onto surviving cloud row cht-2 in More.
    await waitFor(() => expect(document.activeElement?.getAttribute("data-cloud")).toBe("cht-2"));
    expect(screen.getByTestId("more-cloud-chats").contains(document.activeElement)).toBe(true);
  });

  it("opens a cloud chat from More with Back returning to More, and restores More focus after closing ShareChatSheet", async () => {
    stubMedia(false);
    const server = cloudServer();
    renderFrame(server.transport);

    const moreChats = await goToMore(false);
    const firstRow = within(moreChats).getAllByTestId("more-cloud-chat")[0]!;
    // Share from More opens the shared ShareChatSheet and returns focus to More on close.
    fireEvent.click(within(firstRow).getByRole("button", { name: "Actions for Restock jasmine rice" }));
    fireEvent.click(within(firstRow).getByTestId("more-chat-share"));
    expect(await screen.findByTestId("phone-share-confirm")).toBeTruthy();
    fireEvent.click(screen.getByTestId("phone-share-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-share-sheet")).toBeNull());
    expect(document.activeElement?.getAttribute("data-cloud")).toBe("cht-1");

    // Tapping opens the chat pushed over More; Back returns to More.
    fireEvent.click(within(firstRow).getByRole("button", { name: /^Restock jasmine rice/ }));
    expect(await screen.findByTestId("cloud-chat")).toBeTruthy();
    fireEvent.click(screen.getByTestId("shell-back"));
    expect(await screen.findByTestId("more-cloud-chats")).toBeTruthy();
  });

  it("preserves Drawer removal focus restoration without regression even while viewing More underneath", async () => {
    stubMedia(false);
    const server = cloudServer();
    renderFrame(server.transport);

    await goToMore(false);
    // Open the modal Drawer while on More and start Remove from the Drawer.
    fireEvent.click(screen.getByTestId("phone-menu"));
    const drawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    const drawerRow = within(drawer).getAllByTestId("phone-cloud-chat")[0]!;
    fireEvent.click(within(drawerRow).getByRole("button", { name: "Actions for Restock jasmine rice" }));
    fireEvent.click(within(drawerRow).getByTestId("phone-chat-remove"));
    await screen.findByTestId("phone-remove-confirm");

    // Cancelling returns focus to the phone menu button (Drawer's return path, not More's).
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    expect(document.activeElement).toBe(screen.getByTestId("phone-menu"));
  });

  it("evacuates focus from a vanishing gone row in More when background reconciliation confirms deletion", async () => {
    stubMedia(false);
    let allowGone = false;
    const server = cloudServer({
      dropStep3: true,
      serverDeletesOnDrop: false,
      probeOverride: (tid) => {
        if (tid !== "cht-1") return null;
        if (!allowGone) return { status: 503, body: { error: "unavailable" } };
        return { status: 404, body: { error: "thread_not_found" } };
      },
    });
    const { store, clearScope } = fakeOffline();
    renderFrame(server.transport, store);

    const moreChats = await goToMore(false);
    const firstRow = within(moreChats).getAllByTestId("more-cloud-chat")[0]!;
    fireEvent.click(within(firstRow).getByRole("button", { name: "Actions for Restock jasmine rice" }));
    fireEvent.click(within(firstRow).getByTestId("more-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(screen.getByTestId("phone-remove-error").textContent).toBe(removeChatEn.uncertain));
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());

    // Focus sits on the soon-to-vanish cht-1 row while offline -> online triggers background reconciliation.
    const rowBtn = within(screen.getByTestId("more-cloud-chats")).getAllByTestId("more-cloud-chat")[0]!.querySelector<HTMLElement>("[data-cloud='cht-1']")!;
    rowBtn.focus();
    expect(document.activeElement).toBe(rowBtn);

    act(() => setOnline(false));
    allowGone = true;
    server.removeThreadOnServer("t_1", "cht-1");
    act(() => setOnline(true));

    await waitFor(() => expect(within(screen.getByTestId("more-cloud-chats")).getAllByTestId("more-cloud-chat")).toHaveLength(1));
    expect(screen.getByTestId("more-cloud-chats").contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute("data-cloud")).toBe("cht-2");
    await waitFor(() => expect(clearScope).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(localStorage.length).toBe(0));
  });

  it("evacuates focus cleanly when Retry clears a pure read failure on More", async () => {
    stubMedia(false);
    const server = cloudServer({ threadsStatus: 500 });
    renderFrame(server.transport);

    const moreChats = await goToMore(false);
    const retryBtn = within(moreChats).getByTestId("more-cloud-chats-retry");
    retryBtn.focus();
    expect(document.activeElement).toBe(retryBtn);

    server.setThreadsStatus(200);
    fireEvent.click(retryBtn);
    await waitFor(() => expect(document.activeElement?.getAttribute("data-testid")).toBe("more-tile-needs"));

    await waitFor(() => expect(within(screen.getByTestId("more-cloud-chats")).getAllByTestId("more-cloud-chat")).toHaveLength(2));
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.getByTestId("more-grid").contains(document.activeElement)).toBe(true);
  });

  it("keeps focus on the tile when Retry is pressed before the page's last step has run", async () => {
    stubMedia(false);
    const server = cloudServer({ threadsStatus: 500 });
    const read = Promise.withResolvers<void>();
    renderFrame({
      ...server.transport,
      send: async (r) => {
        if (r.path === "/v1/web/chat/threads") await read.promise;
        return server.transport.send(r);
      },
    });
    fireEvent.click(await screen.findByTestId("shell-tab-more"));
    await screen.findByTestId("more-grid");

    // The failed read is drawn in one step of React's, and the effects of that step come in a later one: Retry is pressed in between.
    let presses = 0;
    const watch = new MutationObserver(() => {
      const retry = screen.queryByTestId("more-cloud-chats-retry");
      if (!retry) return;
      watch.disconnect();
      server.setThreadsStatus(200);
      retry.focus();
      retry.click();
      presses += 1;
    });
    watch.observe(document.body, { childList: true, subtree: true });
    try {
      read.resolve();
      await waitFor(() => expect(presses).toBe(1));
    } finally {
      watch.disconnect();
    }

    await waitFor(() => expect(within(screen.getByTestId("more-cloud-chats")).getAllByTestId("more-cloud-chat")).toHaveLength(2));
    await waitFor(() => expect(document.activeElement?.getAttribute("data-testid")).toBe("more-tile-needs"));
  });

  it("deduplicates live region roles on tablet when both sidebar Drawer and More show pending removal", async () => {
    stubMedia(true);
    const server = cloudServer({
      dropStep3: true,
      serverDeletesOnDrop: false,
      probeOverride: (tid) => (tid === "cht-1" ? { status: 503, body: { error: "unavailable" } } : null),
    });
    renderFrame(server.transport);

    const moreChats = await goToMore(true);
    const firstRow = within(moreChats).getAllByTestId("more-cloud-chat")[0]!;
    fireEvent.click(within(firstRow).getByRole("button", { name: "Actions for Restock jasmine rice" }));
    fireEvent.click(within(firstRow).getByTestId("more-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(screen.getByTestId("phone-remove-error").textContent).toBe(removeChatEn.uncertain));
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());

    const side = screen.getByRole("navigation", { name: f["phone.menu"] });
    const drawerPending = await within(side).findByTestId("phone-cloud-chats-pending");
    const morePending = await screen.findByTestId("more-cloud-chats-pending");
    expect(within(drawerPending).getByRole("status").textContent).toBe(cloudReadsEn.removalUnsettled);
    expect(within(morePending).queryByRole("status")).toBeNull();
  });

  it("closes RemoveChatSheet opened from More on workspace switch and restores focus cleanly to More", async () => {
    stubMedia(false);
    const server = cloudServer({
      workspaces: [
        { id: "ws-1", name: "First Studio", role: "owner", threads: [{ id: "cht-1", title: "Alpha chat" }] },
        { id: "ws-2", name: "Second Studio", role: "owner", threads: [{ id: "cht-9", title: "Beta chat" }] },
      ],
    });
    const prefs = createMemoryPrefsStore({ activeWorkspace: "ws-1" });
    const host: MobileHost = {
      YourMac: NoMac,
      prefs,
      cloud: server.transport,
      controls: createCloudControlsFactory(),
    };
    render(
      <MobileHostProvider host={host}>
        <PhoneFrame s={phoneStrings()} words={phoneWords} backend={practiceBackend({ paired: false })} practice={false} clock={() => T0} />
      </MobileHostProvider>,
    );

    const moreChats = await goToMore(false);
    const row = within(moreChats).getByTestId("more-cloud-chat");
    fireEvent.click(within(row).getByRole("button", { name: "Actions for Alpha chat" }));
    fireEvent.click(within(row).getByTestId("more-chat-remove"));
    await screen.findByTestId("phone-remove-confirm");

    // Switch active workspace while RemoveChatSheet is open from More.
    await act(async () => {
      await prefs.update({ activeWorkspace: "ws-2" });
    });

    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    await waitFor(() => expect(screen.getByTestId("more-cloud-chats").textContent).toContain("Beta chat"));
    expect(screen.getByTestId("more-cloud-chats").textContent).not.toContain("Alpha chat");
    expect(
      screen.getByTestId("more-cloud-chats").contains(document.activeElement) ||
        screen.getByTestId("more-grid").contains(document.activeElement),
    ).toBe(true);
  });

  it("reads live pendingMap (not stale pendingShops) after async ensureHydrated resolves false before evacuating Retry focus", async () => {
    stubMedia(false);
    let releaseStep3!: (reply: CloudReply) => void;
    const step3Deferred = new Promise<CloudReply>((resolve) => {
      releaseStep3 = resolve;
    });
    let releaseHydrate!: (res: { ok: false; refusal: "failed" }) => void;
    const hydrateDeferred = new Promise<{ ok: false; refusal: "failed" }>((resolve) => {
      releaseHydrate = resolve;
    });

    const baseServer = cloudServer({
      workspaces: [
        { id: "ws-1", name: "First Studio", role: "owner", threads: [{ id: "cht-1", title: "Alpha chat" }] },
        { id: "ws-2", name: "Second Studio", role: "owner", threads: [{ id: "cht-9", title: "Beta chat" }] },
      ],
    });
    const transport: CloudTransport = {
      ...baseServer.transport,
      send: async (r) => {
        if (r.method === "POST" && r.path === "/v1/web/chat/threads/remove") {
          return await step3Deferred;
        }
        return await baseServer.transport.send(r);
      },
    };
    const baseOffline = fakeOffline();
    const copy1: OfflineStore = {
      ...baseOffline.store,
      pendingRemovals: async () => ({ ok: true, value: [] }),
      savePendingRemovals: async () => ({ ok: true, value: null }),
    };
    const copy2: OfflineStore = {
      ...baseOffline.store,
      pendingRemovals: () => hydrateDeferred,
      savePendingRemovals: async () => ({ ok: true, value: null }),
    };

    const prefs = createMemoryPrefsStore({ activeWorkspace: "ws-1" });
    const controls = createCloudControlsFactory();
    const backend = practiceBackend({ paired: false });
    const strings = phoneStrings();
    const makeTree = (offline: OfflineStore) => (
      <MobileHostProvider host={{ YourMac: NoMac, prefs, cloud: transport, offline, controls }}>
        <PhoneFrame s={strings} words={phoneWords} backend={backend} practice={false} clock={() => T0} />
      </MobileHostProvider>
    );
    const { rerender } = render(makeTree(copy1));

    // Start removing cht-1 in ws-1 so recordPendingBeforeStep3 marks ws-1 pending while step 3 is held in flight.
    const moreChats = await goToMore(false);
    const row = within(moreChats).getByTestId("more-cloud-chat");
    fireEvent.click(within(row).getByRole("button", { name: "Actions for Alpha chat" }));
    fireEvent.click(within(row).getByTestId("more-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(baseServer.sent.some((r) => r.path === "/v1/web/chat/threads/removal/decision")).toBe(true));

    // Switch ws-1 -> ws-2 (closing the sheet while step 3 stays in flight) and return to ws-1 with a 500 threads failure.
    await act(async () => {
      await prefs.update({ activeWorkspace: "ws-2" });
    });
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    baseServer.setThreadsStatus(500);
    await act(async () => {
      await prefs.update({ activeWorkspace: "ws-1" });
    });

    const retryBtn = await screen.findByTestId("more-cloud-chats-retry");
    // Swap to copy2 so pendingHydratedRef resets to false while pendingShops still contains ws-1.
    rerender(makeTree(copy2));
    retryBtn.focus();
    expect(document.activeElement).toBe(retryBtn);

    // Click Retry while ensureHydrated is unresolved: retryCloudThreads captures stale pendingShops = {ws-1}.
    baseServer.setThreadsStatus(200);
    fireEvent.click(retryBtn);

    // Before hydration resolves false, background step 3 succeeds and retires ws-1's pending entry to cleanup.
    baseServer.removeThreadOnServer("ws-1", "cht-1");
    await act(async () => {
      releaseStep3({ status: 200, body: { removed: true, id: "cht-1" } });
      await Promise.resolve();
    });

    // Hydration fails: with live pendingMap, ws-1 is no longer pending so Retry focus evacuates before threads reloads.
    await act(async () => {
      releaseHydrate({ ok: false, refusal: "failed" });
      await Promise.resolve();
    });

    await waitFor(() => expect(screen.queryByTestId("more-cloud-chats-retry")).toBeNull());
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.getByTestId("more-grid").contains(document.activeElement)).toBe(true);
  });

  it("handles step-3 confirmation in handleChatRemoved using live page/removing refs after another chat's reconciliation moves page", async () => {
    stubMedia(true);
    let releaseStep3Cht2!: (reply: CloudReply) => void;
    const step3Cht2 = new Promise<CloudReply>((resolve) => {
      releaseStep3Cht2 = resolve;
    });
    let allowCht1Gone = false;
    const baseServer = cloudServer({
      dropStep3: false,
      probeOverride: (tid) => {
        if (tid !== "cht-1") return null;
        return allowCht1Gone ? { status: 404, body: { error: "thread_not_found" } } : { status: 503, body: { error: "unavailable" } };
      },
    });
    let removeCalls = 0;
    const transport: CloudTransport = {
      ...baseServer.transport,
      send: async (r) => {
        if (r.method === "POST" && r.path === "/v1/web/chat/threads/remove") {
          removeCalls += 1;
          if (removeCalls === 1) return { error: "offline" };
          return await step3Cht2;
        }
        return await baseServer.transport.send(r);
      },
    };
    renderFrame(transport, fakeOffline().store);

    // 1. Open cht-1 as the current cloud page and trigger an uncertain step 3 for it so cht-1 is pending.
    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /^Restock jasmine rice/ }));
    await screen.findByTestId("cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: "Actions for Restock jasmine rice" }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(screen.getByTestId("phone-remove-error").textContent).toBe(removeChatEn.uncertain));
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());

    // 2. While still viewing cht-1, start removing cht-2 and hold its step 3 in flight.
    const row2 = within(side).getAllByTestId("phone-cloud-chat")[1]!;
    fireEvent.click(within(row2).getByRole("button", { name: "Actions for Confirm Friday shift" }));
    fireEvent.click(within(row2).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(removeCalls).toBe(2));

    // 3. Reconnect reconciles cht-1 as gone, moving page to Manut while keeping cht-2's removal sheet mounted.
    act(() => setOnline(false));
    allowCht1Gone = true;
    baseServer.removeThreadOnServer("t_1", "cht-1");
    act(() => setOnline(true));
    await waitFor(() => expect(screen.queryByTestId("cloud-chat")).toBeNull());
    expect(screen.getByTestId("phone-remove-sheet")).toBeTruthy();

    // 4. cht-2's step 3 now confirms: handleChatRemoved completes cleanly using live refs and restores sidebar focus.
    baseServer.removeThreadOnServer("t_1", "cht-2");
    await act(async () => {
      releaseStep3Cht2({ status: 200, body: { removed: true, id: "cht-2" } });
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    expect(within(side).queryByTestId("phone-cloud-chat")).toBeNull();
    expect(side.contains(document.activeElement)).toBe(true);
  });

  it("reads live removingNow and pageNow in handleChatRemoved when removing metadata updates mid-step-3", async () => {
    stubMedia(true);
    let releaseStep3!: (reply: CloudReply) => void;
    const step3Deferred = new Promise<CloudReply>((resolve) => {
      releaseStep3 = resolve;
    });
    const baseServer = cloudServer();
    let step3Sent = false;
    const transport: CloudTransport = {
      ...baseServer.transport,
      send: async (r) => {
        if (r.method === "POST" && r.path === "/v1/web/chat/threads/remove") {
          step3Sent = true;
          return await step3Deferred;
        }
        return await baseServer.transport.send(r);
      },
    };
    renderFrame(transport, fakeOffline().store);

    // On tablet viewing More, start removing cht-1 from the sidebar (from: "drawer") and hold step 3 in flight.
    const moreChats = await goToMore(true);
    const side = screen.getByRole("navigation", { name: f["phone.menu"] });
    const sideRow = within(side).getAllByTestId("phone-cloud-chat")[0]!;
    fireEvent.click(within(sideRow).getByRole("button", { name: "Actions for Restock jasmine rice" }));
    fireEvent.click(within(sideRow).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(step3Sent).toBe(true));

    // Update removing origin to "more" for the same chat key while step 3 is still in flight.
    const moreRow = within(moreChats).getAllByTestId("more-cloud-chat")[0]!;
    fireEvent.click(within(moreRow).getByRole("button", { name: "Actions for Restock jasmine rice" }));
    fireEvent.click(within(moreRow).getByTestId("more-chat-remove"));

    // Resolve step 3: handleChatRemoved must read live removingNow.current ("more") instead of R1's stale "drawer".
    baseServer.removeThreadOnServer("t_1", "cht-1");
    await act(async () => {
      releaseStep3({ status: 200, body: { removed: true, id: "cht-1" } });
      await Promise.resolve();
    });

    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    expect(screen.getByTestId("more-cloud-chats").contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute("data-cloud")).toBe("cht-2");
  });

  it("keeps More open when tapped on the first shell commit before the opening effect runs", async () => {
    stubMedia(false);
    const server = cloudServer();
    let clicked = false;
    const observer = new MutationObserver(() => {
      if (clicked) return;
      const tab = document.querySelector<HTMLButtonElement>("[data-testid='shell-tab-more']");
      if (!tab) return;
      clicked = true;
      observer.disconnect();
      fireEvent.click(tab);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    try {
      renderFrame(server.transport);
      expect(await screen.findByTestId("more-cloud-chats")).toBeTruthy();
      expect(screen.getByTestId("phone-title").textContent).toBe(f["phone.more"]);
    } finally {
      observer.disconnect();
    }
  });
});
