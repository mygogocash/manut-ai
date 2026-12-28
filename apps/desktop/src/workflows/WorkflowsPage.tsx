// Settings › Workflows (item 77b, the owner's T3 Code Labs screenshot): the switch, "Skipped runs kept", the folder the workflows
// are read from, and each workflow with when it runs, its next run, Run now and its history. A file that is not a workflow is
// listed with why. It is a Settings page, not a page of the side menu: a person who never turns Workflows on sees nothing new
// anywhere else, and the lanes a run starts show where every lane shows, in the Code page's Lanes band.
//
// Item 91: each card shows every step's text in full, with the project's folder and the agent, under "Steps and project". A
// workflow runs only once the person pressed "Allow this workflow to run" there, and only while its file is still that text;
// until then Run now cannot be pressed and the card says why. The press allows the text the card drew (its digest), never the
// file as it may be by the time the press lands.
//
// Item 235: the shell keeps what was allowed (allow.ts). The page kept it in its web storage before, and drops what it finds
// there unread, so above the list it says once, until the person presses OK, why the workflows they allowed before are not
// allowed yet. It names none of them: anything in the page could have written that record.
//
// Item 109: a workflow whose file names a `webhook` says what starts it under Steps and project, and once it is allowed its card
// offers a webhook address (hooks.ts): GitHub's with a secret made here and shown once, Stripe's with the secret Stripe makes,
// pasted in. The address rides the relay link of Settings › Sharing and access, so the card says when that is off, or when
// the server takes no addresses. The secret is held in this page's state only while it is shown, and never stored.
// Item 109b: an address whose secret the server can no longer open (the relay says so) turns every delivery away, so its
// card says so and asks for a secret again: a new one for GitHub, Stripe's own pasted again. A new GitHub secret is
// confirmed to the server only once this page has shown it (`askNewSecret`). Item 109c: it is confirmed from an effect,
// once its panel has committed it to the screen (`ShownSecret`), and one this page was handed but never showed (it closed
// first) is reverted, so the server goes back to the secret GitHub has.
//
// `WorkflowsView` draws a given state so a test can draw each one; `WorkflowsPage` reads the workflows store and acts.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { WorkflowForm } from "./WorkflowForm";
import "./workflows.css";
import "./autoU7.css";
import { t, type Key } from "../i18n";
import { Toggle } from "../pages/kit";
import { Row } from "../settings/DevRow";
import { agentLabel, folderName, type AgentInfo } from "../sessions/agents";
import { getSessions, useSessions } from "../sessions/sessions";
import { getStore, selectAsks, useStore } from "../state/store";
import type { Workflow, WorkflowFile } from "./file";
import { checkRename, saveRemove, saveRename } from "./form";
import { canGoOn, type RunRec } from "./history";
import { getWorkflowsHost, type WriteWhy } from "./host";
import { getHost } from "../sessions/host";
import { standingOf, type Allowances, type Standing } from "./allow";
import { getWorkflows, useWorkflows, type HookRefusal, type HookStopped, type LiveRun, type RunRefusal, type WorkflowsState, type WorkflowsStore } from "./runner";
import { bindingOf, hookAddress, hookKind, stripeSecretOk, type HookBinding, type HookBindings, type HookRoad } from "./hooks";
import { acceptHooksOnlyAndTurnOn, remoteMac, turnHooksOnlyOff, useRemote } from "../remote/state";
import { readRuntimeSetting } from "../runtime/setting";
import { keptOk, useWorkflowSettings, type WorkflowSettings } from "./settings";
import { fileWhyWords, hookRefusalWords, hookStartsWords, nextWords, refusedWords, runLine, standingWords, stepWords, untilWords, whenWords } from "./words";
import { Icon } from "../ui/icons";

/** How many runs each workflow shows; the rest stay kept, within the history's bounds. */
const HISTORY_SHOWN = 10;

/** Item 109c: the keep that gave a new GitHub secret, by address and version, which the panel confirms once it has shown it. */
export type HookShown = { id: string; ask: string };

/** Item 271d: the words for a delete or a rename by what became of the file's webhook address: none (the base key), stopped,
 *  or forgotten here with the relay not reached. */
export const moveKey = (base: "wfform.deleted" | "wfform.renamed", h: HookStopped) => (h === "none" ? base : h === "stopped" ? `${base}.hook` : h === "unsaved" ? `${base}.hookKept` : `${base}.hookLate`) as Key;

/** What a card's webhook panel says now (item 109): GitHub's secret to show once (with the keep that gave it, for a new
 *  secret: item 109c), why a press did not work, or a press under way. */
/** What the card says after Stop: nothing when the removal is kept, and a refusal when this Mac's storage kept the binding,
 *  since the address then stays live here and the relay was not told to drop it. Stop stays on the card as the retry
 *  (CodeRabbit on #750, "say only what is known"). */
// A Stop storage refused is kept apart from the panel notes (a secret update clears those), because the address stays active until a retry works.
export const stopFailedOf = (stopped: HookStopped): boolean => stopped === "unsaved";

export type HookNote = { secret: string; shown?: HookShown } | { why: HookRefusal } | { busy: true };

/** Item 109c: the new GitHub secrets this page was handed and has not yet shown, by version. Each is confirmed once, when its
 *  panel says it has shown it, however often that is said (an effect runs again, or twice under React's strict mode), and
 *  those left when the page closes are reverted: nobody was shown them. */
export class HandedSecrets {
  readonly #waiting = new Map<string, HookShown>();

  hand(shown: HookShown): void {
    this.#waiting.set(shown.ask, shown);
  }

  /** Whether `shown` was still waiting, which it no longer is: true once for each keep. */
  shown(shown: HookShown): boolean {
    return this.#waiting.delete(shown.ask);
  }

  /** Those never shown, which wait no more. */
  left(): HookShown[] {
    const out = [...this.#waiting.values()];
    this.#waiting.clear();
    return out;
  }
}

/** The relay link as webhooks need it: not up ("down": Sharing and access is off, or the link is not connected), up and taking
 *  no addresses (null), or up with the addresses it keeps. */
type RelayHooks = readonly string[] | null | "down";

/** Item 109b: "New secret" on a GitHub address's card. The secret lives only in this page's state, so the server is told the
 *  person holds it (`confirm`), and stops taking the secret before it, only once this page has shown it. Item 109c: the
 *  note hands the panel the keep that gave it (`shown`), and the panel confirms it from an effect once it has committed
 *  the secret to the screen (`ShownSecret`), not here, as the update that would show it is only being made. A person who
 *  opened another Settings page while the server answered was shown nothing, so the keep is reverted (`revert`): the
 *  address goes back to the secret GitHub has, which keeps the card's Ready true, and the rotation is not left half done.
 *  Both name the version this secret was kept under (`ask`), so neither touches a later one. */
export function askNewSecret(
  file: string,
  deps: {
    newHookSecret: WorkflowsStore["newHookSecret"];
    road: HookRoad;
    open: () => boolean;
    note: (file: string, next: HookNote | null) => void;
  },
): Promise<void> {
  deps.note(file, { busy: true });
  return deps.newHookSecret(file, deps.road).then((made) => {
    const shown = made.ok && made.ask !== undefined ? { id: made.id, ask: made.ask } : undefined;
    if (!deps.open() || !made.ok || !made.secret) {
      // kept, but no page will show it
      if (shown) deps.road.revert(shown.id, shown.ask);
      if (deps.open()) deps.note(file, { why: made.ok ? "hook_failed" : made.why });
      return;
    }
    deps.note(file, { secret: made.secret, ...(shown ? { shown } : {}) });
  });
}

/** Item 109c (CodeRabbit on #161): says, once the panel has committed a new GitHub secret to the screen, that the person was
 *  shown it, so the server stops taking the secret before it. An effect runs only after its commit: a render that React
 *  throws away, or that a closing page never commits, says nothing. The page confirms each keep once, however often this
 *  says so (`HandedSecrets`). */
function ShownSecret(props: { shown: HookShown; onShown: (shown: HookShown) => void }) {
  const { shown, onShown } = props;
  useEffect(() => {
    onShown(shown);
  }, [shown, onShown]);
  return null;
}

export interface WorkflowsViewProps {
  settings: WorkflowSettings;
  /** "Skipped runs kept" as typed, which may not be saved yet */
  keptText: string;
  folder: WorkflowsState["folder"];
  files: WorkflowFile[];
  runs: RunRec[];
  live: Record<string, LiveRun>;
  /** the workflows whose run waits on an ask of the person's now */
  waiting: string[];
  /** why a run last did not start, by file */
  refused: Record<string, RunRefusal>;
  /** what the person allowed, by file */
  allowed: Allowances;
  /** item 235: say, until the person presses OK, why the workflows they allowed before wait to be allowed again */
  askAgain: boolean;
  onAskedAgain: () => void;
  agents: AgentInfo[] | null;
  now: number;
  onOn: (on: boolean) => void;
  onKeptText: (text: string) => void;
  onKeptSave: () => void;
  onShowFolder: () => void;
  /** item 271: the form that writes a workflow, when open (`form`), the button that opens it, and the file it last saved */
  form?: ReactNode;
  onNewWorkflow?: () => void;
  /** item 271b: opens the form on this workflow (its Edit button) */
  onEditWorkflow?: (file: string) => void;
  /** item 271c: Rename and Delete on a card; each answers null when done, else the shell's reason. Optional, so a page drawn
   *  without them offers neither. */
  onRenameWorkflow?: (wf: Workflow, to: string) => Promise<WriteWhy | null>;
  onDeleteWorkflow?: (wf: Workflow) => Promise<WriteWhy | null>;
  /** item 271c: what the last delete or rename said, once the shell said it was done */
  note?: string | null;
  savedFile?: string | null;
  /** item 271b: the saved file was an edit, so it must be allowed again */
  savedEdited?: boolean;
  onRunNow: (file: string) => void;
  onOpenLane: (session: string) => void;
  onStopAfter: (file: string) => void;
  /** item 273: the person's answer to the ask step a run waits on: Go on (true) or End the run (false). Optional, so a page
   *  drawn without it offers no answer and the run keeps waiting. */
  onAnswerAsk?: (file: string, go: boolean) => void;
  /** item 272b: go on from the step after the one a stopped run did not send again */
  onGoOn: (file: string, run: string) => void;
  /** item 272b: a run whose ask marker the storage did not keep never goes on, so it shows no button */
  isBarred?: (run: string) => boolean;
  /** "Allow this workflow to run": `digest` is the text the card drew */
  onAllow: (file: string, digest: string) => void;
  onDisallow: (file: string) => void;
  /** item 109: which webhook address starts which workflow file */
  hooks: HookBindings;
  relayHooks: RelayHooks;
  /** item 109b: the addresses whose secret the server can no longer open, as the relay last said */
  unreadableHooks: readonly string[];
  /** the API origin addresses are made at; null where none can be (Practice) */
  origin: string | null;
  /** what each card's webhook panel says now, by file */
  hookNotes: Record<string, HookNote>;
  /** the files whose orphan address could not be stopped; separate from hookNotes so a secret update never clears it */
  stopFailed: Record<string, true>;
  onMakeHook: (file: string) => void;
  onNewHookSecret: (file: string) => void;
  /** item 109c: a panel has shown the new secret of this keep */
  onHookShown: (shown: HookShown) => void;
  onStripeSecret: (file: string, secret: string) => void;
  onStopHook: (id: string, file: string) => void;
  onHookNoteDone: (file: string) => void;
  onCopy: (text: string) => void;
  onOpenSharing: () => void;
  /** item 274: the relay link is on for webhooks alone */
  hooksOnly: boolean;
  /** item 274b: phone sharing is on, so the link already carries webhooks and the webhook-only choice would change nothing */
  phonesOn: boolean;
  /** item 274: the person accepted the webhook-only sheet */
  onHooksOnly: () => void;
  onHooksOnlyOff: () => void;
}

/** The number "Skipped runs kept" holds, or null when it is not one the page takes. */
export const keptOf = (text: string): number | null => {
  const n = /^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : NaN;
  return keptOk(n) ? n : null;
};

function folderHint(f: WorkflowsViewProps["folder"]): string {
  if (f.state === "missing") return t("wf.folder.missing");
  if (f.state === "link") return t("wf.folder.link");
  if (f.state === "unreadable") return t("wf.folder.unreadable");
  return t("wf.folder.hint");
}

/** What a run going now is doing, in a line. */
function liveWords(l: LiveRun, waiting: boolean): string {
  if (l.step < 0) return t("wf.live.starting");
  const at = { step: l.step + 1, steps: l.steps.length };
  // item 273: an ask step says its question in full, and a wait when it ends
  const s = l.steps[l.step];
  if (l.waiting?.kind === "ask" && s?.kind === "ask") return t("wfstep.live.ask", { ...at, text: s.text });
  if (l.waiting?.kind === "wait") return t("wfstep.live.wait", { ...at, at: untilWords(l.waiting.until) });
  return waiting ? t("wf.live.waiting", at) : t("wf.live.step", at);
}

/** "Steps and project": every step's text in full, in order, with the project's folder and the agent, and Allow (or Stop
 *  allowing) under them, so a workflow is allowed only from where its steps are read. Open by itself while the workflow is not
 *  allowed, as the kit's accordion opens (KitMore); the panel stays in the page while closed, only hidden. */
function Look({ wf, standing, agents, onAllow, onDisallow }: { wf: Workflow; standing: Standing; agents: AgentInfo[] | null; onAllow: () => void; onDisallow: () => void }) {
  const [shown, setShown] = useState<boolean | null>(null);
  const open = shown ?? standing !== "allowed";
  const id = useId();
  return (
    <div className="wf-look">
      <button type="button" className="wf-look-h" aria-expanded={open} aria-controls={id} onClick={() => setShown(!open)} data-testid="workflow-look">
        <span>{t("wf.look")}</span>
        <Icon name="chevron-down" className="wf-chev" />
      </button>
      <div id={id} className="wf-look-p" role="region" aria-label={t("wf.look")} hidden={!open} data-testid="workflow-steps">
        {wf.webhook && (
          <p className="wf-sub" data-testid="workflow-trigger">
            {hookStartsWords(wf.webhook)}
          </p>
        )}
        <dl className="wf-facts">
          <dt>{t("wf.look.project")}</dt>
          <dd className="mono" data-testid="workflow-project">
            {wf.project}
          </dd>
          <dt>{t("wf.look.agent")}</dt>
          <dd>{agentLabel(wf.agent, agents)}</dd>
          {wf.level && (
            <>
              <dt>{t("wfstep.level")}</dt>
              <dd data-testid="workflow-level">{`${t(`kit.level.${wf.level}`)} · ${t("wfstep.level.note")}`}</dd>
            </>
          )}
        </dl>
        <ol className="wf-steps">
          {wf.steps.map((s, i) => (
            <li key={i} className={s.kind === "say" ? undefined : "wf-step-flow"} data-testid="workflow-step" data-kind={s.kind}>
              {stepWords(s)}
            </li>
          ))}
        </ol>
        {standing === "allowed" ? (
          <div className="wf-allow">
            <span className="wf-sub">{t("wf.allowed")}</span>
            <button type="button" className="st-btn" onClick={onDisallow} data-testid="workflow-disallow">
              {t("wf.disallow")}
            </button>
          </div>
        ) : (
          <div className="wf-allow">
            <span className="wf-sub">{t("wf.allow.hint")}</span>
            <button type="button" className="st-btn wf-primary" onClick={onAllow} data-testid="workflow-allow">
              {t("wf.allow")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Item 271c: Rename and Delete on a card. Each opens one line under the head: a file name to type, or the question "Delete this
 *  workflow's file?" with the safe answer, Keep, holding the focus. Neither does anything until its second press; the shell
 *  then acts only while the file is still the text the card was drawn from. `onRename` and `onDelete` answer null when it was
 *  done, else the reason it was not. Focus goes back to the button that opened the line on every way it closes except a
 *  success, where the card is gone and the page takes it. */
function CardManage({ wf, files, disabled, onRename, onDelete }: { wf: Workflow; files: readonly WorkflowFile[]; disabled: boolean; onRename: (wf: Workflow, to: string) => Promise<WriteWhy | null>; onDelete: (wf: Workflow) => Promise<WriteWhy | null> }) {
  const [mode, setMode] = useState<"rename" | "delete" | null>(null);
  const [typed, setTyped] = useState(wf.file.replace(/\.json$/, ""));
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<string | null>(null);
  // the latest press: an answer from an earlier press, or one that comes after the card is gone, changes nothing
  const gen = useRef(0);
  const renameBtn = useRef<HTMLButtonElement>(null);
  const deleteBtn = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const keepBtn = useRef<HTMLButtonElement>(null);
  useEffect(
    () => () => {
      gen.current += 1;
    },
    [],
  );
  useEffect(() => {
    if (mode === "rename") inputRef.current?.focus();
    if (mode === "delete") keepBtn.current?.focus();
  }, [mode]);
  const close = (to: "rename" | "delete") => {
    gen.current += 1;
    setBusy(false);
    setBad(null);
    setMode(null);
    // focus first, then the state: the opener is still there
    (to === "rename" ? renameBtn : deleteBtn).current?.focus();
  };
  const open = (m: "rename" | "delete") => {
    // the opener stays pressable while its line is open, so the focus can always return to it; a press then only refocuses
    if (mode === m) {
      (m === "rename" ? inputRef : keepBtn).current?.focus();
      return;
    }
    gen.current += 1;
    setBad(null);
    setBusy(false);
    setTyped(wf.file.replace(/\.json$/, ""));
    setMode(m);
  };
  const check = mode === "rename" ? checkRename(typed, wf.file, files) : null;
  // a name the person has changed says at once why it will not do, since Rename stays unpressable until it is one the shell takes
  const liveBad = check && !check.ok && typed !== wf.file.replace(/\.json$/, "") ? (check.why === "same" ? "wfform.rename.same" : `wfform.err.${check.why}`) : null;
  const run = (m: "rename" | "delete") => {
    if (busy) return;
    let act: Promise<WriteWhy | null>;
    if (m === "rename") {
      if (!check || !check.ok) return;
      act = onRename(wf, check.file);
    } else {
      act = onDelete(wf);
    }
    const mine = ++gen.current;
    setBusy(true);
    setBad(null);
    void act.then((why) => {
      if (gen.current !== mine) return;
      setBusy(false);
      if (why === null) return;
      // `changed`, `missing` and `unwritable` on a card are not about a form, so they have words of their own
      setBad(`${why === "changed" || why === "missing" || why === "unwritable" ? "wfform.move.err." : "wfform.err."}${why}`);
    });
  };
  const key = (m: "rename" | "delete") => (e: { key: string; stopPropagation: () => void }) => {
    if (e.key === "Escape" && !busy) {
      e.stopPropagation();
      close(m);
    }
  };
  return (
    <div className="wf-manage-wrap">
      <div className="wf-manage">
        <button ref={renameBtn} type="button" className="st-btn" disabled={disabled || busy} aria-expanded={mode === "rename"} aria-label={t("wfform.rename.aria", { name: wf.name })} onClick={() => open("rename")} data-testid="workflow-rename">
          {t("wfform.rename")}
        </button>
        <button ref={deleteBtn} type="button" className="st-btn" disabled={disabled || busy} aria-expanded={mode === "delete"} aria-label={t("wfform.delete.aria", { name: wf.name })} onClick={() => open("delete")} data-testid="workflow-delete">
          {t("wfform.delete")}
        </button>
      </div>
      {mode === "rename" && (
        <form
          className="wf-manage"
          data-testid="workflow-rename-form"
          onKeyDown={key("rename")}
          onSubmit={(e) => {
            e.preventDefault();
            run("rename");
          }}
        >
          <label className="wf-step-f">
            <span>{t("wfform.rename.label", { file: wf.file })}</span>
            <input ref={inputRef} type="text" className="dev-in mono" value={typed} disabled={busy} onChange={(e) => (setTyped(e.target.value), setBad(null))} autoComplete="off" spellCheck={false} data-testid="workflow-rename-input" />
          </label>
          <button type="submit" className="st-btn" disabled={busy || !check?.ok} data-testid="workflow-rename-go">
            {t("wfform.rename.go")}
          </button>
          <button type="button" className="st-btn" disabled={busy} onClick={() => close("rename")} data-testid="workflow-rename-cancel">
            {t("wfform.cancel")}
          </button>
          <small className="st-note">{t("wfform.rename.note")}</small>
        </form>
      )}
      {mode === "delete" && (
        <div className="wf-manage" role="group" aria-label={t("wfform.delete.aria", { name: wf.name })} onKeyDown={key("delete")} data-testid="workflow-delete-ask">
          <span className="st-note">{t("wfform.delete.ask", { file: wf.file })}</span>
          <button type="button" className="st-btn" disabled={busy} onClick={() => run("delete")} data-testid="workflow-delete-go">
            {t("wfform.delete.go")}
          </button>
          <button ref={keepBtn} type="button" className="st-btn" disabled={busy} onClick={() => close("delete")} data-testid="workflow-delete-keep">
            {t("wfform.delete.keep")}
          </button>
        </div>
      )}
      {(bad ?? liveBad) && (
        <p className="st-note wf-bad-note" role="alert" data-testid="workflow-manage-bad">
          {t((bad ?? liveBad) as Key)}
        </p>
      )}
    </div>
  );
}

/** One line of an address, with Copy. */
function HookLine({ label, value, testId, onCopy }: { label: string; value: string; testId: string; onCopy: (text: string) => void }) {
  return (
    <div className="wf-hook-line">
      <span className="wf-sub">{label}</span>
      <code className="wf-hook-val mono" data-testid={testId}>
        {value}
      </code>
      <button type="button" className="st-btn" onClick={() => onCopy(value)} data-testid={`${testId}-copy`}>
        {t("copy.copy")}
      </button>
    </div>
  );
}

/** Item 274: the webhook-only link's sheet. Its words say what turning it on does and what it never does (no phone gets in),
 *  and nothing is turned on until Turn on is pressed under them. */
export function HooksOnlySheet(props: { onAccept: () => void; onCancel: () => void }) {
  return (
    <div className="wf-hook-once" data-testid="workflow-hook-only-sheet">
      <p className="wf-sub">{t("wf.hook.only.consent")}</p>
      <span className="st-pair">
        <button type="button" className="st-btn" onClick={props.onAccept} data-testid="workflow-hook-only-accept">
          {t("wf.hook.only.accept")}
        </button>
        <button type="button" className="st-btn" onClick={props.onCancel} data-testid="workflow-hook-only-cancel">
          {t("wf.hook.only.cancel")}
        </button>
      </span>
    </div>
  );
}

/** Item 109: a workflow's webhook address. It is made only for an allowed workflow while the relay link is up and the server
 *  takes addresses; once made it can be stopped whatever else holds. */
function HookPanel(props: {
  wf: Workflow & { webhook: NonNullable<Workflow["webhook"]> };
  allowed: boolean;
  hit: { id: string; binding: HookBinding } | null;
  relay: RelayHooks;
  origin: string | null;
  note: HookNote | undefined;
  p: WorkflowsViewProps;
}) {
  const { wf, allowed, hit, relay, origin, note, p } = props;
  const [typed, setTyped] = useState("");
  const [changing, setChanging] = useState(false);
  const kind = hookKind(wf.webhook);
  const up = Array.isArray(relay);
  const busy = note !== undefined && "busy" in note;
  const address = hit ? hookAddress(origin, hit.id) : null;
  const lost = !!hit?.binding.kept && up && !(relay as readonly string[]).includes(hit.id);
  // the file now names another webhook than the one the address was made for: its deliveries start nothing, and no new
  // secret repairs that, since an address checks one sender's signing
  const other = !!hit && hit.binding.event !== wf.webhook;
  // item 109b: the server keeps the address but cannot open its secret, so a secret given again repairs it
  const unreadable = up && !!hit && !lost && p.unreadableHooks.includes(hit.id);
  const askSecret = kind === "stripe" && !!hit && !other && (!hit.binding.kept || changing || unreadable);
  // item 274: the webhook-only link's sheet, open after the person pressed Webhooks only
  const [askingOnly, setAskingOnly] = useState(false);
  const offerOnly = relay === "down" && !p.hooksOnly && !p.phonesOn && !other;
  let status: string | null = null;
  if (other) status = t("wf.hook.mismatch");
  else if (relay === "down") status = t(p.hooksOnly ? "wf.hook.only.waiting" : "wf.hook.needsLink");
  else if (relay === null) status = t("wf.hook.serverOff");
  else if (!hit && !allowed) status = t("wf.hook.allowFirst");
  else if (lost) status = t("wf.hook.lost");
  else if (unreadable) status = t(kind === "github" ? "wf.hook.unreadable.github" : "wf.hook.unreadable.stripe");
  // an address on a workflow not allowed as its file is now starts nothing: the card's standing line says why, not "Ready";
  // and nothing runs while Workflows is off
  else if (hit?.binding.kept && allowed) status = p.settings.on ? t("wf.hook.ready") : t("wf.off");
  return (
    <div
      className="wf-hook"
      data-testid="workflow-hook"
      data-hook={hit ? (other ? "other" : lost ? "lost" : unreadable ? "unreadable" : hit.binding.kept ? "kept" : "waiting") : "none"}
    >
      <div className="wf-hist-h">{t("wf.hook.title")}</div>
      <div className="wf-sub">{hookStartsWords(wf.webhook)}</div>
      {hit && address && <HookLine label={t("wf.hook.address")} value={address} testId="workflow-hook-address" onCopy={p.onCopy} />}
      {status && (
        <div className="wf-sub" role="status" data-testid="workflow-hook-status">
          {status}
          {offerOnly && !askingOnly && (
            <button type="button" className="st-btn wf-hook-go" onClick={() => setAskingOnly(true)} data-testid="workflow-hook-only">
              {t("wf.hook.only.ask")}
            </button>
          )}
          {relay === "down" && !p.hooksOnly && (
            <button type="button" className="st-btn wf-hook-go" onClick={p.onOpenSharing} data-testid="workflow-hook-sharing">
              {t("set.remote")}
            </button>
          )}
        </div>
      )}
      {offerOnly && askingOnly && (
        <HooksOnlySheet
          onAccept={() => {
            setAskingOnly(false);
            p.onHooksOnly();
          }}
          onCancel={() => setAskingOnly(false)}
        />
      )}
      {p.hooksOnly && (
        <div className="wf-sub" data-testid="workflow-hook-only-on">
          {t("wf.hook.only.on")}
          <button type="button" className="st-btn wf-hook-go" onClick={p.onHooksOnlyOff} data-testid="workflow-hook-only-off">
            {t("wf.hook.only.off")}
          </button>
        </div>
      )}
      {note && "secret" in note && (
        <div className="wf-hook-once" data-testid="workflow-hook-secret-once">
          {note.shown && <ShownSecret shown={note.shown} onShown={p.onHookShown} />}
          <HookLine label={t("wf.hook.secret")} value={note.secret} testId="workflow-hook-secret" onCopy={p.onCopy} />
          <p className="wf-sub">{t("wf.hook.github.steps")}</p>
          <button type="button" className="st-btn" onClick={() => p.onHookNoteDone(wf.file)} data-testid="workflow-hook-done">
            {t("wf.hook.done")}
          </button>
        </div>
      )}
      {askSecret && (
        <div className="wf-hook-once">
          <p className="wf-sub">{t("wf.hook.stripe.steps")}</p>
          <span className="st-pair">
            <input
              type="password"
              className="dev-in wf-hook-in"
              value={typed}
              onChange={(e) => setTyped(e.target.value.trim())}
              aria-label={t("wf.hook.stripe.secret")}
              aria-invalid={typed !== "" && !stripeSecretOk(typed)}
              autoComplete="off"
              spellCheck={false}
              data-testid="workflow-hook-stripe-secret"
            />
            <button
              type="button"
              className="st-btn"
              disabled={!up || busy || !stripeSecretOk(typed)}
              onClick={() => {
                p.onStripeSecret(wf.file, typed);
                setTyped("");
                setChanging(false);
              }}
              data-testid="workflow-hook-stripe-save"
            >
              {t("wf.hook.stripe.save")}
            </button>
          </span>
          {typed !== "" && !stripeSecretOk(typed) && <span className="wf-sub">{t("wf.hook.stripe.bad")}</span>}
        </div>
      )}
      {note && "why" in note && (
        <div className="wf-sub" role="status" data-testid="workflow-hook-refused">
          {hookRefusalWords(note.why)}
        </div>
      )}
      {/* a Stop that storage refused leaves the address active; kept apart from hookNotes so a secret update never clears it */}
      {p.stopFailed[wf.file] && (
        <div className="wf-sub" role="status" data-testid="workflow-hook-stop-refused">
          {hookRefusalWords("stop_unsaved")}
        </div>
      )}
      {!hit && allowed && up && <p className="wf-sub">{t("wf.hook.consent")}</p>}
      <span className="st-pair">
        {!hit && (
          <button type="button" className="st-btn" disabled={!allowed || !up || busy} onClick={() => p.onMakeHook(wf.file)} data-testid="workflow-hook-make">
            {t("wf.hook.make")}
          </button>
        )}
        {hit && kind === "github" && !lost && !other && (
          <button type="button" className="st-btn" disabled={!up || busy} onClick={() => p.onNewHookSecret(wf.file)} data-testid="workflow-hook-new-secret">
            {t("wf.hook.newSecret")}
          </button>
        )}
        {hit && kind === "stripe" && hit.binding.kept && !changing && !lost && !other && !unreadable && (
          <button type="button" className="st-btn" onClick={() => setChanging(true)} data-testid="workflow-hook-stripe-change">
            {t("wf.hook.stripe.change")}
          </button>
        )}
        {hit && (
          <button type="button" className="st-btn" onClick={() => p.onStopHook(hit.id, wf.file)} data-testid="workflow-hook-stop">
            {t("wf.hook.stop")}
          </button>
        )}
      </span>
    </div>
  );
}

export function WorkflowsView(p: WorkflowsViewProps) {
  const kept = keptOf(p.keptText);
  const keptChanged = p.keptText.trim() !== String(p.settings.skippedKept);
  const readable = p.files.flatMap((f) => ("workflow" in f ? [f.workflow] : []));
  const bad = p.files.flatMap((f) => ("why" in f ? [f] : []));
  // item 109: an address whose workflow is not a readable workflow that names a webhook now, so it can still be stopped
  const orphans = Object.entries(p.hooks).filter(([, b]) => !readable.some((wf) => wf.file === b.file && wf.webhook));
  return (
    <div className="st-page wf-u7" data-testid="workflows-page">
      <div className="st-gh st-gh0 st-gh-title">{t("set.workflows")}</div>
      <div className="st-grp">
        <Row title={t("wf.on.title")} hint={t("wf.on.hint")}>
          <Toggle on={p.settings.on} label={t("wf.on.title")} onChange={p.onOn} testId="workflows-on" />
        </Row>
        <Row title={t("wf.kept.title")} hint={keptChanged && kept === null ? t("wf.kept.bad") : t("wf.kept.hint")}>
          <span className="st-pair">
            <input
              type="text"
              inputMode="numeric"
              className="dev-in wf-kept"
              value={p.keptText}
              onChange={(e) => p.onKeptText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && kept !== null && keptChanged && p.onKeptSave()}
              aria-label={t("wf.kept.title")}
              aria-invalid={keptChanged && kept === null}
              autoComplete="off"
              spellCheck={false}
              data-testid="workflows-kept"
            />
            <button type="button" className="st-btn" disabled={!keptChanged || kept === null} onClick={p.onKeptSave} data-testid="workflows-kept-save">
              {t("wf.kept.save")}
            </button>
          </span>
        </Row>
        <Row title={t("wf.folder.title")} hint={folderHint(p.folder)}>
          <span className="st-pair">
            <span className="st-val mono" data-testid="workflows-folder">
              {p.folder.path}
            </span>
            <button type="button" className="st-btn" onClick={p.onShowFolder} disabled={p.folder.state === "link"} data-testid="workflows-folder-show">
              {t("wf.folder.show")}
            </button>
          </span>
        </Row>
      </div>
      <p className="st-note wf-careful" data-testid="workflows-careful">
        {`${t("wf.careful")} ${t("wfstep.careful.level")}`}
      </p>

      <div className="st-gh">{t("wf.list")}</div>
      {p.askAgain && (
        <div className="wf-again" role="status" data-testid="workflows-ask-again">
          <span>{t("wf.again")}</span>
          <button type="button" className="st-btn" onClick={p.onAskedAgain} data-testid="workflows-ask-again-ok">
            {t("wf.again.ok")}
          </button>
        </div>
      )}
      {p.form}
      {!p.form && p.onNewWorkflow && (
        <div className="wf-new">
          <button type="button" className="st-btn" onClick={p.onNewWorkflow} disabled={p.folder.state === "link"} data-testid="workflows-new">
            {t("wfform.new")}
          </button>
        </div>
      )}
      {p.note && (
        <p className="st-note" role="status" data-testid="workflows-note">
          {p.note}
        </p>
      )}
      {p.savedFile && (
        <p className="st-note" role="status" data-testid="workflows-saved">
          {t(p.savedEdited ? "wfform.saved.edit" : "wfform.saved", { file: p.savedFile })}
        </p>
      )}
      {readable.length === 0 && bad.length === 0 && (
        <p className="st-note" data-testid="workflows-none">
          {t("wf.none")}
        </p>
      )}
      {readable.map((wf) => {
        const l = p.live[wf.file];
        const runs = p.runs.filter((r) => r.file === wf.file && r.state !== "running").slice(0, HISTORY_SHOWN);
        const next = p.settings.on ? nextWords(wf, p.now) : null;
        const standing = standingOf(wf, p.allowed);
        // the standing line already says a run was not allowed, or that the file changed
        const refused = p.refused[wf.file] === standing ? undefined : p.refused[wf.file];
        const steps = wf.steps.length === 1 ? t("wf.steps.one") : t("wf.steps.many", { n: wf.steps.length });
        return (
          <section key={wf.file} className="st-grp wf-card" data-testid="workflow" data-file={wf.file} data-standing={standing}>
            <div className="wf-head">
              <div className="wf-k">
                <b className="wf-name">{wf.name}</b>
                <span className="wf-sub">{[agentLabel(wf.agent, p.agents), folderName(wf.project), steps].join(" · ")}</span>
                <span className="wf-sub" data-testid="workflow-when">
                  {next ? `${whenWords(wf, p.now)} · ${next}` : whenWords(wf, p.now)}
                </span>
              </div>
              {p.onEditWorkflow && (
                <button type="button" className="st-btn" disabled={!!l} aria-label={t("wfform.edit.aria", { name: wf.name })} onClick={() => p.onEditWorkflow?.(wf.file)} data-testid="workflow-edit">
                  {t("wfform.edit")}
                </button>
              )}
              <button
                type="button"
                className={`st-btn${p.settings.on && !l && standing === "allowed" ? " wf-primary" : ""}`}
                disabled={!p.settings.on || !!l || standing !== "allowed"}
                title={!p.settings.on ? t("wf.off") : standing !== "allowed" ? standingWords(standing) : undefined}
                aria-label={t("wf.runNowAria", { name: wf.name })}
                onClick={() => p.onRunNow(wf.file)}
                data-testid="workflow-run-now"
              >
                {t("wf.runNow")}
              </button>
            </div>
            {standing !== "allowed" && (
              <div className={`wf-stand ${standing}`} role="status" data-testid="workflow-standing">
                {standingWords(standing)}
              </div>
            )}
            {p.onRenameWorkflow && p.onDeleteWorkflow && <CardManage wf={wf} files={p.files} disabled={!!l} onRename={p.onRenameWorkflow} onDelete={p.onDeleteWorkflow} />}
            <Look wf={wf} standing={standing} agents={p.agents} onAllow={() => p.onAllow(wf.file, wf.digest)} onDisallow={() => p.onDisallow(wf.file)} />
            {wf.webhook && (
              <HookPanel
                wf={{ ...wf, webhook: wf.webhook }}
                allowed={standing === "allowed"}
                hit={bindingOf(p.hooks, wf.file)}
                relay={p.relayHooks}
                origin={p.origin}
                note={p.hookNotes[wf.file]}
                p={p}
              />
            )}
            {l && (
              <div className={`wf-live${p.waiting.includes(wf.file) || l.waiting?.kind === "ask" ? " ask" : ""}`} data-testid="workflow-live">
                <span>{liveWords(l, p.waiting.includes(wf.file))}</span>
                <span className="st-pair">
                  {l.waiting?.kind === "ask" && p.onAnswerAsk && (
                    <>
                      <button type="button" className="st-btn" onClick={() => p.onAnswerAsk?.(wf.file, true)} data-testid="workflow-ask-go">
                        {t("wfstep.go")}
                      </button>
                      <button type="button" className="st-btn" onClick={() => p.onAnswerAsk?.(wf.file, false)} data-testid="workflow-ask-end">
                        {t("wfstep.end")}
                      </button>
                    </>
                  )}
                  {l.session && (
                    <button type="button" className="st-btn" onClick={() => p.onOpenLane(l.session!)} data-testid="workflow-open-lane">
                      {t("wf.openLane")}
                    </button>
                  )}
                  {l.stopAfter ? (
                    <span className="wf-sub">{t("wf.stopping")}</span>
                  ) : (
                    <button type="button" className="st-btn" onClick={() => p.onStopAfter(wf.file)} data-testid="workflow-stop-after">
                      {t("wf.stopAfter")}
                    </button>
                  )}
                </span>
              </div>
            )}
            {refused && !l && (
              <div className="wf-live" role="status" data-testid="workflow-refused">
                {refusedWords(refused)}
              </div>
            )}
            <div className="wf-hist">
              <div className="wf-hist-h">{t("wf.history")}</div>
              {runs.length === 0 ? (
                <div className="wf-sub">{t("wf.history.none")}</div>
              ) : (
                <ul>
                  {runs.map((r, i) => (
                    <li key={r.id} className={`wf-run ${r.state}`} data-testid="workflow-run" data-state={r.state}>
                      <span>{runLine(r)}</span>
                      {r.detail && <span className="wf-detail">{r.detail}</span>}
                      {/* item 272b: only the newest run of a workflow that is not running can be gone on from, and only while on */}
                      {i === 0 && !l && p.settings.on && standing === "allowed" && canGoOn(r) && r.digest === wf.digest && !p.isBarred?.(r.id) && (
                        <button type="button" className="st-btn" onClick={() => p.onGoOn(wf.file, r.id)} data-testid="workflow-go-on">
                          {t("wf.goOn")}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        );
      })}
      {orphans.length > 0 && (
        <>
          <div className="st-gh">{t("wf.hook.orphans")}</div>
          <div className="st-grp">
            {orphans.map(([id, b]) => (
              <div key={id} className="st-row wf-bad" data-testid="workflow-hook-orphan" data-file={b.file}>
                <div className="st-k">
                  <b className="mono">{b.file}</b>
                  <span className="mono">{hookAddress(p.origin, id) ?? id}</span>
                  {/* a Stop that storage refused leaves the address active, so the row says so and keeps its button for a retry */}
                  {p.stopFailed[b.file] && (
                    <span role="status" data-testid="workflow-hook-orphan-refused">
                      {hookRefusalWords("stop_unsaved")}
                    </span>
                  )}
                </div>
                <button type="button" className="st-btn" onClick={() => p.onStopHook(id, b.file)} data-testid="workflow-hook-orphan-stop">
                  {t("wf.hook.stop")}
                </button>
              </div>
            ))}
          </div>
        </>
      )}
      {bad.length > 0 && (
        <>
          <div className="st-gh">{t("wf.bad")}</div>
          <div className="st-grp">
            {bad.map((f) => (
              <div key={f.file} className="st-row wf-bad" data-testid="workflow-bad" data-file={f.file}>
                <div className="st-k">
                  <b className="mono">{f.file}</b>
                  <span>{fileWhyWords(f.why, f.detail)}</span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {p.folder.more > 0 && <p className="st-note">{t("wf.folder.more", { n: p.folder.more })}</p>}
    </div>
  );
}

export function WorkflowsPage() {
  const settings = useWorkflowSettings();
  const wf = useWorkflows();
  const ss = useSessions();
  const app = useStore();
  const [keptText, setKeptText] = useState(String(settings.skippedKept));
  const [now, setNow] = useState(() => Date.now());
  // item 271: the form that writes a workflow, and the file it saved last
  // `form`: the open form's own session. `editing` is the workflow as the folder listed it when Edit was pressed, kept for the whole
  // session with its digest, so a refresh of the list never moves the baseline a save compares against (item 271b). `id` tells one
  // session from the next: a save that finishes after its form was closed must not close a newer one.
  const [form, setForm] = useState<{ id: number; editing?: Workflow } | null>(null);
  const formId = useRef(0);
  const activeForm = useRef<number | null>(null);
  const openForm = (editing?: Workflow) => {
    formId.current += 1;
    activeForm.current = formId.current;
    setSavedFile(null);
    setMoved(null);
    setForm({ id: formId.current, editing });
  };
  const closeForm = () => {
    activeForm.current = null;
    setForm(null);
  };
  const [savedFile, setSavedFile] = useState<string | null>(null);
  const [savedEdited, setSavedEdited] = useState(false);
  // item 271c: what a delete or a rename said last, until the next thing the person does here
  const [moved, setMoved] = useState<string | null>(null);
  /** The end of a delete or a rename of `w`: the folder is read again either way. A form open on that file is closed, since its
   *  baseline is a file that is gone or has another name; the page says what happened only once the shell said it was done. */
  const settleMove = async (w: Workflow, why: WriteWhy | null, said: (hook: HookStopped) => string): Promise<WriteWhy | null> => {
    // item 271d: only once the shell said the file moved, the address made for its old name is stopped through the one road
    // "Stop this address" takes, even when this page has closed since, so no address is left pointing at a file that is gone
    const hook = why === null ? getWorkflows().stopHookOfFile(w.file, road()) : "none";
    await getWorkflows().refresh();
    if (!mounted.current) return why;
    if (why === null) {
      if (form?.editing?.file === w.file) closeForm();
      setSavedFile(null);
      setMoved(said(hook));
      // the card the person pressed on is gone; the page's first button takes the focus
      document.querySelector<HTMLElement>('[data-testid="workflows-new"]')?.focus();
    }
    return why;
  };
  // the folder is read again as the page opens, so a file saved a moment ago is listed
  useEffect(() => {
    void getWorkflows().refresh();
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  // false once this page is closed, so an answer that comes after it says nothing and moves no focus
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const remote = useRemote();
  // item 109: what each card's webhook panel says; a GitHub secret lives here only while it is shown
  const [hookNotes, setHookNotes] = useState<Record<string, HookNote>>({});
  const [stopFailed, setStopFailed] = useState<Record<string, true>>({});
  // item 109b: whether this page is still open, so a secret whose answer came after it closed is neither shown nor confirmed
  const open = useRef(true);
  // item 109c: the new secrets handed to a panel and not yet shown; those left as the page closes are reverted
  const handed = useRef(new HandedSecrets());
  useEffect(() => {
    open.current = true;
    const waiting = handed.current;
    return () => {
      open.current = false;
      for (const left of waiting.left()) remoteMac().hookRoad().revert(left.id, left.ask);
    };
  }, []);
  const setting = readRuntimeSetting();
  const origin = setting.mode === "connected" ? setting.origin : null;
  const relayHooks: RelayHooks = remote.link === "ready" && remote.hooks !== undefined ? remote.hooks : "down";
  const unreadableHooks = remote.unreadableHooks ?? [];
  const note = (file: string, next: HookNote | null) => {
    if (next && "shown" in next && next.shown) handed.current.hand(next.shown);
    setHookNotes((all) => {
      const out = { ...all };
      if (next) out[file] = next;
      else delete out[file];
      return out;
    });
  };
  const road = () => remoteMac().hookRoad();
  const asks = selectAsks(app);
  const waiting = Object.entries(wf.live).flatMap(([file, l]) => {
    const key = l.session ? getSessions().chatKey(l.session) : null;
    return key && asks.some((a) => a.bot === key) ? [file] : [];
  });
  return (
    <WorkflowsView
      settings={settings}
      keptText={keptText}
      folder={wf.folder}
      files={wf.files}
      runs={wf.runs}
      live={wf.live}
      waiting={waiting}
      refused={wf.refused}
      allowed={wf.allowed}
      askAgain={wf.askAgain}
      onAskedAgain={() => getWorkflows().askedAgain()}
      agents={ss.agents}
      now={now}
      onOn={(on) => getWorkflows().setOn(on)}
      onKeptText={setKeptText}
      onKeptSave={() => {
        const n = keptOf(keptText);
        if (n !== null) getWorkflows().setSkippedKept(n);
      }}
      onNewWorkflow={() => openForm()}
      onEditWorkflow={(file) => {
        // one that is not a readable workflow in the list cannot be edited here
        const w = wf.files.flatMap((f) => ("workflow" in f && f.file === file ? [f.workflow] : []))[0];
        if (w) openForm(w);
      }}
      savedFile={savedFile}
      savedEdited={savedEdited}
      note={moved}
      onDeleteWorkflow={(w) =>
        // the folder is read again whatever the answer: a refusal such as `changed` or `missing` says the list is stale
        saveRemove(w, getWorkflowsHost()).then((r) => settleMove(w, r.ok ? null : r.why, (h) => t(moveKey("wfform.deleted", h), { file: w.file })))
      }
      onRenameWorkflow={(w, to) =>
        saveRename({ ok: true, file: to }, w, getWorkflowsHost()).then((r) => settleMove(w, r.ok ? null : r.why, (h) => t(moveKey("wfform.renamed", h), { from: w.file, to })))
      }
      form={
        form ? (
          <WorkflowForm
            key={form.id}
            agents={ss.agents}
            files={wf.files}
            editing={form.editing}
            onCancel={closeForm}
            onSaved={(file, edited) => {
              // a save of a form already closed still refreshes the list, but never closes or retitles the form open now
              if (activeForm.current === form.id) {
                closeForm();
                setSavedFile(file);
                setSavedEdited(edited);
              }
              // read the folder again so the new card shows, not yet allowed
              void getWorkflows().refresh();
            }}
          />
        ) : null
      }
      onShowFolder={() => {
        void (async () => {
          try {
            const path = await getWorkflowsHost().folder();
            await getWorkflows().refresh();
            // shown with the shell's own Reveal, as a session's folder is
            await getHost().reveal(path);
          } catch {
            /* the folder's line says what is wrong with it */
          }
        })();
      }}
      // why it did not start is kept by the store, so the card says it whichever way Run now was pressed (the palette too)
      onRunNow={(file) => void getWorkflows().runNow(file)}
      onOpenLane={(session) => getStore().actions.openSession(session)}
      onStopAfter={(file) => getWorkflows().stopAfterStep(file)}
      onAnswerAsk={(file, go) => getWorkflows().answerAsk(file, go)}
      onGoOn={(file, run) => void getWorkflows().goOnFrom(file, run)}
      isBarred={(run) => getWorkflows().isBarred(run)}
      onAllow={(file, digest) => void getWorkflows().allow(file, digest)}
      onDisallow={(file) => void getWorkflows().disallow(file)}
      hooks={wf.hooks}
      relayHooks={relayHooks}
      unreadableHooks={unreadableHooks}
      origin={origin}
      hookNotes={hookNotes}
      stopFailed={stopFailed}
      onMakeHook={(file) => {
        note(file, { busy: true });
        void getWorkflows()
          .makeHook(file, road())
          .then((made) => note(file, made.ok ? (made.secret ? { secret: made.secret } : null) : { why: made.why }));
      }}
      onNewHookSecret={(file) =>
        void askNewSecret(file, { newHookSecret: (f, r) => getWorkflows().newHookSecret(f, r), road: road(), open: () => open.current, note })}
      onHookShown={(shown) => {
        if (handed.current.shown(shown)) road().confirm(shown.id, shown.ask);
      }}
      onStripeSecret={(file, secret) => {
        note(file, { busy: true });
        void getWorkflows()
          .keepStripeSecret(file, secret, road())
          .then((why) => note(file, why ? { why } : null));
      }}
      onStopHook={(id, file) => {
        const failed = stopFailedOf(getWorkflows().stopHook(id, road()));
        setStopFailed((all) => {
          const out = { ...all };
          if (failed) out[file] = true;
          else delete out[file];
          return out;
        });
      }}
      onHookNoteDone={(file) => note(file, null)}
      onCopy={(text) => void navigator.clipboard?.writeText(text).catch(() => undefined)}
      onOpenSharing={() => getStore().actions.openSettings("remote")}
      hooksOnly={remote.hooksOnly === true}
      phonesOn={remote.on === true}
      onHooksOnly={() => void acceptHooksOnlyAndTurnOn().catch(() => undefined)}
      onHooksOnlyOff={turnHooksOnlyOff}
    />
  );
}
