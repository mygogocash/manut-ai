// The Code room's Developer view as one workspace (item 351, docs/design/351-dev-workspace.md): what was stacked down a 736px page
// (the lanes, the coding sessions, the phone simulators, the coding plans) is one tab at a time, the full height of the window below
// the top bar, each tab's body scrolling on its own. The tab is kept per workspace (workspaceSizes.ts). The Tasks row
// and New session's + stand at the strip's end: the one only opens the Tasks page, and the other is on every tab. The lanes' own list is the side menu's; the Lanes
// tab is their overview, with what waits on the person.
import { useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { t } from "../i18n";
import "./devtabs.css";
import "./codeU8.css";
import { codeTabIn, setCodeTabIn, useWorkspaceSizes, type CodeTab } from "./workspaceSizes";

export interface DevTab {
  readonly id: CodeTab;
  readonly label: string;
  readonly body: ReactNode;
  /** The body stays mounted, hidden, while another tab is shown. For a tab whose body holds work that must go on, or must not be lost,
   *  whichever tab is in front: the Lanes tab owns the project's automatic jobs (Pull when the window is focused, the clean-up of
   *  merged folders) and the review drafts opened under its rows (CodeRabbit on #830). Every other tab is drawn only while shown. */
  readonly keep?: boolean;
}

/** The tab shown of `tabs`: the kept one while it is offered, else the first (a tab whose tools left this Mac falls back). */
const shownTab = (tabs: readonly { id: CodeTab }[], kept: CodeTab): CodeTab => (tabs.some((x) => x.id === kept) ? kept : (tabs[0]?.id ?? kept));

/** `top` is drawn above every tab's body (the offline line, the terminal helper's card, New project's panel), in the room's column,
 *  which keeps its `data-view` for what reads the view from the page. */
export function DevTabs({ workspace, tabs, end, top, col }: { workspace: string; tabs: readonly DevTab[]; end?: ReactNode; top?: ReactNode; col?: RefObject<HTMLDivElement | null> }) {
  useWorkspaceSizes();
  // The tab is the workspace's, not the project's: adding a folder or picking another project from the Terminals tab changes the
  // project shown, and a tab kept per project would turn the page to Lanes under the person's hand.
  const where = { workspace, project: "" };
  const on = shownTab(tabs, codeTabIn(where));
  const strip = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const pick = (id: CodeTab) => {
    if (id === on) return;
    setCodeTabIn(where, id);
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
          {tabs.map((x) =>
            x.id === on ? (
              <div key={x.id} className="dev-ws-tabbody" data-tab-body={x.id}>
                {x.body}
              </div>
            ) : x.keep ? (
              // kept, out of sight and out of the tab order and the reader's tree: `hidden` is display none
              <div key={x.id} className="dev-ws-tabbody" data-tab-body={x.id} hidden>
                {x.body}
              </div>
            ) : null,
          )}
        </div>
      </div>
    </div>
  );
}
