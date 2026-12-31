// The Preview pane beside a lane running in its own terminal (item 269b, docs/code-editor.md "The preview of a lane").
// Reuses the exact chat-lane preview view, localhost-only sandboxed frame, sample-env/keychain vault wiring, and store
// (`LanePreviewView`, `PreviewSampleFor`, `previewStore.ts`, `previewFrame.ts`) without a chat composer (so Design notes
// are omitted here). `TerminalPreviewPaneView` takes everything as props so unit tests can draw every state without hooks.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { t } from "../i18n";
import { Icon } from "../ui/icons";
import { useLanePorts } from "../running/ports";
import type { SessionRec } from "../sessions/agents";
import { isLaneChat } from "./laneStore";
import { LanePreviewView, type LanePreviewProps } from "./LanePreview";
import {
  captureAccessibleFormDrafts,
  restoreAccessibleFormDrafts,
  type PreviewCrashReason,
} from "./previewCrash";
import { PreviewSampleFor, PreviewSampleView } from "./PreviewSample";
import { usePreviewVault, vaultCheck } from "./previewVault";
import { runSamples } from "./runSamples";
import { kindOf, needsOfChat, onSample, usePreviewVersion, type Need } from "./preview";
import { useMovedVersion, withMoved } from "./secretMove";
import { frameHere } from "./previewFrame";
import { isLive, previewSecrets } from "./previewRun";
import { openPreview, previewDisplayRun, previewKeyFor, readPreview, startPreview, stopPreview, usePreviewRecord } from "./previewStore";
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
  const [frameCrash, setFrameCrash] = useState<PreviewCrashReason | null>(null);
  const [draftsPreserved, setDraftsPreserved] = useState(false);
  const savedDraftsRef = useRef<Record<string, string> | null>(null);
  const frameElRef = useRef<HTMLIFrameElement | null>(null);
  const here = useMemo(() => frameHere(), []);
  const record = usePreviewRecord(previewKey);
  const displayed = previewDisplayRun(record);
  const live = isLive(record.run);
  useEffect(() => {
    setFrameCrash(null);
    setDraftsPreserved(false);
    savedDraftsRef.current = null;
  }, [previewKey, record.run.since]);
  useEffect(() => {
    if (displayed.phase !== "running") {
      setFrameCrash(null);
      setDraftsPreserved(false);
      savedDraftsRef.current = null;
    }
  }, [displayed.phase]);
  // Read the lane's folder when the pane mounts or becomes idle. The read carries this effect's own abort signal, so closing the
  // pane drops only this display read: a Start's read and the refresh an adoption started are not the pane's to cancel.
  useEffect(() => {
    if (!laneDir || live) return;
    const control = new AbortController();
    void readPreview(previewKey, laneDir, control.signal);
    return () => control.abort();
  }, [laneDir, previewKey, live]);
  // The names moved out to the keychain are needs too (the moved code reads them by name), as in the chat pane, so Start from
  // here runs with the same secrets as Start from Chat view. Names only: no value passes through here.
  useMovedVersion();
  const chatNeeds = laneDir ? withMoved(laneDir, needsOfChat(previewKey)) : needsOfChat(previewKey);
  const secretNames = previewSecrets(chatNeeds, record.project?.envExample ?? null).map(([name]) => name);
  // A name only `.env.example` holds still gets its Add or Remove control: the form lists what it is given.
  const known = new Set(chatNeeds.map((n) => n.name));
  const all: Need[] = [...chatNeeds, ...secretNames.filter((name) => !known.has(name)).map((name): Need => ({ name, kind: kindOf(name) ?? "key" }))];
  const vault = usePreviewVault(laneDir, secretNames);
  const sampleNow = vault.ready && !vault.checked ? [] : secretNames.filter((name) => !vault.kept.includes(name));
  const preview: LanePreviewProps = {
    dir: laneDir,
    record,
    // No claim while the folder's keychain read has not answered: a kept secret would be listed as a sample.
    samples: runSamples(record, sampleNow),
    onStart: () => {
      // Not `all`: it holds names the displayed project's `.env.example` listed, which may have changed since. Start reads the
      // folder again and adds the names its fresh `.env.example` holds, as Start from Chat view does.
      setFrameCrash(null);
      if (laneDir) void startPreview(previewKey, laneDir, chatNeeds, vaultCheck(vault));
    },
    onStop: () => void stopPreview(previewKey),
    onOpen: () => void openPreview(previewKey),
    here,
    reloads,
    onReload: () => {
      const drafts = captureAccessibleFormDrafts(frameElRef.current);
      if (drafts) {
        savedDraftsRef.current = drafts;
        setDraftsPreserved(true);
      }
      setFrameCrash(null);
      setReloads((n) => n + 1);
    },
    frameCrash,
    onFrameCrash: setFrameCrash,
    frameRef: frameElRef,
    onFrameLoad: (iframe) => {
      if (savedDraftsRef.current) {
        restoreAccessibleFormDrafts(iframe, savedDraftsRef.current);
        savedDraftsRef.current = null;
        setDraftsPreserved(false);
      }
    },
    draftsPreserved,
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
  onAwayFocus,
  children,
}: {
  previewKey: string;
  laneDir: string | null;
  away: boolean;
  onRestoreFocus: () => void;
  /** Where focus goes when the terminal moves to another window while a control in the pane has it: an enabled control that stays
   *  (the toggle `onRestoreFocus` names is disabled while away). */
  onAwayFocus?: () => void;
  children: ReactNode;
}) {
  useTermPreviewState();
  const pane = usePane();
  const [drag, setDrag] = useState<number | null>(null);
  const record = usePreviewRecord(previewKey);
  const display = previewDisplayRun(record);
  const open = !away && isTermPreviewOpen(previewKey, display.phase !== "idle");
  // Whether keyboard focus is inside the preview region (the pane and its resize separator). The pane unmounts in the very render where `away` turns true, so what
  // held focus cannot be asked afterwards: it is noted as focus moves (a blur with no new target, as removal gives, keeps it).
  const focusInPane = useRef(false);
  useLayoutEffect(() => {
    if (!away) return;
    const lost = !document.activeElement || document.activeElement === document.body;
    if (focusInPane.current && lost) onAwayFocus?.();
    focusInPane.current = false;
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only the turn to `away` moves focus, not a new callback
  }, [away]);
  const close = () => {
    // Move focus back to the header toggle before unmounting the close button so keyboard focus is never lost.
    onRestoreFocus();
    setTermPreviewOpen(previewKey, false);
  };
  return (
    <div className="ss-lane" data-testid="terminal-lane">
      <div
        className="ss-lane-body"
        onFocus={(e) => {
          // The resize separator is the pane's sibling, not its descendant, and it goes with the pane, so it counts as inside.
          focusInPane.current = !!(e.target as Element).closest('[data-testid="terminal-preview-pane"], [data-testid="lane-pane-resizer"]');
        }}
      >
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
