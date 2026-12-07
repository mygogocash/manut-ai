import { useEffect, useRef, useState } from "react";
import { useApiSetup } from "../api";
import { ActionLink, LinkActions, LinkCard, LinkPage } from "../ui/link";
import { linkLocale } from "../ui/locale";
import { appPath, desktopLink, type ChatRef } from "./chatLink";
import { DEMO_OPEN_TOKENS } from "./demo";
import { openStrings } from "./strings";

/// The page a link to a chat opens before anything else (items 331 and 331b, docs/design/redesign/flows/weblinks.md, "Open in
/// the web app"; docs/decisions/331b-chat-link.md): "Opening Manut AI…", with the browser to use instead if the app does not
/// answer. A chat that does not exist and one the visitor may not see are one card with one message, so nothing leaks, and a
/// terminal or a local file, which only the Mac has, says "Open on your Mac".
///
/// `OpenChatPage` is the live page a copied chat link opens (`/open/chat/<workspace>/<chat>`). It tries the desktop app's
/// link (`manut://chat/<workspace>/<chat>`, which apps/desktop/src-tauri/src/chat_link.rs takes) once, and after two seconds
/// offers the chat in the browser (`/app/chat/<workspace>/<chat>`), where the API checks that the visitor may see it. The page
/// itself reads nothing and knows nothing of the chat, so it is the same for a chat that is there and one that is not, and
/// its title says a chat is opening, never which. There is no download page to offer yet, so none is drawn. In practice mode
/// it tries nothing, as every practice page opens nothing.
///
/// `OpenPage` is the practice preview of the drawn states, for the sample links on Home (`/open/demo-open` and the others);
/// a live environment answers those paths as any other that does not exist. The offline state of the flow is the browser's
/// own page, so it is not drawn.

/// How long the page waits for the app before it offers the browser (the flow: "If the app doesn't answer in 2s").
export const BROWSER_AFTER_MS = 2000;

/// The owner's web app, where a visitor's chats are.
const APP_PATH = "/app/";

export function OpenPage({ token }: { token: string }) {
  const { mode } = useApiSetup();
  const locale = linkLocale();
  const s = openStrings(locale);
  const practice = mode === "fake" ? s.practiceMode : null;

  if (token === DEMO_OPEN_TOKENS.chat) {
    return (
      <LinkPage title={s.tabOpeningChat} locale={locale} practice={practice}>
        <LinkCard title={s.openingTitle} ring>
          <p className="hint">{s.ifNothing}</p>
          <LinkActions>
            <ActionLink href={APP_PATH}>{s.useBrowser}</ActionLink>
          </LinkActions>
        </LinkCard>
      </LinkPage>
    );
  }
  if (token === DEMO_OPEN_TOKENS.mac) {
    return (
      <LinkPage title={s.tabMac} locale={locale} practice={practice}>
        <LinkCard title={s.macTitle}>
          <p>{s.macBody}</p>
          <LinkActions>
            <ActionLink href={APP_PATH}>{s.goToChats}</ActionLink>
          </LinkActions>
        </LinkCard>
      </LinkPage>
    );
  }
  return (
    <LinkPage title={s.tabMissing} locale={locale} practice={practice}>
      <LinkCard title={s.missingTitle}>
        <p>{s.missingBody}</p>
        <LinkActions>
          <ActionLink kind="primary" href={APP_PATH}>
            {s.goToChats}
          </ActionLink>
        </LinkActions>
      </LinkCard>
    </LinkPage>
  );
}

/// Opens an address in this tab: what trying the desktop app's link does. Tests pass their own.
function assign(url: string): void {
  window.location.assign(url);
}

export function OpenChatPage({ chat, tryApp = assign }: { chat: ChatRef | null; tryApp?: (url: string) => void }) {
  const { mode } = useApiSetup();
  const locale = linkLocale();
  const s = openStrings(locale);
  const practice = mode === "fake" ? s.practiceMode : null;
  const [late, setLate] = useState(false);
  // The app's link is tried once per page, even where React runs an effect twice.
  const tried = useRef(false);
  const workspace = chat?.workspace ?? null;
  const id = chat?.chat ?? null;
  useEffect(() => {
    if (workspace === null || id === null) return;
    if (!tried.current && mode !== "fake") {
      tried.current = true;
      tryApp(desktopLink({ workspace, chat: id }));
    }
    const timer = setTimeout(() => setLate(true), BROWSER_AFTER_MS);
    return () => clearTimeout(timer);
  }, [workspace, id, mode, tryApp]);

  if (!chat) {
    return (
      <LinkPage title={s.tabMissing} locale={locale} practice={practice}>
        <LinkCard title={s.missingTitle}>
          <p>{s.missingBody}</p>
          <LinkActions>
            <ActionLink kind="primary" href={APP_PATH}>
              {s.goToChats}
            </ActionLink>
          </LinkActions>
        </LinkCard>
      </LinkPage>
    );
  }
  return (
    <LinkPage title={s.tabOpeningChat} locale={locale} practice={practice}>
      <LinkCard title={s.openingTitle} ring>
        {late && (
          <>
            <p className="hint">{s.ifNothing}</p>
            <LinkActions>
              <ActionLink kind="primary" href={appPath(chat)}>
                {s.useBrowser}
              </ActionLink>
            </LinkActions>
          </>
        )}
      </LinkCard>
    </LinkPage>
  );
}
