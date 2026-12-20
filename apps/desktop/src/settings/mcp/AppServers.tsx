// Settings › MCP and Skills › Manut AI's servers (docs/mcp-servers.md; the shell's side is src-tauri/src/mcp_servers.rs): the list of servers a
// person adds from the app once, for every agent, and the form that adds or changes one. Each row says what the server is and which agents get
// it, has its switch (on for every agent, or off), Edit (the form with everything but the secret values) and Remove (asks once).
//
// A secret value is typed into the form and goes to the shell in one save; it is never read back. The shell tells the page only a secret's name
// and whether the keychain holds a value, so a kept value shows as "Kept" and typing a new one replaces it. A refusal is a part of the form and
// a code, which `appServersForm.ts` turns into words in the person's language (it carries no word the person typed).
//
// Slice b hands the servers that are on to each chat, lane and Claude Code terminal as it starts (the shell reads the list and the keychain
// again then), so the section is always drawn: the Developer switch that hid it while nothing used the list is gone.
//
// `AppServersView` draws from props alone, so a test renders each state; `AppServers` asks the shell and keeps the form.
import { useEffect, useRef, useState } from "react";
import { Button } from "@manut/ui-kit";
import { listText, t, tx } from "../../i18n";
import { holdImeEnter } from "../../lib/ime";
import { Toggle } from "../../pages/kit";
import { Icon } from "../../ui/icons";
import { Modes } from "../../ui/Modes";
import { Row } from "../DevRow";
import { createFormatChecker, type CheckState, type FormatChecker } from "./appServersCheck";
import { addRow, answers, dropRow, emptyForm, formFrom, isKept, MAX_ROWS, refusalRow, refusalWords, setRow, toDraft, withBearer, withKind, type FormState } from "./appServersForm";
import { getAppServersShell, type AppServer, type AppServersList, type Outcome, type Refusal, type ServerKind } from "./appServersShell";
import "./appServers.css";

/** What the section shows of the list: being read, the shell's answer, or why the first read failed. */
export type AppServersState = { kind: "loading" } | { kind: "list"; list: AppServersList } | { kind: "failed"; refusal: Refusal };

export interface AppServersViewProps {
  state: AppServersState;
  /** The form, when one is open: adding a server, or changing one. */
  form: FormState | null;
  /** Why the last save was refused. */
  refusal: Refusal | null;
  /** Latest format-check state, bound to the current form generation (`appServersCheck.ts`). */
  check: CheckState;
  /** Why the last switch or removal was refused. */
  line: Refusal | null;
  /** The server Remove was pressed for, waiting for its one yes. */
  removing: string | null;
  /** A command is under way. */
  busy: boolean;
  onAdd: () => void;
  onEdit: (name: string) => void;
  onForm: (next: FormState) => void;
  onCheck: () => void;
  onSave: () => void;
  onCancel: () => void;
  onSwitch: (name: string, on: boolean) => void;
  onAskRemove: (name: string | null) => void;
  onRemove: (name: string) => void;
  /** "Forget this folder": the person trusts a noted folder again (`AppServer.heldIn`). */
  onForget: (folder: string) => void;
}

/** The host of an address, for a row: never its path or query, which may hold what the person should have given as a header. */
function hostOf(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return "";
  }
}

const what = (s: AppServer): string => (s.kind === "program" ? t("mcp.app.what.program", { program: s.program }) : t("mcp.app.what.address", { host: hostOf(s.address) }));

/** Which agents get a server, as the shell hands it on (`mcp_servers.rs`, `HandOver::for_agent`): every one of them a program, as one they
 *  start; an address only the ACP agents that say they take one, besides Claude Code and Codex; none while it is off. */
const agentsWords = (s: AppServer): string => t(!s.on ? "mcp.app.agents.off" : s.kind === "program" ? "mcp.app.agents.program" : "mcp.app.agents.address");

/** The names of a server's secrets as a row says them: a bearer token has none of its own to show. */
const secretNames = (s: AppServer, only: (x: AppServer["secrets"][number]) => boolean = () => true): string => {
  const shown = s.secrets.filter(only);
  return s.bearer ? t("mcp.app.bearerName") : listText(shown.map((x) => x.name));
};

function Server({ s, keychain, p }: { s: AppServer; keychain: boolean; p: AppServersViewProps }) {
  const none = s.secrets.length === 0;
  // a value the keychain does not hold is said only when the keychain answered: when it did not, none is known to be missing
  const lost = keychain && s.secrets.some((x) => !x.kept);
  // A server missing a value, or held back until it is saved again, is handed to no agent (the shell hands nothing for an entry it cannot
  // fill or that its values were not sealed to), which its own line says in place of the agents that would get it.
  const held = s.withheld ? t(`mcp.app.withheld.${s.withheld}`) : null;
  return (
    <>
      <Row
        title={s.name}
        hint={what(s)}
        hints={[lost || held ? null : agentsWords(s), none ? null : t("mcp.app.secrets", { names: secretNames(s) }), held, s.heldIn ? t("mcp.app.heldIn", { folder: s.heldIn }) : null, s.heldBy ? t("mcp.app.heldBy", { folder: s.heldBy }) : null, !held && lost ? t("mcp.app.missing", { names: secretNames(s, (x) => !x.kept) }) : null]}
        testId={`app-server-${s.name}`}
        attrs={{ "data-on": s.on ? "true" : "false", "data-withheld": s.withheld }}
      >
        <span className="st-pair">
          {s.heldIn && (
            <button type="button" className="st-btn" aria-label={t("mcp.app.forgetLabel", { folder: s.heldIn })} disabled={p.busy} onClick={() => p.onForget(s.heldIn!)} data-testid={`app-forget-${s.name}`}>
              {t("mcp.app.forget")}
            </button>
          )}
          <Toggle on={s.on} label={t("mcp.app.switch", { name: s.name })} onChange={(on) => p.onSwitch(s.name, on)} disabled={p.busy} testId={`app-switch-${s.name}`} />
          <button type="button" className="st-btn" aria-label={t("mcp.app.editLabel", { name: s.name })} disabled={p.busy} onClick={() => p.onEdit(s.name)} data-testid={`app-edit-${s.name}`}>
            {t("mcp.app.edit")}
          </button>
          <button type="button" className="st-btn" aria-label={t("mcp.app.removeLabel", { name: s.name })} disabled={p.busy} onClick={() => p.onAskRemove(s.name)} data-testid={`app-remove-${s.name}`}>
            {t("mcp.app.remove")}
          </button>
        </span>
      </Row>
      {p.removing === s.name && (
        <div className="as-confirm" role="alertdialog" aria-label={t("mcp.app.removeLabel", { name: s.name })} data-testid="app-remove-confirm">
          <span>{tx("mcp.app.removeConfirm", { name: <b>{s.name}</b> })}</span>
          <button type="button" className="st-btn danger" disabled={p.busy} onClick={() => p.onRemove(s.name)} data-testid="app-remove-yes">
            {t("mcp.app.remove")}
          </button>
          <button type="button" className="st-btn" onClick={() => p.onAskRemove(null)} data-testid="app-remove-no">
            {t("mcp.app.cancel")}
          </button>
        </div>
      )}
    </>
  );
}

/** One secret row: a name and a value. A value the keychain holds shows as kept, and left empty it stays. */
function SecretRowFields({ f, i, env, refusal, p }: { f: FormState; i: number; env: boolean; refusal: Refusal | null; p: AppServersViewProps }) {
  const row = f.secrets[i]!;
  const kept = isKept(f, row);
  const bad = refusal?.field === "secrets" && refusalRow(refusal) === i;
  return (
    <div className="as-secret" data-testid="app-secret" data-n={i + 1}>
      <input
        className="dev-in as-mono"
        value={row.name}
        placeholder={t(env ? "mcp.app.f.envName" : "mcp.app.f.headerName")}
        aria-label={t(env ? "mcp.app.f.envName" : "mcp.app.f.headerName")}
        aria-invalid={bad || undefined}
        autoComplete="off"
        spellCheck={false}
        maxLength={64}
        onChange={(e) => p.onForm(setRow(f, i, { name: e.target.value }))}
        data-testid={`app-secret-name-${i}`}
      />
      {/* A password field: a value is not on the screen for anyone looking over a shoulder, and the page never has one to show again. */}
      <input
        type="password"
        className="dev-in"
        value={row.value}
        placeholder={kept ? t("mcp.app.keptPh") : t("mcp.app.f.value")}
        aria-label={t("mcp.app.f.value")}
        aria-invalid={bad || undefined}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => p.onForm(setRow(f, i, { value: e.target.value }))}
        data-testid={`app-secret-value-${i}`}
      />
      {kept && row.value === "" && (
        <span className="st-tag" data-testid={`app-secret-kept-${i}`}>
          {t("mcp.app.kept")}
        </span>
      )}
      <button type="button" className="st-btn as-drop" aria-label={t("mcp.app.f.dropRow", { n: i + 1 })} onClick={() => p.onForm(dropRow(f, i))} data-testid={`app-secret-drop-${i}`}>
        <Icon name="x" />
      </button>
    </div>
  );
}

function Secrets({ f, refusal, p }: { f: FormState; refusal: Refusal | null; p: AppServersViewProps }) {
  const env = f.kind === "program";
  const row = f.secrets[0];
  return (
    <div className="as-field" role="group" aria-label={t("mcp.app.f.secrets")} data-testid="app-f-secrets">
      <span>{t("mcp.app.f.secrets")}</span>
      <span className="as-help">{t(env ? "mcp.app.f.keyHere.program" : "mcp.app.f.keyHere.address")}</span>
      {!env && (
        <Modes
          label={t("mcp.app.f.auth")}
          value={f.bearer ? "bearer" : "headers"}
          options={[
            { value: "headers", label: t("mcp.app.f.auth.headers") },
            { value: "bearer", label: t("mcp.app.f.auth.bearer") },
          ]}
          onChange={(v) => p.onForm(withBearer(f, v === "bearer"))}
          testId="app-f-auth"
        />
      )}
      {!env && f.bearer && row ? (
        <div className="as-secret" data-testid="app-secret" data-n={1}>
          <input
            type="password"
            className="dev-in"
            value={row.value}
            placeholder={isKept(f, row) ? t("mcp.app.keptPh") : t("mcp.app.f.bearer")}
            aria-label={t("mcp.app.f.bearer")}
            aria-invalid={refusal?.field === "secrets" || undefined}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => p.onForm(setRow(f, 0, { value: e.target.value }))}
            data-testid="app-secret-value-0"
          />
          {isKept(f, row) && row.value === "" && (
            <span className="st-tag" data-testid="app-secret-kept-0">
              {t("mcp.app.kept")}
            </span>
          )}
        </div>
      ) : (
        <>
          {f.secrets.map((_, i) => (
            <SecretRowFields key={i} f={f} i={i} env={env} refusal={refusal} p={p} />
          ))}
          {f.secrets.length < MAX_ROWS && (
            <span>
              <button type="button" className="st-btn" onClick={() => p.onForm(addRow(f))} data-testid="app-f-add-secret">
                <Icon name="plus" />
                {t(env ? "mcp.app.f.addEnv" : "mcp.app.f.addHeader")}
              </button>
            </span>
          )}
        </>
      )}
    </div>
  );
}

function Form({ f, refusal, p }: { f: FormState; refusal: Refusal | null; p: AppServersViewProps }) {
  const invalid = refusal ?? (p.check.kind === "refused" ? p.check.refusal : null);
  const bad = (field: Refusal["field"]) => (invalid?.field === field ? true : undefined);
  const program = f.kind === "program";
  const checking = p.check.kind === "checking";
  const checkClass =
    p.check.kind === "passed"
      ? "as-check as-check-ok"
      : p.check.kind === "refused" || p.check.kind === "failed"
        ? "as-check as-err"
        : checking
          ? "as-check as-check-busy"
          : "as-check";
  const checkText =
    checking
      ? t("mcp.app.checking")
      : p.check.kind === "passed"
        ? t("mcp.app.check.passed")
        : p.check.kind === "refused"
          ? refusalWords(p.check.refusal)
          : p.check.kind === "failed"
            ? t("mcp.app.check.failed")
            : null;
  return (
    <form
      className="as-form"
      noValidate
      aria-label={f.adding ? t("mcp.app.form.add") : t("mcp.app.form.edit", { name: f.name })}
      onKeyDown={holdImeEnter}
      onSubmit={(e) => {
        e.preventDefault();
        p.onSave();
      }}
      data-testid="app-form"
    >
      <div className="as-head">{f.adding ? t("mcp.app.form.add") : t("mcp.app.form.edit", { name: f.name })}</div>

      <label className="as-field">
        <span>{t("mcp.app.f.name")}</span>
        <input
          className="dev-in"
          value={f.name}
          disabled={!f.adding}
          maxLength={40}
          autoFocus={f.adding}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={bad("name")}
          onChange={(e) => p.onForm({ ...f, name: e.target.value })}
          data-testid="app-f-name"
        />
        <span className="as-help">{t(f.adding ? "mcp.app.f.nameHint" : "mcp.app.f.nameFixed")}</span>
      </label>

      <div className="as-field">
        <span>{t("mcp.app.f.kind")}</span>
        <Modes
          label={t("mcp.app.f.kind")}
          value={f.kind}
          options={[
            { value: "program", label: t("mcp.app.f.kind.program") },
            { value: "address", label: t("mcp.app.f.kind.address") },
          ]}
          disabled={!f.adding}
          onChange={(v) => p.onForm(withKind(f, v as ServerKind))}
          testId="app-f-kind"
        />
        {!f.adding && <span className="as-help">{t("mcp.app.f.kindFixed")}</span>}
      </div>

      {program ? (
        <>
          <label className="as-field">
            <span>{t("mcp.app.f.program")}</span>
            <input
              className="dev-in as-mono"
              value={f.program}
              autoFocus={!f.adding}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={bad("program")}
              onChange={(e) => p.onForm({ ...f, program: e.target.value })}
              data-testid="app-f-program"
            />
            <span className="as-help">{t("mcp.app.f.programHint")}</span>
          </label>
          <label className="as-field">
            <span>{t("mcp.app.f.args")}</span>
            <textarea
              className="dev-in as-mono as-args"
              rows={3}
              value={f.args}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={bad("args")}
              onChange={(e) => p.onForm({ ...f, args: e.target.value })}
              data-testid="app-f-args"
            />
            <span className="as-help">{t("mcp.app.f.argsHint")}</span>
          </label>
        </>
      ) : (
        <label className="as-field">
          <span>{t("mcp.app.f.address")}</span>
          <input
            className="dev-in"
            inputMode="url"
            value={f.address}
            autoFocus={!f.adding}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={bad("address")}
            onChange={(e) => p.onForm({ ...f, address: e.target.value })}
            data-testid="app-f-address"
          />
          <span className="as-help">{t("mcp.app.f.addressHint")}</span>
        </label>
      )}

      <Secrets f={f} refusal={invalid} p={p} />

      <div className="as-help" data-testid="app-f-check-note">
        {t("mcp.app.check.note")}
      </div>
      {/* Single polite live region for format-check status; Save refusals clear check state so only one live region speaks at a time. */}
      <div
        className={checkClass}
        role="status"
        data-testid="app-f-check-status"
        data-state={p.check.kind}
        data-field={p.check.kind === "refused" ? p.check.refusal.field : undefined}
        data-why={p.check.kind === "refused" ? p.check.refusal.why : undefined}
      >
        {checkText}
      </div>
      {refusal && (
        <div className="as-err" role="alert" data-testid="app-f-refusal" data-field={refusal.field} data-why={refusal.why}>
          {refusalWords(refusal)}
        </div>
      )}
      <div className="as-acts">
        <button type="submit" className="st-btn dark" disabled={p.busy} aria-busy={p.busy || undefined} data-testid="app-f-save">
          {p.busy ? t("mcp.app.saving") : t("mcp.app.save")}
        </button>
        <Button kind="secondary" type="button" disabled={p.busy} busy={checking} busyLabel={t("mcp.app.checking")} onClick={p.onCheck} testId="app-f-check">
          {t("mcp.app.check")}
        </Button>
        <button type="button" className="st-btn" disabled={p.busy} onClick={p.onCancel} data-testid="app-f-cancel">
          {t("mcp.app.cancel")}
        </button>
      </div>
    </form>
  );
}

function Body(p: AppServersViewProps) {
  const { state } = p;
  if (state.kind === "loading") return <div className="st-note">{t("mcp.app.loading")}</div>;
  if (state.kind === "failed") {
    return (
      <div className="st-note" role="status" data-testid="app-servers-failed">
        {refusalWords(state.refusal)}
      </div>
    );
  }
  const { list } = state;
  if (!list.available) {
    return (
      <div className="st-note" data-testid="app-servers-nothere">
        {t("mcp.app.notHere")}
      </div>
    );
  }
  if (!list.readable) {
    return (
      <div className="st-note" role="status" data-testid="app-servers-unreadable">
        {t("mcp.app.unreadable")}
      </div>
    );
  }
  return (
    <>
      {!list.keychain && (
        <div className="st-note" role="status" data-testid="app-servers-keychain">
          {t("mcp.app.keychainSilent")}
        </div>
      )}
      {p.line && (
        <div className="as-err" role="alert" data-testid="app-servers-line" data-field={p.line.field} data-why={p.line.why}>
          {refusalWords(p.line)}
        </div>
      )}
      {list.servers.length === 0 ? (
        <div className="st-note" data-testid="app-servers-none">
          {t("mcp.app.none")}
        </div>
      ) : (
        <div className="st-grp" data-testid="app-servers-list">
          {list.servers.map((s) => (
            <Server key={s.name} s={s} keychain={list.keychain} p={p} />
          ))}
        </div>
      )}
      {p.form ? (
        <Form f={p.form} refusal={p.refusal} p={p} />
      ) : (
        <div className="as-foot">
          <button type="button" className="st-btn" disabled={p.busy} onClick={p.onAdd} data-testid="app-add">
            <Icon name="plus" />
            {t("mcp.app.add")}
          </button>
        </div>
      )}
    </>
  );
}

export function AppServersView(p: AppServersViewProps) {
  return (
    <div className="as" data-testid="app-servers">
      <div className="st-gh">{t("mcp.app.title")}</div>
      <div className="st-note">{t("mcp.app.intro")}</div>
      <div className="st-note" data-testid="app-servers-when">
        {t("mcp.app.when")}
      </div>
      <div className="st-note" data-testid="app-servers-acp">
        {t("mcp.app.acp")}
      </div>
      <Body {...p} />
    </div>
  );
}

const stateOf = (o: Outcome): AppServersState => (o.ok ? { kind: "list", list: o.list } : { kind: "failed", refusal: o.refusal });

/** The section with the shell behind it. `project` is the folder the page has chosen, or "": a save sends it, so a new name must be new to
 *  that project's own servers as well. */
export function AppServers({ project }: { project: string }) {
  const [state, setState] = useState<AppServersState>({ kind: "loading" });
  const [form, setForm] = useState<FormState | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [check, setCheck] = useState<CheckState>({ kind: "idle", gen: 0 });
  const [line, setLine] = useState<Refusal | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  const checkerRef = useRef<FormatChecker | null>(null);
  const prevProject = useRef(project);

  const checker = (): FormatChecker => {
    checkerRef.current ??= createFormatChecker((next) => {
      if (live.current) setCheck(next);
    });
    return checkerRef.current;
  };

  useEffect(() => {
    live.current = true;
    void getAppServersShell()
      .list()
      .then((o) => live.current && setState(stateOf(o)));
    return () => {
      live.current = false;
      checkerRef.current?.invalidate();
    };
  }, []);

  useEffect(() => {
    if (prevProject.current !== project) {
      prevProject.current = project;
      checkerRef.current?.invalidate();
    }
  }, [project]);

  /** One command: the list it answers with replaces the one shown, and a refusal goes to where the person is looking. */
  const run = async (go: () => Promise<Outcome>, refused: (r: Refusal) => void, done: () => void) => {
    setBusy(true);
    try {
      const o = await go();
      if (!live.current) return;
      if (o.ok) {
        setState({ kind: "list", list: o.list });
        done();
      } else {
        refused(o.refusal);
      }
    } finally {
      if (live.current) setBusy(false);
    }
  };

  const servers = state.kind === "list" ? state.list.servers : [];
  const shell = getAppServersShell();
  return (
    <AppServersView
      state={state}
      form={form}
      refusal={refusal}
      check={check}
      line={line}
      removing={removing}
      busy={busy}
      onAdd={() => {
        checker().invalidate();
        setForm(emptyForm());
        setRefusal(null);
        setRemoving(null);
      }}
      onEdit={(name) => {
        const s = servers.find((x) => x.name === name);
        if (!s) return;
        checker().invalidate();
        setForm(formFrom(s));
        setRefusal(null);
        setRemoving(null);
      }}
      onForm={(next) => {
        checker().invalidate();
        // a refusal goes once the part of the form it was about is changed, so a field put right is not left marked
        setRefusal((r) => (r && form && answers(r, form, next) ? null : r));
        setForm(next);
      }}
      onCheck={() => {
        if (!form || busy) return;
        setRefusal(null);
        setLine(null);
        const draft = toDraft(form);
        void checker().run(() => shell.check(draft, project));
      }}
      onSave={() => {
        if (!form) return;
        checker().invalidate();
        setLine(null);
        void run(
          () => shell.save(toDraft(form), project),
          (r) => {
            if (r.field !== "form" || r.why !== "list_changed") {
              setRefusal(r);
              return;
            }
            // The form was opened before another window of the app changed this server, and the shell kept nothing of it. The form
            // closes, the page says why, and the list is read again, so the person opens the server as it is now.
            checker().invalidate();
            setForm(null);
            setRefusal(null);
            setLine(r);
            void run(() => shell.list(), setLine, () => undefined);
          },
          () => {
            checker().invalidate();
            setForm(null);
            setRefusal(null);
          },
        );
      }}
      onCancel={() => {
        checker().invalidate();
        setForm(null);
        setRefusal(null);
      }}
      onSwitch={(name, on) => {
        setLine(null);
        void run(() => shell.switch(name, on), setLine, () => undefined);
      }}
      onAskRemove={(name) => {
        setLine(null);
        setRemoving(name);
      }}
      onForget={(folder) => {
        setLine(null);
        void run(() => shell.forgetFolder(folder), setLine, () => undefined);
      }}
      onRemove={(name) => {
        void run(
          () => shell.remove(name),
          (r) => {
            setRemoving(null);
            setLine(r);
          },
          () => {
            setRemoving(null);
            // a form open for the server that is gone has nothing left to change
            setForm((f) => {
              if (f && f.name === name) {
                checker().invalidate();
                return null;
              }
              return f;
            });
          },
        );
      }}
    />
  );
}
