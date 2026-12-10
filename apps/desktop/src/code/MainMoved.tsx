// "main changed while Kit worked. 1 file needs both changes." with the files, Let Kit merge and Show me both (the canvas's
// StatesCodeDev board, "The main branch moved"): the Code page's note for a lane that started from a branch that has since
// changed the files the lane changed. It sits on the lane's own row in the Lanes band, read for that lane's own base
// (`base`) while the folder is on its branch; a folder that no lane's row covers (a session with no branch of its own) keeps
// it under Kit's dial, read for the project's default base. `MainMovedView` takes everything it shows as props and uses no
// hooks, so a test can draw it; `MainMoved` reads the git and sends the ask, to the row's own lane first (`lane`).
import "./kit.css";
import { Button } from "@manut/ui-kit";
import { useEffect, useState, useRef } from "react";
import { t } from "../i18n";
import { DiffView } from "../chat/activity/Work";
import { getHost } from "../sessions/host";
import { getSessions } from "../sessions/sessions";
import { getStore } from "../state/store";
import { askKit } from "./askKit";
import { mergeAsk, readSides, type Moved, type Side, type SideFile } from "./moved";
import { useMoved } from "./useMoved";

/** The files named under the line; past this many the rest are counted. */
export const LISTED = 20;

/** Where Show me both is: closed, being read, read, or not readable now. */
export type Both = { state: "closed" } | { state: "loading" } | { state: "failed" } | { state: "open"; sides: Side[] };

export interface MainMovedProps {
  moved: Moved;
  both: Both;
  onMerge: () => void;
  onShow: () => void;
  /** The open lane's box (item 353): the line and the two buttons share a row and the explaining note is left out, so the box leaves the chat
   *  its room. The files and the two sides are as in the card. */
  compact?: boolean;
  /** The box sits on a lane's card on the Board (item 358). A lane card never holds more than one primary button
   *  (`docs/design/redesign/flows/code.md`, "Edge cases"), and a card's one primary is the step the card itself wants of the person
   *  (Put up for review's yes, once it is open), so here Let Kit merge is a secondary button. The open lane's box and the project's note
   *  under the dial are not cards, and keep it primary. */
  card?: boolean;
}

const sideView = (f: SideFile) => (f.binary ? <p className="mut">{t("kit.moved.binary")}</p> : f.lines.length ? <DiffView files={[f]} /> : <p className="mut">—</p>);

export function MainMovedView({ moved, both, onMerge, onShow, compact = false, card = false }: MainMovedProps) {
  const shown = moved.files.slice(0, LISTED);
  const rest = moved.files.length - shown.length;
  const open = both.state !== "closed";
  const buttons = (
    <div className="chips">
      <Button kind={card ? "secondary" : "primary"} onClick={onMerge} testId="kit-moved-merge">
        {t("kit.moved.merge")}
      </Button>
      <Button aria-expanded={open} onClick={onShow} testId="kit-moved-show">
        {open ? t("kit.moved.hide") : t("kit.moved.show")}
      </Button>
    </div>
  );
  return (
    <div className={`banner kitm${compact ? " kitm-compact" : ""}`} data-testid="kit-moved">
      <div className={compact ? "kitm-head" : undefined}>
        <p className="kitm-line" data-testid="kit-moved-line">
          {moved.files.length === 1 ? t("kit.moved.one", { base: moved.base }) : t("kit.moved.many", { base: moved.base, n: moved.files.length })}
        </p>
        {compact && buttons}
      </div>
      <ul className="kitm-files mono" data-testid="kit-moved-files">
        {shown.map((f) => (
          <li key={f} title={f}>
            {f}
          </li>
        ))}
        {rest > 0 && <li className="mut">{t("kit.moved.moreFiles", { n: rest })}</li>}
      </ul>
      {!compact && buttons}
      {!compact && <p className="mut">{t("kit.moved.note")}</p>}
      {both.state === "loading" && (
        <p className="mut" role="status" data-testid="kit-moved-loading">
          {t("kit.moved.loading")}
        </p>
      )}
      {both.state === "failed" && (
        <p className="mut" role="alert" data-testid="kit-moved-failed">
          {t("kit.moved.failed")}
        </p>
      )}
      {both.state === "open" && (
        <div className="kitm-both" data-testid="kit-moved-both">
          {both.sides.map((s) => (
            <section key={s.path} className="kitm-pair" data-testid="kit-moved-pair">
              <h4 className="mono">{s.path}</h4>
              <div className="kitm-cols">
                <div data-testid="kit-moved-theirs">
                  <h5>{t("kit.moved.theirs", { base: moved.base })}</h5>
                  {sideView(s.theirs)}
                </div>
                <div data-testid="kit-moved-ours">
                  <h5>{t("kit.moved.ours")}</h5>
                  {sideView(s.ours)}
                </div>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/** `root`: the project's folder, where Let Kit merge finds its lane. `dir`: the folder git is read in, a lane's own working folder
 *  (none: `root`). `base`, `branch`: a lane's own base and the branch it works on (none: the project's default base, and
 *  whichever branch the folder has checked out). `lane`: the session the ask goes to first. `off`: another row shows it. */
export interface MainMovedWhere {
  /** See `MainMovedProps.compact`. */
  compact?: boolean;
  /** See `MainMovedProps.card`. */
  card?: boolean;
  root: string;
  dir?: string;
  base?: string;
  branch?: string;
  lane?: string;
  off?: boolean;
}

/** Let Kit merge, from the note or from a lane row's menu: the ask goes to the lane's own session first (`lane`), and the session opens, so
 *  each step Kit then takes asks through its own card. One function so the two places can never ask differently. */
export function letKitMerge(root: string, moved: Moved, lane?: string): void {
  void askKit(getSessions(), root, mergeAsk(moved), lane).then((a) => getStore().actions.openSession(a.session));
}

export function MainMoved({ root, dir, base, branch, lane, off, compact, card }: MainMovedWhere) {
  // a lane's branch is checked out in its own folder, so git is read there
  const at = dir ?? root;
  const moved = useMoved(at, getHost(), { base, branch, off });
  const [open, setOpen] = useState(false);
  const [both, setBoth] = useState<Both>({ state: "closed" });
  const key = moved ? `${moved.branch}\n${moved.base}\n${moved.files.join("\n")}` : "";

  // Another project, or the state is gone: the two sides close. While they are open they are read again when the files change.
  const gone = moved === null;
  useEffect(() => setOpen(false), [at, gone]);
  // the files as the newest read has them: the effect below follows `key`, their names, not the object a new read makes
  const files = useRef<readonly string[]>([]);
  files.current = moved?.files ?? [];
  useEffect(() => {
    if (!open || gone) {
      setBoth({ state: "closed" });
      return;
    }
    let live = true;
    setBoth((was) => (was.state === "open" ? was : { state: "loading" }));
    void readSides(getHost(), at, [...files.current], base, branch).then(
      (sides) => {
        if (live) setBoth(sides ? { state: "open", sides } : { state: "failed" });
      },
      () => {
        if (live) setBoth({ state: "failed" });
      },
    );
    return () => {
      live = false;
    };
    // `key` stands for `moved`: the files, not the object a new read makes
  }, [open, gone, at, base, branch, key]);

  if (!moved) return null;
  return (
    <MainMovedView
      moved={moved}
      both={both}
      onShow={() => setOpen((o) => !o)}
      onMerge={() => letKitMerge(root, moved, lane)}
      compact={compact}
      card={card}
    />
  );
}
