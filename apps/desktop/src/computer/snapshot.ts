// A snapshot of any app (item 104, docs/computer-use.md, "A snapshot of any app"). The key the person set in Settings ›
// Computer, pressed in any app, has the shell read that app's front window with computer use's own reader and rules, and
// mask what looks like a key, before anything reaches this page (src-tauri/src/computer/snap.rs). Here the page opens a
// new chat with Home's member (Buddy) whose box holds what was taken as a block the person reads, edits and sends, or
// not: nothing here sends. Without Accessibility, or for a window computer use never reads, one short line says why
// instead (SnapshotNotice.tsx), with the Open button Settings › Computer has.
//
// What the shell took reaches this page on a channel the page makes and gives it (`snapshot_listen`), and not as an app event: an event
// reaches every window whose page listens for its name, and the second window may listen (item 163p).
//
// What a press read is the person's who pressed the key (item 377). The page keeps the number the shell reads presses under (`fence`): it
// says it as it listens and tells the shell of each sign-out, which the shell gives a number of its own that the page takes up; the shell
// hands a press over with the number it held as the key went down, and what was taken under another number than the page holds, or while a
// sign-out's number is on its way, is opened nowhere (`openHanded`). That number is the snapshots' alone: the page's own count of sign-outs
// (`draftGen`), which its boxes and every write begun before a sign-out read, moves only with the page's own sign-outs.
//
// In a plain browser (dev, e2e) `window.__manutAppSnapshot(payload)` stands in for the shell's channel, and with
// `window.__manutSnapshotMock` set, `window.__manutSnapshot` stands in for its two Settings commands.
import { useSyncExternalStore } from "react";
import { t, type Key } from "../i18n";
import { inTauri } from "../lib/tauri";
import { changes } from "../lib/changes";
import { getDraft, setDraft } from "../app/drafts";
import { draftGen, shopOf } from "../app/draftScope";
import { handLoose, joinDraft, stashDraft } from "../app/stash";
import { getStore, selectSidebarBots, type Store } from "../state/store";
import { homeBot } from "../sidebar/menu";
import { threadKey } from "../threads/types";

/** A window as the shell took it: masked, cut and counted there. */
export interface AppSnapshot {
  kind: "snapshot";
  app: string;
  bundle: string;
  window: string;
  /** The window's elements, one a line, indented by depth. */
  text: string;
  elements: number;
  /** The window holds more than this. */
  cut: boolean;
  /** Token-like strings the shell masked as `••••`. */
  masked: number;
  /** Approval links whose token the shell took out. */
  links: number;
  /** Password fields named and never read. */
  secure: number;
  /** A PNG of the window in base64, when the person asked for pictures and Screen capture is on. */
  picture?: string;
  /** A picture was asked for and none was taken. */
  noPicture: boolean;
  /** Why a picture was withheld when capture or masking failed (e.g. link check timeout or unreadable frames). */
  noPictureWhy?: string;
}

/** Why nothing was read. */
type NothingWhy = "own" | "noFront" | "noWindow" | "locked" | "unread";

/** What a press of the key took. */
export type Taken =
  | AppSnapshot
  | { kind: "needs"; what: "accessibility" }
  | { kind: "refused"; app: string; ownPage: boolean }
  | { kind: "nothing"; why: NothingWhy };

/** The longest text this page takes from the shell (which cuts at 8,000), and the largest picture (base64 of the shell's
 *  picture cap, 6 MB of PNG). */
const TEXT_MAX = 10_000;
const PICTURE_CHARS = 8_400_000;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const NOTHING: readonly NothingWhy[] = ["own", "noFront", "noWindow", "locked", "unread"];

/** Invisible format characters (Unicode's Cf): the shell takes them out, and the page again, so the block reads as it is. */
const clean = (v: string) => v.replace(/\p{Cf}/gu, "");
const count = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0);

/** `v` as what the shell took, or null when it is not one this page can show whole. */
export function readTaken(v: unknown): Taken | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const c = v as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === "string" ? clean(x) : null);
  if (c.kind === "needs") return c.what === "accessibility" ? { kind: "needs", what: "accessibility" } : null;
  if (c.kind === "nothing") return NOTHING.includes(c.why as NothingWhy) ? { kind: "nothing", why: c.why as NothingWhy } : null;
  if (c.kind === "refused") {
    const app = str(c.app);
    return app ? { kind: "refused", app, ownPage: c.ownPage === true } : null;
  }
  if (c.kind !== "snapshot") return null;
  const app = str(c.app);
  const text = str(c.text);
  if (!app || text === null || text.length > TEXT_MAX) return null;
  const picture = typeof c.picture === "string" && c.picture.length <= PICTURE_CHARS && BASE64.test(c.picture) ? c.picture : undefined;
  const rawWhy = str(c.noPictureWhy)?.trim();
  const noPictureWhy = rawWhy ? rawWhy.slice(0, 500) : undefined;
  return {
    kind: "snapshot",
    app,
    bundle: str(c.bundle) ?? "",
    window: str(c.window) ?? "",
    text,
    elements: count(c.elements),
    cut: c.cut === true,
    masked: count(c.masked),
    links: count(c.links),
    secure: count(c.secure),
    ...(picture ? { picture } : {}),
    noPicture: c.noPicture === true,
    ...(noPictureWhy ? { noPictureWhy } : {}),
  };
}

/** A fence longer than any run of backticks in `text`, so the window's own text can never close the block. */
function fenceFor(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  return "`".repeat(Math.max(3, longest + 1));
}

/**
 * The block a snapshot puts in the new chat's box, in the person's language: where it is from, that the app copied it and
 * that it is not the person speaking and gives no permission (as another chat's context says, chat/box/threadContext.ts),
 * what was hidden and whether it was cut, the window's lines in a fence, and a line that ends it. The person reads and
 * edits all of it, and types their ask after it.
 */
export function snapshotDraft(s: AppSnapshot): string {
  const lines = [t("snap.head", { app: s.app, window: s.window }), t("snap.fence")];
  if (s.masked > 0) lines.push(t("snap.masked", { n: s.masked }));
  if (s.links > 0) lines.push(t("snap.links", { n: s.links }));
  if (s.secure > 0) lines.push(t("snap.secure", { n: s.secure }));
  if (s.cut) lines.push(t("snap.cut"));
  if (s.picture) lines.push(t("snap.withPicture"));
  else if (s.noPicture) lines.push(s.noPictureWhy ? t("snap.noPictureWhy", { why: s.noPictureWhy }) : t("snap.noPicture"));
  const body = s.text.trim() ? s.text : t("snap.empty");
  const fence = fenceFor(body);
  return [...lines, fence, body, fence, t("snap.end", { app: s.app })].join("\n");
}

/** The picture as a file the box holds, named for its app. */
export function pictureFile(s: AppSnapshot): File | null {
  if (!s.picture) return null;
  const bin = atob(s.picture);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const name = `${s.app.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "window"}.png`;
  return new File([bytes], name, { type: "image/png" });
}

// ---- the line shown when nothing was read -----------------------------------------------------------------------------

/** What the notice says: Accessibility is needed, a window that is never read, nothing to read, or kept in Drafts. */
export type Notice = Exclude<Taken, AppSnapshot> | { kind: "kept" };

let notice: Notice | null = null;
const noticeFns = changes();

export function showNotice(n: Notice | null): void {
  notice = n;
  noticeFns.emitSnapshot();
}

export function useSnapshotNotice(): Notice | null {
  return useSyncExternalStore(
    (l) => noticeFns.subscribe(l),
    () => notice,
    () => notice,
  );
}

/** The notice's words. */
export function noticeText(n: Notice): string {
  switch (n.kind) {
    case "needs":
      return t("snap.needAccess");
    case "refused":
      return n.ownPage ? t("snap.ownPage", { app: n.app }) : t("snap.refused", { app: n.app });
    case "nothing":
      return t(`snap.nothing.${n.why}` as Key);
    case "kept":
      return t("snap.kept");
  }
}

// ---- opening it ---------------------------------------------------------------------------------------------------

/** What opening a snapshot needs from the app, handed in so a test can stand in for it. Nothing here sends. */
export interface Opening {
  /** Home's member, whose new chat the snapshot opens in; null with no team. */
  home(): string | null;
  /** A new, empty chat with `bot`, opened; null when it could not be made. */
  newThread(bot: string): Promise<string | null>;
  /** Put `text` and `files` in chat `key`'s box as its unsent draft. False when nothing was put there: a deliberate sign-out since the
   *  snapshot was taken cleared what was half done, this with it (item 377). */
  draft(key: string, text: string, files: File[]): boolean;
  /** Keep `text` in Drafts on Home, and show Home. False, as for `draft`, when nothing was kept. */
  keep(text: string): Promise<boolean>;
  notice(n: Notice | null): void;
}

/** Where a snapshot went: a new chat's box, Drafts on Home, a notice, or nowhere (a deliberate sign-out since the key was pressed, item 377). */
export type Opened = { to: "chat"; key: string } | { to: "drafts" } | { to: "notice" } | { to: "none" };

/** Opens what the shell took: a snapshot goes into a new chat's box as its draft, never sent; anything else is a notice. */
export async function openSnapshot(taken: Taken, o: Opening): Promise<Opened> {
  if (taken.kind !== "snapshot") {
    o.notice(taken);
    return { to: "notice" };
  }
  o.notice(null);
  const text = snapshotDraft(taken);
  const picture = pictureFile(taken);
  const bot = o.home();
  const thread = bot ? await o.newThread(bot) : null;
  if (bot && thread) {
    const key = threadKey(bot, thread);
    return o.draft(key, text, picture ? [picture] : []) ? { to: "chat", key } : { to: "none" };
  }
  // no chat could be made (no team yet, the runtime away): what was read is kept, never lost and never sent; and the notice says it was kept
  // only when it was
  if (!(await o.keep(text))) return { to: "none" };
  o.notice({ kind: "kept" });
  return { to: "drafts" };
}

/** The app's own way of opening a snapshot: Home's member, the store's new chat, the box's draft (`store`: the app's,
 *  or a test's). `gen`: the number of deliberate sign-outs the press was taken under (item 377), this page's now unless it is said. */
export function appOpening(store: Store = getStore(), gen: number = draftGen()): Opening {
  // The workspace the snapshot was taken in. The chat is made for it, which takes a request, and the person may switch before it is made:
  // what was read then waits in the box that chat has in its own workspace, not in the shown one's (item 361, app/draftScope.ts).
  const shop = shopOf();
  // And the session: what was read belongs to the person who pressed the key, and a deliberate sign-out since the key went down, while the
  // chat is made included, clears what they left half done (item 377, app/signOutClear.ts). It then goes to no box and no Drafts list, for
  // the next person to find.
  return {
    home() {
      const s = store.getState();
      return homeBot(s.bots, selectSidebarBots(s).map((b) => b.name));
    },
    newThread: (bot) => store.actions.newThread(bot),
    draft(key, text, files) {
      if (draftGen() !== gen) return false;
      // after anything the box already held, as a draft taken from Drafts goes (app/stash.ts `intoChat`)
      const all = joinDraft(getDraft(key, shop), `${text}\n\n`);
      setDraft(key, all, shop);
      handLoose(key, files, shop);
      // The box that takes it is the shown workspace's: after a switch the words wait with their chat, and a box of another workspace that
      // happens to have this key must not take them.
      if (shopOf(shop) === shopOf()) store.dispatch({ type: "ui.draft", bot: key, text: all });
      return true;
    },
    async keep(text) {
      if (draftGen() !== gen) return false;
      await stashDraft({ text, from: "home", shop }).catch(() => undefined);
      store.actions.openPage("home");
      return true;
    },
    notice: showNotice,
  };
}

/** The number of deliberate sign-outs a press was taken under, as the shell hands it over (item 377, snap.rs `Handed`): a whole number,
 *  or null when the payload carries none. */
function clearedOf(v: unknown): number | null {
  const n = v && typeof v === "object" ? (v as { cleared?: unknown }).cleared : undefined;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/** Where the page keeps `fence` for a load of itself again: its session storage, under a key of its own and not the count of sign-outs
 *  (`draftGen`), so a higher number taken up from the shell outlives a reload while that count, which the boxes are keyed by, stays as it is
 *  (CodeRabbit on #1180). Where storage refuses the write, or the read fails as the page loads again, the number is kept for this page only,
 *  and a page loaded again starts from the count and takes up the shell's answer to its listen. */
const SNAPSHOT_FENCE_KEY = "manut.snapshotFence";

/**
 * The number of deliberate sign-outs the shell reads a press under, as this page knows it (item 377, snap.rs `Snap::cleared`): a press handed
 * over under another is opened nowhere (`openHanded`). It starts at the page's own count (`draftGen`), moves past itself at each sign-out
 * this page runs (`snapshotCleared`), and takes up a higher number the shell answers with (`takeUp`). It never goes down. The shell lasts as
 * long as the app and the page's session storage can refuse a write or fail a read, so a page loaded again after a sign-out its storage did
 * not keep or give back starts at the number before it while the shell holds the one after (CodeRabbit on #1180). Only this number takes
 * the shell's up, and not
 * `draftGen`: the boxes are keyed by that, and a message held after a sign-out compares it as it goes out, so a higher number from the shell
 * would make every box again, with the files a person attached since, and refuse a message the next person queued (CodeRabbit on #1180).
 */
let fence = Math.max(draftGen(), readSavedFence());

function readSavedFence(): number {
  try {
    const n = Number(globalThis.sessionStorage?.getItem(SNAPSHOT_FENCE_KEY));
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  } catch {
    // no session storage here, or the read failed: nothing kept, as said above
    return 0;
  }
}

function saveFence(n: number): void {
  try {
    globalThis.sessionStorage?.setItem(SNAPSHOT_FENCE_KEY, String(n));
  } catch {
    // kept in memory for this page only, as said above
  }
}

/** Takes up a number the shell answered with or handed a press over under: a whole number above the page's, and nothing else. */
function takeUp(n: unknown): void {
  if (typeof n === "number" && Number.isSafeInteger(n) && n > fence) {
    fence = n;
    saveFence(fence);
  }
}

/** The page's words to the shell about its number (the listen, each sign-out, each word said again) whose answer is not taken up yet. */
const words = new Set<Promise<void>>();
/** Keeps `word`, which never rejects, among those until it settles. */
function said(word: Promise<void>): void {
  words.add(word);
  void word.finally(() => words.delete(word));
}

/** Resolves once every word the page said to the shell about its number has its answer taken up, or failed: a test waits on it rather
 *  than on a timer. */
export async function snapshotAnsweredForTests(): Promise<void> {
  while (words.size) await Promise.all(words);
}

/**
 * Opens what a press took as the shell hands it over (`shell`), or as the browser's stand-in does. What it read is the person's who pressed
 * the key (item 377): one taken under another number of deliberate sign-outs than this page holds now (`fence`) is opened nowhere, with no
 * box, no Drafts list and no notice, as the shell drops one itself when it has heard of the sign-out. So is one that comes while a
 * sign-out's number is on its way from the shell (`snapshotCleared`): until the page takes that number up, its own may be one the shell gave
 * an earlier sign-out. The shell's always carries the number, and one without it is refused; the stand-in's may leave it out and is then
 * taken as this page's. A number above the page's is the shell's word of a sign-out this page, loaded again, did not keep, which the page
 * takes up. Null when the payload is not one this page can show. `opening`: how a press is opened (a test's, or the app's own), given the
 * page's own count of sign-outs (`draftGen`), which the box it opens compares before it writes.
 */
export function openHanded(payload: unknown, shell: boolean, opening: (gen: number) => Opening = (gen) => appOpening(getStore(), gen)): Promise<Opened | null> {
  const taken = readTaken(payload);
  const at = clearedOf(payload) ?? (shell ? null : fence);
  if (!taken || at === null) return Promise.resolve(null);
  // A sign-out whose number the shell has not answered yet, or did not confirm: the page's own raise may be the number the shell gave an
  // earlier sign-out that a reload of this page did not keep, under which a press of the person signing out now was read (CodeRabbit on
  // #1180). Opened nowhere, and the shell is not told the page's number again, which would only bring the two level without moving the
  // shell past that press. Only a later sign-out the shell confirms ends the refusal, even while an earlier word has no answer, and a page
  // loaded again carries an unconfirmed one over in its storage (`manut.snapshotUnconfirmed`) and tells the shell of it before it listens.
  if (confirmedSignOut < signOutSeq) return Promise.resolve({ to: "none" });
  if (at !== fence) {
    // Under a number this page has left behind (handed over before the shell heard of the sign-out): the shell is told the page's again,
    // so the next press is taken under it. Under one it has not reached (the shell's, which the page's answer to its listen has not given
    // it yet): the page takes it up, so the next press is its own. Either way this one is opened nowhere.
    if (at > fence) takeUp(at);
    else toldAgain();
    return Promise.resolve({ to: "none" });
  }
  return openSnapshot(taken, opening(draftGen()));
}

/** Where the page keeps, for a load of itself again, that its latest deliberate sign-out is not confirmed by the shell (`signOutSeq`): a
 *  page loaded again would otherwise start with nothing to confirm and open a press read before it, whose number the page's own may have
 *  reached (CodeRabbit on #1180). Where storage refuses the write, or the read fails as the page loads again, nothing is carried
 *  (`computer-use.md` names that case). */
const SNAPSHOT_UNCONFIRMED_KEY = "manut.snapshotUnconfirmed";

function readSavedUnconfirmed(): boolean {
  try {
    return globalThis.sessionStorage?.getItem(SNAPSHOT_UNCONFIRMED_KEY) === "1";
  } catch {
    // the read failed: nothing carried, as said above
    return false;
  }
}

function saveUnconfirmed(on: boolean): void {
  try {
    if (on) globalThis.sessionStorage?.setItem(SNAPSHOT_UNCONFIRMED_KEY, "1");
    else globalThis.sessionStorage?.removeItem(SNAPSHOT_UNCONFIRMED_KEY);
  } catch {
    // kept in memory for this page only
  }
}

/** A sign-out a page before this one ran and the shell had not confirmed (`SNAPSHOT_UNCONFIRMED_KEY`): this page starts with it unconfirmed,
 *  and tells the shell of it before it listens (`startSnapshots`). Read in the desktop app alone, as only there is it written
 *  (`snapshotCleared`): a page in a browser has no shell to confirm it by, so a mark found there would refuse every press while it stays. */
const carriedUnconfirmed = typeof window !== "undefined" && inTauri() && readSavedUnconfirmed();
/** The deliberate sign-outs this page has told the shell of, in order, and the latest of them the shell confirmed: answered with a number
 *  at least the one it was told, which only `Snap::signed_out` gives, moving the shell past every press read before it. A listen and a word
 *  said again never confirm one, since they only keep the higher of two numbers. While the latest is not confirmed, no press is opened
 *  (`openHanded`). A later sign-out the shell confirms covers an earlier one it did not, and an earlier one confirmed late covers no later
 *  one (CodeRabbit on #1180). */
let signOutSeq = carriedUnconfirmed ? 1 : 0;
let confirmedSignOut = 0;

/** Who waits for the carried sign-out to be confirmed (`startSnapshots`): woken once the shell confirms it or a later sign-out, which moves
 *  the shell past every press read before the carried one as well (CodeRabbit on #1180). */
const confirmedWaiters = new Set<() => void>();

/** Resolves once the carried sign-out (`seq` 1) or a later one is confirmed (`confirmSignOut`); `cancel` lets go of it unresolved, so no
 *  waiter outlives the start it was made for. */
function waitForCarriedConfirmation(): { promise: Promise<void>; cancel: () => void } {
  if (confirmedSignOut >= 1) return { promise: Promise.resolve(), cancel: () => {} };
  let wake = () => {};
  const promise = new Promise<void>((resolve) => {
    wake = () => {
      confirmedWaiters.delete(wake);
      resolve();
    };
  });
  confirmedWaiters.add(wake);
  return {
    promise,
    cancel: () => {
      confirmedWaiters.delete(wake);
    },
  };
}

/** Confirms sign-out `seq`, told the shell as `sent`, by the shell's answer `n`: only a number at least `sent` does, which only
 *  `Snap::signed_out` gives. A refusal, a lost answer or anything else confirms nothing. Once the latest is confirmed, nothing is carried
 *  over a reload. */
function confirmSignOut(seq: number, sent: number, n: unknown): void {
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < sent) return;
  takeUp(n);
  if (seq > confirmedSignOut) confirmedSignOut = seq;
  if (confirmedSignOut >= signOutSeq) saveUnconfirmed(false);
  for (const wake of [...confirmedWaiters]) wake();
}

/** Tells the shell of a deliberate sign-out (item 377, snap.rs `Snap::signed_out`), the cleanup's first step (app/signOutClear.ts): the page
 *  moves its number past itself at once, so a press handed over under the number before is opened nowhere, whatever the shell answers, and
 *  in a browser too. The shell gives the sign-out a number of its own, past every number it gave before and at least the page's, and the
 *  page takes it up (`takeUp`). The page's own move is not enough: a page whose storage refused an earlier sign-out's number and loaded
 *  again moves to the number the shell gave that one, under which a press of the person signing out now may have been read (CodeRabbit on
 *  #1180). Until the answer is taken up, no press is opened (`openHanded`), and after a refusal or a lost answer none is until a later
 *  sign-out's word is confirmed. Main's alone, as `snapshot_listen` is. Within one load of the page nothing tries a refused or lost word
 *  again, and a later sign-out's own word stands in for it. Across a reload the page carries the sign-out over unconfirmed in its session
 *  storage (`manut.snapshotUnconfirmed`), and the page loaded again tells the shell of it before it listens (`startSnapshots`), and
 *  tells it again only when `startSnapshots` runs again after a listen that failed. */
export function snapshotCleared(): void {
  fence += 1;
  saveFence(fence);
  // The number this sign-out moved to, taken now and not when the module has loaded: two sign-outs before it loads tell the shell two
  // numbers, one each, and the shell, which gives each sign-out a number of its own, is not left one ahead of the page (CodeRabbit on #1180).
  const sent = fence;
  if (typeof window === "undefined" || !inTauri()) return;
  const seq = (signOutSeq += 1);
  saveUnconfirmed(true);
  said(
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("snapshot_cleared", { cleared: sent }))
      .then((n) => confirmSignOut(seq, sent, n))
      .catch(() => undefined),
  );
}

/** Tells the shell the page's number again, for a press under a lower one (`openHanded`): the shell keeps the higher of its number and
 *  this one and gives no sign-out a number for it (snap.rs `Snap::set_cleared`), so the next press is taken under the page's. A higher
 *  answer is taken up. */
function toldAgain(): void {
  if (typeof window === "undefined" || !inTauri()) return;
  said(
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("snapshot_cleared", { cleared: fence, again: true }))
      .then(takeUp)
      .catch(() => undefined),
  );
}

let started = false;

/** Once per page load: hear the shell's snapshots, on a channel handed to the shell (in a browser, the stand-in `window.__manutAppSnapshot`). */
export function startSnapshots(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  if (!inTauri()) {
    (window as unknown as { __manutAppSnapshot?: (p: unknown) => Promise<Opened | null> }).__manutAppSnapshot = (payload) => openHanded(payload, false);
    return;
  }
  said(
    import("@tauri-apps/api/core")
      .then(async ({ Channel, invoke }) => {
        // A sign-out a page before this one ran and the shell had not confirmed is told to the shell first, before it may hand a press
        // over: the shell gives it a number past every press read before it. Not when this page has signed out since, or confirmed it.
        // The page listens once that word is answered, or once a later sign-out the shell confirms has moved the shell past those presses
        // as well, so a word with no answer does not keep the page from listening (CodeRabbit on #1180). A refused or lost word leaves it
        // unconfirmed: no press opens until a later sign-out is confirmed, or a later load of the page confirms it. The word is not one of
        // the words the page waits on (`said`), as nothing waits for it once the page listens.
        if (carriedUnconfirmed && signOutSeq === 1 && confirmedSignOut === 0) {
          const sent = fence;
          const waiter = waitForCarriedConfirmation();
          try {
            const answered = invoke("snapshot_cleared", { cleared: sent })
              .then((n) => confirmSignOut(1, sent, n))
              .catch(() => undefined);
            await Promise.race([answered, waiter.promise]);
          } finally {
            waiter.cancel();
          }
        }
        // ready to hear before the shell may send: a press that comes the moment it holds the channel is not lost
        const channel = new Channel<unknown>();
        channel.onmessage = (payload) => void openHanded(payload, true);
        // with the number of deliberate sign-outs the page holds as it listens: a press the shell kept for it is handed over only under
        // that. The shell answers with the number it keeps, which never goes down (snap.rs `Snap::listen`): a page loaded again after a
        // sign-out its storage did not keep takes that number up, so a press read before the sign-out is never this page's (CodeRabbit on
        // #1180).
        takeUp(await invoke("snapshot_listen", { onTaken: channel, cleared: fence }));
      })
      .catch(() => {
        started = false;
      }),
  );
}

// ---- Settings' key ------------------------------------------------------------------------------------------------

/** Where the key stands, as the shell says (snap.rs `Shown`). */
export interface SnapState {
  on: boolean;
  keys: string;
  /** The keys as a Mac menu shows them (`⌃⌥⌘M`). */
  shown: string;
  picture: boolean;
  status: "off" | "on" | "taken" | "invalid" | "elsewhere";
  why?: "format" | "key" | "modifiers" | "macos";
  suggested: string;
  suggestedShown: string;
}

export interface SnapShell {
  settings(): Promise<SnapState>;
  set(s: { on: boolean; keys: string; picture: boolean }): Promise<SnapState>;
}

/** The browser stand-in's state, the keys it treats as another app's, and each change asked of it (e2e). */
interface SnapMock {
  state: SnapState;
  taken: string[];
  sets: { on: boolean; keys: string; picture: boolean }[];
}

type MockGlobals = { __manutSnapshotMock?: boolean; __manutSnapshot?: SnapMock };
const mockOn = () => typeof window !== "undefined" && !!(window as unknown as MockGlobals).__manutSnapshotMock;

/** The keys as a Mac menu shows them, from the form the shell keeps (`Control+Option+Command+M` is `⌃⌥⌘M`). */
export function shownKeys(keys: string): string {
  const sym: Record<string, string> = { control: "⌃", option: "⌥", shift: "⇧", command: "⌘" };
  const parts = keys.split("+").map((p) => p.trim());
  const key = parts.pop() ?? "";
  const mods = parts.map((p) => sym[p.toLowerCase()]);
  return mods.every(Boolean) ? `${["⌃", "⌥", "⇧", "⌘"].filter((s) => mods.includes(s)).join("")}${key.toUpperCase()}` : keys;
}

/** The keys a key press names, in the form the shell keeps: two or more modifiers and a letter or a digit, by the key's
 *  place (`KeyM`, `Digit1`), as macOS registers a hot key. Null until a letter or a digit is pressed. */
export function keysFromEvent(e: { ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean; code: string }): string | null {
  const m = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(e.code);
  if (!m) return null;
  const mods = [e.ctrlKey && "Control", e.altKey && "Option", e.shiftKey && "Shift", e.metaKey && "Command"].filter(Boolean);
  return [...mods, m[1] ?? m[2]].join("+");
}

function mockShell(): SnapShell {
  const g = window as unknown as MockGlobals;
  const m: SnapMock = (g.__manutSnapshot ??= {
    state: { on: false, keys: "Control+Option+Command+M", shown: "⌃⌥⌘M", picture: false, status: "off", suggested: "Control+Option+Command+M", suggestedShown: "⌃⌥⌘M" },
    taken: [],
    sets: [],
  });
  return {
    async settings() {
      return { ...m.state };
    },
    async set(s) {
      m.sets.push(s);
      const status = !s.on ? "off" : m.taken.includes(s.keys) ? "taken" : "on";
      m.state = { ...m.state, ...s, shown: shownKeys(s.keys), status };
      return { ...m.state };
    },
  };
}

function tauriShell(): SnapShell {
  return {
    async settings() {
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<SnapState>("snapshot_settings");
    },
    async set(s) {
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<SnapState>("snapshot_set", s);
    },
  };
}

let shell: SnapShell | null = null;
/** The shell Settings uses, made once. */
export function getSnapShell(): SnapShell {
  shell ??= mockOn() && !inTauri() ? mockShell() : tauriShell();
  return shell;
}
