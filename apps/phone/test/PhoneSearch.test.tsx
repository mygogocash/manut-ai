// End-to-end Search overlay tests in the iPhone app's frame (item 348c): verifies that `PhoneFrame` (unchanged) pairs
// live cloud search (`POST /v1/web/search` with JSON body and zero URL query parameters via `phoneTransport` / `CloudSessionProvider`)
// and live Mac remote-channel `search` (348b), prioritizes waiting asks on top, enforces helper role scoping, runs Practice mode
// without hitting the network, and opens hits cleanly without ever answering an ask.
import { SEARCH_DEBOUNCE_MS, practiceBackend, type CloudReply, type CloudRequest, type CloudTransport } from "@manut/mobile-ui";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { phoneApi, phoneTransport, type PluginCall } from "../src/api";
import { grantFloor } from "../src/grantFloor";
import { PhoneFrame } from "../src/host";
import { phoneStrings, phoneWords } from "../src/strings";

const s = phoneStrings();
const T0 = Date.parse("2026-12-07T03:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

function mockCloud(role: "owner" | "helper" = "owner") {
  const sent: CloudRequest[] = [];
  let searchStatus = 200;
  let searchOffline = false;
  let searchHits: Record<string, unknown>[] = [
    {
      kind: "approval",
      id: "req-cloud-1",
      opens: { kind: "approval", taskId: "task-1", requestId: "req-cloud-1" },
      at: iso(T0 - 60_000),
      snippet: "Approve December invoice ••••",
    },
    {
      kind: "message",
      id: "cht-cloud-1/m1",
      opens: { kind: "thread", threadId: "cht-cloud-1", messageId: "m1" },
      at: iso(T0 - 120_000),
      snippet: "…December rice restock…",
    },
    {
      kind: "routine",
      id: "rt-1",
      opens: { kind: "routine", routineId: "rt-1" },
      at: iso(T0 - 180_000),
      snippet: "December morning summary",
    },
  ];

  const transport: CloudTransport = {
    send: async (r): Promise<CloudReply> => {
      sent.push(r);
      switch (`${r.method} ${r.path}`) {
        case "POST /v1/web/shops":
          return {
            status: 200,
            body: {
              shops: [{ id: "ws_1", name: "Northlight Studio", ownerName: "Fon", role, you: role === "owner" ? "o-1" : "h-1", ready: true }],
            },
          };
        case "GET /v1/web/chat/threads":
          return {
            status: 200,
            body: {
              threads: [{ id: "cht-cloud-1", title: "December rice restock", createdAt: iso(T0 - 3600_000), updatedAt: iso(T0 - 120_000), messageCount: 2 }],
            },
          };
        case "GET /v1/web/chat/threads/cht-cloud-1":
          return {
            status: 200,
            body: {
              thread: { id: "cht-cloud-1", title: "December rice restock" },
              messages: [{ id: "m1", from: "owner", text: "Check December rice stock", at: iso(T0 - 120_000) }],
              next: null,
            },
          };
        case "GET /v1/web/chat/companion":
          return { status: 200, body: { current: { id: "cmp-1", segment: 1, companion: true }, earlier: [] } };
        case "GET /v1/web/chat/threads/cmp-1":
          return {
            status: 200,
            body: {
              thread: { id: "cmp-1" },
              messages: [{ id: "m1", from: "buddy", text: "Welcome back", at: iso(T0 - 300_000) }],
              next: null,
            },
          };
        case "GET /v1/web/feed":
          return { status: 200, body: { posts: [], next: null } };
        case "GET /v1/web/approvals":
          return { status: 200, body: { state: "open", approvals: [] } };
        case "POST /v1/web/search": {
          if (searchOffline) return { error: "offline" };
          if (searchStatus !== 200) return { status: searchStatus, body: { error: searchStatus === 403 ? "owner_only" : "search_unavailable" } };
          const body = r.body as { scope?: string };
          const scope = body.scope ?? "all";
          if (role === "helper" && scope !== "all" && scope !== "approvals") {
            return { status: 403, body: { error: "owner_only" } };
          }
          const filtered = searchHits.filter((h) => {
            if (role === "helper") return h.kind === "approval";
            if (scope === "all") return true;
            if (scope === "approvals") return h.kind === "approval";
            if (scope === "chat") return h.kind === "thread" || h.kind === "message";
            if (scope === "routines") return h.kind === "routine";
            if (scope === "memory") return h.kind === "fact";
            return false;
          });
          return { status: 200, body: { hits: filtered, partial: false } };
        }
        default:
          return { status: 404, body: { error: "not_found" } };
      }
    },
    forget: async () => true,
    mayHaveSession: async () => true,
  };
  return {
    transport,
    sent,
    setSearchStatus: (status: number) => {
      searchStatus = status;
    },
    setSearchOffline: (offline: boolean) => {
      searchOffline = offline;
    },
    setSearchHits: (hits: Record<string, unknown>[]) => {
      searchHits = hits;
    },
  };
}

async function openSearchFromDrawer() {
  // Close any initial approval sheet first if a paired Mac raised one.
  const later = screen.queryByTestId("phone-sheet-later");
  if (later) {
    fireEvent.click(later);
    await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
  }
  fireEvent.click(await screen.findByTestId("phone-menu"));
  fireEvent.click(await screen.findByTestId("phone-drawer-search"));
  await screen.findByTestId("search-overlay");
}

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ relay: "on" }), { status: 200, headers: { "content-type": "application/json" } }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("phoneTransport POST /v1/web/search body-only contract", () => {
  it("passes search words strictly in the JSON body to manut-api with zero query string on the path", async () => {
    const pluginCalls: { command: string; args?: Record<string, unknown> }[] = [];
    const call: PluginCall = async (command, args) => {
      pluginCalls.push({ command, ...(args ? { args } : {}) });
      if (command === "plugin:manut-api|signed_in") return { signedIn: true };
      return { status: 200, body: JSON.stringify({ hits: [], partial: false }) };
    };
    const transport = phoneTransport(phoneApi(call));
    const reply = await transport.send({
      method: "POST",
      path: "/v1/web/search",
      body: { shop: "ws_1", q: "payroll secret", scope: "all", limit: 20 },
    });
    expect(reply).toEqual({ status: 200, body: { hits: [], partial: false } });
    const req = pluginCalls.find((c) => c.command === "plugin:manut-api|request");
    expect(req?.args?.method).toBe("POST");
    expect(req?.args?.path).toBe("/v1/web/search");
    expect(String(req?.args?.path)).not.toContain("?");
    expect(String(req?.args?.path)).not.toContain("payroll");
    expect(JSON.parse(String(req?.args?.body))).toEqual({ shop: "ws_1", q: "payroll secret", scope: "all", limit: 20 });
  });
});

describe("PhoneFrame live Search overlay (item 348c)", () => {
  it("merges signed-in owner Cloud search and paired Mac search with waiting hits first and opens a Cloud thread", async () => {
    const cloud = mockCloud("owner");
    const pretend = practiceBackend({ paired: true });
    render(<PhoneFrame s={s} words={phoneWords} backend={grantFloor(pretend)} practice={null} cloud={cloud.transport} />);

    // Wait for the paired Mac to settle and the cloud session to open.
    await screen.findByTestId("phone-sheet", {}, { timeout: 3000 });
    await waitFor(() => expect(cloud.sent.some((r) => r.path === "/v1/web/shops")).toBe(true));

    await openSearchFromDrawer();
    expect(screen.getByTestId("search-scope-all")).toBeTruthy();
    expect(screen.getByTestId("search-scope-routines")).toBeTruthy();
    expect(screen.getByTestId("search-scope-memory")).toBeTruthy();

    fireEvent.change(screen.getByTestId("search-input"), { target: { value: "December" } });

    // After the 250ms debounce, both POST /v1/web/search (body-only!) and the Mac's search RPC resolve.
    await waitFor(
      () => {
        expect(screen.getByTestId("search-waiting").textContent).toContain("Approve December invoice ••••");
        expect(screen.getByTestId("search-waiting").textContent).toContain('mail send --to all-clients --subject "December update"');
        expect(screen.getByTestId("search-chats").textContent).toContain("…December rice restock…");
        expect(screen.getByTestId("search-routines").textContent).toContain("December morning summary");
      },
      { timeout: SEARCH_DEBOUNCE_MS + 2000 },
    );

    const searchCall = cloud.sent.find((r) => r.path === "/v1/web/search");
    expect(searchCall?.method).toBe("POST");
    expect(searchCall?.query).toBeUndefined();
    expect(searchCall?.body).toEqual({ shop: "ws_1", q: "December", scope: "all", limit: 20 });

    // Opening the Cloud chat hit navigates directly to CloudChatPage with Back and closes the overlay.
    fireEvent.click(within(screen.getByTestId("search-chats")).getByRole("button", { name: /December rice restock/ }));
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());
    expect(await within(await screen.findByTestId("cloud-chat")).findByText("Check December rice stock")).toBeTruthy();
  });

  it("omits owner-only scope chips for a helper workspace and never sends owner-only cloud scopes", async () => {
    const cloud = mockCloud("helper");
    const pretend = practiceBackend({ paired: false });
    render(<PhoneFrame s={s} words={phoneWords} backend={grantFloor(pretend)} practice={null} cloud={cloud.transport} />);
    await screen.findByTestId("companion-thread");

    await openSearchFromDrawer();
    expect(screen.queryByTestId("search-scope-routines")).toBeNull();
    expect(screen.queryByTestId("search-scope-memory")).toBeNull();
    expect(screen.queryByTestId("search-scope-chat")).toBeNull();

    fireEvent.change(screen.getByTestId("search-input"), { target: { value: "December" } });
    await waitFor(
      () => {
        expect(screen.getByTestId("search-waiting").textContent).toContain("Approve December invoice ••••");
      },
      { timeout: SEARCH_DEBOUNCE_MS + 2000 },
    );
    const searchCalls = cloud.sent.filter((r) => r.path === "/v1/web/search");
    expect(searchCalls).toHaveLength(1);
    expect(searchCalls[0]!.body).toEqual({ shop: "ws_1", q: "December", scope: "all", limit: 20 });
    expect(screen.queryByTestId("search-routines")).toBeNull();
  });

  it("runs Practice mode search over the pretend Mac with zero network calls to /v1/web/search", async () => {
    const fetchSpy = vi.fn(async (_input: RequestInfo | URL) => new Response(JSON.stringify({ relay: "on" }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchSpy);
    const pretend = practiceBackend({ paired: true });
    render(<PhoneFrame s={s} words={phoneWords} backend={grantFloor(pretend)} practice={pretend} />);

    await screen.findByTestId("phone-sheet", {}, { timeout: 3000 });
    await openSearchFromDrawer();

    // Practice mode has no cloud session so owner cloud scopes are omitted.
    expect(screen.queryByTestId("search-scope-routines")).toBeNull();
    expect(screen.queryByTestId("search-scope-memory")).toBeNull();

    // "Monday" appears only inside a closed Mac chat's message body ("9:00 to 18:00, every day but Monday"), proving the live Mac RPC ran.
    fireEvent.change(screen.getByTestId("search-input"), { target: { value: "Monday" } });
    await waitFor(
      () => {
        expect(screen.getByTestId("search-chats").textContent).toContain("Tidy the studio's website");
        expect(screen.getByTestId("search-chats").textContent).toContain("every day but Monday");
      },
      { timeout: SEARCH_DEBOUNCE_MS + 2000 },
    );
    expect(fetchSpy.mock.calls.some(([url]) => String(url).includes("/search"))).toBe(false);
    expect(phoneWords.settings["phone.find.search"]).toBe("Search");
  });

  it("shows an honest offline state when Cloud search cannot reach the network", async () => {
    const cloud = mockCloud("owner");
    cloud.setSearchOffline(true);
    const pretend = practiceBackend({ paired: false });
    render(<PhoneFrame s={s} words={phoneWords} backend={grantFloor(pretend)} practice={null} cloud={cloud.transport} />);
    await screen.findByTestId("companion-thread");

    await openSearchFromDrawer();
    fireEvent.change(screen.getByTestId("search-input"), { target: { value: "December" } });
    await waitFor(
      () => {
        expect(screen.getByTestId("search-offline").textContent).toContain(phoneWords.settings["phone.find.offline"]);
      },
      { timeout: SEARCH_DEBOUNCE_MS + 2000 },
    );
    expect(screen.queryByTestId("search-none")).toBeNull();
  });
});
