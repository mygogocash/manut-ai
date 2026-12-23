// End-to-end phone host live More and Settings controls tests (item 344d): exercises `PhoneFrame` through the phone's
// native `manut-api` plugin transport (`phoneTransport(phoneApi(...))`), native `manut-prefs` plugin store
// (`createPhonePrefsStore`), and sealed `manut-offline` store (`phoneOffline`) across signed-in owner, signed-in helper
// (with and without `sales` grant), workspace switching & persistence, late read races, 3-step approval-core removals,
// vault password secrecy, Google OAuth external browser seam, account deletion cleanup, offline mutation blocking, and
// Practice / signed-out Mac-only regressions.
import { encodeDecision, encodeRequest } from "@manut/approval-core";
import { formatMoney } from "@manut/format";
import {
  cloudEn,
  forgetHeldCloudDeletion,
  hasHeldCloudDeletion,
  offlineEn,
  practiceBackend,
  type CloudWorkspace,
  type OfflineStore,
} from "@manut/mobile-ui";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { phoneApi, phoneTransport, type PluginCall } from "../src/api";
import { phoneControls, saveExportOnPhone } from "../src/controls";
import { grantFloor } from "../src/grantFloor";
import { PhoneFrame } from "../src/host";
import { createPhonePrefsStore, type PrefsPluginCall } from "../src/prefs";
import { phoneStrings, phoneWords } from "../src/strings";

const s = phoneStrings();
const T0 = Date.parse("2026-12-07T03:00:00Z");
const SECRET = "PhoneVaultPass-344d";

const OWNER_WS: CloudWorkspace = { id: "t_owner", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
const HELPER_WS: CloudWorkspace = { id: "t_helper", name: "Noi Studio", ownerName: "Noi", role: "helper", you: "h-1", ready: true };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeCommandRequest(id: string, detail: Record<string, unknown>, revision = 1) {
  return encodeRequest({
    id,
    kind: "command",
    revision,
    createdAt: T0 - 10_000,
    expiresAt: T0 + 600_000,
    options: [
      { id: "remove", label: "Remove", effect: "approve" },
      { id: "keep", label: "Keep", effect: "decline" },
    ],
    detail,
  });
}

function makeDecision(requestId: string, approve: boolean, seenRevision = 1) {
  return encodeDecision({
    requestId,
    optionId: approve ? "remove" : "keep",
    seenRevision,
    role: "owner",
    decidedBy: "o-1",
    decidedAt: T0,
  });
}

interface RecordedPluginRequest {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

/** Simulates the native `manut-api`, `manut-prefs`, and `manut-offline` Tauri plugins in memory. */
function makePhoneHarness(options: {
  workspaces?: CloudWorkspace[];
  helperBudget?: { spentSatang: number; capSatang: number } | null;
  initialPrefs?: string | null;
  signedIn?: boolean;
  paired?: boolean;
  online?: boolean;
} = {}) {
  const state = {
    signedIn: options.signedIn ?? true,
    workspaces: options.workspaces ?? [OWNER_WS, HELPER_WS],
    ownerBudget: { spentSatang: 18_725, capSatang: 50_000 },
    helperBudget: options.helperBudget === undefined ? null : options.helperBudget,
    budgetGate: null as null | { shop: string; gate: Promise<void> },
    routines: [
      {
        id: "rt-night",
        name: "Night order replies",
        when: "Every night 21:00 to 08:00",
        action: "reply",
        timeZone: "Asia/Bangkok",
        paused: false,
        next: "2026-12-07T14:00:00Z",
        trigger: { kind: "window", from: "21:00", to: "08:00" },
        allowable: true,
        allowance: null as null | { from: string; to: string },
      },
      {
        id: "rt-brief",
        name: "Morning brief",
        when: "Every day at 08:00",
        action: "brief",
        timeZone: "Asia/Bangkok",
        paused: false,
        next: "2026-12-08T01:00:00Z",
        trigger: { kind: "cron" },
        allowable: false,
        allowance: null as null | { from: string; to: string },
      },
    ],
    facts: [
      { id: "fact-1", text: "Free delivery over 500 baht", status: "waiting", source: { kind: "learned" } },
      { id: "fact-2", text: "Closed on Mondays", status: "confirmed", source: { kind: "owner" } },
    ],
    signIns: [
      {
        id: "si-1",
        site: "Seller Centre",
        origins: ["https://seller.example.co.th"],
        username: "northlight.official",
        members: ["nam"],
        state: "working",
        passwordSetAt: "2026-12-01T00:00:00Z",
      },
    ],
    outposts: [{ id: "op-1", name: "Fon's Mac", kind: "this_mac", status: "online" }],
    google: { connected: false, connection: null as null | Record<string, unknown> },
    threads: [
      { id: "cht-1", title: "Restock jasmine rice", createdAt: "2026-12-07T01:00:00Z", updatedAt: "2026-12-07T02:00:00Z", messageCount: 3 },
    ],
    deletionMode: "ok" as "ok" | "incomplete_once",
    online: options.online ?? true,
    exportTooLarge: false,
    offlineClearFails: false,
    offlineClearGate: null as null | Promise<void>,
    removeGate: null as null | Promise<void>,
    putGate: null as null | Promise<void>,
    putScopes: [] as string[],
    apiCleared: 0,
    offlineCleared: 0,
    prefsDoc: options.initialPrefs ?? null,
    prefsWrites: [] as string[],
    savedFiles: [] as Array<{ name: string; body: string }>,
    openedExternal: [] as string[],
  };

  const requests: RecordedPluginRequest[] = [];

  const apiCall: PluginCall = async (command, args = {}) => {
    if (command === "plugin:manut-api|signed_in") return { signedIn: state.signedIn };
    if (command === "plugin:manut-api|clear") {
      state.apiCleared += 1;
      state.signedIn = false;
      return {};
    }
    if (command !== "plugin:manut-api|request") throw new Error(`Unexpected command ${command}`);
    const method = String(args.method);
    const fullPath = String(args.path);
    const body = typeof args.body === "string" ? (JSON.parse(args.body) as Record<string, unknown>) : undefined;
    requests.push({ method, path: fullPath, body });

    const [path, queryText] = fullPath.split("?");
    const query = new URLSearchParams(queryText ?? "");
    const shop = method === "GET" ? query.get("shop") ?? "" : String(body?.shop ?? "");

    const json = (status: number, payload: unknown) => ({ status, body: JSON.stringify(payload) });

    if (method === "POST" && path === "/v1/web/shops") {
      return state.signedIn ? json(200, { shops: state.workspaces }) : json(401, { error: "signed_out", emailSignIn: true });
    }
    if (method === "POST" && path === "/v1/web/sign-out") {
      state.signedIn = false;
      return json(200, { signedOut: true });
    }
    if (method === "GET" && path === "/v1/web/chat/companion") {
      return json(200, { current: { id: "cmp-1", segment: 1, companion: true }, earlier: [] });
    }
    if (method === "GET" && path === "/v1/web/chat/threads/cmp-1") {
      return json(200, { thread: { id: "cmp-1" }, messages: [], next: null });
    }
    if (method === "GET" && path === "/v1/web/feed") {
      return json(200, { posts: [], next: null });
    }
    if (method === "GET" && path === "/v1/web/approvals") {
      return json(200, { state: "open", approvals: [] });
    }
    if (method === "GET" && path === "/v1/web/budget") {
      if (state.budgetGate && state.budgetGate.shop === shop) await state.budgetGate.gate;
      if (shop === OWNER_WS.id) return json(200, state.ownerBudget);
      if (shop === HELPER_WS.id && state.helperBudget) return json(200, state.helperBudget);
      return json(403, { error: "owner_only" });
    }
    // Routines (owner only)
    if (path?.startsWith("/v1/web/routines")) {
      if (shop !== OWNER_WS.id) return json(403, { error: "owner_only" });
      if (method === "GET" && path === "/v1/web/routines") return json(200, { routines: state.routines });
      if (method === "POST" && path === "/v1/web/routines/pause") {
        const r = state.routines.find((x) => x.id === body?.routineId)!;
        r.paused = true;
        return json(200, { routine: { ...r, next: null } });
      }
      if (method === "POST" && path === "/v1/web/routines/resume") {
        const r = state.routines.find((x) => x.id === body?.routineId)!;
        r.paused = false;
        return json(200, { routine: r });
      }
      if (method === "POST" && path === "/v1/web/routines/allowance") {
        const r = state.routines.find((x) => x.id === body?.routineId)!;
        r.allowance = { from: "21:00", to: "08:00" };
        return json(200, { routine: r });
      }
      if (method === "POST" && path === "/v1/web/routines/allowance/revoke") {
        const r = state.routines.find((x) => x.id === body?.routineId)!;
        r.allowance = null;
        return json(200, { routine: r });
      }
      if (method === "POST" && path === "/v1/web/routines/removal") {
        return json(200, {
          request: makeCommandRequest("ask-rt", {
            action: "routine.remove",
            routineId: body?.routineId,
            name: body?.name,
            tenant: shop,
          }),
        });
      }
      if (method === "POST" && path === "/v1/web/routines/removal/decision") {
        return json(200, { decision: makeDecision(String(body?.approval), body?.approve === true, Number(body?.seenRevision)) });
      }
      if (method === "POST" && path === "/v1/web/routines/remove") {
        // The production endpoint refuses a removal that does not carry the ask the owner approved.
        if (body?.approval !== "ask-rt") return json(409, { error: "approval_required" });
        const id = String(body?.routineId);
        state.routines = state.routines.filter((x) => x.id !== id);
        return json(200, { removed: id });
      }
    }
    // Memory (owner only)
    if (path?.startsWith("/v1/web/memory")) {
      if (shop !== OWNER_WS.id) return json(403, { error: "owner_only" });
      if (method === "GET" && path === "/v1/web/memory") return json(200, { facts: state.facts });
      if (method === "POST" && path === "/v1/web/memory/remember") {
        const added = { id: "fact-3", text: String(body?.text), status: "confirmed", source: { kind: "owner" } };
        state.facts = [...state.facts, added];
        return json(200, added);
      }
      if (method === "POST" && path === "/v1/web/memory/confirm") {
        const fact = state.facts.find((x) => x.id === body?.id)!;
        fact.status = "confirmed";
        return json(200, fact);
      }
      if (method === "POST" && path === "/v1/web/memory/removal") {
        return json(200, {
          request: makeCommandRequest("ask-fact", {
            action: "memory.forget",
            factId: body?.id,
            text: body?.text,
            tenant: shop,
          }),
        });
      }
      if (method === "POST" && path === "/v1/web/memory/removal/decision") {
        return json(200, { decision: makeDecision(String(body?.approval), body?.approve === true, Number(body?.seenRevision)) });
      }
      if (method === "POST" && path === "/v1/web/memory/forget") {
        if (body?.approval !== "ask-fact") return json(409, { error: "approval_required" });
        const id = String(body?.id);
        state.facts = state.facts.filter((x) => x.id !== id);
        return json(200, { id });
      }
    }
    // Vault & Google (owner only)
    if (path?.startsWith("/v1/web/vault/") || path?.startsWith("/v1/web/google")) {
      if (shop !== OWNER_WS.id) return json(403, { error: "owner_only" });
      if (method === "GET" && path === "/v1/web/vault/sign-ins") return json(200, { signIns: state.signIns });
      if (method === "POST" && path === "/v1/web/vault/sign-ins") {
        // The real endpoint requires the password; it is checked here and never logged or echoed.
        if (body?.password !== SECRET) return json(400, { error: "invalid_request" });
        const created = {
          id: "si-2",
          site: String(body?.site),
          origins: body?.origins as string[],
          username: String(body?.username),
          members: body?.members as string[],
          state: "working",
          passwordSetAt: "2026-12-07T03:00:00Z",
        };
        state.signIns = [...state.signIns, created];
        return json(200, { signIn: created });
      }
      if (method === "GET" && path === "/v1/web/vault/outposts") return json(200, { outposts: state.outposts });
      if (method === "GET" && path === "/v1/web/google") return json(200, state.google);
      if (method === "POST" && path === "/v1/web/google/connect") {
        return json(200, { url: "https://accounts.google.com/o/oauth2/v2/auth?state=phone344d" });
      }
    }
    // Data controls: export, threads, chat removal, account deletion
    if (method === "GET" && path === "/v1/web/tenant/export") {
      if (shop !== OWNER_WS.id) return json(403, { error: "owner_only" });
      if (state.exportTooLarge) return { error: "too_large" };
      return json(200, { tenant: shop, exportedAt: "2026-12-07T03:00:00Z", threads: state.threads });
    }
    if (method === "GET" && path === "/v1/web/chat/threads") {
      const ws = state.workspaces.find((w) => w.id === shop);
      if (!ws || ws.role !== "owner") return json(403, { error: "owner_only" });
      return json(200, { threads: state.threads });
    }
    if (method === "POST" && path === "/v1/web/chat/threads/removal") {
      return json(200, {
        request: makeCommandRequest("ask-chat", {
          action: "chat.thread.remove",
          threadId: body?.id,
          title: body?.title,
          tenant: shop,
        }),
      });
    }
    if (method === "POST" && path === "/v1/web/chat/threads/removal/decision") {
      return json(200, { decision: makeDecision(String(body?.approval), body?.approve === true, Number(body?.seenRevision)) });
    }
    if (method === "POST" && path === "/v1/web/chat/threads/remove") {
      if (body?.approval !== "ask-chat") return json(409, { error: "approval_required" });
      if (state.removeGate) await state.removeGate;
      const id = String(body?.id);
      state.threads = state.threads.filter((t) => t.id !== id);
      return json(200, { id });
    }
    if (method === "POST" && path === "/v1/web/account/deletion") {
      if (state.deletionMode === "incomplete_once") {
        state.deletionMode = "ok";
        return json(500, { error: "deletion_incomplete" });
      }
      state.signedIn = false;
      return json(200, { deleted: true });
    }
    return json(404, { error: "not_found" });
  };

  const prefsCall: PrefsPluginCall = async (command, args = {}) => {
    if (command === "plugin:manut-prefs|read") return { document: state.prefsDoc };
    if (command === "plugin:manut-prefs|write") {
      const doc = String(args.document);
      state.prefsDoc = doc;
      state.prefsWrites.push(doc);
      return undefined;
    }
    if (command === "plugin:manut-prefs|remove") {
      state.prefsDoc = null;
      return undefined;
    }
    throw new Error(`Unexpected prefs command ${command}`);
  };

  const offlineStatus = async () => ({ ok: true as const, value: { on: true, bytes: 0 } });
  const offline: OfflineStore = {
    status: offlineStatus,
    turnOn: offlineStatus,
    turnOff: offlineStatus,
    clear: async () => {
      state.offlineCleared += 1;
      if (state.offlineClearGate) await state.offlineClearGate;
      if (state.offlineClearFails) return { ok: false as const, refusal: "failed" as const };
      return offlineStatus();
    },
    put: async (scope) => {
      state.putScopes.push(scope.workspace);
      if (state.putGate) await state.putGate;
      return offlineStatus();
    },
    read: async () => ({ ok: true, value: null }),
  };

  const transport = phoneTransport(phoneApi(apiCall));
  const controls = phoneControls({
    save: (name, body) => {
      state.savedFiles.push({ name, body });
    },
    isOnline: () => state.online,
    openExternal: (url) => state.openedExternal.push(url),
  });
  const prefs = createPhonePrefsStore({ call: prefsCall });
  const pretend = practiceBackend({ paired: options.paired ?? false });

  const view = render(
    <PhoneFrame
      s={s}
      words={phoneWords}
      backend={grantFloor(pretend)}
      practice={null}
      cloud={transport}
      offline={offline}
      prefs={prefs}
      controls={controls}
      clock={() => T0}
    />,
  );

  return { state, requests, prefs, controls, transport, offline, view, prefsCall };
}

let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  forgetHeldCloudDeletion();
  localStorage.clear();
  sessionStorage.clear();
  fetchSpy = vi.fn(async () => new Response(JSON.stringify({ relay: "on" }), { status: 200, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openMore() {
  fireEvent.click(await screen.findByTestId("shell-tab-more"));
  await screen.findByTestId("more-grid");
}

describe("signed-in owner live controls on the phone host (item 344d)", () => {
  it("switches workspaces via manut-prefs without localStorage, drops late budget reads, and clears on sign-out", async () => {
    // The helper has its own, different budget, so a late owner answer that overwrote it would show.
    const h = makePhoneHarness({ helperBudget: { spentSatang: 4_200, capSatang: 9_000 } });
    await screen.findByTestId("companion-thread");
    await openMore();

    // Owner sees Scheduled, Customize and Sites tiles on More.
    expect(screen.getByTestId("more-tile-scheduled")).toBeTruthy();
    expect(screen.getByTestId("more-tile-customize")).toBeTruthy();
    expect(screen.getByTestId("more-tile-sites")).toBeTruthy();

    // Opening Settings loads owner budget in integer satang and shows workspace switcher + Data controls + Sign out.
    const slowOwnerBudget = deferred<void>();
    h.state.budgetGate = { shop: OWNER_WS.id, gate: slowOwnerBudget.promise };
    fireEvent.click(screen.getByTestId("more-settings"));
    await screen.findByTestId("settings-sheet");
    expect(screen.getByTestId("settings-person").textContent).toContain("Fon");
    expect(screen.getByTestId("settings-workspace").textContent).toContain("Northlight Studio");
    expect(screen.getByTestId("settings-data")).toBeTruthy();

    // While Workspace A's budget read is still in flight, switch to Helper Workspace B via ArrowDown keyboard navigation.
    const group = screen.getByTestId("settings-workspaces");
    fireEvent.keyDown(group, { key: "ArrowDown" });
    await waitFor(() => expect(screen.getByTestId("settings-workspace").textContent).toContain("Noi Studio"));
    // Helper workspace never labels the person with the owner's name and hides Data controls.
    expect(screen.queryByTestId("settings-person")).toBeNull();
    expect(screen.queryByTestId("settings-data")).toBeNull();
    // The helper's own budget renders first; then the slow owner read is released and must be dropped, leaving the helper's.
    await waitFor(() => expect(screen.getByTestId("settings-budget-used").textContent).toContain(formatMoney(4_200)));
    await act(async () => {
      slowOwnerBudget.resolve();
      await new Promise((done) => setTimeout(done, 0));
    });
    expect(screen.getByTestId("settings-budget-used").textContent).toContain(formatMoney(4_200));
    expect(screen.getByTestId("settings-budget-used").textContent).not.toContain(formatMoney(18_725));

    // Choice persisted cleanly to manut-prefs (`activeWorkspace`), NEVER WebView localStorage.
    await waitFor(() => expect(h.state.prefsWrites.length).toBeGreaterThan(0));
    expect(JSON.parse(h.state.prefsDoc!)).toMatchObject({ activeWorkspace: HELPER_WS.id });
    expect(localStorage.length + sessionStorage.length).toBe(0);

    // Switch back to Owner workspace and confirm budget renders via @manut/format integer satang.
    h.state.budgetGate = null;
    fireEvent.click(within(group).getByText("Northlight Studio"));
    expect(await screen.findByTestId("settings-budget-used")).toBeTruthy();
    expect(screen.getByTestId("settings-budget-used").textContent).toContain(formatMoney(18_725));
    expect(screen.getByTestId("settings-budget-limit").textContent).toContain(formatMoney(50_000));

    // Switching from Owner to Helper drops the Owner's budget synchronously on the switch render (zero 1-frame flash).
    const slowHelperBudget = deferred<void>();
    h.state.budgetGate = { shop: HELPER_WS.id, gate: slowHelperBudget.promise };
    fireEvent.click(within(group).getByText("Noi Studio"));
    expect(screen.queryByTestId("settings-budget-used")).toBeNull();
    slowHelperBudget.resolve();
    await waitFor(() => expect(JSON.parse(h.state.prefsDoc!).activeWorkspace).toBe(HELPER_WS.id));
    h.view.unmount();

    const reloaded = makePhoneHarness({ initialPrefs: h.state.prefsDoc });
    await screen.findByTestId("companion-thread");
    await openMore();
    expect(screen.queryByTestId("more-tile-scheduled")).toBeNull();
    expect(screen.queryByTestId("more-tile-customize")).toBeNull();
    expect(screen.queryByTestId("more-tile-sites")).toBeNull();

    // Signing out from Settings clears activeWorkspace in manut-prefs, Keychain jar, and offline copy.
    fireEvent.click(screen.getByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-out"));
    await waitFor(() => expect(reloaded.state.offlineCleared).toBe(1));
    await waitFor(() => expect(reloaded.state.apiCleared).toBe(1));
    await waitFor(() => expect(JSON.parse(reloaded.state.prefsDoc!).activeWorkspace).toBeNull());
    // Zero direct fetch() calls to /v1/* anywhere in the flow.
    expect(fetchSpy.mock.calls.some(([url]) => String(url).includes("/v1/"))).toBe(false);
  });

  it("drives Scheduled (pause, night allowance via approval-core, 3-step removal) and Customize (remember, confirm, 3-step Forget)", async () => {
    const h = makePhoneHarness();
    await screen.findByTestId("companion-thread");
    await openMore();

    // Scheduled
    fireEvent.click(screen.getByTestId("more-tile-scheduled"));
    await screen.findByTestId("scheduled");
    const nightCard = await screen.findByText("Night order replies");
    const nightItem = nightCard.closest("li")!;
    fireEvent.click(within(nightItem).getByTestId("routine-pause"));
    await waitFor(() => expect(within(nightItem).getByTestId("routine-state").textContent).toBe(s.controls.paused));

    // Night reply allowance requires confirming the exact sentence before sending order_status_reply.
    fireEvent.click(within(nightItem).getByTestId("routine-night"));
    expect(await within(nightItem).findByTestId("night-ask")).toBeTruthy();
    fireEvent.click(within(nightItem).getByTestId("night-yes"));
    await waitFor(() => expect(within(nightItem).queryByTestId("night-ask")).toBeNull());
    const allowReq = h.requests.find((r) => r.path === "/v1/web/routines/allowance");
    expect(allowReq?.body).toEqual({ routineId: "rt-night", scope: "order_status_reply", from: "21:00", to: "08:00", shop: OWNER_WS.id });

    // 3-step removal of Morning brief through approval-core.
    const briefItem = screen.getByText("Morning brief").closest("li")!;
    fireEvent.click(within(briefItem).getByTestId("routine-remove"));
    expect(await within(briefItem).findByTestId("remove-ask")).toBeTruthy();
    fireEvent.click(within(briefItem).getByTestId("remove-yes"));
    await waitFor(() => expect(screen.queryByText("Morning brief")).toBeNull());
    expect(h.requests.filter((r) => r.path.startsWith("/v1/web/routines/remov")).map((r) => r.path)).toEqual([
      "/v1/web/routines/removal",
      "/v1/web/routines/removal/decision",
      "/v1/web/routines/remove",
    ]);

    // Back to More -> Customize
    fireEvent.click(screen.getByTestId("shell-back"));
    await screen.findByTestId("more-grid");
    fireEvent.click(screen.getByTestId("more-tile-customize"));
    await screen.findByTestId("customize");

    // Remember a new fact and 3-step Forget an existing fact.
    fireEvent.change(await screen.findByTestId("remember-field"), { target: { value: "Ships via Flash" } });
    fireEvent.click(screen.getByTestId("remember"));
    await screen.findByText("Ships via Flash");

    const mondayCard = screen.getByText("Closed on Mondays").closest("li")!;
    fireEvent.click(within(mondayCard).getByTestId("fact-forget"));
    expect(await within(mondayCard).findByTestId("forget-ask")).toBeTruthy();
    fireEvent.click(within(mondayCard).getByTestId("forget-yes"));
    await waitFor(() => expect(screen.queryByText("Closed on Mondays")).toBeNull());
    expect(h.requests.filter((r) => r.path.startsWith("/v1/web/memory/")).map((r) => r.path)).toContain("/v1/web/memory/forget");

    // Pin Customize so it opens as a root tab, then switch from Owner to Helper in Settings and verify it redirects cleanly to More.
    fireEvent.click(screen.getByTestId("shell-back"));
    await screen.findByTestId("more-grid");
    fireEvent.click(screen.getByTestId("more-options-customize"));
    fireEvent.click(screen.getByTestId("more-pin-customize"));
    fireEvent.click(await screen.findByTestId("shell-tab-pin:customize"));
    await screen.findByTestId("customize");

    fireEvent.click(screen.getByTestId("phone-menu"));
    fireEvent.click(await screen.findByTestId("phone-drawer-account"));
    const group = await screen.findByTestId("settings-workspaces");
    fireEvent.click(within(group).getByText("Noi Studio"));
    fireEvent.click(screen.getByTestId("settings-close"));
    await screen.findByTestId("more-grid");
    expect(screen.queryByTestId("customize")).toBeNull();
    expect(screen.queryByTestId("shell-tab-pin:customize")).toBeNull();
  });

  it("drives Sites (vault password never leaks, Google OAuth opens through system browser seam) and Data controls (export, 3-step chat delete, account deletion clears Keychain + offline cache)", async () => {
    const logs: unknown[][] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logs.push(args));
    }
    const h = makePhoneHarness();
    await screen.findByTestId("companion-thread");
    await openMore();

    // Sites: add a sign-in (password emptied & never leaked) and connect Google via external browser seam.
    fireEvent.click(screen.getByTestId("more-tile-sites"));
    await screen.findByTestId("sites");
    fireEvent.click(await screen.findByTestId("sign-in-add"));
    fireEvent.change(screen.getByTestId("add-site"), { target: { value: "Lazada" } });
    fireEvent.change(screen.getByTestId("add-origins"), { target: { value: "https://sellercenter.lazada.co.th" } });
    fireEvent.change(screen.getByTestId("add-username"), { target: { value: "northlight" } });
    const pw = screen.getByTestId("password-field") as HTMLInputElement;
    fireEvent.change(pw, { target: { value: SECRET } });
    fireEvent.click(screen.getByTestId("member-nam"));
    fireEvent.click(screen.getByTestId("add-save"));
    await screen.findByText("Lazada");
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(JSON.stringify(logs)).not.toContain(SECRET);

    fireEvent.click(await screen.findByTestId("google-connect"));
    const consentLink = await screen.findByTestId("google-consent-link");
    fireEvent.click(consentLink);
    expect(h.state.openedExternal).toEqual(["https://accounts.google.com/o/oauth2/v2/auth?state=phone344d"]);

    // Back to More -> Settings -> Data controls
    fireEvent.click(screen.getByTestId("shell-back"));
    await screen.findByTestId("more-grid");
    fireEvent.click(screen.getByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-data"));
    await screen.findByTestId("data-controls");

    // Export saves workspace JSON.
    fireEvent.click(screen.getByTestId("export"));
    await screen.findByTestId("export-said");
    expect(h.state.savedFiles).toHaveLength(1);
    expect(h.state.savedFiles[0]!.name).toBe("manut-ai-export-t-owner-2026-12-07.json");

    // 3-step chat deletion through approval-core wipes the sealed offline copy and refreshes the drawer thread list.
    const chatsSection = screen.getByTestId("data-chats");
    const chatCard = (await within(chatsSection).findByText("Restock jasmine rice")).closest("li")!;
    fireEvent.click(within(chatCard).getByTestId("chat-delete"));
    expect(await within(chatCard).findByTestId("chat-delete-ask")).toBeTruthy();
    fireEvent.click(within(chatCard).getByTestId("chat-delete-yes"));
    await waitFor(() => expect(screen.queryByText("Restock jasmine rice")).toBeNull());
    await waitFor(() => expect(h.state.offlineCleared).toBe(1));

    // Typed account deletion: stays disabled until exact workspace name matches, then clears Keychain + offline cache + signs out with zero sign-out POST.
    const deleteBtn = screen.getByTestId("account-delete") as HTMLButtonElement;
    expect(deleteBtn.disabled).toBe(true);
    fireEvent.change(screen.getByTestId("account-name"), { target: { value: "Northlight Studio" } });
    expect(deleteBtn.disabled).toBe(false);
    fireEvent.click(deleteBtn);

    await waitFor(() => expect(h.state.apiCleared).toBe(1));
    await waitFor(() => expect(h.state.offlineCleared).toBe(2));
    expect(await within(await screen.findByTestId("cloud-account")).findByRole("button", { name: cloudEn.start })).toBeTruthy();
    expect(h.requests.filter((r) => r.path === "/v1/web/sign-out")).toHaveLength(0);
    expect(fetchSpy.mock.calls.some(([url]) => String(url).includes("/v1/"))).toBe(false);
  });

  it("recovers a stopped account deletion as account-only Data controls even when zero workspaces remain", async () => {
    const h = makePhoneHarness({ workspaces: [OWNER_WS] });
    h.state.deletionMode = "incomplete_once";
    await screen.findByTestId("companion-thread");
    await openMore();
    fireEvent.click(screen.getByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-data"));
    await screen.findByTestId("data-controls");

    fireEvent.change(screen.getByTestId("account-name"), { target: { value: "Northlight Studio" } });
    fireEvent.click(screen.getByTestId("account-delete"));
    expect(await screen.findByTestId("account-finish")).toBeTruthy();
    // The first, interrupted attempt's confirmation: Finish deleting must send exactly this, not one rebuilt from the
    // (now empty) workspace list, which the production endpoint refuses with 409 owned_changed.
    const firstDeletion = h.requests.filter((r) => r.path === "/v1/web/account/deletion");
    expect(firstDeletion).toHaveLength(1);
    expect(firstDeletion[0]!.body).toEqual({ owned: [{ shop: OWNER_WS.id, name: "Northlight Studio" }] });
    h.view.unmount();

    // After re-sign-in with zero workspaces left, Data controls stays reachable in account-only mode to finish deleting.
    const retry = makePhoneHarness({ workspaces: [] });
    await screen.findByTestId("more-grid");
    fireEvent.click(screen.getByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-data"));
    expect(screen.queryByTestId("data-export")).toBeNull();
    expect(screen.queryByTestId("data-chats")).toBeNull();
    fireEvent.click(await screen.findByTestId("account-finish"));
    await waitFor(() => expect(retry.state.apiCleared).toBe(1));
    expect(retry.requests.filter((r) => r.path === "/v1/web/account/deletion").map((r) => r.body)).toEqual([firstDeletion[0]!.body]);
    await waitFor(() => expect(retry.state.offlineCleared).toBe(1));
    retry.view.unmount();

    // Explicit Sign out clears heldCloudDeletion so a later account signing in never inherits it.
    const second = makePhoneHarness({ workspaces: [OWNER_WS] });
    second.state.deletionMode = "incomplete_once";
    await screen.findByTestId("companion-thread");
    await openMore();
    fireEvent.click(screen.getByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-data"));
    await screen.findByTestId("data-controls");
    fireEvent.change(screen.getByTestId("account-name"), { target: { value: "Northlight Studio" } });
    fireEvent.click(screen.getByTestId("account-delete"));
    expect(await screen.findByTestId("account-finish")).toBeTruthy();
    fireEvent.click(screen.getByTestId("shell-back"));
    await screen.findByTestId("more-grid");
    fireEvent.click(screen.getByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-out"));
    await waitFor(() => expect(second.state.apiCleared).toBe(1));
    // The frame has reached the signed-out phase, which is what clears the held confirmation, before it goes away.
    await waitFor(() => expect(screen.queryByTestId("more-grid")).toBeNull());
    await screen.findByText(cloudEn.start);
    second.view.unmount();

    // Next sign-in with zero workspaces sees no inherited account-only Data controls. The empty-account startup also has
    // no More grid, so wait until the next account's workspaces were read and answered before asserting it.
    const next = makePhoneHarness({ workspaces: [] });
    await waitFor(() => expect(next.requests.some((r) => r.path === "/v1/web/shops")).toBe(true));
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0));
    });
    expect(hasHeldCloudDeletion([])).toBe(false);
    expect(screen.queryByTestId("more-grid")).toBeNull();
  });

  it("surfaces an honest warning toast when native offline erase fails after deleting a chat in Data controls", async () => {
    const h = makePhoneHarness({ workspaces: [OWNER_WS] });
    h.state.offlineClearFails = true;
    await screen.findByTestId("companion-thread");
    await openMore();
    fireEvent.click(screen.getByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-data"));
    const chatsSection = await screen.findByTestId("data-chats");
    const chatCard = (await within(chatsSection).findByText("Restock jasmine rice")).closest("li")!;
    fireEvent.click(within(chatCard).getByTestId("chat-delete"));
    fireEvent.click(await within(chatCard).findByTestId("chat-delete-yes"));
    await waitFor(() => expect(screen.queryByText("Restock jasmine rice")).toBeNull());
    expect((await screen.findAllByText(offlineEn.failed)).length).toBeGreaterThan(0);
  });

  it("delivers production iOS exports via Web Share, surfaces too_large recovery for >16 MiB exports, and skips stale thread refresh after workspace switch", async () => {
    // 1. `saveExportOnPhone` uses navigator.share({ files }) when supported and fails closed otherwise (never a Blob click).
    const shared: ShareData[] = [];
    const origShare = navigator.share;
    const origCanShare = navigator.canShare;
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (data: ShareData) => {
        shared.push(data);
      },
    });
    try {
      await saveExportOnPhone("export.json", "{\"tenant\":\"t_owner\"}");
      expect(shared).toHaveLength(1);
      expect(shared[0]?.files?.[0]?.name).toBe("export.json");

      // Unavailable file sharing rejects cleanly so `exportData` returns `save_failed`.
      Object.defineProperty(navigator, "canShare", { configurable: true, value: () => false });
      await expect(saveExportOnPhone("export.json", "{}")).rejects.toThrow("share_unavailable");

      // A slow export outlives the tap's activation: the saver asks for a second tap and never calls share() without one,
      // and a NotAllowedError from share() is the same ask rather than a lost file.
      Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
      Object.defineProperty(navigator, "userActivation", { configurable: true, value: { isActive: false, hasBeenActive: true } });
      await expect(saveExportOnPhone("export.json", "{}")).rejects.toThrow("share_needs_tap");
      expect(shared).toHaveLength(1);
      Object.defineProperty(navigator, "userActivation", { configurable: true, value: { isActive: true, hasBeenActive: true } });
      Object.defineProperty(navigator, "share", {
        configurable: true,
        value: async () => {
          throw new DOMException("no activation", "NotAllowedError");
        },
      });
      await expect(saveExportOnPhone("export.json", "{}")).rejects.toThrow("share_needs_tap");
    } finally {
      Object.defineProperty(navigator, "share", { configurable: true, value: origShare });
      Object.defineProperty(navigator, "canShare", { configurable: true, value: origCanShare });
      Reflect.deleteProperty(navigator, "userActivation");
    }

    // 2. Exports above the 16 MiB native cap surface `too_large` directing the owner to `/app/`.
    const dottedOwner: CloudWorkspace = { id: "legacy.one", name: "Legacy Shop", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
    const h = makePhoneHarness({ workspaces: [OWNER_WS, dottedOwner] });
    h.state.exportTooLarge = true;
    await screen.findByTestId("companion-thread");
    await openMore();
    fireEvent.click(screen.getByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-data"));
    fireEvent.click(await screen.findByTestId("export"));
    expect((await screen.findByTestId("export-error")).textContent).toBe(s.data!.refusal.too_large);

    // 3. Switching from workspace A to dotted workspace `legacy.one` while offline clear is pending skips A's stale thread retry,
    //    and persists `legacy.one` cleanly into manut-prefs.
    const clearGate = deferred<void>();
    h.state.offlineClearGate = clearGate.promise;
    const chatsSection = await screen.findByTestId("data-chats");
    const chatCard = (await within(chatsSection).findByText("Restock jasmine rice")).closest("li")!;
    fireEvent.click(within(chatCard).getByTestId("chat-delete"));
    fireEvent.click(await within(chatCard).findByTestId("chat-delete-yes"));
    await waitFor(() => expect(h.state.offlineCleared).toBe(1));

    // Switch to `legacy.one` while A's `copy.clear()` is still awaiting `clearGate`.
    fireEvent.click(screen.getByTestId("shell-back"));
    await screen.findByTestId("more-grid");
    fireEvent.click(screen.getByTestId("more-settings"));
    const group = await screen.findByTestId("settings-workspaces");
    fireEvent.click(within(group).getByText("Legacy Shop"));
    await waitFor(() => expect(JSON.parse(h.state.prefsDoc!).activeWorkspace).toBe("legacy.one"));

    // The new workspace's own thread read comes first; after that, finishing A's erase must cause no further thread read
    // for either workspace (a lost guard would call the latest retry, which asks for `legacy.one`, not `t_owner`).
    const threadReads = () => h.requests.filter((r) => r.path.startsWith("/v1/web/chat/threads?")).map((r) => r.path);
    await waitFor(() => expect(threadReads()).toContain("/v1/web/chat/threads?shop=legacy.one"));
    const readsBefore = threadReads();
    await act(async () => {
      clearGate.resolve();
      await new Promise((done) => setTimeout(done, 0));
    });
    expect(threadReads()).toEqual(readsBefore);
    h.view.unmount();

    // 3b. A removal for A that answers while B's offline write is still on its way must not wipe B's copy (the store may have
    //     committed it before its reply arrived), and the copy is erased only if that write then fails.
    const raced = makePhoneHarness({ workspaces: [OWNER_WS, dottedOwner] });
    await screen.findByTestId("companion-thread");
    await openMore();
    fireEvent.click(screen.getByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-data"));
    const racedChats = await screen.findByTestId("data-chats");
    const racedCard = (await within(racedChats).findByText("Restock jasmine rice")).closest("li")!;
    const removeGate = deferred<void>();
    const putGate = deferred<void>();
    raced.state.removeGate = removeGate.promise;
    fireEvent.click(within(racedCard).getByTestId("chat-delete"));
    fireEvent.click(await within(racedCard).findByTestId("chat-delete-yes"));
    await waitFor(() => expect(raced.requests.some((r) => r.path === "/v1/web/chat/threads/remove")).toBe(true));
    raced.state.putGate = putGate.promise;
    fireEvent.click(screen.getByTestId("shell-back"));
    await screen.findByTestId("more-grid");
    fireEvent.click(screen.getByTestId("more-settings"));
    fireEvent.click(within(await screen.findByTestId("settings-workspaces")).getByText("Legacy Shop"));
    await waitFor(() => expect(raced.state.putScopes).toContain("legacy.one"));
    const clearsBefore = raced.state.offlineCleared;
    await act(async () => {
      removeGate.resolve();
      await new Promise((done) => setTimeout(done, 0));
    });
    expect(raced.state.offlineCleared).toBe(clearsBefore);
    await act(async () => {
      putGate.resolve();
      await new Promise((done) => setTimeout(done, 0));
    });
    expect(raced.state.offlineCleared).toBe(clearsBefore);
    raced.view.unmount();

    // 4. Account deletion with a paired Mac keeps the shell open and moves focus to More's page title.
    const paired = makePhoneHarness({ workspaces: [OWNER_WS], paired: true });
    await screen.findByTestId("phone-sheet");
    fireEvent.click(screen.getByTestId("phone-sheet-later"));
    await openMore();
    fireEvent.click(screen.getByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-data"));
    await screen.findByTestId("data-controls");
    fireEvent.change(screen.getByTestId("account-name"), { target: { value: "Northlight Studio" } });
    // The delete button holds the focus when it is pressed, so the heading below can only have it by deletion's own move.
    const deleteButton = screen.getByTestId("account-delete");
    deleteButton.focus();
    expect(document.activeElement).toBe(deleteButton);
    fireEvent.click(deleteButton);
    await screen.findByTestId("more-grid");
    await waitFor(() => expect(document.activeElement?.tagName).toBe("H1"));
    expect(paired.state.apiCleared).toBe(1);
  });
});

describe("signed-in helper scoping, offline blocking, and Practice/signed-out regressions", () => {
  it("hides owner-only tiles/pins/controls for a helper and shows Budget only when the helper has a sales grant", async () => {
    // Helper WITH sales grant sees Budget, never owner-only tiles or Data controls, and pinned Scheduled is hidden.
    const granted = makePhoneHarness({
      workspaces: [HELPER_WS],
      helperBudget: { spentSatang: 12_500, capSatang: 50_000 },
      initialPrefs: JSON.stringify({ pinnedTabs: ["scheduled"] }),
    });
    await screen.findByText(s.companion.noOwned);
    expect(screen.queryByTestId("shell-tab-pin:scheduled")).toBeNull();
    await openMore();
    expect(screen.queryByTestId("more-tile-scheduled")).toBeNull();
    expect(screen.queryByTestId("more-tile-customize")).toBeNull();
    expect(screen.queryByTestId("more-tile-sites")).toBeNull();

    fireEvent.click(screen.getByTestId("more-settings"));
    expect(await screen.findByTestId("settings-budget-used")).toBeTruthy();
    expect(screen.getByTestId("settings-budget-used").textContent).toContain(formatMoney(12_500));
    expect(screen.queryByTestId("settings-data")).toBeNull();
    expect(screen.queryByTestId("settings-person")).toBeNull();
    granted.view.unmount();

    // Helper WITHOUT sales grant gets owner_only on budget and sees no Budget group.
    const refused = makePhoneHarness({ workspaces: [HELPER_WS], helperBudget: null });
    await screen.findByText(s.companion.noOwned);
    await openMore();
    // The 403 owner_only answer is held back until after the sheet has drawn, then released: Budget must stay absent.
    const release = deferred<void>();
    refused.state.budgetGate = { shop: HELPER_WS.id, gate: release.promise };
    fireEvent.click(screen.getByTestId("more-settings"));
    await screen.findByTestId("settings-sheet");
    expect(screen.queryByTestId("settings-budget-used")).toBeNull();
    const budgetAsks = () => refused.requests.filter((r) => r.path.startsWith("/v1/web/budget")).length;
    await waitFor(() => expect(budgetAsks()).toBe(1));
    await act(async () => {
      release.resolve();
      await new Promise((done) => setTimeout(done, 0));
    });
    expect(screen.queryByTestId("settings-budget-used")).toBeNull();
    expect(screen.queryByTestId("settings-data")).toBeNull();
  });

  it("blocks mutations cleanly when offline without sending POST requests", async () => {
    const h = makePhoneHarness({ workspaces: [OWNER_WS] });
    await screen.findByTestId("companion-thread");
    await openMore();
    fireEvent.click(screen.getByTestId("more-tile-scheduled"));
    const nightCard = (await screen.findByText("Night order replies")).closest("li")!;

    h.state.online = false;
    const before = h.requests.length;
    fireEvent.click(within(nightCard).getByTestId("routine-pause"));
    expect(await within(nightCard).findByTestId("routine-error")).toBeTruthy();
    expect(h.requests.length).toBe(before);
  });

  it("keeps Practice mode and signed-out Mac-only mode completely free of cloud controls", async () => {
    // Practice mode: zero cloud controls, zero storage writes.
    const pretend = practiceBackend({ paired: true });
    const practicePrefs = createPhonePrefsStore({ practice: true });
    const practiceView = render(
      <PhoneFrame s={s} words={phoneWords} backend={grantFloor(pretend)} practice={pretend} prefs={practicePrefs} />,
    );
    await screen.findByTestId("phone-sheet");
    fireEvent.click(screen.getByTestId("phone-sheet-later"));
    await openMore();
    expect(screen.queryByTestId("more-tile-scheduled")).toBeNull();
    expect(screen.queryByTestId("more-tile-customize")).toBeNull();
    expect(screen.queryByTestId("more-tile-sites")).toBeNull();
    fireEvent.click(screen.getByTestId("more-settings"));
    await screen.findByTestId("settings-sheet");
    expect(screen.queryByTestId("settings-workspaces")).toBeNull();
    expect(screen.queryByTestId("settings-budget-used")).toBeNull();
    expect(screen.queryByTestId("settings-data")).toBeNull();
    expect(localStorage.length + sessionStorage.length).toBe(0);
    practiceView.unmount();

    // Signed-out with a paired Mac: writes nothing to manut-prefs and hides all cloud controls.
    const signedOut = makePhoneHarness({ signedIn: false, paired: true });
    await screen.findByTestId("phone-sheet");
    fireEvent.click(screen.getByTestId("phone-sheet-later"));
    await openMore();
    expect(screen.queryByTestId("more-tile-scheduled")).toBeNull();
    expect(screen.queryByTestId("more-tile-sites")).toBeNull();
    fireEvent.click(screen.getByTestId("more-settings"));
    await screen.findByTestId("settings-sheet");
    expect(screen.queryByTestId("settings-workspaces")).toBeNull();
    expect(screen.queryByTestId("settings-data")).toBeNull();
    expect(screen.queryByTestId("settings-out")).toBeNull();
    expect(signedOut.state.prefsWrites).toEqual([]);
  });
});
