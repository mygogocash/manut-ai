// The look editor (item 322, aligned with U5 MemberLook atop N4 Cast faces): the member's portrait large on the left, and
// on the right the 7 colours of the fixed set, the 6 selectable Cast heads (never Manut's reserved head) with a wear/plain
// toggle, the accessory options and its name. A choice repaints the face at once and nothing is kept until Save, which
// renames the member through the runtime first (the one step that can fail) and only then keeps the look on this computer
// (preserving both `head` and `plain`), for the team the editor opened on (lookDraft.ts `commitLook`). Closing with changes
// asks once.
//
// Keyboard and screen reader: the colours, Cast styles and accessories are radio groups named by their legends; the wear/plain
// toggle is a switch; the face is an image whose words say the look ("Mali, peach, with a headset"); ⌘Enter (Ctrl+Enter)
// saves from anywhere in the editor, Enter in the name too; Esc closes, or answers the question Keep editing.
import { useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ACCESSORIES, CAST_HEADS, HEAD_DEFAULT_ACCESSORY, LEGACY_ACCESSORY_HEAD, MANUT_LOOK, SWATCHES, headForLegacyLook, isCastHead, lookOf, type Accessory, type CastHead } from "@manut/faces";
import { t, tx, type Key } from "../i18n";
import { composing, holdImeEnter } from "../lib/ime";
import { memberName } from "../lib/lead";
import { helpedShop } from "../lib/shops";
import { can, teamKey } from "../runtime";
import { useStore } from "../state/store";
import { DrawnFace } from "../ui";
import { useDialogFocus } from "../ui/ConfirmDialog";
import { BUDDY, pickIn, shownId } from "../ui/face";
import { changed, choicesOpen, commitLook, draftOf, lookWords, saveBlock, savePlan, type LookDraft } from "./lookDraft";
import "./lookEditor.css";

const msg = (e: unknown) => (typeof e === "object" && e && "message" in e ? String((e).message) : String(e));

/** Why Save waits, in the flow's words, for each block. */
const BLOCK_WORDS: Record<"manut" | "helper" | "offline", Key> = { manut: "face.manut", helper: "face.helper", offline: "face.offline" };

/** The face's side in the editor, and each small preview face beside its choice. */
const BIG = 144;
const SMALL = 36;
const HEAD_PREVIEW = 42;
const MAX_LOOK_NAME = 64;

interface LookEditorProps {
  /** the member's id */
  member: string;
  /** closed with nothing saved: Cancel, Esc, a click outside, or Discard */
  onClose: () => void;
  /** saved: the page says Saved (the flow's toast) */
  onSaved: () => void;
}

/** The look editor over the app. */
export function LookEditor(props: LookEditorProps) {
  return createPortal(<LookEditorCard {...props} />, document.body);
}

/** The editor itself, drawn where it is put (LookEditor puts it over the app; a test draws it on its own). */
export function LookEditorCard({ member, onClose, onSaved }: LookEditorProps) {
  const s = useStore();
  const shown = memberName(s.bots, member);
  // What the member wears and is called as the editor opens: every change is told against it, for the editor's life.
  const [start] = useState<LookDraft>(() => draftOf(pickIn(s, member), shown));
  // The team the member is on as the editor opens (runtime/index.ts `teamKey`): the look is kept for it, whichever shop is
  // shown by the time Save is pressed or the rename answers (lookDraft.ts `commitLook`).
  const [team] = useState(() => teamKey(s.shops.current));
  const [draft, setDraft] = useState<LookDraft>(start);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  // Manut's own face is the logo, which is no colour of the set and wears nothing: it is drawn as it is, with nothing to
  // choose, never as the set's first colour the draft falls back to.
  const manut = member === BUDDY;
  const block = saveBlock({ manut, helper: !!helpedShop(s.shops), online: s.conn === "open" });
  const open = choicesOpen(block);
  // The runtime this app started with renames members, or the name is shown as it is (the choice is read once per start).
  const renames = can("rename");
  // Whether the person changed anything, whatever they may do now: a shop that turns into one they only help at while the
  // editor holds their changes (the runtime moved them) closes Save, but closing still asks before the changes go.
  const dirty = changed(start, draft);
  const activeHead: CastHead = draft.head && isCastHead(draft.head) ? draft.head : headForLegacyLook(draft.colour, draft.accessory).head;
  const isPlain = draft.plain === true || draft.accessory === "none";
  const look = useMemo(
    () =>
      manut
        ? MANUT_LOOK
        : lookOf({
            colour: draft.colour,
            accessory: isPlain ? "none" : draft.accessory,
            ...(draft.head && isCastHead(draft.head) ? { head: draft.head } : {}),
            ...(isPlain ? { plain: true } : {}),
          }),
    [manut, draft.colour, draft.accessory, draft.head, isPlain],
  );
  const heads = useMemo(
    () =>
      CAST_HEADS.map((h) => ({
        h,
        look: lookOf({
          colour: draft.colour,
          accessory: isPlain ? "none" : HEAD_DEFAULT_ACCESSORY[h],
          head: h,
          ...(isPlain ? { plain: true } : {}),
        }),
      })),
    [draft.colour, isPlain],
  );
  const things = useMemo(
    () =>
      ACCESSORIES.map((a) => ({
        a,
        look:
          a === "none"
            ? lookOf({
                colour: draft.colour,
                accessory: "none",
                head: activeHead,
                plain: true,
              })
            : lookOf({
                colour: draft.colour,
                accessory: a,
                head: LEGACY_ACCESSORY_HEAD[a],
                plain: false,
              }),
      })),
    [draft.colour, activeHead],
  );
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  // The focus starts on the chosen colour, or on Close where nothing can be chosen.
  const first = useRef<HTMLElement | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  // Set at once, where `saving` waits for the next draw: a second ⌘Enter pressed before it is never a second rename.
  const busy = useRef(false);

  const save = async () => {
    if (block || busy.current) return;
    setAsking(false);
    if (!changed(start, draft)) {
      onClose();
      return;
    }
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      await commitLook(s, member, team, draft, savePlan(start, draft, renames));
    } catch (e) {
      // The editor stays open with the person's choices, and says why in the runtime's own words.
      setError(msg(e));
      setSaving(false);
      busy.current = false;
      return;
    }
    onSaved();
  };
  const close = () => {
    if (saving) return;
    if (dirty) setAsking(true);
    else onClose();
  };
  const keep = () => setAsking(false);
  // The control the dialog's focus belongs to, which takes it whenever it changes (ui/ConfirmDialog.tsx `useDialogFocus`).
  // Keep editing while the editor asks, so a change of role or a dropped connection meanwhile leaves the focus on the
  // question's safe answer, never on the page behind. Otherwise where the editor starts it, so Keep editing hands it back
  // there once the buttons the question stood in place of are back.
  useDialogFocus(box, asking ? keepRef : open ? first : closeRef, () => (asking ? keep() : close()));

  const pick = (next: Partial<LookDraft>) => {
    setDraft((d) => {
      if (next.head !== undefined && !isCastHead(next.head)) return d;
      return { ...d, ...next };
    });
    setError(null);
  };
  const pickHead = (head: CastHead) => {
    if (!isCastHead(head)) return;
    setDraft((d) => {
      const plainNow = d.plain === true || d.accessory === "none";
      return {
        ...d,
        head,
        accessory: plainNow ? "none" : HEAD_DEFAULT_ACCESSORY[head],
        ...(plainNow ? { plain: true } : { plain: false }),
      };
    });
    setError(null);
  };
  const pickAccessory = (accessory: Accessory) => {
    setDraft((d) => {
      if (accessory === "none") {
        const head = d.head && isCastHead(d.head) ? d.head : headForLegacyLook(d.colour, d.accessory).head;
        return {
          ...d,
          head,
          accessory: "none",
          plain: true,
        };
      }
      return {
        ...d,
        head: LEGACY_ACCESSORY_HEAD[accessory],
        accessory,
        plain: false,
      };
    });
    setError(null);
  };
  const toggleWear = () => {
    if (!open || saving) return;
    setDraft((d) => {
      const currentlyPlain = d.plain === true || d.accessory === "none";
      const head = d.head && isCastHead(d.head) ? d.head : headForLegacyLook(d.colour, d.accessory).head;
      if (currentlyPlain) {
        return {
          ...d,
          head,
          accessory: HEAD_DEFAULT_ACCESSORY[head],
          plain: false,
        };
      }
      return {
        ...d,
        head,
        accessory: "none",
        plain: true,
      };
    });
    setError(null);
  };
  // the logo has no colour name of the set to say, so Manut's face is read by its name
  const words = manut ? shown : lookWords(draft, shownId(member));
  const why = block ? t(BLOCK_WORDS[block]) : null;
  const nameLen = Array.from(draft.name).length;

  return (
    <div className="upd-veil" data-testid="look-editor-veil" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={box}
        className="upd-dlg le"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        data-testid="look-editor"
        data-member={member}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !composing(e)) {
            e.preventDefault();
            void save();
          }
        }}
      >
        <h2 id={`${id}-t`} className="upd-dlg-t">
          {t("face.editOf", { name: shown })}
        </h2>
        <form
          className="le-body"
          onKeyDown={holdImeEnter}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="le-stage">
            <DrawnFace look={look} size={BIG} label={words} className="le-face" testId="look-preview" />
          </div>
          {!manut && (
            <div className="le-side">
              <fieldset className="le-set" disabled={!open || saving}>
                <legend>{t("face.colour")}</legend>
                <div className="le-sws">
                  {SWATCHES.map((sw) => (
                    <label key={sw.id} className="le-sw" title={t(`face.colour.${sw.id}` as Key)} style={{ "--sw": sw.ground, "--sw-fg": sw.figure } as React.CSSProperties}>
                      <input
                        ref={draft.colour === sw.id ? (el) => void (first.current = el) : undefined}
                        type="radio"
                        name={`${id}-colour`}
                        value={sw.id}
                        checked={draft.colour === sw.id}
                        aria-label={t(`face.colour.${sw.id}` as Key)}
                        onChange={() => pick({ colour: sw.id })}
                        data-testid={`look-colour-${sw.id}`}
                      />
                      <span className="le-dot" aria-hidden="true" />
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset className="le-set" disabled={!open || saving}>
                <legend>{t("team.look.head")}</legend>
                <div className="le-head-bar">
                  <div className="le-heads" data-testid="look-heads">
                    {heads.map(({ h, look: headLook }) => (
                      <label key={h} className="le-head" title={t(`team.look.head.${h}` as Key)}>
                        <input
                          type="radio"
                          name={`${id}-head`}
                          value={h}
                          checked={activeHead === h}
                          aria-label={t(`team.look.head.${h}` as Key)}
                          onChange={() => pickHead(h)}
                          data-testid={`look-head-${h}`}
                        />
                        <DrawnFace look={headLook} size={HEAD_PREVIEW} className="le-head-f" />
                      </label>
                    ))}
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!isPlain}
                    disabled={!open || saving}
                    className={`le-plain-toggle${isPlain ? "" : " le-on"}`}
                    onClick={toggleWear}
                    data-testid="look-plain-toggle"
                  >
                    {isPlain ? t("team.look.plain") : t("team.look.wear")}
                  </button>
                </div>
              </fieldset>
              <fieldset className="le-set" disabled={!open || saving}>
                <legend>{t("face.accessory")}</legend>
                <div className="le-accs">
                  {things.map(({ a, look: worn }) => (
                    <label key={a} className="le-acc">
                      <input
                        type="radio"
                        name={`${id}-thing`}
                        value={a}
                        checked={(isPlain ? "none" : draft.accessory) === a}
                        onChange={() => pickAccessory(a)}
                        data-testid={`look-thing-${a}`}
                      />
                      <DrawnFace look={worn} size={SMALL} className="le-acc-f" />
                      <span className="le-acc-l">{t(`face.acc.${a}` as Key)}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="le-name">
                <span className="le-name-head">
                  <span className="le-lbl">{t("face.name")}</span>
                  <span className="le-count" data-testid="look-name-count">
                    {t("team.look.nameCount", { n: nameLen, max: MAX_LOOK_NAME })}
                  </span>
                </span>
                <input
                  className="le-in"
                  value={draft.name}
                  maxLength={MAX_LOOK_NAME}
                  placeholder={shownId(member)}
                  disabled={!open || saving}
                  readOnly={!renames}
                  onChange={(e) => pick({ name: e.target.value })}
                  data-testid="look-name"
                />
                {renames ? (
                  <span className="le-hint">{tx("id.nameHint", { id: <code>{shownId(member)}</code> })}</span>
                ) : (
                  <span className="le-hint" data-testid="look-name-fixed">
                    {t("face.nameFixed")}
                  </span>
                )}
              </label>
            </div>
          )}
        </form>
        {error && (
          <p className="le-err" role="alert" data-testid="look-error">
            {t("face.failed", { why: error })}
          </p>
        )}
        {why && (
          <p className="le-why" id={`${id}-why`} data-testid={`look-why-${block}`}>
            {why}
          </p>
        )}
        {asking ? (
          <div className="upd-dlg-f le-ask" role="group" aria-labelledby={`${id}-q`} data-testid="look-unsaved">
            <span id={`${id}-q`} className="le-q">
              {t("face.unsaved", { name: shown })}
            </span>
            {/* While Save waits (offline, or a shop the person only helps at), its answer here waits too, saying why. */}
            <button
              type="button"
              className="upd-dlg-btn primary"
              disabled={!!block}
              aria-describedby={why ? `${id}-why` : undefined}
              onClick={() => void save()}
              data-testid="look-unsaved-save"
            >
              {t("id.save")}
            </button>
            <button type="button" className="upd-dlg-btn" onClick={onClose} data-testid="look-discard">
              {t("face.discard")}
            </button>
            {/* The safe answer has the focus (the editor names it to the dialog's focus while it asks), so a stray Enter keeps the
                person's choices. */}
            <button ref={keepRef} type="button" className="upd-dlg-btn" onClick={keep} data-testid="look-keep">
              {t("face.keep")}
            </button>
          </div>
        ) : (
          <div className="upd-dlg-f">
            {open ? (
              <>
                <button type="button" className="upd-dlg-btn" disabled={saving} onClick={close} data-testid="look-cancel">
                  {t("id.cancel")}
                </button>
                <button
                  type="button"
                  className="upd-dlg-btn primary"
                  disabled={!!block || saving}
                  aria-describedby={why ? `${id}-why` : undefined}
                  aria-keyshortcuts="Meta+Enter Control+Enter"
                  onClick={() => void save()}
                  data-testid="look-save"
                >
                  {/* the button's own words say Saving…, so its spinner is only drawn */}
                  {saving && <span className="ui-spin le-spin" aria-hidden="true" />}
                  {t(saving ? "id.saving" : "id.save")}
                </button>
              </>
            ) : (
              <button ref={closeRef} type="button" className="upd-dlg-btn primary" onClick={close} data-testid="look-close">
                {t("face.close")}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
