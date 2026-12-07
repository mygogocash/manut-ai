// "Copy link" in a chat's menu (item 331b): only on a chat the workspace keeps, whose row carries its link (ThreadRow `link`).
// It copies the web app's hand-off page for the chat, which grants nothing; nothing is sent anywhere.
import { t } from "../i18n";
import { MenuIcon } from "../ui/MenuIcon";
import { copyChatLink } from "./chatLinkOpen";

/** The menu line that copies `url`, given the menu's own close. */
export function CopyChatLink({ url, done, copy = copyChatLink }: { url: string; done: () => void; copy?: (url: string) => Promise<boolean> }) {
  return (
    <button
      type="button"
      role="menuitem"
      className="row-mi"
      onClick={() => {
        done();
        void copy(url);
      }}
      data-testid="row-copy-link"
    >
      <MenuIcon name="link" />
      {t("clink.copy")}
    </button>
  );
}
