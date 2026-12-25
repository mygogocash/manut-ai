// @vitest-environment jsdom
// My team reading the asks other places make of it (item 359, TeamPage.tsx `ShopTeam`).
// The ask for Pause everyone that Settings > Security makes is Pause everyone's own question, opened through the page's own place: it waits
// while the team is being read (or a switch of workspaces is on its way), opens once for the workspace shown, and is gone after that
// whether the question opened or not, so a pause that is not offered now (paused already, nobody to pause, offline, a person who only
// helps) never opens its question later. The ask for a member's page that the command menu makes needs no read of the team and is gone
// the same way. An ask for another workspace is left for the switch to clear, and an ask the page never read is cleared when it is left.
import { act, useMemo, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { TeamState } from "../runtime/mission";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const bot = (name: string, display_name: string, description: string) => ({ name, display_name, description, status: "idle", running: false, paused: false, busy: false, jobs: 0, skills: [] });
  const st = {
    conn: "open" as "open" | "offline",
    hello: { capabilities: ["rename"] },
    shops: {
      current: "pilot:a" as string | null,
      switching: null as string | null,
      list: [
        { id: "pilot:a", name: "Shop A", owner: "Fon", role: "owner" as "owner" | "helper" },
        { id: "pilot:b", name: "Shop B", owner: "Fon", role: "owner" as "owner" | "helper" },
      ],
    },
    bots: [bot("buddy", "Manut", "Lead"), bot("nam", "Nam", "Replies"), bot("pim", "Pim", "Content")],
    /** how the read of the jobs stands: the page's own hook, answered by the test */
    jobsRead: "ready" as "loading" | "ready" | "failed",
    chats: {} as Record<string, unknown>,
    ui: {
      addMemberDraft: null,
      pauseAsk: null as { shop: string | null; seq: number } | null,
      memberOpen: null as { shop: string | null; bot: string; seq: number } | null,
      pinned: [] as string[],
      roster: ["buddy", "nam", "pim"] as string[],
    },
  };
  const emit = () => listeners.forEach((l) => l());
  return {
    st,
    listeners,
    emit,
    team: null as unknown as TeamState,
    reloadJobs: vi.fn(),
    // what the page's own read of the team answers; a test holds it to keep the read on its way
    read: null as unknown as () => Promise<TeamState>,
    // The store's own: the ask is gone, and the page that reads the store draws again.
    clearPauseAsk: vi.fn(() => {
      st.ui.pauseAsk = null;
      emit();
    }),
    clearMemberOpen: vi.fn(() => {
      st.ui.memberOpen = null;
      emit();
    }),
  };
});

vi.mock("../state/store", async (original) => {
  const actual = await original<typeof import("../state/store")>();
  return {
    ...actual,
    useStore: () => {
      const snap = useSyncExternalStore(
        (l) => (fixture.listeners.add(l), () => fixture.listeners.delete(l)),
        () => JSON.stringify(fixture.st),
      );
      // one object per change, as the real store's state is, so an effect that depends on the ask does not run on every draw
      const state = useMemo(() => JSON.parse(snap), [snap]);
      return {
        ...state,
        openPage: vi.fn(),
        reloadBots: vi.fn(async () => undefined),
        clearAddMemberDraft: vi.fn(),
        clearPauseAsk: fixture.clearPauseAsk,
        clearMemberOpen: fixture.clearMemberOpen,
        openBot: vi.fn(),
        teamPause: vi.fn(async () => fixture.team),
        teamResume: vi.fn(async () => fixture.team),
        teamPauseMember: vi.fn(async () => fixture.team),
        teamResumeMember: vi.fn(async () => fixture.team),
        teamAdd: vi.fn(async () => fixture.team),
        teamRename: vi.fn(async () => ({})),
        teamRemoval: vi.fn(),
        teamRemovalDecision: vi.fn(),
        teamRemove: vi.fn(async () => fixture.team),
      };
    },
    getStore: () => ({
      getState: () => fixture.st,
      actions: {
        teamState: vi.fn(() => fixture.read()),
        teamAdd: vi.fn(async () => fixture.team),
        clearPauseAsk: fixture.clearPauseAsk,
        clearMemberOpen: fixture.clearMemberOpen,
        onBridgeEvent: vi.fn(() => () => undefined),
      },
    }),
    can: () => true,
  };
});
vi.mock("../runtime", async (original) => ({
  ...(await original<typeof import("../runtime")>()),
  runtimeKind: () => "http",
  createRuntime: () => ({
    status: "open",
    connect: async () => undefined,
    close: () => undefined,
    onAny: () => () => undefined,
    request: (op: string) => (op === "connections.list" ? Promise.resolve({ shop: "pilot:a", signIns: [] }) : Promise.resolve({})),
  }),
}));
vi.mock("../ui", async (original) => ({ ...(await original<typeof import("../ui")>()), Avatar: () => null }));
vi.mock("./TeamPeople", () => ({ TeamPeople: () => null }));
vi.mock("./jobList", async (original) => ({ ...(await original<typeof import("./jobList")>()), useJobList: () => ({ jobs: [], older: undefined, read: fixture.st.jobsRead, reload: fixture.reloadJobs }), useJobs: () => [] }));
vi.mock("../palette/places", async (original) => ({ ...(await original<typeof import("../palette/places")>()), usePlace: () => undefined }));

// what the desktop shell answers for the characters it keeps; only the tests that name themselves its tests run in the shell
const shell = vi.hoisted(() => ({ characters: null as unknown as () => Promise<unknown[]> }));
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: (op: string) => (op === "characters_list" ? shell.characters() : Promise.resolve(undefined)),
}));

const { TeamPage } = await import("./TeamPage");
const { sharedPause } = await import("./pauseShared");
const { shownMember, showMember } = await import("./memberShown");
const { clearCharactersCache } = await import("../runtime/characters");

const teamOf = (over: Partial<TeamState> = {}): TeamState => ({ paused: false, since: null, members: ["nam"], routines: 0, running: [], holds: "team", ...over });

describe("My team reading the asks other places make of it (item 359)", () => {
  let host: HTMLDivElement;
  let root: Root;
  const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  /** The ask for Pause everyone's question that Settings › Security makes. */
  const ask = (shop: string | null = "pilot:a") => void (fixture.st.ui.pauseAsk = { shop, seq: 1 });
  /** The ask for a member's page that the command menu makes. */
  const askMember = (bot: string, shop: string | null = "pilot:a") => void (fixture.st.ui.memberOpen = { shop, bot, seq: 1 });
  /** Draws the page, and lets its read of the team and its effects run. */
  const draw = () => act(async () => root.render(<TeamPage />));
  /** Lets what is on its way settle: one turn of the clock, so a question that would open late has had its chance to. */
  const settle = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

  beforeEach(() => {
    setLang("en");
    sharedPause.clear();
    fixture.st.conn = "open";
    fixture.st.shops.current = "pilot:a";
    fixture.st.shops.switching = null;
    fixture.st.shops.list[0].role = "owner";
    fixture.st.ui.pauseAsk = null;
    fixture.st.ui.memberOpen = null;
    fixture.st.jobsRead = "ready";
    fixture.reloadJobs.mockClear();
    fixture.clearPauseAsk.mockClear();
    fixture.clearMemberOpen.mockClear();
    fixture.team = teamOf();
    fixture.read = async () => fixture.team;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    sharedPause.clear();
  });

  it("opens the question once for the ask, takes the ask, and does not open it again after Keep working", async () => {
    ask();
    await draw();
    await vi.waitFor(() => expect(at("pause-dialog")).not.toBeNull());
    expect(fixture.clearPauseAsk).toHaveBeenCalledTimes(1);
    expect(fixture.st.ui.pauseAsk).toBeNull();
    // the question is the page's own: nothing was paused by asking
    expect(fixture.team.paused).toBe(false);
    expect(at("pause-confirm")).not.toBeNull();
    act(() => at("pause-keep")!.click());
    expect(at("pause-dialog")).toBeNull();
    await settle();
    expect(at("pause-dialog")).toBeNull();
    expect(fixture.clearPauseAsk).toHaveBeenCalledTimes(1);
  });

  it("opens no question when nobody asked", async () => {
    await draw();
    await settle();
    expect(at("team-pause-open") ?? at("pause-open")).not.toBeNull();
    expect(at("pause-dialog")).toBeNull();
  });

  it("waits while the team's read is on its way, keeps the ask, and opens the question when the read answers", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    fixture.read = async () => (await gate, fixture.team);
    ask();
    await draw();
    await settle();
    expect(at("pause-dialog")).toBeNull();
    expect(fixture.clearPauseAsk).not.toHaveBeenCalled();
    expect(fixture.st.ui.pauseAsk).not.toBeNull();
    await act(async () => release());
    await vi.waitFor(() => expect(at("pause-dialog")).not.toBeNull());
    expect(fixture.clearPauseAsk).toHaveBeenCalledTimes(1);
  });

  it("waits for a switch of workspaces on its way: it opens nothing in the workspace left, and the question comes if the same one is still shown", async () => {
    ask();
    fixture.st.shops.switching = "pilot:b";
    await draw();
    await settle();
    expect(at("pause-dialog")).toBeNull();
    expect(fixture.clearPauseAsk).not.toHaveBeenCalled();
    // the switch did not happen (it failed): the same workspace is shown again, and the ask is read now
    await act(async () => {
      fixture.st.shops.switching = null;
      fixture.emit();
    });
    await vi.waitFor(() => expect(at("pause-dialog")).not.toBeNull());
  });

  it("opens nothing in the other workspace when the switch lands: the store's switch took the ask with it", async () => {
    ask();
    fixture.st.shops.switching = "pilot:b";
    await draw();
    await settle();
    // `shop.switched`: the other workspace is shown and the ask for the first is gone
    await act(async () => {
      fixture.st.shops.current = "pilot:b";
      fixture.st.shops.switching = null;
      fixture.st.ui.pauseAsk = null;
      fixture.emit();
    });
    await settle();
    expect(at("pause-dialog")).toBeNull();
  });

  it("leaves an ask for another workspace alone, opens nothing for it, and takes it when the page is left", async () => {
    ask("pilot:b");
    await draw();
    await settle();
    expect(at("pause-dialog")).toBeNull();
    expect(fixture.clearPauseAsk).not.toHaveBeenCalled();
    expect(fixture.st.ui.pauseAsk).not.toBeNull();
    act(() => root.unmount());
    expect(fixture.clearPauseAsk).toHaveBeenCalledTimes(1);
    expect(fixture.st.ui.pauseAsk).toBeNull();
    root = createRoot(host);
  });

  it("takes an ask the page never read when it is left, so a later visit opens no question", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    fixture.read = async () => (await gate, fixture.team);
    ask();
    await draw();
    await settle();
    expect(fixture.st.ui.pauseAsk).not.toBeNull();
    act(() => root.unmount());
    expect(fixture.st.ui.pauseAsk).toBeNull();
    release();
    root = createRoot(host);
    await draw();
    await settle();
    expect(at("pause-dialog")).toBeNull();
  });

  describe("an ask for a pause that is not offered is taken and opens nothing, then or later", () => {
    it("when the team is paused already: no question, and none once it is resumed", async () => {
      fixture.team = teamOf({ paused: true, since: 1_700_000_000 });
      ask();
      await draw();
      await vi.waitFor(() => expect(fixture.clearPauseAsk).toHaveBeenCalledTimes(1));
      expect(at("pause-dialog")).toBeNull();
      // resumed, from the banner or anywhere: the page is offering Pause again, and the ask is long gone
      await act(async () => sharedPause.set(teamOf(), "pilot:a"));
      await settle();
      expect(at("pause-dialog")).toBeNull();
    });

    it("where the team is Manut alone: no question, and none once a member is added", async () => {
      fixture.team = teamOf({ members: [] });
      ask();
      await draw();
      await vi.waitFor(() => expect(fixture.clearPauseAsk).toHaveBeenCalledTimes(1));
      expect(at("pause-dialog")).toBeNull();
      await act(async () => sharedPause.set(teamOf(), "pilot:a"));
      await settle();
      expect(at("pause-dialog")).toBeNull();
    });

    it("while offline: no question, and none once the connection is back", async () => {
      fixture.st.conn = "offline";
      ask();
      await draw();
      await vi.waitFor(() => expect(fixture.clearPauseAsk).toHaveBeenCalledTimes(1));
      expect(at("pause-dialog")).toBeNull();
      await act(async () => {
        fixture.st.conn = "open";
        fixture.emit();
      });
      await settle();
      expect(at("pause-dialog")).toBeNull();
    });

    it("for a person who only helps at the workspace: no question", async () => {
      fixture.st.shops.list[0].role = "helper";
      ask();
      await draw();
      await vi.waitFor(() => expect(fixture.clearPauseAsk).toHaveBeenCalledTimes(1));
      expect(at("pause-dialog")).toBeNull();
    });
  });

  it("brings the page back from a member's page to the grid, where the question is", async () => {
    await draw();
    await vi.waitFor(() => expect(at("team-nam")).not.toBeNull());
    act(() => at("team-nam")!.click());
    expect(at("member-page")).not.toBeNull();
    // Settings was opened over the member's page, and its Pause everyone is pressed: My team is shown with the question, not the member
    await act(async () => {
      ask();
      fixture.emit();
    });
    await vi.waitFor(() => expect(at("pause-dialog")).not.toBeNull());
    expect(at("member-page")).toBeNull();
  });

  describe("the jobs a member's status goes by (item 381a)", () => {
    const word = (member: string) => at(`team-status-${member}`)?.textContent ?? null;
    const said = () => at("team-say")?.textContent ?? "";
    const jobsRead = (read: "loading" | "ready" | "failed") =>
      act(async () => {
        fixture.st.jobsRead = read;
        fixture.emit();
      });

    it("says nothing aloud as they are first read, which changes nobody's status, and says a change after that", async () => {
      fixture.st.jobsRead = "loading";
      await draw();
      expect(word("nam")).toBe("Checking…");
      await jobsRead("ready");
      expect(word("nam")).toBe("Free");
      expect(said()).toBe("");
      const bots = fixture.st.bots;
      try {
        await act(async () => {
          fixture.st.bots = bots.map((b) => (b.name === "nam" ? { ...b, running: true } : b));
          fixture.emit();
        });
        expect(said()).toBe("Nam: Working");
      } finally {
        fixture.st.bots = bots;
      }
    });

    it("says on the tiles that a check failed, never Free, and offers Try again, which asks for the jobs again", async () => {
      await draw();
      expect(at("team-load-error")).toBeNull();
      await jobsRead("failed");
      expect(word("nam")).toBe("Couldn't check");
      expect(word("pim")).toBe("Couldn't check");
      // the banner says it once; the live region does not say it again for each member
      expect(said()).toBe("");
      act(() => at("team-retry")!.click());
      expect(fixture.reloadJobs).toHaveBeenCalledTimes(1);
      await jobsRead("ready");
      expect(word("nam")).toBe("Free");
      expect(at("team-load-error")).toBeNull();
      expect(said()).toBe("");
    });
  });

  describe("the member whose page is open, which the side menu marks (item 381a)", () => {
    const page = () => at("member-page")?.getAttribute("data-member") ?? null;
    const open = async (member: string) => {
      await draw();
      await vi.waitFor(() => expect(at(`team-${member}`)).not.toBeNull());
      act(() => at(`team-${member}`)!.click());
      expect(page()).toBe(member);
    };

    it("is told to the side menu, and My team's heading there goes back to the team", async () => {
      await open("nam");
      expect(shownMember("pilot:a")).toBe("nam");
      act(() => showMember("pilot:a", null));
      expect(page()).toBeNull();
      // the keyboard was on nothing that is still there, so it goes to the member's tile, as Back leaves it
      expect(document.activeElement).toBe(at("team-nam"));
      act(() => at("team-pim")!.click());
      act(() => at("member-back")!.click());
      expect(shownMember("pilot:a")).toBeNull();
    });

    it("is nobody once My team is left, so no row stays marked", async () => {
      await open("nam");
      act(() => root.unmount());
      expect(shownMember("pilot:a")).toBeNull();
      root = createRoot(host);
      await draw();
      expect(page()).toBeNull();
    });

    it("is closed by a switch of workspaces: the other one shows its team, and coming back shows the team too", async () => {
      await open("nam");
      const show = (shop: string) =>
        act(async () => {
          fixture.st.shops.current = shop;
          fixture.emit();
        });
      await show("pilot:b");
      expect(page()).toBeNull();
      expect(shownMember("pilot:b")).toBeNull();
      await show("pilot:a");
      expect(page()).toBeNull();
    });
  });

  describe("the characters this computer keeps", () => {
    beforeEach(() => void Object.assign(window, { __TAURI_INTERNALS__: {} }));
    afterEach(() => {
      delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
      clearCharactersCache();
    });

    it("are not told as none when they could not be read: it says so, and Try again reads them", async () => {
      const { draftFromPreset, validateCharacter } = await import("../runtime/characters");
      const checked = validateCharacter({ ...draftFromPreset("bookkeeper"), name: "Mook" });
      if (!checked.ok) throw new Error(checked.reason);
      shell.characters = async () => Promise.reject(new Error("could not read characters"));
      await draw();
      await vi.waitFor(() => expect(at("team-char-failed")).not.toBeNull());
      expect(at("team-char-failed")!.textContent).toContain("Couldn't load your characters");
      expect(at("team-characters-section")!.textContent).not.toContain("No custom characters yet");
      shell.characters = async () => [checked.character];
      await act(async () => at("team-char-retry")!.click());
      await vi.waitFor(() => expect(at(`team-char-card-${checked.character.id}`)).not.toBeNull());
      expect(at("team-char-failed")).toBeNull();
    });
  });

  describe("the command menu's ask for a member's page", () => {
    const page = () => at("member-page")?.getAttribute("data-member") ?? null;

    it("opens the member's page once and takes the ask, so Back leaves nothing to open it again", async () => {
      askMember("nam");
      await draw();
      await vi.waitFor(() => expect(page()).toBe("nam"));
      expect(fixture.clearMemberOpen).toHaveBeenCalledTimes(1);
      expect(fixture.st.ui.memberOpen).toBeNull();
      act(() => at("member-back")!.click());
      expect(page()).toBeNull();
      await settle();
      expect(page()).toBeNull();
      expect(fixture.clearMemberOpen).toHaveBeenCalledTimes(1);
    });

    it("needs no read of the team: the page opens while that read is still on its way", async () => {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      fixture.read = async () => (await gate, fixture.team);
      askMember("pim");
      await draw();
      await vi.waitFor(() => expect(page()).toBe("pim"));
      await act(async () => release());
    });

    it("opens another member's page over the one that is open", async () => {
      await draw();
      await vi.waitFor(() => expect(at("team-nam")).not.toBeNull());
      act(() => at("team-nam")!.click());
      expect(page()).toBe("nam");
      await act(async () => {
        askMember("pim");
        fixture.emit();
      });
      await vi.waitFor(() => expect(page()).toBe("pim"));
    });

    it("opens nothing for a member this page does not list, and not later either, when one of that name turns up", async () => {
      const ghost = { name: "ghost", display_name: "Ghost", description: "Not here", status: "idle", running: false, paused: false, busy: false, jobs: 0, skills: [] };
      askMember("ghost");
      await draw();
      await vi.waitFor(() => expect(fixture.clearMemberOpen).toHaveBeenCalledTimes(1));
      expect(page()).toBeNull();
      const bots = fixture.st.bots;
      const roster = fixture.st.ui.roster;
      try {
        await act(async () => {
          fixture.st.bots = [...bots, ghost];
          fixture.st.ui.roster = [...roster, "ghost"];
          fixture.emit();
        });
        await settle();
        expect(at("team-ghost")).not.toBeNull();
        expect(page()).toBeNull();
      } finally {
        fixture.st.bots = bots;
        fixture.st.ui.roster = roster;
      }
    });

    it("opens nothing for a person who only helps at the workspace, and takes the ask", async () => {
      fixture.st.shops.list[0].role = "helper";
      askMember("nam");
      await draw();
      await vi.waitFor(() => expect(fixture.clearMemberOpen).toHaveBeenCalledTimes(1));
      expect(page()).toBeNull();
    });

    it("leaves an ask for another workspace alone, opens nothing for it, and takes it when the page is left", async () => {
      askMember("nam", "pilot:b");
      await draw();
      await settle();
      expect(page()).toBeNull();
      expect(fixture.clearMemberOpen).not.toHaveBeenCalled();
      expect(fixture.st.ui.memberOpen).not.toBeNull();
      act(() => root.unmount());
      expect(fixture.clearMemberOpen).toHaveBeenCalledTimes(1);
      expect(fixture.st.ui.memberOpen).toBeNull();
      root = createRoot(host);
    });

    it("is its own slot: it neither opens Pause everyone's question nor takes the ask for it", async () => {
      askMember("nam");
      await draw();
      await vi.waitFor(() => expect(page()).toBe("nam"));
      expect(at("pause-dialog")).toBeNull();
      expect(fixture.clearPauseAsk).not.toHaveBeenCalled();
    });
  });
});
