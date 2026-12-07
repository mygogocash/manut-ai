// The Preview pane beside a lane running in its own terminal (item 269b, docs/code-editor.md "The preview of a lane").
// Reuses the exact chat-lane preview view, localhost-only sandboxed frame, sample-env/keychain vault wiring, and store
// (`LanePreviewView`, `PreviewSampleFor`, `previewStore.ts`, `previewFrame.ts`) without a chat composer (so Design notes
// are omitted here). `TerminalPreviewPaneView` takes everything as props so unit tests can draw every state without hooks.
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { t } from "../i18n";
import { Icon } from "../ui/icons";
import { useLanePorts } from "../running/ports";
import type { SessionRec } from "../sessions/agents";
import { isLaneChat } from "./laneStore";
import { LanePreviewView, type LanePreviewProps } from "./LanePreview";
import { PreviewSampleFor, PreviewSampleView } from "./PreviewSample";
import { usePreviewVault } from "./previewVault";
import { needsOfChat, onSample, usePreviewVersion, type Need } from "./preview";
import { frameHere } from "./previewFrame";
import { isLive, previewSecrets } from "./previewRun";
import { cancelPreviewRead, openPreview, previewDisplayRun, previewKeyFor, readPreview, startPreview, stopPreview, usePreviewRecord } from "./previewStore";
import { isTermPreviewOpen, setTermPreviewOpen, toggleTermPreview, useTermPreviewState } from "./termPreviewPane";
import { showsCode, type CodeView } from "./viewChoice";
import { PaneEdge } from "./PaneEdge";
import { usePane } from "./paneState";

/** Identifies a lane running in its own terminal that may open the terminal preview pane in the developer's view. */
export interface TerminalLanePreview {
  key: string;
  dir: string | null;
}

/** Pure selector: a lane showing its terminal in the developer's view gets the Preview toggle and pane. Plain non-lane
 *  terminals (Shell, or a terminal session with no lane worktree) get none, and the owner's view hides the pane. */
export function terminalLanePreview(
  rec: Pick<SessionRec, "id" | "lane">,
  chatKey: string | null,
  showChat: boolean,
  codeView: CodeView,
): TerminalLanePreview | null {
  if (showChat || !showsCode(codeView)) return null;
  if (!isLaneChat(chatKey) && !rec.lane?.dir) return null;
  return { key: previewKeyFor(rec.id, chatKey), dir: rec.lane?.dir || null };
}

/** Pure selector for a lane running in its own terminal while the owner's view is active: its header still surfaces a
 *  running preview's state and Stop button so nothing runs unseen. */
export function terminalOwnerPreviewKey(
  rec: Pick<SessionRec, "id" | "lane">,
  chatKey: string | null,
  showChat: boolean,
  codeView: CodeView,
): string | null {
  if (showChat || showsCode(codeView)) return null;
  if (!isLaneChat(chatKey) && !rec.lane?.dir) return null;
  return previewKeyFor(rec.id, chatKey);
}

export interface TerminalPreviewPaneViewProps {
  width?: number | null;
  preview: LanePreviewProps;
  needs: Need[];
  asked: string | null;
  onAdd: (name: string) => void;
  samples?: ReactNode;
  onClose: () => void;
}

/** Presentational preview pane rendered beside a lane's terminal: same `.lpane` styling, sandboxed preview frame, and
 *  sample-env rows as the chat lane's Preview tab, with a header close control that restores focus to the toggle button. */
export function TerminalPreviewPaneView({ width = null, preview, needs, asked, onAdd, samples, onClose }: TerminalPreviewPaneViewProps) {
  return (
    <aside
      className="lpane lp-term-pane"
      aria-label={t("lane.pane.preview")}
      data-testid="terminal-preview-pane"
      data-own-find
      data-sized={width !== null ? "" : undefined}
      style={width === null ? undefined : ({ "--lane-pane-w": `${width}px` } as CSSProperties)}
    >
      <div className="lp-term-head">
        <span className="lp-term-title">{t("lane.pane.preview")}</span>
        <button
          type="button"
          className="ss-toggle lp-term-close"
          aria-label={t("lane.preview.hidePane")}
          title={t("lane.preview.hidePane")}
          onClick={onClose}
          data-testid="terminal-preview-close"
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="lp-view" data-testid="lane-view-preview">
        <LanePreviewView {...preview} />
        {samples ?? <PreviewSampleView needs={needs} asked={asked} onAdd={onAdd} bare />}
      </div>
    </aside>
  );
}

/** Header button toggling the preview pane beside a lane running in its own terminal, showing a live dot while running. */
export function TerminalPreviewToggle({
  previewKey,
  away = false,
  buttonRef,
}: {
  previewKey: string;
  away?: boolean;
  buttonRef?: (el: HTMLButtonElement | null) => void;
}) {
  useTermPreviewState();
  const record = usePreviewRecord(previewKey);
  const display = previewDisplayRun(record);
  const live = isLive(display);
  // Keep the pane auto-opened for any non-idle run (live, adopted-exited, or just stopped) until explicitly hidden,
  // while keeping aria-expanded false and the button disabled when the terminal is shown in another window (`away`).
  const hasRun = display.phase !== "idle";
  const open = !away && isTermPreviewOpen(previewKey, hasRun);
  const label = t(open ? "lane.preview.hidePane" : "lane.preview.showPane");
  return (
    <button
      ref={buttonRef}
      type="button"
      className={`ss-toggle lp-term-toggle${open ? " on" : ""}`}
      aria-label={label}
      title={label}
      aria-expanded={open}
      disabled={away}
      onClick={() => {
        if (!away) toggleTermPreview(previewKey, hasRun);
      }}
      data-testid="terminal-preview-toggle"
    >
      <Icon name="eye" />
      {live && <span className="lp-term-dot" aria-hidden="true" data-testid="terminal-preview-live" />}
    </button>
  );
}

/** Live preview pane wired to `previewStore`, `previewVault`, and `useLanePorts` for a lane running in its own terminal. */
export function TerminalPreviewPane({
  previewKey,
  laneDir,
  width = null,
  onClose,
}: {
  previewKey: string;
  laneDir: string | null;
  width?: number | null;
  onClose: () => void;
}) {
  usePreviewVersion();
  useLanePorts(true);
  const [asked, setAsked] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const here = useMemo(() => frameHere(), []);
  const record = usePreviewRecord(previewKey);
  const live = isLive(record.run);
  // Read the lane's folder when the pane mounts or becomes idle. The cancel is its own effect, so it runs only when the pane
  // closes or switches lanes: a run turning live (an adoption) must keep the refresh read adoption just started.
  useEffect(() => {
    if (!laneDir || live) return;
    void readPreview(previewKey, laneDir);
  }, [laneDir, previewKey, live]);
  useEffect(() => () => cancelPreviewRead(previewKey), [previewKey]);
  const all = needsOfChat(previewKey);
  const secretNames = previewSecrets(all, record.project?.envExample ?? null).map(([name]) => name);
  const vault = usePreviewVault(laneDir, secretNames);
  const preview: LanePreviewProps = {
    dir: laneDir,
    record,
    samples: secretNames.filter((name) => !vault.kept.includes(name)),
    onStart: () => {
      if (laneDir) void startPreview(previewKey, laneDir, all);
    },
    onStop: () => void stopPreview(previewKey),
    onOpen: () => void openPreview(previewKey),
    here,
    reloads,
    onReload: () => setReloads((n) => n + 1),
  };
  return (
    <TerminalPreviewPaneView
      width={width}
      preview={preview}
      needs={onSample(all)}
      asked={asked}
      onAdd={setAsked}
      samples={laneDir ? <PreviewSampleFor vault={vault} all={all} bare /> : undefined}
      onClose={onClose}
    />
  );
}

/** Split layout wrapping a lane's terminal beside its toggleable preview pane, reusing `.ss-lane` container queries and
 *  `PaneEdge` drag resizing so narrow layouts stack the preview below the terminal cleanly. */
export function TerminalLaneSplit({
  previewKey,
  laneDir,
  away,
  onRestoreFocus,
  children,
}: {
  previewKey: string;
  laneDir: string | null;
  away: boolean;
  onRestoreFocus: () => void;
  children: ReactNode;
}) {
  useTermPreviewState();
  const pane = usePane();
  const [drag, setDrag] = useState<number | null>(null);
  const record = usePreviewRecord(previewKey);
  const display = previewDisplayRun(record);
  const open = !away && isTermPreviewOpen(previewKey, display.phase !== "idle");
  const close = () => {
    // Move focus back to the header toggle before unmounting the close button so keyboard focus is never lost.
    onRestoreFocus();
    setTermPreviewOpen(previewKey, false);
  };
  return (
    <div className="ss-lane" data-testid="terminal-lane">
      <div className="ss-lane-body">
        <div className="ss-term-main">{children}</div>
        {open && (
          <>
            <PaneEdge width={drag ?? pane.width} onDrag={setDrag} />
            <TerminalPreviewPane key={previewKey} previewKey={previewKey} laneDir={laneDir} width={drag ?? pane.width} onClose={close} />
          </>
        )}
      </div>
    </div>
  );
}
