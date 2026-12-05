import { useApiSetup } from "../api";
import { ActionLink, LinkActions, LinkCard, LinkPage } from "../ui/link";
import { linkLocale } from "../ui/locale";
import { DEMO_CHAT, DEMO_OPEN_TOKENS } from "./demo";
import { openStrings } from "./strings";

/// The page a link to a chat opens before anything else (item 331, docs/design/redesign/flows/weblinks.md, "Open in the web
/// app"): "Opening Manut AI…", with the browser to use instead if the app does not answer. A chat that does not exist and one
/// the visitor may not see are one card with one message, so nothing leaks, and a terminal or a local file, which only the
/// Mac has, says "Open on your Mac".
///
/// This is a practice page. The desktop app takes only `manut://terminal/<id>` links (apps/desktop/src-tauri/src/term_link.rs),
/// so there is no link scheme for a chat to try, and the web app has no page for one chat. App.tsx draws it for the sample data
/// only, a live environment answers its path as any other that does not exist, and nothing here opens anything. The offline
/// state of the flow is the browser's own page, and there is no download page to link yet, so neither is drawn.

/// The owner's web app, where a visitor's chats are.
const APP_PATH = "/app/";

export function OpenPage({ token }: { token: string }) {
  const { mode } = useApiSetup();
  const locale = linkLocale();
  const s = openStrings(locale);
  const practice = mode === "fake" ? s.practiceMode : null;

  if (token === DEMO_OPEN_TOKENS.chat) {
    return (
      <LinkPage title={s.tabOpening(DEMO_CHAT)} locale={locale} practice={practice}>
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
