// The preview's page drawn in a frame, and the Design panel over it (item 156): one component for the pane beside a lane in the main window
// and in the lane's own window (item 163h), so the frame's sandbox, its name, its referrer rule and the panel's words are the same in both
// and are held by the same tests. It holds no store: what it draws is given to it (`DesignPanel`, from `useDesignFrame`).
import { t, type Key } from "../i18n";
import { cutQuote } from "../chat/box/quote";
import { designFrameName, designQuote, type DesignPick } from "./designPick";
import { FRAME_SANDBOX, type FrameHere } from "./previewFrame";
import type { RefObject } from "react";

/** What the Design panel and the frame are given: the frame to point the picker at, the pick and the note being written, and what each
 *  press does. */
export interface DesignPanel {
  frame: RefObject<HTMLIFrameElement | null>;
  enabled: boolean;
  pick: DesignPick | null;
  note: string;
  full: boolean;
  onToggle: () => void;
  onLoad: () => void;
  onNote: (note: string) => void;
  onAdd: () => void;
  onCancel: () => void;
  /** The words for what Add does where it is not a chip (the lane's own window adds words to its box, item 163h). */
  words?: { unsent: Key; add: Key };
}

/** The page at the preview's own address, in a frame that fills the view, sandboxed (previewFrame.ts says what each token is for).
 *  Made again at that address on each Reload; it cannot be told to reload itself from here, since it is another origin's page. */
export function PageFrame({ src, reloads, here, design }: { src: string; reloads: number; here: FrameHere; design?: DesignPanel }) {
  return (
    <>
      {/* The pick's panel sits above the frame, not below its note, where it would be out of sight in a pane the frame fills. */}
      {design && (
        <div className="lp-acts">
          <button type="button" className={design.enabled ? "btn dark" : "btn"} aria-pressed={design.enabled} onClick={design.onToggle} data-testid="lane-design-toggle">{t("lane.design.toggle")}</button>
          <span className="mut" role="status">{design.enabled ? t("lane.design.pick") : t("lane.design.hint")}</span>
        </div>
      )}
      {design?.pick && (
        <div className="box lp-box lp-design-note" data-testid="lane-design-note">
          <p className="mono">{design.pick.tag}{design.pick.component ? ` (${design.pick.component})` : ""}: {design.pick.text}</p>
          <details data-testid="lane-design-sees">
            <summary>{t("lane.design.seeWhat")}</summary>
            <p className="mut">{t("lane.design.sees")}</p>
            <pre className="mono" tabIndex={0}>{cutQuote(designQuote(design.pick)).quote}</pre>
          </details>
          <label>
            {t("lane.design.note")}
            <textarea autoFocus value={design.note} maxLength={500} onChange={(e) => design.onNote(e.target.value)} data-testid="lane-design-input" />
          </label>
          <p className="mut">{t(design.words?.unsent ?? "lane.design.unsent")}</p>
          <div className="lp-acts">
            <button type="button" className="btn dark" disabled={!design.note.trim()} onClick={design.onAdd} data-testid="lane-design-add">{t(design.words?.add ?? "lane.design.add")}</button>
            <button type="button" className="btn" onClick={design.onCancel}>{t("lane.design.cancel")}</button>
          </div>
          {design.full && <p role="status">{t("lane.design.full")}</p>}
        </div>
      )}
      <div className="box lp-page" data-testid="lane-preview-page">
        <iframe
          key={`${src}#${reloads}`}
          className="lp-frame"
          src={src}
          name={designFrameName(src, here.origin)}
          ref={design?.frame}
          onLoad={design?.onLoad}
          sandbox={FRAME_SANDBOX}
          referrerPolicy="no-referrer"
          title={t("lane.preview.frame", { url: src })}
          data-testid="lane-preview-frame"
        />
      </div>
      <p className="mut lp-frame-note" data-testid="lane-preview-frame-note">
        {t("lane.preview.frameNote")}
      </p>
    </>
  );
}
