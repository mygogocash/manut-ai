// Move it out, on the Code page's note about keys found in Kit's changes (items 293b and 293c; `docs/code-editor.md`,
// "Kit needing a secret, and a key moved out of the code"). The press asks the shell about the file; its answer is shown
// as the ask itself, naming the exact file, line(s) and variable(s), with each line as it is (every key masked) and as
// it will be. Move it out settles the ask once through approval-core (`secretMove.ts`); Cancel withdraws it. Changed
// names open a new ask, with the old one withdrawn.
//
// `MoveOutView` takes everything it shows as props and uses no hooks (its name field(s) are read on submit), so a test
// can draw it; `MoveOut` holds the steps.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { t, type Key } from "../i18n";
import { answerMoveAsk, askItems, getSecretMover, movedNames, openMoveAsk, useMovedVersion, withdrawMoveAsk, type MoveAsk } from "./secretMove";

/** The shell's refusals the note has words of its own for; any other says the file is as it was. */
const WHY = ["unsupported", "no_key", "not_quoted", "changed", "bad_name", "already_kept"] as const;
const whyKey = (code: string): Key => ((WHY as readonly string[]).includes(code) ? (`kit.move.why.${code}` as Key) : "kit.move.why.other");

export interface MoveOutProps {
  file: string;
  /** The waiting ask, shown as the question. */
  ask: MoveAsk | null;
  /** The variable name(s) the key(s) were moved to the keychain as, once settled. */
  moved: string | readonly string[] | null;
  /** The shell's or approval-core's refusal, or null. */
  why: string | null;
  busy: boolean;
  onStart: () => void;
  onRename: (name: string | string[]) => void;
  onYes: () => void;
  onCancel: () => void;
}

export function MoveOutView({ file, ask, moved, why, busy, onStart, onRename, onYes, onCancel }: MoveOutProps) {
  const movedList = typeof moved === "string" ? (moved ? [moved] : []) : (moved ?? []);
  if (movedList.length > 0)
    return (
      <p className="mut" role="status" data-testid="kit-move-done">
        {movedList.length === 1 ? t("kit.move.done", { name: movedList[0]! }) : t("kit.move.doneMany", { n: movedList.length, names: movedList.join(", ") })}
      </p>
    );
  const items = ask ? askItems(ask) : [];
  const multi = items.length > 1;
  const rename = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    if (!multi) {
      const name = data.get("name");
      if (typeof name === "string" && name.trim() && name.trim() !== ask?.name) onRename(name.trim());
      return;
    }
    const next = items.map((item, i) => {
      const raw = data.get(`name-${i}`);
      return typeof raw === "string" ? raw.trim() : item.name;
    });
    if (next.every((n) => n.length > 0) && next.some((n, i) => n !== items[i]?.name)) onRename(next);
  };
  return (
    <div data-testid="kit-move">
      {!ask && (
        <button type="button" className="lk" disabled={busy} onClick={onStart} data-testid="kit-move-start">
          {t("kit.move.start")}
        </button>
      )}
      {ask && !multi && (
        <div role="group" aria-label={t("kit.move.start")} data-testid="kit-move-ask">
          <p data-testid="kit-move-question">{t("kit.move.ask", { file: ask.file, line: ask.line, name: ask.name })}</p>
          <pre className="mono kit-move-line" data-testid="kit-move-before">
            {ask.before}
          </pre>
          <pre className="mono kit-move-line" data-testid="kit-move-after">
            {ask.after}
          </pre>
          <form className="rowl" onSubmit={rename} data-testid="kit-move-name-form">
            <input name="name" defaultValue={ask.name} key={ask.id} spellCheck={false} autoComplete="off" aria-label={t("kit.move.name")} className="mono grow" data-testid="kit-move-name" />
            <button type="submit" className="lk" disabled={busy} data-testid="kit-move-rename">
              {t("kit.move.rename")}
            </button>
          </form>
          <p className="mut">{t("kit.move.note", { name: ask.name })}</p>
          <div className="rowl">
            <button type="button" className="lk" disabled={busy} onClick={onYes} data-testid="kit-move-yes">
              {t("kit.move.yes")}
            </button>
            <button type="button" className="lk" onClick={onCancel} data-testid="kit-move-cancel">
              {t("kit.move.cancel")}
            </button>
          </div>
        </div>
      )}
      {ask && multi && (
        <div role="group" aria-label={t("kit.move.start")} data-testid="kit-move-ask">
          <p data-testid="kit-move-question">{t("kit.move.askMany", { n: items.length, file: ask.file })}</p>
          <form onSubmit={rename} data-testid="kit-move-name-form">
            {items.map((item, i) => (
              <div key={`${ask.id}-${i}`} data-testid="kit-move-item">
                <p className="mut">{t("kit.move.itemLine", { line: item.line, name: item.name })}</p>
                <pre className="mono kit-move-line" data-testid="kit-move-before">
                  {item.before}
                </pre>
                <pre className="mono kit-move-line" data-testid="kit-move-after">
                  {item.after}
                </pre>
                <div className="rowl">
                  <input
                    name={`name-${i}`}
                    defaultValue={item.name}
                    key={`${ask.id}-${i}`}
                    spellCheck={false}
                    autoComplete="off"
                    aria-label={t("kit.move.name")}
                    className="mono grow"
                    data-testid={`kit-move-name-${i}`}
                  />
                </div>
              </div>
            ))}
            <div className="rowl">
              <button type="submit" className="lk" disabled={busy} data-testid="kit-move-rename">
                {t("kit.move.renameMany")}
              </button>
            </div>
          </form>
          <p className="mut">{t("kit.move.noteMany", { names: items.map((i) => i.name).join(", ") })}</p>
          <div className="rowl">
            <button type="button" className="lk" disabled={busy} onClick={onYes} data-testid="kit-move-yes">
              {t("kit.move.yesMany", { n: items.length })}
            </button>
            <button type="button" className="lk" onClick={onCancel} data-testid="kit-move-cancel">
              {t("kit.move.cancel")}
            </button>
          </div>
        </div>
      )}
      {why && (
        <p className="mut" role="alert" data-testid="kit-move-why">
          {t(whyKey(why), { file })}
        </p>
      )}
    </div>
  );
}

/** Move it out for `file` (as Kit's change named it) in the session's folder `folder`. */
export function MoveOut({ folder, file }: { folder: string; file: string }) {
  useMovedVersion();
  const [ask, setAsk] = useState<MoveAsk | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // the ask on screen, so one left open when the note goes is taken back and a later answer moves nothing
  const open = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (open.current) void withdrawMoveAsk(open.current);
    },
    [],
  );
  const start = async (name?: string | string[]) => {
    setBusy(true);
    setWhy(null);
    if (open.current) await withdrawMoveAsk(open.current);
    open.current = null;
    setAsk(null);
    try {
      const a = await getSecretMover().ask(folder, file, name);
      await openMoveAsk(a, folder);
      open.current = a.id;
      setAsk(a);
    } catch (e) {
      setWhy(e instanceof Error ? e.message : "failed");
    } finally {
      setBusy(false);
    }
  };
  const yes = async () => {
    if (!ask) return;
    setBusy(true);
    const got = await answerMoveAsk(ask.id, true);
    open.current = null;
    setAsk(null);
    setBusy(false);
    if (!got.ok) setWhy(got.refused);
  };
  const cancel = async () => {
    const id = open.current;
    open.current = null;
    setAsk(null);
    setWhy(null);
    if (id) await withdrawMoveAsk(id);
  };
  const done = movedNames(folder, file);
  return (
    <MoveOutView
      file={file}
      ask={ask}
      moved={done.length ? done : null}
      why={why}
      busy={busy}
      onStart={() => void start()}
      onRename={(name) => void start(name)}
      onYes={() => void yes()}
      onCancel={() => void cancel()}
    />
  );
}
