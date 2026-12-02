// Settings › Shortcuts (item 99): every keyboard shortcut the app has, by group, on a page of its own. A key the person can set shows
// each of its keys with a mark to remove it, Change (the new key replaces them), Add a key (one more beside them) and, once changed,
// Reset; the keys that are fixed say so, and why, under their words. Under the groups, Reset all and the key sheet (⌘/).
//
// Change and Add wait for the person to press the keys (Esc cancels), and no shortcut acts on what they press meanwhile. Keys macOS
// or text editing keep are refused with why; a key another action has is refused with why too, and offers to be used here instead,
// which leaves the other action with no key until the person sets one. The keys are kept on this Mac only (app/keys.ts).
//
// Lifted in its shape from T3 Code's Settings › Keybindings page (`KeybindingsSettings.tsx`, MIT, `pingdotgg/t3code`): a page that
// lists every command by group with its binding, a binding the person can change, unassign and reset, and a conflict that names the
// command that has the key. It is written again over this app's own keys (app/keys.ts): T3 Code's `when` conditions and its key
// file are not used, since a shop owner has no use for either (docs/decisions/99-shortcuts-page.md).
//
// `ShortcutsView` draws from props alone, so a test draws each state; `ShortcutsPage` reads the keys and acts.
import { useEffect, useState } from "react";
import { t, type Key } from "../i18n";
import { isMac } from "../app/shortcuts";
import { addKey, canTakeKey, changedKeys, chordFromEvent, chordLabel, chordText, defaultKeys, isFamily, MAX_KEYS, removeKey, resetKeys, sameChord, sameKeys, setKeys, setKeysRecording, takeKey, takenBy, type Chord, type KeyAction, type Keys, type SetResult } from "../app/keys";
import { ACTION_WORDS, FIXED_WHY, sheetGroups, type SheetGroup, type SheetRow } from "../app/keyList";
import { useKeys } from "../app/keyHints";
import { openKeySheet } from "../keysheet/state";
import { CloseIcon } from "../ui";
import { Row } from "./DevRow";
import { onKeysFocus, takeKeysFocus } from "./keysFocus";

/** The action waiting for its new key, and whether the key replaces the ones it has (Change) or joins them (Add). */
export interface Recording {
  readonly action: KeyAction;
  readonly add: boolean;
}

/** What the last press came to, under the row it was for: why it was refused (with the key to take, when taking it is offered), or what
 *  taking it did. */
export interface Note {
  readonly action: KeyAction;
  readonly text: string;
  readonly kind: "refused" | "done";
  /** the refused key, when it can be used here instead of for the action that has it */
  readonly take?: Chord;
}

export interface ShortcutsViewProps {
  readonly groups: readonly SheetGroup[];
  readonly keys: Keys;
  readonly defaults: Keys;
  readonly mac: boolean;
  readonly recording: Recording | null;
  readonly note: Note | null;
  onChange: (a: KeyAction) => void;
  onAdd: (a: KeyAction) => void;
  onRemove: (a: KeyAction, c: Chord) => void;
  onReset: (a: KeyAction) => void;
  onResetAll: () => void;
  onTake: () => void;
  onSheet: () => void;
}

/** The note under a row that says what a family's or Stop's keys are (their rows say it themselves, since a key is not enough). A
 *  family's says on macOS that ⌥ alone does not do, as it types a character there (app/keys.ts `typesCharacter`). */
const hintOf = (a: KeyAction, mac: boolean): Key | undefined => (isFamily(a) ? (mac ? "key.familyHintMac" : "key.familyHint") : a === "stop" ? "key.stopHint" : undefined);

/** What a key needs held, in words, for the refusals that say it: ⌘, ⌃ or ⌥ on macOS, Ctrl or Alt elsewhere. A family's on macOS is ⌘ or
 *  ⌃ only, since ⌥ alone is refused there. */
const modsWords = (mac: boolean, family: boolean): string => t(mac ? (family ? "key.mods.macFamily" : "key.mods.mac") : "key.mods.other");

function ActionRow({ row, p }: { row: SheetRow; p: ShortcutsViewProps }) {
  const a = row.action!;
  const chords = p.keys[a];
  const waiting = p.recording?.action === a;
  const changed = !sameKeys(chords, p.defaults[a]);
  const note = p.note?.action === a ? p.note : null;
  const hint = hintOf(a, p.mac);
  return (
    <Row title={t(ACTION_WORDS[a])} hint={hint ? t(hint) : undefined}>
      <span className="keys-cell">
        <span className="st-pair keys-row" data-testid={`keys-${a}`} data-changed={changed || undefined}>
          {waiting ? (
            <span className="keys-wait" role="status" data-testid="keys-wait">
              {t(p.recording!.add ? "key.pressAdd" : "key.press")}
            </span>
          ) : chords.length ? (
            chords.map((c) => {
              const text = chordLabel(a, c, p.mac);
              return (
                <span className="keys-chip" key={text} data-testid="keys-chip">
                  <kbd className="st-kbd" data-testid="keys-now">
                    {text}
                  </kbd>
                  <button type="button" className="keys-x" onClick={() => p.onRemove(a, c)} aria-label={t("key.remove", { keys: text })} title={t("key.remove", { keys: text })} data-testid="keys-remove">
                    <CloseIcon size={12} />
                  </button>
                </span>
              );
            })
          ) : (
            <kbd className="st-kbd" data-testid="keys-now">
              {t("key.none")}
            </kbd>
          )}
          <button type="button" className="st-btn" onClick={() => p.onChange(a)} aria-pressed={waiting && !p.recording!.add} data-testid="keys-change">
            {waiting && !p.recording!.add ? t("key.cancel") : t(chords.length ? "key.change" : "key.set")}
          </button>
          {chords.length > 0 && chords.length < MAX_KEYS && !isFamily(a) && (
            <button type="button" className="st-btn" onClick={() => p.onAdd(a)} aria-pressed={waiting && p.recording!.add} data-testid="keys-add">
              {waiting && p.recording!.add ? t("key.cancel") : t("key.add")}
            </button>
          )}
          {changed && !waiting && (
            <button type="button" className="st-btn" onClick={() => p.onReset(a)} title={defaultText(a, p)} data-testid="keys-reset">
              {t("key.reset")}
            </button>
          )}
        </span>
        {note && (
          <span className="keys-note" role={note.kind === "refused" ? "alert" : "status"}>
            <span data-testid={note.kind === "refused" ? "keys-refused" : "keys-done"}>{note.text}</span>
            {note.take && (
              <button type="button" className="st-btn" onClick={p.onTake} data-testid="keys-take">
                {t("key.takeHere")}
              </button>
            )}
          </span>
        )}
      </span>
    </Row>
  );
}

/** What Reset brings back, for the button's tooltip: the action's default keys, or none. */
const defaultText = (a: KeyAction, p: ShortcutsViewProps): string => (p.defaults[a].length ? p.defaults[a].map((c) => chordLabel(a, c, p.mac)).join(" · ") : t("key.none"));

function FixedRow({ row }: { row: SheetRow }) {
  return (
    <Row title={row.label} hint={t(FIXED_WHY[row.why!])} testId={row.id}>
      <span className="st-pair keys-row" data-testid="keys-fixed">
        <kbd className="st-kbd" data-testid="keys-now">
          {row.keys.join(" · ")}
        </kbd>
        <span className="st-tag">{t("key.fixed")}</span>
      </span>
    </Row>
  );
}

export function ShortcutsView(p: ShortcutsViewProps) {
  const changed = changedKeys(p.keys, p.defaults);
  return (
    <div className="st-page shortcuts-page" data-testid="shortcuts-page">
      <div className="st-gh st-gh0" data-testid="keyboard-head">
        {t("set.shortcuts")}
      </div>
      <div className="st-note">{t("key.ownHint")}</div>
      {p.groups.map((g) => (
        <section key={g.group} data-testid={`keys-group-${g.group}`}>
          <div className="st-gh">{t(g.heading)}</div>
          <div className="st-grp">{g.rows.map((r) => (r.action ? <ActionRow key={r.id} row={r} p={p} /> : <FixedRow key={r.id} row={r} />))}</div>
        </section>
      ))}
      <div className="st-grp keys-foot">
        <Row>
          {changed.length > 0 && (
            <button type="button" className="st-btn" onClick={p.onResetAll} data-testid="keys-reset-all">
              {t("key.resetAll")}
            </button>
          )}
          <button type="button" className="st-btn" onClick={p.onSheet} data-testid="keys-sheet-open">
            {t("key.sheet")}
          </button>
        </Row>
      </div>
    </div>
  );
}

/** Why a set was refused, in words. `action` is the row it was for, when the key is not one the person pressed: a Reset's default, which
 *  for a family is written as its first and its last (`⌃1 … ⌃9`). */
export function refusalWords(r: Exclude<SetResult, { ok: true }>, c: Chord, mac: boolean, action?: KeyAction): string {
  const keys = action ? chordLabel(action, c, mac) : chordText(c, mac);
  if (r.why === "taken" && r.by) return t("key.taken", { keys, action: t(ACTION_WORDS[r.by]) });
  if (r.why === "count") return t("key.limit", { n: MAX_KEYS });
  // `digit` is only ever a family's refusal, so it names the modifiers a family takes
  if (r.why === "digit") return t("key.needsDigit", { mods: modsWords(mac, true) });
  // a key the action stands for that is kept, and not the one that was pressed: one of a family's nine (⇧⌘7 pressed, ⇧⌘3 is macOS's
  // screenshot), which the person is told, with that it is this action's too
  const kept = r.chord && !sameChord(r.chord, c) ? chordText(r.chord, mac) : null;
  if (kept && r.why === "system") return t("key.reserved.shared", { keys: kept });
  return t(`key.reserved.${r.why}` as Key, { keys: kept ?? keys });
}

/** Whether a key pressed while a row waits is left to the button that has the focus: an unmodified Enter or Space, which presses a
 *  button (Use it here instead, Cancel, Change) and could never be a key to set, since a key needs ⌘, Ctrl or ⌥ (or is an F key). Any
 *  other press, ⌘Enter and Shift+Space among them, is the key the person is setting. */
export function leavesToButton(e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; target: EventTarget | null }): boolean {
  if ((e.key !== "Enter" && e.key !== " ") || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  return !!(e.target as Element | null)?.closest?.("button");
}

type Pressed = Parameters<typeof chordFromEvent>[0];

/** What a key pressed while `rec` waits comes to: Esc cancels, a lone modifier waits for the key, a press that cannot be a key, or a
 *  key that is refused, says why (the key to use here instead too, when that can be offered), and a key that is accepted is set. A
 *  key another action has as one of its own can be used here instead (`canTakeKey`); a family's nine, a family taking, and the lane
 *  switcher's chord with Shift added, which the switcher has only because it stands for it, cannot. */
export function recordPress(rec: Recording, e: Pressed, mac: boolean): { to: "keep" | "cancel" | "done" } | { to: "refused"; note: Note } {
  if (e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) return { to: "cancel" };
  if (["Meta", "Control", "Alt", "Shift"].includes(e.key)) return { to: "keep" };
  const refused = (text: string, take?: Chord): { to: "refused"; note: Note } => ({ to: "refused", note: { action: rec.action, kind: "refused", text, ...(take ? { take } : {}) } });
  const c = chordFromEvent(e);
  if (!c) return refused(t("key.needsMod", { mods: modsWords(mac, isFamily(rec.action)) }));
  const r = rec.add ? addKey(rec.action, c, mac) : setKeys(rec.action, [c], mac);
  if (r.ok) return { to: "done" };
  return refused(refusalWords(r, c, mac), r.why === "taken" && canTakeKey(rec.action, c, mac) ? c : undefined);
}

export function ShortcutsPage() {
  const mac = isMac();
  const keys = useKeys();
  const [recording, setRecording] = useState<Recording | null>(null);
  const [note, setNote] = useState<Note | null>(null);

  // the key sheet's Change (or its link) lands here: the action's row comes to the middle with its Change focused, or the page's head
  useEffect(() => {
    const go = () => {
      const what = takeKeysFocus();
      if (!what) return;
      if (what === "list") {
        document.querySelector('[data-testid="keyboard-head"]')?.scrollIntoView?.({ block: "start" });
        return;
      }
      const row = document.querySelector<HTMLElement>(`[data-testid="keys-${what}"]`);
      row?.closest(".st-row")?.scrollIntoView?.({ block: "center" });
      row?.querySelector<HTMLElement>('[data-testid="keys-change"]')?.focus({ preventScroll: true });
    };
    go();
    return onKeysFocus(go);
  }, []);

  useEffect(() => {
    if (!recording) return;
    setKeysRecording(true);
    // first in line: the keys pressed are the keys being set, and nothing else takes them
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab" || leavesToButton(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const out = recordPress(recording, e, mac);
      if (out.to === "refused") setNote(out.note);
      else if (out.to !== "keep") {
        setNote(null);
        setRecording(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      setKeysRecording(false);
    };
  }, [recording, mac]);

  return (
    <ShortcutsView
      groups={sheetGroups(keys, mac)}
      keys={keys}
      defaults={defaultKeys(mac)}
      mac={mac}
      recording={recording}
      note={note}
      onChange={(a) => {
        setNote(null);
        setRecording((now) => (now?.action === a && !now.add ? null : { action: a, add: false }));
      }}
      onAdd={(a) => {
        setNote(null);
        setRecording((now) => (now?.action === a && now.add ? null : { action: a, add: true }));
      }}
      onRemove={(a, c) => {
        setNote(null);
        removeKey(a, c, mac);
      }}
      onReset={(a) => {
        // a default that another action has now is not given back: the row says which, and the person gives it up there first
        const r = resetKeys(a, mac);
        setNote(r.ok || !r.chord ? null : { action: a, kind: "refused", text: refusalWords(r, r.chord, mac, a) });
      }}
      onResetAll={() => {
        setNote(null);
        setRecording(null);
        resetKeys();
      }}
      onTake={() => {
        if (!recording || !note?.take) return;
        const c = note.take;
        // the action that has the key now, said afterwards so the key is not lost track of
        const from = takenBy(keys, recording.action, c);
        const r = takeKey(recording.action, c, mac, !recording.add);
        if (r.ok) {
          setNote({ action: recording.action, kind: "done", text: t("key.tookFrom", { keys: chordText(c, mac), action: from ? t(ACTION_WORDS[from]) : "" }) });
          setRecording(null);
        } else setNote({ action: recording.action, kind: "refused", text: refusalWords(r, c, mac) });
      }}
      onSheet={() => openKeySheet()}
    />
  );
}
