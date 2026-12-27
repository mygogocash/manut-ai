// Settings > Appearance (a page of its own in the window's You group since item 326; it was a part of General): theme, bubble
// style, text size, chat width and colours, with a live preview. The colours
// are the brand's look or a theme of the person's own (item 99b: the owner chose full themes on 27 Nov 2026, lifting item
// 85i's "no accent for the person to pick"): one made from the look in force and edited here, or one imported from a VS
// Code theme file. Every choice only changes how manut looks on this computer (saved in localStorage); nothing goes to
// Hermes. A theme whose body or second-line text would read under 4.5 to 1 on one of its backgrounds is refused with the
// ratio and the background (src/theme/themes.ts), when it is imported and on every change.
import { useRef, useState } from "react";
import { useStore, BUBBLE_STYLES, CHAT_WIDTHS, type BubbleStyle, type ChatWidth, type FontChoice, type Look, type TextSize, type Theme } from "../state/store";
import { useReducedMotion, useResolvedTheme } from "../app/theme";
import { Modes, Toggle } from "./window/controls";
import { keptThrough } from "./window/kept";
import { t, tx, type Key } from "../i18n";
import { ratioText } from "../theme/colour";
import { freeName, MAX_THEMES, newThemeId, putTheme, removeTheme, themeBehind, useThemes } from "../theme/library";
import { BRAND_ID, cleanName, copyOf, editKind, fullColors, kindsOf, ROLE_TOKEN, ROLES, withColour, type Band, type Kind, type Role, type Shortfall, type UserTheme } from "../theme/themes";
import { importVsCode, VSCODE_MAX_BYTES, type ImportRefusal } from "../theme/vscode";
import { SavedRow } from "./window/SavedRow";
import { useRowSave } from "./window/rowSave";
import { composing } from "../lib/ime";

const BUBBLE_NAME: Record<BubbleStyle, Key> = { soft: "look.soft", solid: "look.solid", open: "look.open" };
const BUBBLE_HINT: Record<BubbleStyle, Key> = { soft: "look.softHint", solid: "look.solidHint", open: "look.openHint" };
// in the order the drawing has them: System, Light, Dark
const THEMES: { value: Theme; label: Key }[] = [
  { value: "system", label: "look.system" },
  { value: "light", label: "look.light" },
  { value: "dark", label: "look.dark" },
];
/** What a screen reader is told once a theme is chosen (the flow: "The change is announced: 'Dark theme'"). */
const THEME_SAID: Record<Theme, Key> = { system: "look.saidSystem", light: "look.saidLight", dark: "look.saidDark" };
const SIZES: { value: TextSize; label: Key }[] = [
  { value: "small", label: "look.small" },
  { value: "medium", label: "look.medium" },
  { value: "large", label: "look.large" },
  { value: "largest", label: "look.largest" },
];
const WIDTH_NAME: Record<ChatWidth, Key> = { narrow: "look.narrow", medium: "look.medium", wide: "look.wide" };
const FONT_NAME: { value: FontChoice; label: Key }[] = [
  { value: "manut", label: "look.fontManut" },
  { value: "system", label: "look.fontSystem" },
  { value: "geist", label: "look.fontGeist" },
  { value: "serif", label: "look.fontSerif" },
];
const opts = <V extends string>(list: { value: V; label: Key }[]) => list.map((o) => ({ value: o.value, label: t(o.label) }));

const BAND_WORD: Record<Band, Key> = {
  "--main": "look.band.main",
  "--side": "look.band.side",
  "--aui-surface": "look.band.surface",
  "--aui-overlay": "look.band.overlay",
  "--soft": "look.band.soft",
  "--aui-subtle": "look.band.subtle",
  "--hov": "look.band.hov",
};

/** Why text misses the rule, in words: which text, the ratio and the background. */
export const shortfallWords = (s: Shortfall): string =>
  t(s.what === "text" ? "look.why.text" : "look.why.muted", { ratio: ratioText(s.ratio), band: t(BAND_WORD[s.band]) });

/** Why a theme was not imported or kept, in words. */
export function refusalWords(why: ImportRefusal | { kind: "read" } | { kind: "many" }): string {
  switch (why.kind) {
    case "big":
      return t("look.why.big");
    case "parse":
      return t("look.why.parse");
    case "noColors":
      return t("look.why.noColors");
    case "noBackground":
      return t("look.why.noBackground");
    case "read":
      return t("look.why.read");
    case "many":
      return t("look.why.many", { n: MAX_THEMES });
    case "contrast":
      return shortfallWords(why.why);
  }
}

const ROLE_NAME: Record<Role, Key> = {
  background: "look.role.background",
  side: "look.role.side",
  text: "look.role.text",
  muted: "look.role.muted",
  accent: "look.role.accent",
  line: "look.role.line",
};
const ROLE_HINT: Record<Role, Key> = {
  background: "look.role.backgroundHint",
  side: "look.role.sideHint",
  text: "look.role.textHint",
  muted: "look.role.mutedHint",
  accent: "look.role.accentHint",
  line: "look.role.lineHint",
};

type Note = { text: string; bad: boolean } | null;

export function Appearance() {
  const s = useStore();
  const look = s.ui.look;
  const mode = useResolvedTheme(s.ui.theme);
  const reduced = useReducedMotion();
  const themes = useThemes();
  const picked = themes.find((th) => th.id === look.palette) ?? null;
  const [note, setNote] = useState<Note>(null);
  // the theme just chosen, in words, for a screen reader: the segmented switch shows the change to the eye, and this says it to the ear
  const [said, setSaid] = useState("");
  const file = useRef<HTMLInputElement>(null);

  /** Draw a theme (null: the brand's). A theme of one kind is drawn in it, so the app's Theme follows it there. Says whether every choice
   *  it made was written to this computer, for a row that says "Saved" (the colours); Make a theme and the import say nothing of the kind
   *  and ignore it, and the theme they made is drawn for the run either way. */
  const show = (th: UserTheme | null): boolean => {
    const palette = s.setLook({ palette: th ? th.id : BRAND_ID });
    const kinds = th ? kindsOf(th) : [];
    const theme = kinds.length === 1 && kinds[0] !== mode ? s.setTheme(kinds[0]) : true;
    return palette && theme;
  };
  /** Change part of the look through its row: when this computer would not keep it, the look goes back to what it was and the row says
   *  so, as for every setting this computer would not keep, and never "Saved" for a choice that the next start will not have. */
  const setLook = (change: Partial<Look>, back: Partial<Look>) =>
    keptThrough(
      () => s.setLook(change),
      () => s.setLook(back),
    );
  const keep = (th: UserTheme, done: string) => {
    const r = putTheme(th);
    if (!r.ok) return setNote({ text: t("look.notChanged", { why: refusalWords({ kind: r.why === "many" ? "many" : "parse" }) }), bad: true });
    show(th);
    setNote({ text: done, bad: false });
  };
  const make = () => {
    const name = freeName(picked ? t("look.copyName", { name: picked.name }) : t("look.mine"));
    keep(copyOf(picked, newThemeId(), name), t("look.made", { name }));
  };
  const bring = async (f: File | undefined) => {
    if (!f) return;
    const refuse = (why: Parameters<typeof refusalWords>[0]) => setNote({ text: t("look.notImported", { why: refusalWords(why) }), bad: true });
    // the size first, so a file that is not a theme is never read whole
    if (f.size > VSCODE_MAX_BYTES) return refuse({ kind: "big" });
    let text: string;
    try {
      text = await f.text();
    } catch {
      return refuse({ kind: "read" });
    }
    const r = importVsCode(text, f.name);
    if (!r.ok) return refuse(r.why);
    const name = freeName(r.theme.name);
    const th: UserTheme = { id: newThemeId(), name, from: "vscode", [r.theme.kind]: r.theme.colors, ...(r.theme.term ? { term: r.theme.term } : {}) };
    if (themes.length >= MAX_THEMES) return refuse({ kind: "many" });
    keep(th, t("look.imported", { name, n: r.theme.read }));
  };

  const only = picked && kindsOf(picked).length === 1 ? kindsOf(picked)[0] : null;
  return (
    <div className="ap" data-testid="appearance">
      <div className="ap-preview" aria-hidden="true" data-testid="appearance-preview">
        <div className="msg u">
          <div className="b">{t("look.pvAsk")}</div>
        </div>
        <div className="msg a">
          <div className="b md">
            <p>{tx("look.pvAnswer", { path: <code>/v1/responses</code>, link: <a href="#preview">{t("look.pvLink")}</a> })}</p>
          </div>
        </div>
        <div className="ap-pv-foot">
          <span className="ap-pv-chip">/plan</span>
          <span className="ap-pv-dot" />
          <span className="ap-pv-send">↑</span>
        </div>
      </div>

      <div className="st-grp">
        <SavedRow title={t("look.theme")} hint={t("look.themeHint")}>
          <Modes
            label={t("look.theme")}
            value={s.ui.theme}
            options={opts(THEMES)}
            onChange={(v) => {
              keptThrough(
                () => s.setTheme(v as Theme),
                () => s.setTheme(s.ui.theme),
              );
              // said only for a theme that was kept: one that was not has gone back, and the row says so
              setSaid(t(THEME_SAID[v as Theme]));
            }}
            testId="theme-seg"
          />
          {/* said once the theme is chosen: a polite live region that is already there, empty, so it is announced */}
          <span className="k-vh" role="status" data-testid="theme-said">
            {said}
          </span>
        </SavedRow>
        <SavedRow title={t("look.bubbles")} hint={t(BUBBLE_HINT[look.bubbles])} hintTestId="bubbles-hint">
          <Modes
            label={t("look.bubbles")}
            value={look.bubbles}
            options={BUBBLE_STYLES.map((b) => ({ value: b, label: t(BUBBLE_NAME[b]) }))}
            onChange={(b) => setLook({ bubbles: b as BubbleStyle }, { bubbles: look.bubbles })}
            testId="bubbles-seg"
          />
        </SavedRow>
        <SavedRow title={t("look.size")} hint={t("look.sizeHint")}>
          <Modes
            label={t("look.size")}
            value={look.text}
            options={opts(SIZES)}
            onChange={(v) => setLook({ text: v as TextSize }, { text: look.text })}
            arrows
            testId="text-seg"
          />
        </SavedRow>
        <SavedRow title={t("look.width")} hint={t("look.widthHint")}>
          <Modes
            label={t("look.width")}
            value={look.width}
            options={CHAT_WIDTHS.map((w) => ({ value: w, label: t(WIDTH_NAME[w]) }))}
            onChange={(v) => setLook({ width: v as ChatWidth }, { width: look.width })}
            testId="width-seg"
          />
        </SavedRow>
        {/* The interface font (item 99e, updated for New Look N2): Manut first, then the computer's own, Geist, or Source Serif; applied app-wide through <html data-font>. */}
        <SavedRow title={t("look.font")} hint={t("look.fontHint")}>
          <Modes
            label={t("look.font")}
            value={look.font}
            options={opts(FONT_NAME)}
            onChange={(v) => setLook({ font: v as FontChoice }, { font: look.font })}
            testId="font-seg"
          />
        </SavedRow>
        {/* Faces move (item 322). While the system asks for less motion no face moves whatever is saved here, so the switch
            shows off and cannot be turned on, and its line says why; the saved choice comes back when that is turned off.
            It is a row that saves like its neighbours (item 326): choosing says "Saved". */}
        <SavedRow title={t("look.faces")} hint={t(reduced ? "look.facesReduced" : "look.facesHint")} hintTestId="faces-hint">
          <Toggle
            on={look.faces === "move" && !reduced}
            label={t("look.faces")}
            disabled={reduced}
            onChange={(on) => setLook({ faces: on ? "move" : "still" }, { faces: look.faces })}
            testId="faces-move"
          />
        </SavedRow>
        <SavedRow title={t("look.colours")} hint={t(only === "dark" ? "look.onlyDark" : only === "light" ? "look.onlyLight" : "look.coloursHint")} hintTestId="colours-hint">
          <ColoursSelect
            value={picked ? picked.id : BRAND_ID}
            themes={themes}
            onPick={(id) => {
              setNote(null);
              // the colours and the theme as they are, for a choice that this computer would not keep: `show` can change both
              const was = { palette: look.palette, theme: s.ui.theme };
              keptThrough(
                () => show(themes.find((th) => th.id === id) ?? null),
                () => {
                  s.setLook({ palette: was.palette });
                  s.setTheme(was.theme);
                },
              );
            }}
          />
        </SavedRow>
        <div className="st-row ap-acts">
          {note ? (
            <span className={`ap-note${note.bad ? " bad" : ""}`} role={note.bad ? "alert" : "status"} data-testid="theme-note">
              {note.text}
            </span>
          ) : (
            <span />
          )}
          <div className="st-pair">
            <button type="button" className="st-btn" onClick={make} data-testid="theme-make">
              {t("look.make")}
            </button>
            <button type="button" className="st-btn" onClick={() => file.current?.click()} data-testid="theme-import">
              {t("look.import")}
            </button>
            <input
              ref={file}
              type="file"
              accept=".json,.jsonc,application/json"
              hidden
              data-testid="theme-file"
              onChange={(e) => {
                void bring(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
        </div>
        {picked && (
          <ThemeEditor
            key={picked.id}
            theme={picked}
            mode={mode}
            onDeleted={() => {
              removeTheme(picked.id);
              s.setLook({ palette: BRAND_ID });
              setNote({ text: t("look.deleted", { name: picked.name }), bad: false });
            }}
          />
        )}
      </div>
    </div>
  );
}

/** The colours' select: it reports its change to its row (window/rowSave.ts), so the row says "Saved". */
function ColoursSelect({ value, themes, onPick }: { value: string; themes: readonly UserTheme[]; onPick: (id: string) => void }) {
  const run = useRowSave();
  return (
    <select className="dev-in" value={value} aria-label={t("look.colours")} onChange={(e) => run(() => onPick(e.currentTarget.value))} data-testid="theme-pick">
      <option value={BRAND_ID}>{t("look.brand")}</option>
      {themes.map((th) => (
        <option key={th.id} value={th.id}>
          {th.name}
        </option>
      ))}
    </select>
  );
}

/** The name of the person's own theme. Like every text field of Settings it saves on Enter (which keeps the keyboard in the field, see
 *  its `onKeyDown`) or when it is left, and its row says "Saved".
 *  Two things can go wrong, and the row says which (item 326):
 *   - the library refuses the name (before, the field kept showing it): "Couldn't save" with the reason, and the old name is back in the field;
 *   - the library takes the name but could not write its copy on this computer (`putTheme`'s `kept`): the name is in force for this run,
 *     so the field keeps it, and the row says "Couldn't save. This computer would not keep it. Try again.", as for every setting this
 *     computer would not keep, and not "Saved" for a name that the next start will not have (CodeRabbit on #478). Enter again, or
 *     leaving the field again, is that try: the library holds the name already, so without it the same name would look like no change.
 *     The library is what remembers that its copy is behind (`themeBehind`), not this field, so the try is still there when the window
 *     was closed and opened again, which draws the field anew (CodeRabbit on #478).
 *  The editor is drawn again for each theme (its key) and only this field renames it, so the field holds the name. */
function ThemeNameField({ theme }: { theme: UserTheme }) {
  const run = useRowSave();
  const [name, setName] = useState(theme.name);
  const rename = () => {
    const next = cleanName(name);
    // the same name is no change, unless the library holds it and its copy on this computer does not have it: that is a try to write it again
    if (!next || (next === theme.name && !themeBehind(theme.id))) return setName(theme.name);
    setName(next);
    // a refusal changed nothing, so the old name goes back; a name that was taken and not kept stays, since it is the one the app now uses
    let refused = false;
    run(
      () => {
        const r = putTheme({ ...theme, name: next });
        if (!r.ok) {
          refused = true;
          throw new Error(refusalWords({ kind: r.why === "many" ? "many" : "parse" }));
        }
        if (!r.kept) throw new Error(t("set.saveNotKept"));
      },
      () => {
        if (refused) setName(theme.name);
      },
    );
  };
  return (
    <input
      className="dev-in"
      value={name}
      maxLength={60}
      aria-label={t("look.name")}
      onChange={(e) => setName(e.currentTarget.value)}
      onBlur={rename}
      onKeyDown={(e) => {
        // A key that only steers an input method (the Enter that commits a word, the Esc that cancels it) is the method's: neither saves
        // the name nor puts the old one back, so a draft is not lost to the Esc of a Japanese, Korean or Chinese keyboard (CodeRabbit on #478)
        if (composing(e)) return;
        // Enter saves where the keyboard is and does not leave the field. A field that blurs itself gives the keyboard to the page's body,
        // which is outside the Settings window, and the window's Tab and Esc only hear keys that come from inside it: after the Enter, Esc
        // would not close it and Tab would walk off into the app behind it (CodeRabbit on #478). Leaving the field later finds the name
        // saved already and does nothing, except when the copy was not written, where it is the try that the row asks for.
        if (e.key === "Enter") rename();
        // A name that was changed takes the Esc to put the old one back; one that was not has nothing to undo, so the Esc goes
        // on to the Settings window, which closes (item 326).
        if (e.key === "Escape" && name !== theme.name) {
          e.preventDefault();
          setName(theme.name);
        }
      }}
      data-testid="theme-name"
    />
  );
}

/** The person's own theme: its name, its six main colours for the kind being changed, and Delete. */
function ThemeEditor({ theme, mode, onDeleted }: { theme: UserTheme; mode: Kind; onDeleted: () => void }) {
  const kind = editKind(theme, mode);
  const full = fullColors(kind, theme[kind] ?? {});
  const [asking, setAsking] = useState(false);
  return (
    <div className="ap-edit" data-testid="theme-editor" data-kind={kind}>
      <SavedRow title={t("look.name")} hint={kindsOf(theme).length > 1 ? t(kind === "dark" ? "look.editsDark" : "look.editsLight") : t("look.nameHint")}>
        <ThemeNameField theme={theme} />
      </SavedRow>
      {ROLES.map((role) => (
        <ColourRow key={role} theme={theme} kind={kind} role={role} value={full[ROLE_TOKEN[role]]} />
      ))}
      <div className="st-row">
        {asking ? (
          <>
            <div className="st-k">
              <b>{t("look.deleteAsk", { name: theme.name })}</b>
            </div>
            <div className="st-pair">
              <button type="button" className="st-btn" onClick={() => setAsking(false)} data-testid="theme-delete-no">
                {t("look.deleteNo")}
              </button>
              <button type="button" className="st-btn danger" onClick={onDeleted} data-testid="theme-delete-yes">
                {t("look.deleteYes")}
              </button>
            </div>
          </>
        ) : (
          <>
            <span />
            <button type="button" className="st-btn danger" onClick={() => setAsking(true)} data-testid="theme-delete">
              {t("look.delete")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** One main colour. A pick that would put text under the rule is refused: the theme keeps its colour, and the row says why
 *  until a pick is kept. The field shows the pick being made until it leaves the field, then the theme's colour again. */
function ColourRow({ theme, kind, role, value }: { theme: UserTheme; kind: Kind; role: Role; value: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  const change = (v: string) => {
    setDraft(v);
    const r = withColour(theme, kind, role, v);
    if (!r.ok) return setWhy(t("look.notChanged", { why: shortfallWords(r.why) }));
    setWhy(null);
    putTheme(r.theme);
  };
  return (
    <div className="st-row">
      <div className="st-k">
        <b>{t(ROLE_NAME[role])}</b>
        {why ? (
          <span className="dev-err" role="alert" data-testid={`theme-err-${role}`}>
            {why}
          </span>
        ) : (
          <span>{t(ROLE_HINT[role])}</span>
        )}
      </div>
      <div className="st-v">
        <input
          type="color"
          className="ap-colour"
          value={draft ?? value}
          aria-label={t(ROLE_NAME[role])}
          onChange={(e) => change(e.currentTarget.value)}
          onBlur={() => setDraft(null)}
          data-testid={`theme-colour-${role}`}
        />
      </div>
    </div>
  );
}
