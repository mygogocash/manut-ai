// The Settings window (item 326, the chat-first redesign): Settings as one centred window over the app, as the design system's
// SettingsWindow draws it, not a page in the main column. It is a dialog: it takes the keyboard, keeps Tab inside, and closes on
// Esc, on its ✕ and on a press outside it. Closing gives the keyboard back to the person's name in the sidebar, where the way in
// was. What it holds (the list of pages and the page) is the `settings` slot's (Settings.slot.tsx); this is only the frame, so a
// test can draw the frame without the pages and a page can be drawn without the frame.
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import "./window.css";
import "../settingsU9.css";
import { t } from "../../i18n";
import { composing } from "../../lib/ime";
import { CloseIcon, IconButton } from "../../ui";
import { settleField } from "./settle";

/** What can take the keyboard inside the window. A tab the list keeps out of the Tab order (`tabindex="-1"`) is not one. */
const FOCUSABLE =
  'button:not([disabled]):not([tabindex="-1"]), [href], input:not([disabled]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])';

/** A popover, menu or list that is open in the window (the kit's Popover, packages/ui-kit/src/Popover.tsx; one that is fading out
 *  carries `data-leaving`). It closes on an Esc it hears at the document, which is after the window has heard it, so the window
 *  has to leave that first Esc to it. */
const OPEN_POPOVER = ".ui-pop:not([data-leaving])";

/** The person's name in the sidebar: the button of the account menu, whose first item opens Settings (item 323), and where the
 *  keyboard goes back to. The sidebar's own tests and the browser specs find it by this id, so it is the one stable hook for it. */
export const NAME_SELECTOR = '[data-testid="nav-settings"]';

/** The elements of `box` the Tab key can reach, in order, leaving out the ones that are not drawn. */
function reachable(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest("[inert], [hidden]") && el.getAttribute("aria-hidden") !== "true");
}

export function SettingsWindow({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const own = box.current;
    // the keyboard starts on the page that is open (the list's one stop), so the arrow keys move the list at once. A page that took it
    // as it opened keeps it: its effects run before this one, so the key sheet's Change, focused in its row, is already there.
    if (own && !own.contains(document.activeElement)) (own.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? own).focus();
    return () => {
      // This runs on every way out: Esc, the ✕, a press outside, ⌘, and a link that opens another page. The window is gone by now,
      // so a keyboard that is nowhere goes back to the person's name; one that something else took already (the page the person
      // went to, with its own place for it) is left where it is.
      const at = document.activeElement;
      if (at && at !== document.body) return;
      const name = document.querySelector<HTMLElement>(NAME_SELECTOR);
      (name?.isConnected ? name : opener?.isConnected ? opener : null)?.focus();
    };
  }, []);

  /** Leaving a text field saves it (Settings' fields save on Enter or when they are left), and closing is leaving it. The keys of the app
   *  that close the window or go elsewhere do the same first (`settleField`, settle.ts), as they are not this window's to handle. */
  const leave = () => {
    settleField(box.current);
    close.current();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      // a menu, a field or a search that is open took Esc first, and said so; and an Esc that only cancels what an input method
      // is composing (Japanese, Korean, Chinese) is that method's, not a way out of the window
      if (e.defaultPrevented || composing(e)) return;
      // and a popover that is open is nearer than the window: its own Esc closes it, and the window stays for the next one
      if (box.current?.querySelector(OPEN_POPOVER)) return;
      e.preventDefault();
      e.stopPropagation();
      leave();
      return;
    }
    if (e.key !== "Tab" || !box.current) return;
    const at = document.activeElement;
    const inside = !!at && box.current.contains(at);
    // a popover that was lifted out of the window (a portal) has its own Tab
    if (!inside && at && at !== document.body) return;
    const els = reachable(box.current);
    const first = els[0];
    const last = els[els.length - 1];
    if (!first || !last) return;
    // The window itself can hold the keyboard: a press on a part of it that takes none gives it here, and so does a page with no tab
    // chosen. It is not a stop (tabindex -1), so the browser's step back from it goes to what is before it, the app behind the dim:
    // it is in front of the first stop, and a step back from in front of the first stop is the last one (CodeRabbit on #478).
    if (e.shiftKey && (at === first || at === box.current || !inside)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (at === last || !inside)) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="sw-scrim" onMouseDown={(e) => e.target === e.currentTarget && leave()} data-testid="settings-scrim">
      <div ref={box} className="sw" role="dialog" aria-modal="true" aria-label={t("set.title")} tabIndex={-1} onKeyDown={onKeyDown} data-testid="settings-window">
        <IconButton label={t("set.close")} className="sw-x" onClick={leave} data-testid="settings-close">
          <CloseIcon />
        </IconButton>
        <div className="sw-body" data-testid="settings">
          {children}
        </div>
      </div>
    </div>
  );
}
