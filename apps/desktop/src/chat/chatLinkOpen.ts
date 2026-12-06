// A chat link opened from outside the app (item 331b, docs/decisions/331b-chat-link.md): the OS hands
// `manut://chat/<workspace>/<chat>` to the desktop, the shell checks its shape, brings main forward and sends the two ids
// (src-tauri/src/chat_link.rs). The page opens that chat when this Mac is signed in to that workspace as its owner (only an
// owner reads chats with Manut today, as the API checks), switching to the workspace first when another is shown. Otherwise
// it says plainly that the chat isn't in this app, with the browser as the way: the chat's page in the web app, where the API
// checks who may see it. Following a link starts nothing, sends nothing and approves nothing: it switches the shown workspace
// at most, which the switcher does too, and opens a chat to read.
//
// Copy link is here too: a chat the workspace keeps has a link (ThreadRow `link`), copied as the web app's hand-off page.
// In the browser build (mock host) `window.__manutOpenChatLink(url)` stands in for the OS.
import { t } from "../i18n";
import { inTauri } from "../lib/tauri";
import { openExternal } from "../lib/openExternal";
import type { ShopRow } from "../lib/protocol";
import { startedOrigin } from "../runtime/link";
import { builtInOrigin } from "../runtime/setting";
import { getStore } from "../state/store";
import type { ThreadRow } from "../threads/types";
import { sayToast } from "../ui/toasts";
import { chatAppUrl, isChatLinkRef, parseChatLink, type ChatLinkRef } from "./chatLink";

/** The member a workspace's conversations with Manut are kept under on the connected runtime (runtime/http/view.ts, `TEAM`). */
const MANUT = "buddy";

/** What following a link needs of the app; tests give their own. */
export interface ChatLinkDeps {
  shops(): { list: readonly ShopRow[]; current: string | null };
  threads(bot: string): readonly ThreadRow[];
  switchShop(shop: string): Promise<void>;
  loadThreads(bot: string): Promise<void>;
  openThread(bot: string, thread: string): Promise<void>;
  /** The web app's origin, where "Open in the browser" goes, or null where there is none to name. */
  origin(): string | null;
  openUrl(url: string): Promise<void>;
  say: typeof sayToast;
}

function appDeps(): ChatLinkDeps {
  const store = getStore();
  return {
    shops: () => store.getState().shops,
    threads: (bot) => store.getState().threads[bot] ?? [],
    switchShop: (shop) => store.actions.switchShop(shop),
    loadThreads: (bot) => store.actions.loadThreads(bot),
    openThread: (bot, thread) => store.actions.openThread(bot, thread),
    origin: () => startedOrigin() ?? builtInOrigin(),
    openUrl: openExternal,
    say: sayToast,
  };
}

/** Opens the chat `ref` names, and true; or says it isn't in this app, offering the browser where there is an origin to open
 *  it at, and false. */
export async function followChatLink(ref: ChatLinkRef, deps: ChatLinkDeps = appDeps()): Promise<boolean> {
  if (!isChatLinkRef(ref)) return false;
  const owned = deps.shops().list.some((shop) => shop.id === ref.workspace && shop.role === "owner");
  if (owned) {
    if (deps.shops().current !== ref.workspace) await deps.switchShop(ref.workspace);
    // A switch that was refused, or one a newer press replaced, leaves another workspace shown: nothing of it is opened.
    if (deps.shops().current === ref.workspace) {
      await deps.loadThreads(MANUT);
      const row = deps.threads(MANUT).find((r) => r.link?.workspace === ref.workspace && r.link.chat === ref.chat);
      if (row) {
        await deps.openThread(MANUT, row.thread);
        return true;
      }
    }
  }
  notHere(ref, deps);
  return false;
}

/** "This chat isn't in this app", with Open in the browser when the app knows the web app's address. */
function notHere(ref: ChatLinkRef, deps: ChatLinkDeps): void {
  const origin = deps.origin();
  const url = origin ? chatAppUrl(origin, ref) : null;
  if (url) deps.say(t("clink.notHere"), { action: { label: t("clink.browser"), run: () => void deps.openUrl(url) } }, "chat-link");
  else deps.say(t("clink.notHereNoBrowser"), undefined, "chat-link");
}

/** Copies a chat's link and says so; false (and that it could not) when the clipboard refused. */
export async function copyChatLink(url: string, write: (text: string) => Promise<void> = (text) => navigator.clipboard.writeText(text),
  say: typeof sayToast = sayToast): Promise<boolean> {
  try {
    await write(url);
    say(t("clink.copied"), undefined, "chat-link-copy");
    return true;
  } catch {
    say(t("clink.copyFailed"), undefined, "chat-link-copy");
    return false;
  }
}

let started = false;

/** Once per page load: once the app has put back what was open and read the person's workspaces, take the links waiting in the
 *  shell, then follow each new one. */
export function startChatLinks(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const resumed = getStore().resumed;
  if (!inTauri()) {
    (window as unknown as { __manutOpenChatLink?: (url: string) => Promise<boolean> }).__manutOpenChatLink = async (url) => {
      const ref = parseChatLink(url);
      if (!ref) return false;
      await resumed;
      return followChatLink(ref);
    };
    return;
  }
  void Promise.all([import("@tauri-apps/api/event"), import("@tauri-apps/api/core")])
    .then(async ([{ listen }, { invoke }]) => {
      await listen<unknown>("chat-link", (e) => {
        if (isChatLinkRef(e.payload)) void resumed.then(() => followChatLink(e.payload as ChatLinkRef));
      });
      const waiting = await invoke<unknown[]>("chat_link_take");
      await resumed;
      for (const ref of waiting) if (isChatLinkRef(ref)) await followChatLink(ref);
    })
    .catch(() => undefined);
}
