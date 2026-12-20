// @vitest-environment jsdom
// Interactive DOM regression tests driving real OpenPalette for UX U02 (#1130): keyboard-only navigation across
// duplicate titles in different groups, initial selection locking before any arrow press, active workspace display,
// loading/failed/offline inline recovery outside role="listbox" with polite live-region announcements and scoped retry,
// late response rejection across workspace switches, live authorization re-checks, focus restoration, and all four locales.
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts, setDraft } from "../app/drafts";
import { setDraftShop } from "../app/draftScope";
import { forgetKeys } from "../app/keys";
import { reloadStash } from "../app/stash";
import { LANGS, setLang, t } from "../i18n";
import type { MadeItem } from "../runtime/made";
import type { JobRow } from "../runtime/mission";
import { OpError } from "../runtime/opError";
import { createStore, type BridgeLike, type Store } from "../state/store";
import { OpenPalette, PaletteView } from "./Palette";
import { usePlace, type BoxPlace } from "./places";
import type { PaletteSourceFetchers } from "./sources";
import { closePalette, openPalette, paletteOpen } from "./state";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({
  store: null as unknown as Store,
  offline: false,
}));

vi.mock("../state/store", async (original) => {
  const mod = await original<typeof import("../state/store")>();
  const react = await import("react");
  return {
    ...mod,
    getStore: () => fixture.store,
    useStore: () => {
      const [snap, setSnap] = react.useState(() => ({
        ...fixture.store.getState(),
        ...fixture.store.actions,
      }));
      react.useEffect(
        () => fixture.store.subscribe(() => setSnap({ ...fixture.store.getState(), ...fixture.store.actions })),
        [],
      );
      return snap;
    },
  };
});

vi.mock("../app/connection", () => ({
  useConnection: () => ({
    open: !fixture.offline,
    offline: fixture.offline,
    trouble: false,
    away: fixture.offline ? "offline" : false,
  }),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
};

const makeJob = (id: string, title: string, at = 500): JobRow => ({
  id,
  title,
  bot: "nam",
  stage: "checked",
  at,
});

const makeMade = (id: string, title: string, job: string | null = "j-made"): MadeItem => ({
  id,
  kind: "post",
  title,
  who: "nam",
  at: 600,
  status: "draft",
  body: { format: "markdown", text: title },
  chat: job ? { bot: "buddy", job } : null,
});

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function pressKey(target: HTMLElement, key: string, extra: KeyboardEventInit = {}): KeyboardEvent {
  const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
  target.dispatchEvent(ev);
  return ev;
}

/** Test harness that registers an optional chat-box place so Actions includes voice mode alongside the other four groups. */
function WithBoxPlace({ box, fetchers }: { box: BoxPlace | null; fetchers: PaletteSourceFetchers }) {
  usePlace("box", box);
  const [key] = useState(0);
  return <OpenPalette key={key} leaving={false} mode="commands" fetchers={fetchers} />;
}

describe("Palette interactive UX U02 recovery, navigation, authorization and focus", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    fixture.offline = false;
    setLang("en");
    forgetKeys();
    clearDrafts();
    reloadStash();
    closePalette({ restore: false });

    const bridge: BridgeLike = {
      request: vi.fn(async () => ({})),
      onEvent: () => () => {},
      onStatus: () => () => {},
    } as unknown as BridgeLike;
    fixture.store = createStore(bridge);
    fixture.store.actions.firstRunEnd();
    fixture.store.dispatch({
      type: "shops",
      list: [
        { id: "shop-a", name: "Northlight Studio", role: "owner", owner: "Fon" },
        { id: "shop-b", name: "Noi Photography", role: "helper", owner: "Noi" },
      ],
      current: "shop-a",
      left: [],
    });
    setDraftShop("shop-a");
    fixture.store.dispatch({
      type: "bots",
      bots: [
        { name: "buddy", display_name: "Manut", status: "online", is_default: true, model: "", provider: "", description: "", running: false },
        { name: "nam", display_name: "Nam", status: "online", is_default: false, model: "", provider: "", description: "", running: false },
        { name: "voice", display_name: "Voice", status: "online", is_default: false, model: "", provider: "", description: "", running: false },
      ],
    });
    fixture.store.dispatch({ type: "ui.roster", roster: ["buddy", "nam", "voice"] });
    fixture.store.dispatch({
      type: "threads",
      bot: "nam",
      threads: [
        { thread: "t-voice", title: "Voice", cwd: "", preview: "Local voice chat", started_at: 100, last: 300, running: false, needs: false, message_count: 2 },
      ],
    });

    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    closePalette({ restore: false });
    clearDrafts();
    reloadStash();
    vi.restoreAllMocks();
  });

  it("drives real OpenPalette solely by keyboard across duplicate titles in all five groups and opens each exact destination", async () => {
    setDraft("nam", "Voice", "shop-a");
    const openThreadSpy = vi.spyOn(fixture.store.actions, "openThread");
    const selectBotSpy = vi.spyOn(fixture.store.actions, "selectBot");
    const openMemberSpy = vi.spyOn(fixture.store.actions, "openMemberPage");
    const openSettingsSpy = vi.spyOn(fixture.store.actions, "openSettings");
    const toggleModeSpy = vi.fn();

    const box: BoxPlace = {
      micLive: () => false,
      modeLive: () => false,
      spoken: () => "English",
      toggleMic: () => {},
      toggleMode: toggleModeSpy,
    };
    const idleFetchers: PaletteSourceFetchers = {
      chats: async () => ({ jobs: [], shop: "shop-a" }),
      filesDrafts: async () => ({ items: [], shop: "shop-a" }),
    };

    const steps: Array<{ rowId: string; group: string; verify: () => void }> = [
      { rowId: "chat:nam:t-voice", group: "chats", verify: () => expect(openThreadSpy).toHaveBeenCalledWith("nam", "t-voice") },
      { rowId: "draft:chat:nam", group: "files-drafts", verify: () => expect(selectBotSpy).toHaveBeenCalledWith("nam") },
      { rowId: "member:voice", group: "members", verify: () => expect(openMemberSpy).toHaveBeenCalledWith("voice") },
      { rowId: "do:voice-mode", group: "actions", verify: () => expect(toggleModeSpy).toHaveBeenCalledTimes(1) },
      { rowId: "go:settings:voice", group: "settings", verify: () => expect(openSettingsSpy).toHaveBeenCalledWith("voice") },
    ];

    for (let targetIdx = 0; targetIdx < steps.length; targetIdx += 1) {
      const mount = document.createElement("div");
      host.append(mount);
      const paletteRoot = createRoot(mount);
      openPalette(null);

      await act(async () => {
        paletteRoot.render(<WithBoxPlace box={box} fetchers={idleFetchers} />);
      });
      await settle();

      const input = mount.querySelector<HTMLInputElement>('[data-testid="palette-input"]')!;
      expect(mount.querySelector('[data-testid="palette-workspace"]')?.textContent).toBe("Workspace: Northlight Studio");
      await act(async () => setInputValue(input, "voice"));
      await settle();

      const rows = [...mount.querySelectorAll<HTMLElement>('[data-testid="palette-row"]')];
      const idx = rows.findIndex((el) => el.getAttribute("data-row") === steps[targetIdx].rowId);
      expect(idx, steps[targetIdx].rowId).toBeGreaterThanOrEqual(0);
      expect(rows[idx].getAttribute("data-group")).toBe(steps[targetIdx].group);

      for (let k = 0; k < idx; k += 1) {
        await act(async () => {
          pressKey(input, "ArrowDown");
        });
      }
      expect(input.getAttribute("aria-activedescendant")).toBe(`palette-opt-${idx}`);
      expect(mount.querySelector(`#palette-opt-${idx}`)?.getAttribute("aria-selected")).toBe("true");

      await act(async () => {
        pressKey(input, "Enter");
      });
      expect(paletteOpen()).toBe(false);
      steps[targetIdx].verify();

      act(() => paletteRoot.unmount());
      mount.remove();
    }
  });

  it("locks the initial highlighted row before any arrow or hover press so prepended remote rows do not hijack Enter", async () => {
    // Remove local chats matching "voice" so Members ("Voice") renders first at index 0 before remote Chats arrive.
    fixture.store.dispatch({ type: "threads", bot: "nam", threads: [] });
    const chatsDeferred = deferred<{ jobs: JobRow[]; shop: string }>();
    const openMemberSpy = vi.spyOn(fixture.store.actions, "openMemberPage");
    const openJobSpy = vi.spyOn(fixture.store.actions, "openJob");

    const fetchers: PaletteSourceFetchers = {
      chats: () => chatsDeferred.promise,
      filesDrafts: async () => ({ items: [], shop: "shop-a" }),
    };

    const mount = document.createElement("div");
    host.append(mount);
    const paletteRoot = createRoot(mount);
    openPalette(null);

    await act(async () => {
      paletteRoot.render(<OpenPalette leaving={false} mode="commands" fetchers={fetchers} />);
    });
    const input = mount.querySelector<HTMLInputElement>('[data-testid="palette-input"]')!;

    await act(async () => setInputValue(input, "voice"));
    await settle();

    // Without pressing any arrow key or hovering, index 0 is member:voice and is immediately pinned.
    expect(input.getAttribute("aria-activedescendant")).toBe("palette-opt-0");
    expect(mount.querySelector("#palette-opt-0")?.getAttribute("data-row")).toBe("member:voice");

    // Remote Chats resolves and prepends two matches ABOVE member:voice.
    await act(async () => {
      chatsDeferred.resolve({
        jobs: [makeJob("r1", "Voice remote 1", 900), makeJob("r2", "Voice remote 2", 800)],
        shop: "shop-a",
      });
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });

    // Selection stayed pinned on member:voice (shifted to index 2), NOT hijacked by r1 at index 0!
    const activeId = input.getAttribute("aria-activedescendant")!;
    expect(activeId).toBe("palette-opt-2");
    expect(mount.querySelector(`#${activeId}`)?.getAttribute("data-row")).toBe("member:voice");

    await act(async () => {
      pressKey(input, "Enter");
    });
    expect(openMemberSpy).toHaveBeenCalledWith("voice");
    expect(openJobSpy).not.toHaveBeenCalled();

    act(() => paletteRoot.unmount());
  });

  it("renders source failures outside role='listbox', announces them even with other results, keeps local rows navigable, and recovers via keyboard-only scoped retry", async () => {
    setDraft("nam", "Voice note draft", "shop-a");
    let chatAttempts = 0;
    const chatsDeferred = deferred<{ jobs: JobRow[]; shop: string }>();
    const madeDeferred = deferred<{ items: MadeItem[]; shop: string }>();

    const fetchers: PaletteSourceFetchers = {
      chats: async () => {
        chatAttempts += 1;
        if (chatAttempts === 1) throw new OpError("unavailable", "Search temporarily unavailable");
        return chatsDeferred.promise;
      },
      filesDrafts: () => madeDeferred.promise,
    };

    const opener = document.createElement("button");
    opener.textContent = "Search";
    host.append(opener);
    opener.focus();
    openPalette(opener);

    const mount = document.createElement("div");
    host.append(mount);
    const paletteRoot = createRoot(mount);

    await act(async () => {
      paletteRoot.render(<OpenPalette leaving={false} mode="commands" fetchers={fetchers} />);
    });
    await settle();

    const input = mount.querySelector<HTMLInputElement>('[data-testid="palette-input"]')!;
    expect(mount.querySelector('[data-testid="palette-workspace"]')?.textContent).toBe("Workspace: Northlight Studio");

    // Type "voice": local chat, local draft, member, and settings are immediately navigable even though
    // remote Chats failed and remote Files and drafts is still loading.
    await act(async () => setInputValue(input, "voice"));
    await settle();

    const listbox = mount.querySelector<HTMLElement>('[role="listbox"]')!;
    const recovery = mount.querySelector<HTMLElement>('[data-testid="palette-recovery"]')!;
    // Failure notice and interactive Try again button sit OUTSIDE role="listbox".
    expect(listbox.querySelector("button")).toBeNull();
    expect(listbox.querySelector('[data-testid="palette-source-failed-chats"]')).toBeNull();
    expect(recovery.querySelector('[data-testid="palette-source-failed-chats"]')).not.toBeNull();
    expect(mount.querySelector('[data-testid="palette-source-loading-files-drafts"]')).not.toBeNull();
    expect(mount.querySelector('[data-testid="palette-status"]')).toBeNull();

    // Polite live region announces BOTH the result count AND the Chats failure even when other groups have matches.
    const liveRegion = mount.querySelector<HTMLElement>('[data-testid="palette-count"]')!;
    expect(liveRegion.getAttribute("role")).toBe("status");
    expect(liveRegion.getAttribute("aria-live")).toBe("polite");
    expect(liveRegion.textContent).toContain("results");
    expect(liveRegion.textContent).toContain("Search temporarily unavailable");

    // Move selection onto Settings › Voice using keyboard arrows.
    const rowsBefore = [...mount.querySelectorAll<HTMLElement>('[data-testid="palette-row"]')];
    expect(rowsBefore.map((el) => el.getAttribute("data-row"))).toEqual(
      expect.arrayContaining(["chat:nam:t-voice", "draft:chat:nam", "member:voice", "go:settings:voice"]),
    );
    const settingsIdxBefore = rowsBefore.findIndex((el) => el.getAttribute("data-row") === "go:settings:voice");
    expect(settingsIdxBefore).toBeGreaterThan(2);

    for (let i = 0; i < settingsIdxBefore; i += 1) {
      await act(async () => {
        pressKey(input, "ArrowDown");
      });
    }
    expect(input.getAttribute("aria-activedescendant")).toBe(`palette-opt-${settingsIdxBefore}`);
    expect(mount.querySelector(`#palette-opt-${settingsIdxBefore}`)?.getAttribute("data-row")).toBe("go:settings:voice");

    // Use keyboard Tab to focus the inline scoped Retry button for Chats, Shift+Tab wraps back to input, Tab back to Retry.
    await act(async () => {
      pressKey(input, "Tab");
    });
    const retryBtn = mount.querySelector<HTMLButtonElement>('[data-testid="palette-retry-chats"]')!;
    expect(document.activeElement).toBe(retryBtn);

    await act(async () => {
      pressKey(retryBtn, "Tab", { shiftKey: true });
    });
    expect(document.activeElement).toBe(input);

    await act(async () => {
      pressKey(input, "Tab");
    });
    expect(document.activeElement).toBe(retryBtn);

    // Activate scoped Retry: focus returns to input BEFORE the Retry button unmounts, and only Chats retries.
    await act(async () => retryBtn.click());
    expect(document.activeElement).toBe(input);
    expect(chatAttempts).toBe(2);

    // Resolve both remote sources so multiple new rows prepend ABOVE Settings › Voice.
    await act(async () => {
      chatsDeferred.resolve({
        jobs: [makeJob("remote-1", "Voice prompt 1", 900), makeJob("remote-2", "Voice prompt 2", 800)],
        shop: "shop-a",
      });
      madeDeferred.resolve({
        items: [makeMade("remote-made-1", "Voice script draft")],
        shop: "shop-a",
      });
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });

    // Selection stayed locked onto Settings › Voice even though its index shifted down when remote rows prepended.
    const activeId = input.getAttribute("aria-activedescendant")!;
    const activeIndex = Number(activeId.replace("palette-opt-", ""));
    expect(activeIndex).toBeGreaterThan(settingsIdxBefore);
    const activeRow = mount.querySelector<HTMLElement>(`#${activeId}`)!;
    expect(activeRow.getAttribute("data-row")).toBe("go:settings:voice");
    expect(activeRow.getAttribute("aria-selected")).toBe("true");
    expect(mount.querySelector('[data-testid="palette-source-failed-chats"]')).toBeNull();

    // Escape closes palette and restores focus to opener.
    await act(async () => {
      pressKey(input, "Escape");
    });
    expect(paletteOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);

    act(() => paletteRoot.unmount());
  });

  it("shows offline recovery state without breaking local navigation, and drops stale Shop A responses after switching to Shop B", async () => {
    const shopAChats = deferred<{ jobs: JobRow[]; shop: string }>();
    const shopBChats = deferred<{ jobs: JobRow[]; shop: string }>();

    const fetchers: PaletteSourceFetchers = {
      chats: (ctx) => (ctx.workspace === "shop-a" ? shopAChats.promise : shopBChats.promise),
      filesDrafts: async () => ({ items: [], shop: fixture.store.getState().shops.current }),
    };

    const opener = document.createElement("button");
    host.append(opener);
    opener.focus();
    openPalette(opener);

    const mount = document.createElement("div");
    host.append(mount);
    const paletteRoot = createRoot(mount);

    await act(async () => {
      paletteRoot.render(<OpenPalette leaving={false} mode="commands" fetchers={fetchers} />);
    });

    const input = mount.querySelector<HTMLInputElement>('[data-testid="palette-input"]')!;
    await act(async () => setInputValue(input, "voice"));
    await settle();

    // Switch workspace from Shop A (owner) to Shop B (helper) while Shop A's chats read is still pending.
    await act(async () => {
      fixture.store.dispatch({
        type: "shops",
        list: [
          { id: "shop-a", name: "Northlight Studio", role: "owner", owner: "Fon" },
          { id: "shop-b", name: "Noi Photography", role: "helper", owner: "Noi" },
        ],
        current: "shop-b",
        left: [],
      });
      setDraftShop("shop-b");
    });
    await settle();

    expect(mount.querySelector('[data-testid="palette-workspace"]')?.textContent).toBe("Workspace: Noi Photography");

    // Resolve Shop B cleanly, then resolve Shop A late: Shop A's private job must never appear in Shop B.
    await act(async () => {
      shopBChats.resolve({ jobs: [makeJob("b-only", "Voice booking B")], shop: "shop-b" });
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });
    await act(async () => {
      shopAChats.resolve({ jobs: [makeJob("a-secret", "Voice private A")], shop: "shop-a" });
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });

    const rowIds = [...mount.querySelectorAll<HTMLElement>('[data-testid="palette-row"]')].map((r) => r.getAttribute("data-row"));
    expect(rowIds).toContain("chat:job:b-only");
    expect(rowIds).not.toContain("chat:job:a-secret");

    // In helper workspace Shop B, owner-only destinations (Activity, Automations, Settings › Permission) are not offered.
    await act(async () => setInputValue(input, "activity"));
    await settle();
    const helperActivityIds = [...mount.querySelectorAll<HTMLElement>('[data-testid="palette-row"]')].map((r) => r.getAttribute("data-row"));
    expect(helperActivityIds).not.toContain("go:activity");

    await act(async () => setInputValue(input, "permission"));
    await settle();
    const helperConsentIds = [...mount.querySelectorAll<HTMLElement>('[data-testid="palette-row"]')].map((r) => r.getAttribute("data-row"));
    expect(helperConsentIds).not.toContain("go:settings:consent");

    // Simulate going offline: inline offline notice appears outside listbox while local rows stay navigable.
    fixture.offline = true;
    await act(async () => setInputValue(input, "voice"));
    await settle();
    expect(mount.querySelector('[data-testid="palette-recovery"] [data-testid="palette-source-offline-chats"]')).not.toBeNull();
    expect(mount.querySelector('[data-row="go:settings:voice"]')).not.toBeNull();

    // Pressing Escape while focused on the offline Retry button still closes and restores focus to opener.
    const retryOffline = mount.querySelector<HTMLButtonElement>('[data-testid="palette-retry-chats"]')!;
    await act(async () => retryOffline.focus());
    await act(async () => {
      pressKey(retryOffline, "Escape");
    });
    expect(paletteOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);

    act(() => paletteRoot.unmount());
  });

  it("drives real OpenPalette to block stale chat selection after a mid-flight workspace switch and restore focus on backdrop click or opener removal", async () => {
    const openThreadSpy = vi.spyOn(fixture.store.actions, "openThread");
    const openDraftSpy = vi.spyOn(fixture.store.actions, "openDraft");

    const opener = document.createElement("button");
    opener.textContent = "Open";
    const fallbackBtn = document.createElement("button");
    fallbackBtn.setAttribute("data-testid", "menu-search");
    fallbackBtn.textContent = "Search";
    host.append(opener, fallbackBtn);

    const mount = document.createElement("div");
    host.append(mount);
    const paletteRoot = createRoot(mount);

    opener.focus();
    openPalette(opener);

    const fetchers: PaletteSourceFetchers = {
      chats: async () => ({ jobs: [], shop: "shop-a" }),
      filesDrafts: async () => ({ items: [makeMade("m-stale", "Voice brief", "job-stale")], shop: "shop-a" }),
    };

    await act(async () => {
      paletteRoot.render(<OpenPalette leaving={false} mode="commands" fetchers={fetchers} />);
    });
    await settle();

    const input = mount.querySelector<HTMLInputElement>('[data-testid="palette-input"]')!;
    await act(async () => setInputValue(input, "voice"));
    await settle();

    // Verify Shop A's chat row is currently highlighted at index 0 in real OpenPalette.
    expect(mount.querySelector("#palette-opt-0")?.getAttribute("data-row")).toBe("chat:nam:t-voice");

    // Simulate a workspace switch in the store before the Enter handler reads live store state (before React re-renders).
    const baseState = fixture.store.getState();
    const switchedState = { ...baseState, shops: { ...baseState.shops, current: "shop-b" } };
    const getStateSpy = vi.spyOn(fixture.store, "getState").mockReturnValue(switchedState);

    await act(async () => {
      pressKey(input, "Enter");
    });
    // Live authorization guard inside real OpenPalette refused the stale Shop A chat row.
    expect(openThreadSpy).not.toHaveBeenCalled();
    expect(openDraftSpy).not.toHaveBeenCalled();
    expect(paletteOpen()).toBe(true);

    // Same for clicking the rendered Shop A made draft row while store is already on Shop B.
    const madeRowEl = mount.querySelector<HTMLElement>('[data-row="made:m-stale"]')!;
    await act(async () => {
      madeRowEl.click();
    });
    expect(openDraftSpy).not.toHaveBeenCalled();
    expect(paletteOpen()).toBe(true);
    getStateSpy.mockRestore();

    // Real OpenPalette backdrop mousedown calls preventDefault() and restores focus to opener.
    const backdrop = mount.querySelector<HTMLElement>('[data-testid="palette-backdrop"]')!;
    const md = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    await act(async () => {
      backdrop.dispatchEvent(md);
    });
    expect(md.defaultPrevented).toBe(true);
    expect(paletteOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);

    // If the opener leaves the DOM while the palette is open, closing moves focus to a safe enabled control (never body).
    opener.focus();
    openPalette(opener);
    opener.remove();
    closePalette();
    expect(document.activeElement).toBe(fallbackBtn);

    act(() => paletteRoot.unmount());
  });

  it("renders group headings, workspace indicator, and plain recovery labels across all four supported locales", () => {
    for (const lang of LANGS) {
      setLang(lang);
      act(() => {
        root.render(
          <PaletteView
            query="x"
            workspace="Northlight Studio"
            groups={[
              {
                key: "chats",
                heading: "pal.chats",
                icon: "clock",
                rows: [],
                source: { phase: "failed", retry: () => {} },
              },
              {
                key: "files-drafts",
                heading: "pal.filesDrafts",
                icon: "file-text",
                rows: [],
                source: { phase: "offline", retry: () => {} },
              },
              { key: "members", heading: "pal.members", icon: "user", rows: [{ id: "member:nam", label: "Nam", run: () => {} }] },
              { key: "actions", heading: "pal.do", icon: "chevron-right", rows: [{ id: "go:code", label: "Code", run: () => {} }] },
              { key: "settings", heading: "pal.settings", icon: "gear", rows: [{ id: "go:settings:voice", label: "Voice", run: () => {} }] },
            ]}
            cursor={0}
            onQuery={() => {}}
            onPick={() => {}}
            onHover={() => {}}
            onKeyDown={() => {}}
            onBackdrop={() => {}}
          />,
        );
      });
      const text = host.textContent ?? "";
      expect(text, lang).toContain(t("pal.workspace", { name: "Northlight Studio" }));
      expect(text, lang).toContain(t("pal.chats"));
      expect(text, lang).toContain(t("pal.filesDrafts"));
      expect(text, lang).toContain(t("pal.members"));
      expect(text, lang).toContain(t("pal.do"));
      expect(text, lang).toContain(t("pal.settings"));
      expect(text, lang).toContain(t("pal.sourceFailed", { group: t("pal.chats") }));
      expect(text, lang).toContain(t("pal.sourceOffline", { group: t("pal.filesDrafts") }));
      expect(text, lang).toContain(t("pal.retry"));
    }
  });
});
