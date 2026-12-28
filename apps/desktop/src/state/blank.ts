// The view model's first state with nothing read from this computer (item 221b). `state/prefs.ts` fills in what the main window keeps
// (the theme, the look, the pinned bots, the roster, the language and the first run) and builds the app's state from it; a fold of
// a session's journal (`sessions/journalFold.ts`), which the second window runs too, starts from it as it is. It reads no storage and
// imports nothing that does, so the second window can hold it without reaching anything main owns (`windows/secondary.test.ts`).
import type { Lang } from "../i18n";
import type { FlowState, FirstRunAskState } from "../onboarding/flow";
import { EMPTY_SHOP, type ShopProfile } from "../onboarding/shop";
import type { FacePick } from "@manut/faces";
import type { AppState, Look, Theme } from "./types";

/** The Chat board's look (item 85f, updated for New Look N2): an answer on the page with only the person's message in a
 *  bubble ("open"), at the board's sizes ("medium": a 17px answer, a 15px message), in the brand's colours, Manut's font
 *  ("manut") and the board's 696px column, with the team's faces moving (item 322) unless the person or the system's
 *  reduced motion stills them. */
export const DEFAULT_LOOK: Look = { palette: "manut", bubbles: "open", text: "medium", width: "medium", faces: "move", font: "manut" };

/** What the main window reads from this computer into its first state. */
export interface Kept {
  readonly theme: Theme;
  readonly look: Look;
  readonly pinned: string[];
  readonly faces: Record<string, Record<string, FacePick>>;
  readonly roster: string[] | null;
  readonly lang: Lang;
  readonly shop: ShopProfile;
  readonly firstRun: FlowState | null;
  readonly firstRunAsk: FirstRunAskState;
}

/** Nothing kept: what a fold that draws no screen of its own starts from. */
export const NOTHING_KEPT: Kept = Object.freeze({
  theme: "system",
  look: DEFAULT_LOOK,
  pinned: [],
  faces: {},
  roster: null,
  lang: "en",
  shop: EMPTY_SHOP,
  firstRun: null,
  firstRunAsk: null,
});

export function blankState(kept: Kept = NOTHING_KEPT): AppState {
  return {
    conn: "closed",
    hello: null,
    lastError: null,
    bots: [],
    botsRead: "pending",
    selectedBot: null,
    chats: {},
    unread: {},
    elsewhere: {},
    peeks: {},
    routines: {},
    automations: null,
    models: {},
    agentBox: {},
    replyTo: {},
    threads: {},
    threadsLoading: false,
    shops: { list: [], current: null, left: [], dismissed: [], loaded: false, switching: null },
    ui: {
      panelOpen: false,
      panelTab: "details",
      runId: null,
      panelMax: false,
      draft: null,
      theme: kept.theme,
      look: { ...kept.look },
      view: "chat",
      back: "chat",
      findSeq: 0,
      findQuery: "",
      settingsPage: "general",
      pinned: [...kept.pinned],
      faces: kept.faces,
      roster: kept.roster && [...kept.roster],
      focusAsk: null,
      session: null,
      thread: null,
      automation: null,
      canvas: null,
      pluginsBot: null,
      lang: kept.lang,
      shop: { ...kept.shop },
      firstRun: kept.firstRun,
      hello: null,
      addMemberDraft: null,
      pauseAsk: null,
      memberOpen: null,
      customizeTab: null,
      customizeNight: null,
      firstRunAsk: kept.firstRunAsk,
    },
  };
}
