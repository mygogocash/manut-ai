// What each page of Settings says in its rows, for the search (item 167i). Paradev's `settings-search.ts` (MIT, `paradevai/paradev`)
// keeps one entry for every setting, with its page, its title, its description and keywords, and each page asks at every setting
// whether it is among the matches; this is written again over this app's own pages (`../pages.ts`), with no keyword that a row does
// not say itself: a row is found by the words it shows (its name and its note), by its group's heading and by its page's name.
//
// An entry names a row by dictionary keys, never by words, so what is searched is what the person reads in their language. The page
// draws the row through `Row` (`../DevRow.tsx`), which finds its entry here by its name as drawn, and shows itself only when the entry
// matches, so a page's count in Settings' list and the rows the page shows come from the same lines. A row with no entry here is not
// a setting to search (a list of the person's own things, a state's message): it is hidden while a search is on.
//
// Only rows that a page draws as it opens belong here. A row that comes with a state (a switch turned on, a sign-in made, a file
// read) would be counted and not shown, so it is left out; `coverage.test.tsx` holds this file to what the pages draw.
import type { Key } from "../../i18n";
import { getStore } from "../../state/store";
import { ACTION_WORDS, actionHint, FIXED_WHY, fixedKeys, GROUP_OF, GROUP_WORDS, listedKeyActions } from "../../app/keyList";
import { isMacHere } from "../../app/keys";
import { isAppStore } from "../../appStore";
import { holdsAlphaKey } from "../../sidebar/updateChannel";
import { isTeamReportsAvailable } from "../../report/teamReportStore";

/** One row of a page, by the dictionary keys of its words. */
export interface Entry {
  /** the row's name, the bold words on its left */
  readonly title?: Key;
  /** the note under the name, when it is the same whatever the state of things is */
  readonly hint?: Key;
  /** the heading of the group the row stands under, when the page has headings: the group's words are the row's too */
  readonly group?: Key;
  /** the key the row answers to when its name is not one of its own (a name that is a shop's, a person's): `Row`'s `as` says it */
  readonly as?: Key;
  /** where the row is drawn: left out on a system or an edition that does not draw it */
  readonly when?: () => boolean;
}

/** One page of Settings for the search: its name, the words of the notes and lists it holds that are not rows, and its rows. */
export interface SearchPage {
  readonly label: Key;
  /** What the page says outside its rows: a lead, a note, the name of a list. A query these hold with the page's name finds the page
   *  and shows all of it, since those words are not rows to leave out. */
  readonly words?: readonly Key[];
  readonly rows: () => readonly Entry[];
}

/** Rows under one heading, each `[title, hint]`. */
/** Whether the switcher shows a workspace the person owns, as `WorkspaceRows` draws its group only then. */
const ownsShown = (): boolean => {
  const { shops } = getStore().getState();
  return shops.switching === null && shops.list.some((r) => r.id === shops.current && r.role === "owner");
};

const under = (group: Key | undefined, ...rows: ReadonlyArray<readonly [Key, Key?]>): Entry[] => rows.map(([title, hint]) => ({ group, title, hint }));

const mac = () => isMacHere();
const direct = () => !isAppStore();

/** The rows of Settings › Shortcuts (item 99): each key the person can set and each key that is fixed, by the words the page writes
 *  (`keyList.ts`, which the key sheet reads too), under the heading of its group, a fixed key with the reason it is. */
function shortcutRows(): Entry[] {
  const m = isMacHere();
  return [
    ...listedKeyActions().map((a): Entry => ({ group: GROUP_WORDS[GROUP_OF[a]], title: ACTION_WORDS[a], hint: actionHint(a, m) })),
    ...fixedKeys(m).map((k): Entry => ({ group: GROUP_WORDS[k.group], title: k.what, hint: FIXED_WHY[k.why] })),
  ];
}

/** Every page of Settings with an App page's entry in `pages.ts`, in the order of Settings' list: `entries.test.ts` holds the ids,
 *  their order and their names to that list. */
export const SEARCH_PAGES: Readonly<Record<string, SearchPage>> = {
  general: {
    label: "set.general",
    rows: () => [
      { as: "onb.set.hint", hint: "onb.set.hint", group: "onb.set.title" },
      // Practice and Connected in an owner's words (item 231); the sign-in below them comes with a state, so it has no line
      ...under("signin.group", ["dev.practice", "signin.practice"], ["dev.connected", "signin.connected"]),
      // the workspace the person owns (item 237u): shown only there, and only once no switch is on its way
      ...under("wsx.group", ["wsx.name"], ["wsx.delete", "wsx.deleteHint"]).map((e) => ({ ...e, when: ownsShown })),
      ...under("acct.group", ["acct.delete"]),
      // bringing over from ChatGPT (item 311)
      ...under("gpt.group", ["gpt.importRow", "gpt.importHint"], ["gpt.memRow", "gpt.memHint"]),
      // the language row stands on its own, after the account (Appearance has a page of its own since item 326)
      ...under(undefined, ["lang.title", "lang.hint"]),
      ...under(
        "set.notifications",
        ["set.notify", "set.notifyHint"],
        ["set.notifyErrors", "set.notifyErrorsHint"],
        ["out.hideDetails", "out.hideDetailsHint"],
        ["out.quiet", "out.quietHint"],
        ["disk.setting", "disk.settingHint"],
      ),
      ...under(
        "sounds.group",
        ["sounds.title", "sounds.hint"],
        ["sounds.finish", "sounds.finishHint"],
        ["sounds.tone", "sounds.toneHint"],
        ["sounds.settle", "sounds.settleHint"],
        ["sounds.effort", "sounds.effortHint"],
      ),
      ...under("box.group", ["box.after", "box.afterHint"], ["box.follow", "box.followHint"]),
      ...under("suggest.group", ["suggest.title", "suggest.hintCost"], ["suggest.agents", "suggest.agentsHint"]),
      ...under(
        "inbox.group",
        ["inbox.working", "inbox.workingHint"],
        ["inbox.quiet", "inbox.quietHint"],
        ["inbox.merged", "inbox.mergedHint"],
        ["tasks.barSetting", "tasks.barSettingHint"],
      ),
      ...under(
        "titles.group",
        ["titles.on.title", "titles.on.hint"],
        ["titles.reads", "titles.reads.hint"],
        ["titles.model", "titles.model.hint"],
        ["titles.effort"],
        ["suggest.agents", "titles.agentsHint"],
      ),
      ...under(
        "trp.group",
        ["trp.askTitle", "trp.askHint"],
        ["trp.writeRow", "trp.writeHint"],
        ["trp.sentTitle", "trp.sentHint"],
      ).map((e) => ({ ...e, when: isTeamReportsAvailable })),
      ...under("set.system", ["win.close", mac() ? "win.closeHint" : "win.closeHintOther"], ["awake.title", "awake.hint"]),
      ...under("set.runtime", ["set.connection"]),
    ],
  },
  // how the app looks on this computer: the theme, the bubbles, the text size, the chat's width and the colours (item 326 moved it out of General)
  appearance: {
    label: "set.appearance",
    rows: () =>
      under(
        undefined,
        ["look.theme", "look.themeHint"],
        ["look.bubbles"],
        ["look.size", "look.sizeHint"],
        ["look.width", "look.widthHint"],
        ["look.font", "look.fontHint"],
        // Faces move (item 322), the row between the chat's width and the colours
        ["look.faces", "look.facesHint"],
        ["look.colours", "look.coloursHint"],
      ),
  },
  // every keyboard shortcut, by group, with its keys to set, add, remove and reset (item 99)
  shortcuts: {
    label: "set.shortcuts",
    words: ["key.ownHint"],
    rows: () => shortcutRows(),
  },
  // where Buddy's answers come from, and the person's own AI keys (item 304): the key rows are named by each provider, so only
  // the page's own rows and words are searched
  "ai": {
    label: "bai.page",
    words: ["bai.intro", "bai.keys", "bai.own", "bai.ownHint", "bai.local.find"],
    rows: () => [
      { title: "bai.road" },
      { title: "bai.hosted", hint: "bai.hostedHint" },
      { title: "bai.provider" },
      { title: "bai.local.title", hint: "bai.local.intro" },
    ],
  },
  voice: {
    label: "set.voice",
    words: ["voice.set.asks", "voice.set.read"],
    rows: () => [
      ...under(undefined, ["voice.set.lang", "voice.set.langHint"], ["voice.set.where", "voice.set.whereHint"], ["voice.set.voice", "voice.set.voiceHint"]),
      ...under("voice.set.works", ["voice.set.mic"], ["voice.set.speech"]),
    ],
  },
  // the channel is the one row a search can find: how the update is going is a state, so it has no line (item 326, UpdatesPage.tsx)
  updates: {
    label: "set.updates",
    rows: () => [
      isAppStore()
        ? { title: "set.updates", hint: "set.updatesHint" }
        : { title: "set.updatesChannel", hint: holdsAlphaKey() ? "set.updatesAlphaNote" : "set.updatesStableNote" },
    ],
  },
  // how Manut talks, how long and the workspace owner's bounded instructions (item 237x, HowAnswersPage.tsx).
  // Tone and length carry dynamic sample sentences as hints, so the index lists their titles and option labels.
  answers: {
    label: "ans.page",
    words: [
      "ans.intro",
      "ans.tone.friendly",
      "ans.tone.plain",
      "ans.tone.formal",
      "ans.length.short",
      "ans.length.normal",
      "ans.length.detailed",
    ],
    rows: () => [{ title: "ans.tone" }, { title: "ans.length" }, { title: "ans.instructions", hint: "ans.instructionsHint" }],
  },
  // every live link of the shop (gap-share-chat): its rows are the shop's own links, so only the page's words are searched.
  // It comes before Sharing and access and Machines, which item 310 moved under the hood, so the order follows Settings' list.
  sharing: {
    label: "shr.page",
    words: ["shr.intro", "shr.list", "shr.stop"],
    rows: () => [],
  },
  remote: {
    label: "set.remote",
    words: ["rm.intro"],
    rows: () => [{ title: "rm.switch" }, ...under("rm.phones", ["rm.pair", "rm.pairHint"])],
  },
  // the machines this desktop paired with (item 108e): its rows are the person's own machines, so only the page's words are searched
  machines: {
    label: "set.machines",
    words: ["machines.intro", "machines.paired", "machines.pair", "machines.pairHint"],
    rows: () => [],
  },
  terminal: {
    label: "set.terminal",
    words: ["term.theme"],
    rows: () => [
      ...under("term.text", ["term.font", "term.fontHint"], ["term.fontSize"], ["term.lineHeight"], ["term.contrast"], ["term.padding", "term.paddingHint"], ["term.dim", "term.dimHint"]),
      ...under("term.cursor", ["term.cursorStyle"], ["term.blink"]),
      ...under(
        "term.more",
        ["term.defaultShell", "term.defaultShellHint"],
        ["term.scrollback", "term.scrollbackHint"],
      ),
      { group: "term.more", title: "term.optionMeta", hint: "term.optionMetaHint", when: mac },
      ...under("term.more", ["term.gpu", "term.gpuHint"], ["term.kittyKeys", "term.kittyKeysHint"], ["term.images", "term.imagesHint"]),
      ...under(
        "term.clipboard",
        ["term.copyOnSelect", "term.copyOnSelectHint"],
        ["term.rightClickPaste", "term.rightClickPasteHint"],
        ["term.confirmPaste", "term.confirmPasteHint"],
        ["term.osc52", "term.osc52Hint"],
      ),
      ...under("term.history", ["term.keepHistory", "term.keepHistoryHint"], ["term.undoClose", "term.undoCloseHint"]),
    ],
  },
  code: {
    label: "codevisit.settings",
    // the three cards are not rows, so a word only they say finds the page, which then shows all of it
    words: ["codevisit.project", "codevisit.projectHint", "codevisit.agent", "codevisit.agentHint", "kit.dial", "codevisit.dialHint", "kit.live"],
    // the one row: whether Kit's work shows the code too (item 251a), the same choice as the first visit's fourth card
    rows: () => under(undefined, ["codevisit.showCode", "codevisit.showCodeHint"]),
  },
  providers: {
    label: "set.providers",
    // the agents, the person's own agents and the accounts are lists, not rows: they are found by what the page says of them
    words: ["prov.lead", "ag.yours", "ag.yoursHint", "ag.addTitle", "acpreg.title", "acpreg.hint", "nav.accounts"],
    rows: () => [],
  },
  computer: {
    label: "set.computer",
    words: ["computer.how", "computer.newChats", "computer.bounds", "computer.looks", "computer.acts", "computer.never"],
    rows: () => [
      { title: "computer.title" },
      ...under("computer.permissions", ["computer.accessibility", "computer.accessibilityHint"], ["computer.screen", "computer.screenHint"]),
      ...under("snap.title", ["snap.key", "snap.keyHint"], ["snap.keys", "snap.keysHint"], ["snap.picture", "snap.pictureHint"]).map((e) => ({ ...e, when: direct })),
    ],
  },
  worktrees: {
    label: "set.worktrees",
    words: ["worktrees.project.title", "worktrees.project.hint"],
    rows: () => [
      ...under(undefined, ["worktrees.where.title", "worktrees.where.hint"], ["worktrees.remote.title", "worktrees.remote.hint"], ["worktrees.prefix.title", "worktrees.prefix.hint"]),
      ...under("worktrees.cleanup", ["worktrees.deleted.title", "worktrees.deleted.hint"], ["worktrees.merged.title", "worktrees.merged.hint"]),
      ...under("worktrees.project.title", ["worktrees.project.pick"]),
    ],
  },
  source: {
    label: "set.source",
    words: ["src.project.title", "src.project.hint"],
    rows: () => [
      ...under("src.vcs", ["src.git"]),
      ...under("src.providers", ["src.github"], ["src.gitlab"]),
      ...under("src.repos", ["src.pull.title", "src.pull.hint"], ["src.merge.title", "src.merge.hint"], ["src.credits.title", "src.credits.hint"]),
      ...under("src.project.title", ["src.project.pick"]),
    ],
  },
  artifacts: {
    label: "set.artifacts",
    words: ["art.set.intro"],
    rows: () => [
      ...under(undefined, ["art.set.publish", "art.set.publishHint"], ["art.set.skills", "art.set.skillsHint"], ["art.set.chats", "art.set.chatsHint"]),
      ...under("art.set.how", ["art.set.step1", "art.set.step1Hint"], ["art.set.step2", "art.set.step2Hint"], ["art.set.step3", "art.set.step3Hint"]),
    ],
  },
  mcp: {
    label: "set.mcp",
    words: ["mcp.intro", "mcp.others", "mcp.where", "mcp.where.lanes", "mcp.where.codex", "mcp.where.claude", "mcp.where.other", "mcp.where.acp", "mcp.where.asks"],
    rows: () => [...under(undefined, ["mcp.project.title", "mcp.project.hint"]), { group: "tm.title", title: "tm.switch", hint: "tm.switchHint", when: mac }],
  },
  workflows: {
    label: "set.workflows",
    words: ["wf.list"],
    rows: () => under(undefined, ["wf.on.title", "wf.on.hint"], ["wf.kept.title", "wf.kept.hint"], ["wf.folder.title"]),
  },
  developer: {
    label: "set.developer",
    words: ["dev.signInTitle", "editor.title", "make.title"],
    rows: () => [
      ...under(undefined, ["dev.runtime"], ["dev.practice", "signin.practice"], ["dev.connected", "signin.connected"]),
      ...under("dev.signInTitle", ["dev.mail.email", "dev.mail.hint"]),
      { group: "editor.title", title: "editor.title" },
      ...under("make.title", ["make.name", "make.nameHint"], ["make.owner", "make.ownerHint"]),
      // the second window's switch (item 163n), off by default
      ...under("dev.secondWindow", ["dev.secondWindow", "dev.secondWindowHint"]),
    ],
  },
  report: {
    label: "set.report",
    words: ["rp.never"],
    rows: () => under(undefined, ["rp.copy.title", "rp.copy.hint"], ["rp.agent.title", "rp.agent.hint"], ["rp.issue.title", "rp.issue.hint"]),
  },
};

/** The ids of the pages the search covers, in the order of Settings' list. */
export const SEARCH_PAGE_IDS: readonly string[] = Object.keys(SEARCH_PAGES);
