// Live Search overlay, HTTP API client and Practice search tests for `/app/` (item 348c):
// - `createHttpApi.webSearch` sends search words strictly in the POST JSON body with zero query string, `x-manut-web: 1`, and `cache: "no-store"`.
// - `createFakeApi` Practice search runs in memory with zero network calls, enforces helper `owner_only` rules, masks secrets, and respects limits.
// - `OwnerShell` live Search merges local waiting requests, live Cloud search (`POST /v1/web/search`) and paired Mac `search` RPC, handles scope chips,
//   switches cleanly between owner and helper workspaces, and opens hits to `#needs`, `#chat`, `/app/chat/...`, `#scheduled`, `#customize` and `#mac`.
import { appStrings, practiceBackend, type MacChatTarget } from "@manut/mobile-ui";
import { SEARCH_DEBOUNCE_MS, type SearchScope } from "@manut/mobile-ui/shell";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHttpApi } from "../src/api/client";
import { ApiError } from "../src/api/types";
import { createFakeApi, PRACTICE_SIGN_IN_CODE } from "../src/api/fake";
import { PRACTICE_SHOPS } from "../src/api/practiceOwner";
import { OwnerApp } from "../src/app/OwnerApp";
import { OwnerShell, type ShellView } from "../src/app/OwnerShell";
import { PRACTICE_CHAT } from "../src/api/practiceChatLink";
import { renderWithApi, stubApi } from "./helpers";

vi.hoisted(() => {
  window.history.replaceState(null, "", "/app/?shell=1#more");
});

const s = appStrings();

async function signedInPracticeApi() {
  const api = createFakeApi({ pagePath: () => "/app/", pageSearch: () => "" });
  await api.requestEmailCode("fon@northlight.example");
  await api.webSignIn({ email: "fon@northlight.example", code: PRACTICE_SIGN_IN_CODE });
  return api;
}

beforeEach(() => {
  window.history.replaceState(null, "", "/app/?shell=1#more");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createHttpApi.webSearch (POST body-only security invariant)", () => {
  it("sends search words strictly in the POST JSON body with zero URL query string, x-manut-web header and no-store cache", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const api = createHttpApi({
      origin: "https://dev.manut.xyz",
      operatorKey: () => null,
      fetch: async (input, init) => {
        calls.push({ url: String(input), init });
        return new Response(JSON.stringify({ hits: [], partial: false }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    const controller = new AbortController();
    const res = await api.webSearch(
      { shop: "shop_1", q: "confidential salary", scope: "memory", limit: 10 },
      { signal: controller.signal },
    );
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://dev.manut.xyz/v1/web/search");
    expect(calls[0]!.url).not.toContain("?");
    expect(calls[0]!.url).not.toContain("confidential");
    expect(calls[0]!.init?.method).toBe("POST");
    expect(calls[0]!.init?.cache).toBe("no-store");
    expect(calls[0]!.init?.credentials).toBe("same-origin");
    const headers = calls[0]!.init?.headers as Record<string, string> | undefined;
    expect(headers?.["x-manut-web"]).toBe("1");
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      shop: "shop_1",
      q: "confidential salary",
      scope: "memory",
      limit: 10,
    });
  });

  it("keeps caller-abort forwarding connected until answerOf finishes reading the response body", async () => {
    let fetchSignal: AbortSignal | undefined;
    let bodyStarted!: () => void;
    const waitingBody = new Promise<void>((resolve) => {
      bodyStarted = resolve;
    });
    const api = createHttpApi({
      origin: "https://dev.manut.xyz",
      operatorKey: () => null,
      fetch: async (_input, init) => {
        fetchSignal = init?.signal ?? undefined;
        // Return a Response whose headers arrive immediately, while `.json()` waits on the underlying fetch signal.
        return {
          status: 200,
          json: () =>
            new Promise<unknown>((_resolve, reject) => {
              bodyStarted();
              fetchSignal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
            }),
        } as unknown as Response;
      },
    });
    const controller = new AbortController();
    const pending = api.webSearch({ shop: "shop_1", q: "slow body" }, { signal: controller.signal });
    await waitingBody;
    expect(fetchSignal?.aborted).toBe(false);
    // Aborting after headers arrived must still abort the underlying fetch controller and reject as network.
    controller.abort();
    expect(fetchSignal?.aborted).toBe(true);
    await expect(pending).rejects.toEqual(new ApiError(0, "network"));
  });
});

describe("Practice mode Cloud search (createFakeApi.webSearch)", () => {
  it("searches waiting approvals, companion chats, routines and memory facts in memory with waiting approvals first", async () => {
    const api = await signedInPracticeApi();
    const ownerShop = PRACTICE_SHOPS[0]!.id;

    // "books" matches both a waiting approval ("Append the books for 2026-10...") and a routine ("Monthly books").
    const allRes = await api.webSearch({ shop: ownerShop, q: "books", scope: "all" });
    expect(allRes.status).toBe(200);
    const hits = (allRes.body as { hits: { kind: string; snippet: string }[]; partial: boolean }).hits;
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits[0]!.kind).toBe("approval");
    expect(hits.some((h) => h.kind === "routine" && h.snippet.includes("Monthly books"))).toBe(true);

    // Scope filtering returns only that kind.
    const routinesOnly = await api.webSearch({ shop: ownerShop, q: "Morning", scope: "routines" });
    expect((routinesOnly.body as { hits: { kind: string }[] }).hits.every((h) => h.kind === "routine")).toBe(true);

    const memoryOnly = await api.webSearch({ shop: ownerShop, q: "Chiang Mai", scope: "memory" });
    expect((memoryOnly.body as { hits: { kind: string; snippet: string }[] }).hits).toEqual([
      expect.objectContaining({ kind: "fact", snippet: expect.stringContaining("Chiang Mai") }),
    ]);

    // Companion chat search matches Thai words without spaces.
    const chatOnly = await api.webSearch({ shop: ownerShop, q: "ยอดขาย", scope: "chat" });
    expect((chatOnly.body as { hits: { kind: string }[] }).hits.length).toBeGreaterThan(0);

    // Query length limit + 1 is refused with 400 query_too_long.
    const tooLong = await api.webSearch({ shop: ownerShop, q: "a".repeat(101) });
    expect(tooLong.status).toBe(400);
    expect((tooLong.body as { error: string }).error).toBe("query_too_long");
  });

  it("enforces helper scope rules: all returns waiting approvals only, and owner-only scopes answer 403 owner_only", async () => {
    const api = await signedInPracticeApi();
    const helperShop = PRACTICE_SHOPS[1]!.id;

    const ok = await api.webSearch({ shop: helperShop, q: "สตูดิโอ", scope: "all" });
    expect(ok.status).toBe(200);
    const hits = (ok.body as { hits: { kind: string }[] }).hits;
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.kind === "approval")).toBe(true);

    for (const forbidden of ["chat", "routines", "memory"] as const) {
      const denied = await api.webSearch({ shop: helperShop, q: "test", scope: forbidden });
      expect(denied.status, forbidden).toBe(403);
      expect((denied.body as { error: string }).error).toBe("owner_only");
    }
  });

  it("masks secrets before matching in Practice mode so keys cannot be read or discovered by searching", async () => {
    const api = await signedInPracticeApi();
    const ownerShop = PRACTICE_SHOPS[0]!.id;
    const secret = "sk-live-0123456789abcdefghijklmnopqrstuv";
    await api.webCompanionSend({ shop: ownerShop, text: `deployment key token=${secret} for billing` });

    const byWord = await api.webSearch({ shop: ownerShop, q: "for billing", scope: "chat" });
    expect(byWord.status).toBe(200);
    const hits = (byWord.body as { hits: { snippet: string }[] }).hits;
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.snippet).toContain("••••");
    expect(hits[0]!.snippet).not.toContain(secret);

    const byKey = await api.webSearch({ shop: ownerShop, q: "0123456789abcdef", scope: "chat" });
    expect((byKey.body as { hits: unknown[] }).hits).toEqual([]);
  });
});

describe("OwnerShell live Search overlay (item 348c)", () => {
  async function drawShell(opts: {
    who?: "owner" | "helper";
    paired?: boolean;
    work?: boolean;
    api?: ReturnType<typeof stubApi>;
    view?: ShellView;
    onSignedOut?: () => void;
    onShopsRefreshed?: (shops: typeof PRACTICE_SHOPS) => void;
    onOpenMac?: (target: MacChatTarget) => void;
  } = {}) {
    const api = opts.api ?? (await signedInPracticeApi());
    const shops = opts.who === "helper" ? [PRACTICE_SHOPS[1]!] : [...PRACTICE_SHOPS];
    const pretend = practiceBackend({
      paired: opts.paired ?? false,
      ...(opts.work ? { grant: { level: "work", terminal: false, manage: false } } : {}),
    });
    const rendered = render(
      <OwnerShell
        s={s}
        view={opts.view ?? "more"}
        signedIn
        waiting={0}
        practice={s.practiceMode}
        mode="fake"
        body={<p data-testid="view-body">the view</p>}
        mac={{ backend: pretend, practice: pretend }}
        account={{ name: "Fon", workspace: shops[0]!.name }}
        workspaces={{ shops, api }}
        {...(opts.onSignedOut ? { onSignedOut: opts.onSignedOut } : {})}
        {...(opts.onShopsRefreshed ? { onShopsRefreshed: opts.onShopsRefreshed } : {})}
        {...(opts.onOpenMac ? { onOpenMac: opts.onOpenMac } : {})}
      />,
    );
    return { api, pretend, ...rendered };
  }

  it("merges Practice cloud search and paired Practice Mac search, filters with scope chips, and opens hits cleanly", async () => {
    await drawShell({ who: "owner", paired: true });
    fireEvent.click(screen.getByTestId("more-search"));
    await screen.findByTestId("search-overlay");

    // Owner workspace shows All, Waiting, Chats, Routines and Memory chips.
    for (const scope of ["all", "approvals", "chat", "routines", "memory"] as SearchScope[]) {
      expect(screen.getByTestId(`search-scope-${scope}`)).toBeTruthy();
    }

    // "Monday" matches a Practice memory fact ("first Monday of every month") AND a paired Practice Mac chat message ("every day but Monday").
    fireEvent.change(screen.getByTestId("search-input"), { target: { value: "Monday" } });
    await waitFor(
      () => {
        expect(screen.getByTestId("search-memory").textContent).toContain("first Monday");
        expect(screen.getByTestId("search-chats").textContent).toContain("every day but Monday");
      },
      { timeout: SEARCH_DEBOUNCE_MS + 2000 },
    );

    // Filter to Memory: Mac chats hide, memory fact stays, and clicking it opens #customize.
    fireEvent.click(screen.getByTestId("search-scope-memory"));
    await waitFor(() => {
      expect(screen.queryByTestId("search-chats")).toBeNull();
      expect(screen.getByTestId("search-memory").textContent).toContain("first Monday");
    });
    fireEvent.click(within(screen.getByTestId("search-memory")).getByRole("button", { name: /first Monday/ }));
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());
    expect(window.location.hash).toBe("#customize");
  });

  it("opens cloud routine hits to #scheduled, approval hits to #needs, and linked thread hits to /app/chat/<ws>/<id>", async () => {
    const api = stubApi({
      webSearch: vi.fn(async () => ({
        status: 200,
        body: {
          hits: [
            {
              kind: "approval",
              id: "req-1",
              opens: { kind: "approval", taskId: "t1", requestId: "req-1" },
              at: "2026-12-07T08:00:00.000Z",
              snippet: "Reply about invoice ••••",
            },
            {
              kind: "thread",
              id: PRACTICE_CHAT.chat,
              opens: { kind: "thread", threadId: PRACTICE_CHAT.chat },
              at: "2026-12-07T07:00:00.000Z",
              snippet: "Invoice follow-up chat",
            },
            {
              kind: "routine",
              id: "rt-1",
              opens: { kind: "routine", routineId: "rt-1" },
              at: "2026-12-07T06:00:00.000Z",
              snippet: "Invoice weekly check",
            },
          ],
          partial: false,
        },
      })),
    });
    await drawShell({ who: "owner", api });

    // Open routine hit -> #scheduled
    fireEvent.click(screen.getByTestId("more-search"));
    fireEvent.change(await screen.findByTestId("search-input"), { target: { value: "invoice" } });
    await waitFor(() => expect(screen.getByTestId("search-routines")).toBeTruthy(), { timeout: SEARCH_DEBOUNCE_MS + 1500 });
    fireEvent.click(within(screen.getByTestId("search-routines")).getByRole("button", { name: /Invoice weekly check/ }));
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());
    expect(window.location.hash).toBe("#scheduled");

    // Open approval hit -> #needs
    fireEvent.click(screen.getByTestId("more-search"));
    fireEvent.change(await screen.findByTestId("search-input"), { target: { value: "invoice" } });
    await waitFor(() => expect(screen.getByTestId("search-waiting")).toBeTruthy(), { timeout: SEARCH_DEBOUNCE_MS + 1500 });
    fireEvent.click(within(screen.getByTestId("search-waiting")).getByRole("button", { name: /Reply about invoice/ }));
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());
    expect(window.location.hash).toBe("#needs");

    // Open linked thread hit -> /app/chat/<workspace>/<threadId>
    fireEvent.click(screen.getByTestId("more-search"));
    fireEvent.change(await screen.findByTestId("search-input"), { target: { value: "invoice" } });
    await waitFor(() => expect(screen.getByTestId("search-chats")).toBeTruthy(), { timeout: SEARCH_DEBOUNCE_MS + 1500 });
    fireEvent.click(within(screen.getByTestId("search-chats")).getByRole("button", { name: /Invoice follow-up chat/ }));
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());
    expect(window.location.pathname).toBe(`/app/chat/${PRACTICE_SHOPS[0]!.id}/${PRACTICE_CHAT.chat}`);
  });

  it("hides owner-only scope chips on a helper workspace and writes nothing to storage", async () => {
    const set = vi.spyOn(Storage.prototype, "setItem");
    await drawShell({ who: "helper", paired: false });
    fireEvent.click(screen.getByTestId("more-search"));
    await screen.findByTestId("search-overlay");
    expect(screen.queryByTestId("search-scope-routines")).toBeNull();
    expect(screen.queryByTestId("search-scope-memory")).toBeNull();
    expect(screen.queryByTestId("search-scope-chat")).toBeNull();

    fireEvent.change(screen.getByTestId("search-input"), { target: { value: "สตูดิโอ" } });
    await waitFor(
      () => {
        expect(screen.getByTestId("search-waiting").textContent).toContain("สตูดิโอ");
      },
      { timeout: SEARCH_DEBOUNCE_MS + 1500 },
    );
    expect(set).not.toHaveBeenCalled();
  });

  it("reopens an expired workspace cookie once via webShops on a 401 before giving up", async () => {
    let calls = 0;
    const webShops = vi.fn(async () => ({ signedIn: true as const, shops: [...PRACTICE_SHOPS] }));
    const webSearch = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return { status: 401, body: { error: "session_ended" } };
      return {
        status: 200,
        body: {
          hits: [{ kind: "routine", id: "rt-renewed", opens: { kind: "routine", routineId: "rt-renewed" }, at: "2026-12-07T08:00:00.000Z", snippet: "Renewed routine hit" }],
          partial: false,
        },
      };
    });
    const api = stubApi({ webSearch, webShops });
    await drawShell({ who: "owner", api });
    fireEvent.click(screen.getByTestId("more-search"));
    fireEvent.change(await screen.findByTestId("search-input"), { target: { value: "Renewed" } });
    await waitFor(
      () => {
        expect(screen.getByTestId("search-routines").textContent).toContain("Renewed routine hit");
      },
      { timeout: SEARCH_DEBOUNCE_MS + 1500 },
    );
    expect(webShops).toHaveBeenCalledTimes(1);
    expect(webSearch).toHaveBeenCalledTimes(2);
  });

  it("treats a second 401 after webShops confirms the account is signed in as a failed read, never a sign-out (rule 7)", async () => {
    const onSignedOut = vi.fn();
    const webShops = vi.fn(async () => ({ signedIn: true as const, shops: [...PRACTICE_SHOPS] }));
    const webSearch = vi.fn(async () => ({ status: 401, body: { error: "session_ended" } }));
    await drawShell({ who: "owner", api: stubApi({ webSearch, webShops }), onSignedOut });
    fireEvent.click(screen.getByTestId("more-search"));
    fireEvent.change(await screen.findByTestId("search-input"), { target: { value: "Renewed" } });
    await waitFor(() => expect(webSearch).toHaveBeenCalledTimes(2), { timeout: SEARCH_DEBOUNCE_MS + 1500 });
    await waitFor(() => expect(screen.getByTestId("search-status").textContent).not.toBe(""));
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it("drops a webShops answer that arrives after Search closed, so it cannot end or replace a later session (rule 1)", async () => {
    const onSignedOut = vi.fn();
    const onShopsRefreshed = vi.fn();
    let release: (v: { signedIn: false; emailSignIn: boolean }) => void = () => {};
    const webShops = vi.fn(() => new Promise<{ signedIn: false; emailSignIn: boolean }>((resolve) => { release = resolve; }));
    const webSearch = vi.fn(async () => ({ status: 401, body: { error: "session_ended" } }));
    await drawShell({ who: "owner", api: stubApi({ webSearch, webShops: webShops as never }), onSignedOut, onShopsRefreshed });
    fireEvent.click(screen.getByTestId("more-search"));
    fireEvent.change(await screen.findByTestId("search-input"), { target: { value: "Renewed" } });
    await waitFor(() => expect(webShops).toHaveBeenCalledTimes(1), { timeout: SEARCH_DEBOUNCE_MS + 1500 });
    fireEvent.keyDown(screen.getByTestId("search-overlay"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());
    release({ signedIn: false, emailSignIn: true });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onSignedOut).not.toHaveBeenCalled();
    expect(onShopsRefreshed).not.toHaveBeenCalled();
  });

  it("resets signed-in state and clears private requests from OwnerApp when cloud search discovers an ended session", async () => {
    window.history.replaceState(null, "", "/app/?shell=1#more");
    let signedIn = true;
    const practice = await signedInPracticeApi();
    const api = stubApi({
      webShops: vi.fn(async () =>
        signedIn ? { signedIn: true as const, shops: [PRACTICE_SHOPS[0]!] } : { signedIn: false as const, emailSignIn: true },
      ),
      webApprovals: (shop, state) => practice.webApprovals(shop, state),
      webCompanion: (shop) => practice.webCompanion(shop),
      webChatThread: (shop, thread, page) => practice.webChatThread(shop, thread, page),
      webFeed: (shop, page) => practice.webFeed(shop, page),
      webSearch: vi.fn(async () => {
        signedIn = false;
        return { status: 401, body: { error: "session_ended" } };
      }),
    });
    renderWithApi(<OwnerApp />, api, "live");

    // Wait for signed-in More screen before opening Search.
    const moreSearch = await screen.findByTestId("more-search", {}, { timeout: 5000 });
    fireEvent.click(moreSearch);
    const input = await screen.findByTestId("search-input");
    // "books" matches a loaded waiting approval before debounce triggers the 401 search.
    fireEvent.change(input, { target: { value: "books" } });
    await waitFor(() => expect(screen.getByTestId("search-waiting").textContent).toContain("books"));

    // Once the debounced search gets 401 and webShops confirms sign-out, OwnerApp clears loaded asks, closes Search and shows sign-in.
    expect(await screen.findByText(s.signedOutBody, {}, { timeout: SEARCH_DEBOUNCE_MS + 3000 })).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());

    // Reopening Search while signed out must find zero private requests from the ended session.
    fireEvent.click(await screen.findByTestId("shell-tab-more"));
    fireEvent.click(await screen.findByTestId("more-search"));
    fireEvent.change(await screen.findByTestId("search-input"), { target: { value: "books" } });
    expect(screen.queryByTestId("search-waiting")).toBeNull();
    expect(screen.getByTestId("search-none")).toBeTruthy();
  });

  it("revalidates workspaces on 403 owner_only and skips retrying disallowed scopes after a 401 role downgrade", async () => {
    const downgraded = [{ ...PRACTICE_SHOPS[0]!, role: "helper" as const }];
    const onShopsRefreshed = vi.fn();
    const webShops = vi.fn(async () => ({ signedIn: true as const, shops: downgraded }));
    const webSearch = vi.fn(async () => ({ status: 403, body: { error: "owner_only" } }));
    const api = stubApi({ webSearch, webShops });
    const view = await drawShell({ who: "owner", api, onShopsRefreshed });

    fireEvent.click(screen.getByTestId("more-search"));
    fireEvent.click(await screen.findByTestId("search-scope-routines"));
    fireEvent.change(screen.getByTestId("search-input"), { target: { value: "Morning" } });
    await waitFor(() => expect(webShops).toHaveBeenCalledTimes(1), { timeout: SEARCH_DEBOUNCE_MS + 1500 });
    expect(onShopsRefreshed).toHaveBeenCalledWith(downgraded);
    view.unmount();

    // 401 followed by webShops returning a downgraded helper role must apply refreshed shops and skip the wasted retry.
    const onShopsRefreshed2 = vi.fn();
    const webShops2 = vi.fn(async () => ({ signedIn: true as const, shops: downgraded }));
    const webSearch2 = vi.fn(async () => ({ status: 401, body: { error: "session_ended" } }));
    const api2 = stubApi({ webSearch: webSearch2, webShops: webShops2 });
    await drawShell({ who: "owner", api: api2, onShopsRefreshed: onShopsRefreshed2 });

    fireEvent.click(screen.getByTestId("more-search"));
    fireEvent.click(await screen.findByTestId("search-scope-routines"));
    fireEvent.change(screen.getByTestId("search-input"), { target: { value: "Morning" } });
    await waitFor(() => expect(onShopsRefreshed2).toHaveBeenCalledWith(downgraded), { timeout: SEARCH_DEBOUNCE_MS + 1500 });
    expect(webShops2).toHaveBeenCalledTimes(1);
    expect(webSearch2).toHaveBeenCalledTimes(1);
  });

  it("opens Mac chat search hits (loaded and live) at their { host, chat, waiting } target, while project hits open the Mac landing", async () => {
    const onOpenMac = vi.fn();
    await drawShell({ who: "owner", paired: true, work: true, onOpenMac });
    const host = "P".repeat(43);

    // Wait for the paired Practice Mac to connect and load its chats/projects while Search is open.
    fireEvent.click(screen.getByTestId("more-search"));
    const input = await screen.findByTestId("search-input");
    await waitFor(() => expect(screen.getByTestId("search-scope-projects")).toBeTruthy(), { timeout: 3000 });

    // Loaded waiting Mac chat row -> waiting: true
    fireEvent.change(input, { target: { value: "December" } });
    fireEvent.click(within(await screen.findByTestId("search-waiting")).getByRole("button", { name: /December client update/ }));
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());
    expect(window.location.hash).toBe("#mac");
    expect(onOpenMac).toHaveBeenLastCalledWith({ host, chat: "launch", waiting: true });

    // Loaded non-waiting Mac chat row -> waiting: false
    window.history.replaceState(null, "", "/app/?shell=1#more");
    fireEvent.click(screen.getByTestId("more-search"));
    fireEvent.change(await screen.findByTestId("search-input"), { target: { value: "Rates" } });
    fireEvent.click(within(await screen.findByTestId("search-chats")).getByRole("button", { name: /Rates for next year/ }));
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());
    expect(window.location.hash).toBe("#mac");
    expect(onOpenMac).toHaveBeenLastCalledWith({ host, chat: "prices", waiting: false });

    // Live Mac waiting ask snippet -> waiting: true
    window.history.replaceState(null, "", "/app/?shell=1#more");
    fireEvent.click(screen.getByTestId("more-search"));
    fireEvent.change(await screen.findByTestId("search-input"), { target: { value: "all-clients" } });
    await waitFor(() => expect(screen.getByTestId("search-waiting").textContent).toContain("December client update"), {
      timeout: SEARCH_DEBOUNCE_MS + 2000,
    });
    fireEvent.click(within(screen.getByTestId("search-waiting")).getByRole("button", { name: /December client update/ }));
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());
    expect(window.location.hash).toBe("#mac");
    expect(onOpenMac).toHaveBeenLastCalledWith({ host, chat: "launch", waiting: true });

    // Live Mac message snippet -> waiting: false
    window.history.replaceState(null, "", "/app/?shell=1#more");
    fireEvent.click(screen.getByTestId("more-search"));
    fireEvent.change(await screen.findByTestId("search-input"), { target: { value: "every day but Monday" } });
    await waitFor(() => expect(screen.getByTestId("search-chats").textContent).toContain("every day but Monday"), {
      timeout: SEARCH_DEBOUNCE_MS + 2000,
    });
    fireEvent.click(within(screen.getByTestId("search-chats")).getByRole("button", { name: /Tidy the studio's website/ }));
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());
    expect(window.location.hash).toBe("#mac");
    expect(onOpenMac).toHaveBeenLastCalledWith({ host, chat: "site", waiting: false });

    // Mac project hit -> navigates to #mac landing without calling onOpenMac
    const callsBeforeProject = onOpenMac.mock.calls.length;
    window.history.replaceState(null, "", "/app/?shell=1#more");
    fireEvent.click(screen.getByTestId("more-search"));
    fireEvent.change(await screen.findByTestId("search-input"), { target: { value: "Studio website" } });
    fireEvent.click(within(await screen.findByTestId("search-projects")).getByRole("button", { name: /Studio website/ }));
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());
    expect(window.location.hash).toBe("#mac");
    expect(onOpenMac).toHaveBeenCalledTimes(callsBeforeProject);
  });

  it("navigates OwnerApp from Search to #mac and opens the chosen machine and chat, without sticking on later Mac visits", async () => {
    window.history.replaceState(null, "", "/app/?shell=1&demo=machines#more");
    const api = await signedInPracticeApi();
    renderWithApi(<OwnerApp />, api, "fake");

    fireEvent.click(await screen.findByTestId("more-search", {}, { timeout: 5000 }));
    const input = await screen.findByTestId("search-input");
    // Wait for both paired Practice Macs ("Practice Mac" and "Practice Mac mini") to connect.
    await waitFor(() => expect(screen.getByTestId("search-scope-projects")).toBeTruthy(), { timeout: 3000 });
    fireEvent.change(input, { target: { value: "all-clients" } });
    await waitFor(
      () => expect(within(screen.getByTestId("search-waiting")).getAllByRole("button", { name: /Practice Mac mini/ })).toHaveLength(1),
      { timeout: SEARCH_DEBOUNCE_MS + 2500 },
    );

    fireEvent.click(within(screen.getByTestId("search-waiting")).getByRole("button", { name: /Practice Mac mini/ }));
    await waitFor(() => expect(screen.queryByTestId("search-overlay")).toBeNull());
    await waitFor(() => expect(window.location.hash).toBe("#mac"));

    // MacTab selects Practice Mac mini and opens the matching chat with its waiting approval card.
    const miniRow = await screen.findByRole("button", { name: /Practice Mac mini/ });
    expect(miniRow.getAttribute("aria-pressed")).toBe("true");
    expect(await screen.findByRole("heading", { name: "December client update" }, { timeout: 3000 })).toBeTruthy();
    expect(await screen.findByText("Send an email to all clients")).toBeTruthy();

    // Leaving #mac clears the search target so opening Your machines normally lands on the machine chooser/overview.
    fireEvent.click(screen.getByTestId("shell-back"));
    await waitFor(() => expect(window.location.hash).toBe("#more"));
    fireEvent.click(await screen.findByTestId("more-tile-machines"));
    await waitFor(() => expect(window.location.hash).toBe("#mac"));
    expect(await screen.findByText(s.mac.chooseMachine, {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "December client update" })).toBeNull();
  });

  it("clears the Mac search target when a linked chat `/app/chat/...` replaces `#mac` without changing the hash", async () => {
    window.history.replaceState(null, "", "/app/?shell=1&demo=machines#more");
    const api = await signedInPracticeApi();
    renderWithApi(<OwnerApp />, api, "fake");

    fireEvent.click(await screen.findByTestId("more-search", {}, { timeout: 5000 }));
    const input = await screen.findByTestId("search-input");
    await waitFor(() => expect(screen.getByTestId("search-scope-projects")).toBeTruthy(), { timeout: 3000 });
    fireEvent.change(input, { target: { value: "all-clients" } });
    await waitFor(
      () => expect(within(screen.getByTestId("search-waiting")).getAllByRole("button", { name: /Practice Mac mini/ })).toHaveLength(1),
      { timeout: SEARCH_DEBOUNCE_MS + 2500 },
    );

    fireEvent.click(within(screen.getByTestId("search-waiting")).getByRole("button", { name: /Practice Mac mini/ }));
    await waitFor(() => expect(window.location.hash).toBe("#mac"));
    expect(await screen.findByRole("heading", { name: "December client update" }, { timeout: 3000 })).toBeTruthy();

    // Navigating to a linked cloud chat replaces the Mac view while leaving `#mac` in the URL hash.
    window.history.pushState(null, "", `/app/chat/${PRACTICE_SHOPS[0]!.id}/${PRACTICE_CHAT.chat}#mac`);
    window.dispatchEvent(new PopStateEvent("popstate"));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "December client update" })).toBeNull());

    // Returning from `/app/chat/...` to `/app/?shell=1#mac` shows the machine landing instead of sticking on the old chat.
    window.history.pushState(null, "", "/app/?shell=1&demo=machines#mac");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(await screen.findByText(s.mac.chooseMachine, {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "December client update" })).toBeNull();
  }, 15_000);
});
