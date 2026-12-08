// The Code room's Developer view as one workspace (item 351, docs/design/351-dev-workspace.md): what was stacked down a 736px page
// (the lanes, the coding sessions, the phone simulators, the coding plans) is one tab at a time, the full height of the window below
// the top bar, each tab's body scrolling on its own. The tab is kept per workspace and project (workspaceSizes.ts). The Tasks row
// stands at the strip's end as a button, since all it does is open the Tasks page. The lanes' own list is the side menu's; the Lanes
// tab is their overview, with what waits on the person.
import { useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { t } from "../i18n";
import "./devtabs.css";
import { codeTabIn, setCodeTabIn, useWorkspaceSizes, type CodeTab, type SizeScope } from "./workspaceSizes";

export interface DevTab {
  readonly id: CodeTab;
  readonly label: string;
  readonly body: ReactNode;
}

/** The tab shown of `tabs`: the kept one while it is offered, else the first (a tab whose tools left this Mac falls back). */
export const shownTab = (tabs: readonly { id: CodeTab }[], kept: CodeTab): CodeTab => (tabs.some((x) => x.id === kept) ? kept : (tabs[0]?.id ?? kept));

/** `top` is drawn above every tab's body (the offline line, the terminal helper's card, New project's panel), in the room's column,
 *  which keeps its `data-view` for what reads the view from the page. */
/** `force` shows a tab for a while without keeping it (the Terminals tab while its + menu is wanted); a press on a tab is the person's
 *  own, kept, and tells `onPick`. */
export function DevTabs({ scope, tabs, end, top, col, force, onPick }: { scope: SizeScope; tabs: readonly DevTab[]; end?: ReactNode; top?: ReactNode; col?: RefObject<HTMLDivElement | null>; force?: CodeTab; onPick?: () => void }) {
  useWorkspaceSizes();
  const on = shownTab(tabs, force ?? codeTabIn(scope));
  const strip = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const pick = (id: CodeTab) => {
    onPick?.();
    setCodeTabIn(scope, id);
    if (id === on) return;
    // each tab starts at its top, as a page does: the place reached down one tab means nothing in another
    body.current?.scrollTo({ top: 0 });
  };
  // the arrow keys move between the tabs and pick the one reached, as a tab list's keys do (rule: roles match behaviour)
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const at = tabs.findIndex((x) => x.id === on);
    const to =
      e.key === "ArrowRight" ? (at + 1) % tabs.length
      : e.key === "ArrowLeft" ? (at - 1 + tabs.length) % tabs.length
      : e.key === "Home" ? 0
      : e.key === "End" ? tabs.length - 1
      : -1;
    if (to < 0 || !tabs[to]) return;
    e.preventDefault();
    pick(tabs[to].id);
    strip.current?.querySelector<HTMLButtonElement>(`[data-tab="${tabs[to].id}"]`)?.focus();
  };
  const shown = tabs.find((x) => x.id === on);
  return (
    <div className="dev-ws" data-testid="dev-workspace">
      <div className="dev-ws-strip">
        <div className="dev-ws-tabs" role="tablist" aria-label={t("room.tabs")} ref={strip}>
          {tabs.map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              id={`dev-tab-${x.id}`}
              aria-selected={x.id === on}
              aria-controls="dev-ws-body"
              tabIndex={x.id === on ? 0 : -1}
              className={`dev-ws-tab${x.id === on ? " on" : ""}`}
              data-tab={x.id}
              data-testid={`dev-tab-${x.id}`}
              onClick={() => pick(x.id)}
              onKeyDown={onKey}
            >
              {x.label}
            </button>
          ))}
        </div>
        {end && <div className="dev-ws-end">{end}</div>}
      </div>
      <div className="dev-ws-body" id="dev-ws-body" role="tabpanel" aria-labelledby={`dev-tab-${on}`} ref={body} data-testid="dev-ws-body" data-tab={on}>
        <div className="col dev-ws-col" ref={col} data-view="developer">
          {top}
          {shown?.body}
        </div>
      </div>
    </div>
  );
}
