import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { PageFrame } from "../code/designFrame";
import { designNoteText, type DesignPick } from "../code/designPick";
import { usePaneHint } from "../code/paneHint";
import {
  captureAccessibleFormDrafts,
  restoreAccessibleFormDrafts,
  type PreviewCrashReason,
} from "../code/previewCrash";
import { frameHere, framePlan, type FrameHere, type NoFrame } from "../code/previewFrame";
import { useDesignFrame } from "../code/useDesignFrame";
import { t, type Key } from "../i18n";
import type { OpenFile, PageState, PaneActions } from "./paneActions";
import type { FileError, Pane } from "./protocol";

// The pane beside a lane in the lane's own window (item 163h): Diff, Preview, Tests and Files as the main window's pane has them, drawn from
// the pages main published and nothing else. It reads no folder and no file and starts nothing: a chip, a file and a save are requests to
// main (paneActions.ts), a file is edited in main's own buffer, and the preview's page is drawn in the one frame component the main window's
// pane uses (code/designFrame.tsx), so its sandbox and its picker are held to the same rules in either window. Everything drawn from main is
// text.

const VIEWS: readonly Pane[] = ["diff", "preview", "tests", "files"];

// why the page is not drawn in the frame, in the words the main window's Preview uses
const NO_FRAME_WORDS: Readonly<Record<NoFrame, Key>> = {
  not_loopback: "lane.preview.noFrame.not_loopback",
  windows: "lane.preview.noFrame.windows",
  unnamed: "lane.preview.noFrame.unnamed",
  own: "lane.preview.noFrame.own",
};

// the editor's words for a file that could not be changed (code/FileEditor.tsx `fileEditError`)
const FILE_ERROR_WORDS: Readonly<Record<FileError, Key>> = {
  too_large: "files.editTooLarge",
  path_refused: "files.writeRefused",
  not_a_lane: "files.writeRefused",
  already_exists: "files.exists",
  untracked: "files.untracked",
  not_editable: "files.notEditable",
  write_unsupported: "files.writeUnsupported",
  unwritten: "files.writeFailed",
};

/** The Diff's lines, a line at a time, with the added and the removed marked by their first character as the pane marks them. */
function DiffLines({ text }: { text: string }) {
  return (
    <pre className="second-pane-text mono" data-testid="second-pane-text" tabIndex={0}>
      {text.split("\n").map((line, i) => (
        <span key={i} className={line.startsWith("+") ? "pd-add" : line.startsWith("-") ? "pd-del" : line.startsWith("@@") ? "pd-hunk" : undefined}>
          {line}
          {"\n"}
        </span>
      ))}
    </pre>
  );
}

function ShowMore({ pane }: { pane: PaneActions }) {
  return (
    <button type="button" className="lane-act" onClick={() => void pane.more()} data-testid="second-pane-more">
      {t("second.paneMore")}
    </button>
  );
}

/** The preview's page in its frame, and Design over it. A pick and the person's note become words in the lane's box, unsent: that is all
 *  Add does. Reload makes the frame again at the same address and sends nothing, since the frame is this window's own. */
function PreviewFrame({ src, here, scope, onNote }: { src: string; here: FrameHere; scope: string; onNote: (words: string) => boolean }) {
  const [reloads, setReloads] = useState(0);
  const [added, setAdded] = useState(false);
  const [frameCrash, setFrameCrash] = useState<PreviewCrashReason | null>(null);
  const [draftsPreserved, setDraftsPreserved] = useState(false);
  const savedDraftsRef = useRef<Record<string, string> | null>(null);
  const design = useDesignFrame(scope, src, here, String(reloads), (pick: DesignPick, note: string) => {
    const taken = onNote(designNoteText(pick, note));
    if (taken) setAdded(true);
    return taken;
  });
  useEffect(() => {
    setFrameCrash(null);
    setDraftsPreserved(false);
    savedDraftsRef.current = null;
  }, [src]);
  const handleReload = () => {
    const drafts = captureAccessibleFormDrafts(design.frame.current);
    if (drafts) {
      savedDraftsRef.current = drafts;
      setDraftsPreserved(true);
    }
    setAdded(false);
    setFrameCrash(null);
    setReloads((n) => n + 1);
  };
  return (
    <>
      <div className="lp-acts">
        <button
          type="button"
          className="lane-act"
          onClick={handleReload}
          data-testid="second-preview-reload"
        >
          {t("lane.preview.reload")}
        </button>
      </div>
      <PageFrame
        src={src}
        reloads={reloads}
        here={here}
        design={{ ...design, onToggle: () => (setAdded(false), design.onToggle()), words: { unsent: "second.designHint", add: "second.designAdd" } }}
        onReload={handleReload}
        frameCrash={frameCrash}
        onFrameCrash={setFrameCrash}
        onFrameLoad={(iframe) => {
          if (savedDraftsRef.current) {
            restoreAccessibleFormDrafts(iframe, savedDraftsRef.current);
            savedDraftsRef.current = null;
            setDraftsPreserved(false);
          }
        }}
        draftsPreserved={draftsPreserved}
      />
      {added && (
        <p className="second-pane-note" role="status" data-testid="second-design-added">
          {t("second.designUnsent")}
        </p>
      )}
    </>
  );
}

function TextPane({ page, pane, here, scope, onNote }: { page: PageState; pane: PaneActions; here: FrameHere; scope: string; onNote: (words: string) => boolean }) {
  const plan = page.pane === "preview" && page.frame ? framePlan(page.frame, here) : null;
  return (
    <>
      {page.pane === "diff" ? (
        <DiffLines text={page.text} />
      ) : (
        <pre className="second-pane-text mono" data-testid="second-pane-text" tabIndex={0}>
          {page.text}
        </pre>
      )}
      {page.hasMore && <ShowMore pane={pane} />}
      {plan && "src" in plan && <PreviewFrame src={plan.src} here={here} scope={scope} onNote={onNote} />}
      {plan && "no" in plan && (
        <p className="second-pane-note" data-testid="second-preview-noframe" data-why={plan.no}>
          {t(NO_FRAME_WORDS[plan.no])}
        </p>
      )}
    </>
  );
}

function FileList({ page, pane }: { page: PageState; pane: PaneActions }) {
  return (
    <div data-testid="second-files">
      {page.text && (
        <p className="second-pane-note" role="status" data-testid="second-files-status">
          {page.text}
        </p>
      )}
      <ul className="second-files" aria-label={t("lane.pane.files")} data-testid="second-files-list">
        {page.entries.map((entry) => (
          <li key={entry.id}>
            <button type="button" className="second-file mono" data-testid="second-file" onClick={() => void pane.open(entry.id)}>
              {entry.label}
            </button>
          </li>
        ))}
      </ul>
      {page.hasMore && <ShowMore pane={pane} />}
    </div>
  );
}

/** The editor over main's buffer: the words are typed here and copied to main while they are typed; Save is one request, and a conflict is
 *  main's, shown here with the three choices the main window's editor offers, none of which merges anything. */
function Editor({ file, pane }: { file: OpenFile; pane: PaneActions }) {
  const unsaved = file.unsent || file.state === "dirty";
  return (
    <>
      {file.conflict && (
        <div className="second-conflict" role="alert" data-testid="second-file-conflict">
          <p>{t("files.conflict")}</p>
          <div className="lp-acts">
            <button type="button" className="lane-act" disabled={file.busy} onClick={() => pane.keepEditing()} data-testid="second-file-keep">
              {t("files.keepEditing")}
            </button>
            <button type="button" className="lane-act" disabled={file.busy} onClick={() => void pane.loadDisk()} data-testid="second-file-load">
              {t("files.loadDisk")}
            </button>
            <button type="button" className="lane-act" disabled={file.busy} onClick={() => void pane.save(true)} data-testid="second-file-overwrite">
              {t("files.overwrite")}
            </button>
          </div>
        </div>
      )}
      <textarea
        className="second-editor mono"
        value={file.text}
        spellCheck={false}
        aria-label={t("files.editSource")}
        readOnly={file.busy}
        onChange={(e) => pane.change(e.target.value)}
        data-testid="second-file-input"
      />
      {file.tooLarge && (
        <p className="second-pane-note" role="alert" data-testid="second-file-toolarge">
          {t("files.editTooLarge")}
        </p>
      )}
      <div className="lp-acts">
        <button type="button" className="lane-act primary" disabled={file.busy || file.tooLarge} onClick={() => void pane.save()} data-testid="second-file-save">
          {t(file.busy ? "files.saving" : "files.save")}
        </button>
        <button type="button" className="lane-act" disabled={file.busy} onClick={() => pane.closeEdit()} data-testid="second-file-close">
          {t("files.closeEdit")}
        </button>
        <span role="status" data-testid="second-file-status">
          {file.state === "saved" && !file.unsent ? t("files.saved") : unsaved ? t("files.unsaved") : ""}
        </span>
      </div>
      {file.discarding && (
        <div role="alertdialog" aria-modal="false" aria-label={t("files.discardAsk")} data-testid="second-file-discard">
          <p>{t("files.discardAsk")}</p>
          <div className="lp-acts">
            <button type="button" className="lane-act" onClick={() => pane.keepDraft()} data-testid="second-file-discard-keep">
              {t("files.keepEditing")}
            </button>
            <button type="button" className="lane-act" onClick={() => void pane.discard()} data-testid="second-file-discard-yes">
              {t("files.discard")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function FilePane({ file, pane }: { file: OpenFile; pane: PaneActions }) {
  return (
    <section className="second-file-view" data-testid="second-file-view" data-state={file.state} data-editing={file.editing}>
      <div className="lp-acts">
        <button type="button" className="lane-act" disabled={file.busy} onClick={() => void pane.back()} data-testid="second-file-back">
          {t("second.filesBack")}
        </button>
        <span className="mono second-file-path" data-testid="second-file-path">
          {file.path}
        </span>
      </div>
      {file.error && (
        <p className="second-pane-note" role="alert" data-testid="second-file-error">
          {t(FILE_ERROR_WORDS[file.error])}
        </p>
      )}
      {(file.cut || file.partial) && (
        <p className="second-pane-note" role="status" data-testid="second-file-cut">
          {t("files.fileCut")}
        </p>
      )}
      {file.editing ? (
        <Editor file={file} pane={pane} />
      ) : (
        <>
          {file.editable ? (
            <button type="button" className="lane-act" onClick={() => pane.startEdit()} data-testid="second-file-edit">
              {t("files.edit")}
            </button>
          ) : (
            <p className="second-pane-note">{t("files.notEditable")}</p>
          )}
          <section aria-label={t("files.readOnly")}>
            <pre className="second-pane-text mono" data-testid="second-file-text" tabIndex={0}>
              {file.text}
            </pre>
          </section>
        </>
      )}
    </section>
  );
}

/** The pane beside the lane. `onNote` puts a Design note in the lane's box as words, unsent, and says whether the box took them. */
export function PaneView({ pane, scope, onNote }: { pane: PaneActions; scope: string; onNote: (words: string) => boolean }) {
  const state = useSyncExternalStore(pane.subscribe, pane.getState, pane.getState);
  // where the page runs does not change while the window is open
  const here = useMemo(() => frameHere(), []);
  const { chip, page, file } = state;
  const hint = usePaneHint();
  return (
    <aside className="second-pane" data-testid="second-pane" data-view={chip} aria-label={t("lane.pane.title")}>
      <div className="second-chips" role="group" aria-label={t("lane.pane.title")}>
        {VIEWS.map((v) => (
          <button key={v} type="button" className="lane-act second-chip" aria-pressed={chip === v} disabled={file?.busy} onClick={() => void pane.choose(v)} data-testid={`second-chip-${v}`}>
            {t(`lane.pane.${v}` satisfies Key)}
          </button>
        ))}
      </div>
      {/* the board's last line, as the main window's pane draws it under its chips (item 251b). The pane is drawn only in the developer's view,
          so the line is only ever the developer's. It has no link here: this window holds no store and cannot open Settings, and the person
          has the main window, where the setting is, beside it. It can be closed, as the main window's can (item 358), through the one
          function both call (`code/paneHint.ts`): a close here is a close there, and it stays closed on this Mac. */}
      {hint.shown && (
        <p className="second-pane-hint" data-testid="second-pane-hint" data-pane-hint="">
          <span className="second-pane-hint-t">{t("lane.pane.viewHint")}</span>
          <button type="button" className="second-pane-hint-x" onClick={(e) => hint.close(e.currentTarget)} aria-label={t("lane.pane.viewClose")} title={t("lane.pane.viewClose")} data-testid="second-pane-hint-close">
            ×
          </button>
        </p>
      )}
      <div className="second-pane-body" data-testid={`second-view-${chip}`}>
        {state.asking && (
          <p className="second-pane-note" role="status" data-testid="second-pane-asking">
            {t("second.paneWaiting")}
          </p>
        )}
        {state.note === "not_read" && (
          <p className="second-pane-note" role="alert" data-testid="second-pane-notread">
            {t("second.paneNotRead")}
          </p>
        )}
        {chip === "files" ? file ? <FilePane file={file} pane={pane} /> : page?.pane === "files" && <FileList page={page} pane={pane} /> : page?.pane === chip && <TextPane page={page} pane={pane} here={here} scope={scope} onNote={onNote} />}
      </div>
    </aside>
  );
}
