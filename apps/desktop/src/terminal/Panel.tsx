// The bottom terminal panel (VSCode-style): spans the main column under the open view, toggled by Ctrl+` from
// anywhere (src/app/shortcuts.ts). Tabs (+ adds one in the open thread's folder, x stops it), each split into up to
// four panes, one login shell each: ⌘D splits the focused pane right, ⌘⇧D down, ⌘W closes it, ⌘⌥arrows move between
// panes, ⌘] / ⌘[ step through them, ⌘⇧⌥arrows move the pane, ⌘⇧↩ zooms it, ⌘⌃= evens them out (layout.ts paneKey
// has the keys off macOS). Panes without the keyboard are dimmed (Settings › Terminal). Dividers drag, a double click
// evens them out. A tab whose shell rang while it was not in front carries a dot. The top edge drags to
// resize, the height is saved on this computer. Hiding it stops nothing: shells keep running and keep their
// scrollback. Esc stays the shell's.
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import "./panel.css";
import "../code/codeU8.css";
import { ScriptBar } from "./ScriptBar";
import { useStore } from "../state/store";
import { useResolvedTheme } from "../app/theme";
import { CloseIcon, PlusIcon, ChevronDown } from "../ui";
import { t } from "../i18n";
import { FindBar } from "../sessions/term/find-bar";
import { FIND_EVENT, type FindRequest } from "../sessions/term/engine-find";
import { addTerminalTab, closePane, closeTerminalTab, equalizePanes, focusBeforePanel, focusPane, getTermPanel, leafName, movePane, movePaneFocus, pickTerminalTab, returnPane, seenTerminalTab, setPaneRatio, splitPane, stepPaneFocus, toggleTerminal, useTermPanel, zoomPane, type TermPane, type TermTab } from "./state";
import { attachTerm, disposeTerm, dropOnPane, focusTerm, relookTerms, showTerm, wireFileDrop } from "./terms";
import { clampRatio, isPane, MAX_PANES, panesOf, PANE_MIN_ROWS, PANE_MIN_W, type Layout } from "./layout";
import { readTermSettings } from "../sessions/term/settings";
import { useDimStyle } from "../sessions/splitActions";
import { isMac } from "../app/shortcuts";
import { keyedProps, useKeyShown } from "../app/keyHints";
import { composing } from "../lib/ime";
import { markPaneClosed } from "../app/paneClosed";
import { fgName, TermRowMark } from "../sessions/TermRowMark";
import { Icon } from "../ui/icons";
import { panelPaneKey } from "./panelKeys";
import { keysRecording } from "../app/keys";

/** The thread view's hook (re-exported from ./state, which loads no terminal code): the open thread's folder. */
import "./state";

// The height is kept per workspace and project since item 351 (code/workspaceSizes.ts), which also keeps the Mac-wide value under
// the old key for a project never sized.
import { PANEL_H_DEFAULT, PANEL_H_MAX, PANEL_H_MIN, panelHeightIn, setPanelHeightIn, useWorkspaceSizes, type SizeScope } from "../code/workspaceSizes";
import { useWorkspaceScopeRead } from "../code/workspaceScope";
export { PANEL_H_DEFAULT, PANEL_H_MIN } from "../code/workspaceSizes";
/** what the view above keeps at the least */
const ABOVE_MIN = 160;
const STEP = 16;

/** The tallest the panel may be in a window `winH` high: what the view above keeps is left to it, and never past the store's fixed ceiling. */
const panelMaxH = (winH: number): number => Math.min(PANEL_H_MAX, Math.max(PANEL_H_MIN, winH - ABOVE_MIN));

/** A saved height within [min, panelMaxH]. */
export function clampPanelH(h: number, winH: number): number {
  const max = panelMaxH(winH);
  return Math.round(Math.min(max, Math.max(PANEL_H_MIN, Number.isFinite(h) ? h : PANEL_H_DEFAULT)));
}

/** The least height a pane keeps under a divider: four rows of the terminal's font and its padding. */
const paneMinH = () => {
  const t = readTermSettings();
  return Math.ceil(t.fontSize * t.lineHeight) * PANE_MIN_ROWS + 12;
};

type NodeProps = { tab: TermTab; front: boolean; shown: boolean; split: boolean; mode: "dark" | "light"; focus: number };

/** The slot of a pane that is open in the second window (item 163k): its terminal and shell are untouched and drawn there, so this only says
 *  so and offers to bring it back. The slot is the pane's own place in its tab's layout, which is where the terminal returns to. */
function PanePlaceholder() {
  return (
    <div className="termpanel-away" role="status" data-testid="termpanel-away">
      <div className="termpanel-away-inner">
        <p className="termpanel-away-title">{t("second.termAwayTitle")}</p>
        <p className="termpanel-away-note">{t("second.termAwayNote")}</p>
        <button type="button" className="termpanel-away-return" onClick={() => returnPane()} data-testid="termpanel-away-return">
          {t("second.termReturnHere")}
        </button>
      </div>
    </div>
  );
}

/** One pane: `front`, its tab is the one in front; `shown`, and the panel shows. */
function PaneBody({ pane, tab, front, shown, split, mode, focus }: NodeProps & { pane: TermPane }) {
  const box = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [find, setFind] = useState<FindRequest | null>(null);
  // in the second window the pane has no box: its terminal is kept for the page's life, and is put into the box again when it comes
  // back, which starts no shell (attachTerm starts one only the first time a pane is made)
  const away = !!pane.away;
  useEffect(() => {
    if (away || !box.current) return;
    return attachTerm(pane.id, pane.want, box.current, mode, !!pane.restored, pane.gh, pane.script);
    // made once per pane (and again when it comes back); theme changes go through relookTerms
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.id, away]);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const on = (e: Event) => setFind((e as CustomEvent<FindRequest>).detail);
    el.addEventListener(FIND_EVENT, on);
    // a file dropped on the pane, or a picture pasted there: saved, its path typed at the prompt (as TERMINALS does)
    const undo = wireFileDrop(el, (files) => void dropOnPane(pane.id, files));
    return () => {
      el.removeEventListener(FIND_EVENT, on);
      undo();
    };
  }, [pane.id]);
  const focused = tab.focus === pane.id;
  // a terminal that is in the second window is not on this page: it is neither shown nor given the keyboard here
  useEffect(() => showTerm(pane.id, shown && !away), [shown, away, pane.id]);
  useEffect(() => {
    if (!shown || !focused || away) return;
    // after the panel is laid out: the terminal is measured, then takes the keyboard
    const r = requestAnimationFrame(() => focusTerm(pane.id));
    return () => cancelAnimationFrame(r);
    // `away` is read but is not a trigger (item 163p): a pane that comes back by itself must not take the keyboard from the chat box just
    // because its terminal is on the page again. A return the person asked for, or one that finds the keyboard free, moves `focus`
    // (state.ts `setPaneAway`), and that is what runs this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, focus, focused, pane.id]);
  return (
    <div
      className={`term-wrap termpanel-body${split && focused ? " focused" : ""}${split && !focused ? " dim" : ""}`}
      ref={wrap}
      hidden={!front}
      data-testid="termpanel-terminal"
      data-tab={tab.key}
      data-pane={pane.id}
      data-focused={focused ? "true" : "false"}
      data-away={away ? "true" : undefined}
      onFocusCapture={() => focusPane(pane.id)}
      onPointerDownCapture={() => focusPane(pane.id)}
    >
      {away ? <PanePlaceholder /> : <div className="term-box" ref={box} />}
      {find && shown && !away && <FindBar req={find} onClose={() => setFind(null)} />}
    </div>
  );
}

function Divider({ tab, path, dir, ratio }: { tab: TermTab; path: string; dir: "row" | "col"; ratio: number }) {
  const drag = useRef(false);
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.parentElement?.getBoundingClientRect();
    if (!drag.current || !box) return;
    const total = dir === "row" ? box.width : box.height;
    const at = dir === "row" ? e.clientX - box.left : e.clientY - box.top;
    setPaneRatio(tab.key, path, clampRatio(at / total, total, dir === "row" ? PANE_MIN_W : paneMinH()));
  };
  const end = () => {
    drag.current = false;
  };
  return (
    <div
      className={`termpanel-divider ${dir}`}
      role="separator"
      aria-orientation={dir === "row" ? "vertical" : "horizontal"}
      aria-label={t("termpanel.divider")}
      aria-valuenow={Math.round(ratio * 100)}
      tabIndex={0}
      data-testid="termpanel-divider"
      data-path={path}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        drag.current = true;
      }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => equalizePanes(tab.key)}
      onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
        const back = dir === "row" ? "ArrowLeft" : "ArrowUp";
        const fwd = dir === "row" ? "ArrowRight" : "ArrowDown";
        if (e.key !== back && e.key !== fwd) return;
        e.preventDefault();
        const box = e.currentTarget.parentElement?.getBoundingClientRect();
        const total = box ? (dir === "row" ? box.width : box.height) : 0;
        const step = e.key === fwd ? 0.05 : -0.05;
        setPaneRatio(tab.key, path, clampRatio(ratio + step, total, dir === "row" ? PANE_MIN_W : paneMinH()));
      }}
    />
  );
}

function LayoutNode({ l, path, ...props }: NodeProps & { l: Layout; path: string }): ReactNode {
  if (isPane(l)) {
    const pane = props.tab.panes.find((p) => p.id === l.pane);
    return pane ? <PaneBody key={pane.id} pane={pane} {...props} /> : null;
  }
  // zoomed: the part holding the focused pane fills the tab (the others keep running behind it)
  if (props.tab.zoom) {
    const inA = panesOf(l.a).includes(props.tab.focus);
    return <LayoutNode l={inA ? l.a : l.b} path={`${path}${inA ? "a" : "b"}`} {...props} />;
  }
  const part = (share: number, child: Layout, p: string) => (
    <div className="termpanel-part" style={{ flex: `${share} 1 0px` }}>
      <LayoutNode l={child} path={p} {...props} />
    </div>
  );
  return (
    <div className={`termpanel-split ${l.dir}`} data-testid="termpanel-split" data-dir={l.dir}>
      {part(l.ratio, l.a, `${path}a`)}
      <Divider tab={props.tab} path={path} dir={l.dir} ratio={l.ratio} />
      {part(1 - l.ratio, l.b, `${path}b`)}
    </div>
  );
}

function TabBody({ tab, active, open, mode, focus }: { tab: TermTab; active: boolean; open: boolean; mode: "dark" | "light"; focus: number }) {
  const dim = useDimStyle();
  return (
    <div className="termpanel-layout" hidden={!active} style={dim} data-testid="termpanel-layout" data-tab={tab.key} data-panes={tab.panes.length} data-zoom={tab.zoom ? "true" : "false"}>
      <LayoutNode l={tab.layout} path="" tab={tab} front={active} shown={open && active} split={tab.panes.length > 1} mode={mode} focus={focus} />
    </div>
  );
}

const shown = (el: HTMLElement) => el.isConnected && el.getClientRects().length > 0;

/** Focus `last` if it is still on screen, else the terminal in view, else the chat composer. */
function giveBackFocus(last: HTMLElement | null): void {
  const to =
    (last && shown(last) ? last : null) ??
    [...document.querySelectorAll<HTMLElement>('[data-testid="terminal"] .xterm-helper-textarea, [data-testid="composer"]')].find((el) => !el.closest('[data-testid="termpanel"]') && shown(el.closest(".xterm") ?? el));
  to?.focus({ preventScroll: true });
}

/** The pane keys, taken on the way down inside the panel (before xterm, which would send ⌘D/Ctrl+Shift+D on). */
export function onPaneKey(e: globalThis.KeyboardEvent): void {
  if (composing(e) || keysRecording() || e.defaultPrevented) return;
  // A find field in the panel is text editing, even though its shell takes the pane's layout keys.
  const target = e.target as Element | null;
  if (target?.closest?.('input, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"]') || (target?.closest?.("textarea") && !target.closest(".xterm"))) return;
  const k = panelPaneKey(e, isMac());
  if (!k) return;
  const s = getTermPanel();
  const tab = s.tabs.find((x) => x.key === s.active);
  // one pane: only splitting and closing mean anything; the other keys stay the program's
  if (!tab || (tab.panes.length < 2 && k.kind !== "split" && k.kind !== "close")) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.repeat) return;
  if (k.kind === "split") splitPane(k.dir);
  else if (k.kind === "close") {
    markPaneClosed();
    closePane(tab.focus);
  }
  else if (k.kind === "focus") movePaneFocus(k.dir);
  else if (k.kind === "step") stepPaneFocus(k.step);
  else if (k.kind === "move") movePane(k.dir);
  else if (k.kind === "zoom") zoomPane();
  else equalizePanes(tab.key);
}

const SplitIcon = () => <Icon name="columns-2" />;

export function TerminalPanel() {
  const s = useStore();
  const mode = useResolvedTheme(s.ui.theme);
  const p = useTermPanel();
  // the height of the project in view: a lane's, the Code page's, or the workspace's own elsewhere
  // A size is written only under a settled scope: on the Code page the project shown can change once the lanes' projects are read,
  // so until then the separator takes no drag or key (CodeRabbit on #830), and is drawn as it is.
  const { scope, settled } = useWorkspaceScopeRead();
  useWorkspaceSizes();
  const h = panelHeightIn(scope);
  const [winH, setWinH] = useState(() => window.innerHeight);
  const [drag, setDrag] = useState<number | null>(null);
  // the tab row's place for Scripts… while no script is saved (item 358), handed to ScriptBar, which draws the button there
  const [scriptSlot, setScriptSlot] = useState<HTMLElement | null>(null);
  // a drag writes to the project it began in, even if the view changed under it before it ended (rule 4)
  const start = useRef<{ y: number; h: number; scope: SizeScope } | null>(null);
  const height = clampPanelH(drag ?? h, winH);

  useEffect(() => {
    const on = () => setWinH(window.innerHeight);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  useEffect(() => relookTerms(mode), [mode]);

  // a closed pane's shell is stopped (the tab list is the truth; the terminal goes with its pane or its tab)
  const known = useRef(new Set<number>());
  useEffect(() => {
    const now = new Set(p.tabs.flatMap((x) => x.panes.map((y) => y.id)));
    for (const k of known.current) if (!now.has(k)) disposeTerm(k);
    known.current = now;
  }, [p.tabs]);

  // the pane keys work while the keyboard is in the panel
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = section.current;
    if (!el) return;
    el.addEventListener("keydown", onPaneKey, true);
    return () => el.removeEventListener("keydown", onPaneKey, true);
  }, []);
  // the keyboard goes back where it was when the panel hides (Ctrl+`, or its last tab closing): where it was when the
  // panel opened, else the terminal or chat composer in view. Never taken from a place clicked meanwhile.
  const wasOpen = useRef(p.open);
  useEffect(() => {
    const closed = wasOpen.current && !p.open;
    wasOpen.current = p.open;
    if (!closed) return;
    const lost = () => {
      const a = document.activeElement;
      return !a || a === document.body || !!section.current?.contains(a);
    };
    if (lost()) giveBackFocus(focusBeforePanel());
    // a hidden panel drops the focus it held only at the next layout
    const r = requestAnimationFrame(() => {
      if (lost()) giveBackFocus(focusBeforePanel());
    });
    return () => cancelAnimationFrame(r);
  }, [p.open]);
  // the tab in front is seen when the window comes back to it
  useEffect(() => {
    const see = () => {
      if (getTermPanel().open && document.hasFocus()) seenTerminalTab();
    };
    window.addEventListener("focus", see);
    document.addEventListener("visibilitychange", see);
    return () => {
      window.removeEventListener("focus", see);
      document.removeEventListener("visibilitychange", see);
    };
  }, []);
  const front = p.tabs.find((x) => x.key === p.active);
  // Hide's key is the panel's own key as the person set it (item 167d), not a Ctrl+` written into the words
  const hideKey = useKeyShown("terminal");
  const splitRightKey = useKeyShown("terminal-split-right");
  const splitDownKey = useKeyShown("terminal-split-down");

  const set = (v: number, at: SizeScope = scope) => setPanelHeightIn(at, clampPanelH(v, window.innerHeight));
  const end = () => {
    if (start.current && drag !== null) set(drag, start.current.scope);
    start.current = null;
    setDrag(null);
  };

  return (
    <section
      ref={section}
      className={`termpanel${drag !== null ? " dragging" : ""}`}
      hidden={!p.open}
      style={{ height, "--script-space": `${Math.max(120, winH - height - 24)}px` } as CSSProperties}
      aria-label={t("termpanel.label")}
      data-testid="termpanel"
      data-open={p.open ? "true" : "false"}
    >
      <div
        className="termpanel-resizer"
        role="separator"
        aria-orientation="horizontal"
        aria-label={t("termpanel.resize")}
        aria-valuenow={height}
        aria-valuemin={PANEL_H_MIN}
        aria-valuemax={panelMaxH(winH)}
        tabIndex={0}
        data-testid="termpanel-resizer"
        aria-disabled={settled ? undefined : true}
        onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
          if (e.button !== 0 || !settled) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture?.(e.pointerId);
          start.current = { y: e.clientY, h: height, scope };
          setDrag(height);
        }}
        onPointerMove={(e: PointerEvent<HTMLDivElement>) => {
          const st = start.current;
          // the handle is the panel's top edge: moving up makes it taller
          if (st) setDrag(clampPanelH(st.h + (st.y - e.clientY), window.innerHeight));
        }}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onDoubleClick={() => settled && set(PANEL_H_DEFAULT)}
        onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
          // Enter gives the default height back, as a double click does and as the lane pane's edge does (docs/design/351-dev-workspace.md)
          if (e.key === "Enter") {
            e.preventDefault();
            if (settled) set(PANEL_H_DEFAULT);
            return;
          }
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault();
          if (!settled) return;
          const step = e.shiftKey ? STEP * 4 : STEP;
          // Start from what is stored now, not from this render's `height`: presses that land before React draws again
          // (a held key, or a loaded machine) would all add to the same old height and only the last would count.
          set(clampPanelH(panelHeightIn(scope), window.innerHeight) + (e.key === "ArrowUp" ? step : -step));
        }}
      />
      <ScriptBar slot={scriptSlot} />
      <div className="termpanel-bar">
        <div className="termpanel-tabs" role="tablist" aria-label={t("termpanel.tabs")}>
          {p.tabs.map((tab) => {
            const where = tab.said ?? tab.cwd ?? tab.want;
            const name = leafName(where);
            return (
              <div key={tab.key} className={`termpanel-tab${tab.key === p.active ? " on" : ""}`} data-testid="termpanel-tab" data-tab={tab.key}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab.key === p.active}
                  className="termpanel-tab-name"
                  title={tab.fg ? `${t("term.fgRunning", { name: fgName(tab.fg) })}\n${where ?? t("termpanel.home")}` : (where ?? t("termpanel.home"))}
                  onClick={() => pickTerminalTab(tab.key)}
                  data-fg={tab.fg ?? undefined}
                >
                  {tab.fg && <TermRowMark agent={tab.fg} live size={12} />}
                  {name}
                  {tab.panes.length > 1 && <span className="termpanel-tab-n">{tab.panes.length}</span>}
                  {tab.rang && <span className="termpanel-ring" data-testid="termpanel-ring" role="img" aria-label={t("termpanel.rang")} title={t("termpanel.rang")} />}
                </button>
                <button
                  type="button"
                  className="termpanel-tab-x"
                  aria-label={t("termpanel.closeTab", { name })}
                  title={t("termpanel.closeTab", { name })}
                  data-testid="termpanel-tab-close"
                  onClick={() => closeTerminalTab(tab.key)}
                >
                  <CloseIcon />
                </button>
              </div>
            );
          })}
          <button type="button" className="termpanel-ib" aria-label={t("termpanel.newTab")} title={t("termpanel.newTab")} data-testid="termpanel-new" onClick={addTerminalTab}>
            <PlusIcon />
          </button>
        </div>
        {/* Where Scripts… stands, right after the new-terminal button, while no script is saved (ScriptBar.tsx); outside the tab strip,
            which scrolls and would clip the sheet that opens from it */}
        <span className="termpanel-script-slot" ref={setScriptSlot} />
        <span className="termpanel-fill" aria-hidden="true" />
        <button
          type="button"
          className="termpanel-ib"
          aria-label={t("termpanel.splitRightAction")}
          {...keyedProps(t("termpanel.splitRightAction"), splitRightKey)}
          data-testid="termpanel-split-right"
          disabled={!front || front.panes.length >= MAX_PANES}
          onClick={() => splitPane("right")}
        >
          <SplitIcon />
        </button>
        <button type="button" className="termpanel-ib" aria-label={t("termpanel.splitDownAction")} {...keyedProps(t("termpanel.splitDownAction"), splitDownKey)} data-testid="termpanel-split-down" disabled={!front || front.panes.length >= MAX_PANES} onClick={() => splitPane("down")}>
          <Icon name="rows-2" />
        </button>
        <button type="button" className="termpanel-ib" aria-label={t("termpanel.hide")} {...keyedProps(t("termpanel.hide"), hideKey)} data-testid="termpanel-hide" onClick={toggleTerminal}>
          <ChevronDown />
        </button>
      </div>
      <div className="termpanel-bodies">
        {p.tabs.map((tab) => (
          <TabBody key={tab.key} tab={tab} active={tab.key === p.active} open={p.open} mode={mode} focus={p.focus} />
        ))}
      </div>
    </section>
  );
}
