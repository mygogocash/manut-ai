// Settings › Sharing and access › "What this machine is for" (item 278e; docs/multi-machine.md, part 14), under Run as a machine. It is set here, at the
// machine, and never from afar (`settings` stays on the machine), and it narrows only the new work a paired device may start here: a level, a passkey
// and the agent's Ask mode still apply to whatever it lets through. `RoleView` draws a role and the projects this machine lists; `MachineRoleSection`
// reads and keeps the role in the machine's page storage (remote/role.ts), where the machine reads it again at each request.
import { useEffect, useRef, useState } from "react";
import { t, type Key } from "../i18n";
import { Modes } from "../ui/Modes";
import { knownMachineProjects } from "../remote/fromMachine";
import { ROLE_PROJECTS_MAX, chooseKind, readRole, roleGone, tick, writeRole, type MachineRole, type RoleKind, type RoleProject } from "../remote/role";
import { getHost } from "../sessions/host";
import { getSessions } from "../sessions/sessions";
import { Row } from "./DevRow";

const KINDS: readonly { kind: RoleKind; label: Key; hint: Key }[] = [
  { kind: "any", label: "role.any", hint: "role.any.hint" },
  { kind: "projects", label: "role.projects", hint: "role.projects.hint" },
  { kind: "named", label: "role.named", hint: "role.named.hint" },
];

export interface RoleViewProps {
  role: MachineRole;
  /** The last successful inventory; null until a read succeeds. */
  listed: readonly RoleProject[] | null;
  /** The last change could not be kept, so the role is what it was. */
  failed: boolean;
  readFailed: boolean;
  onRetry(): void;
  onKind(kind: RoleKind): void;
  onTick(project: RoleProject, on: boolean): void;
}

export function RoleView({ role, listed, failed, readFailed, onRetry, onKind, onTick }: RoleViewProps) {
  const choosing = role.kind === "projects";
  const named = new Set(choosing ? role.projects.map((p) => p.id) : []);
  // What the page shows ticked is the role's projects that this machine still lists, and that is what the cap counts.
  const ticked = (listed ?? []).filter((p) => named.has(p.id)).length;
  // A failed refresh leaves the old choices visible, but cannot confirm which projects are still here.
  const gone = choosing && !readFailed && listed !== null ? roleGone(role, listed.map((p) => p.id)) : [];
  const allGone = choosing && role.projects.length > 0 && gone.length === role.projects.length;
  const none = choosing && !readFailed && role.projects.length === 0;
  const full = ticked >= ROLE_PROJECTS_MAX;
  const current = KINDS.find((k) => k.kind === role.kind) ?? KINDS[0];
  return <section className="rm-role" data-testid="machine-role" aria-label={t("role.title")}>
    <div className="st-gh">{t("role.title")}</div>
    <div className="st-grp">
      <Row title={t("role.title")} hint={t(current.hint, { n: ROLE_PROJECTS_MAX })}>
        <Modes label={t("role.title")} value={role.kind} options={KINDS.map((k) => ({ value: k.kind, label: t(k.label) }))} onChange={(kind) => onKind(kind as RoleKind)} testId="machine-role-kind" />
      </Row>
      {choosing && <Row title={t("role.pick")} hint={readFailed ? undefined : listed === null ? t("role.reading") : listed.length === 0 ? t("role.pick.none") : undefined}>
        {readFailed && <>
          <span role="alert">{t("role.readFailed")}</span>{" "}
          <button type="button" className="btn" onClick={onRetry}>{t("role.retry")}</button>
        </>}
      </Row>}
      {choosing && listed?.map((p) => <Row key={p.id} title={p.name}>
        <input type="checkbox" checked={named.has(p.id)} disabled={readFailed || (!named.has(p.id) && full)} aria-label={p.name} onChange={(event) => onTick(p, event.currentTarget.checked)} data-testid="machine-role-pick" data-project={p.id} />
      </Row>)}
    </div>
    <p className="st-note">{t("role.hint")}</p>
    {/* With nothing listed there is nothing to tick, and "no projects yet" above already says why nothing starts. */}
    {none && listed !== null && listed.length > 0 && <p className="st-note" role="status" data-testid="machine-role-empty">{t("role.pick.empty")}</p>}
    {allGone && <p className="st-note" role="alert" data-testid="machine-role-all-gone">{t("role.allGone")}</p>}
    {!allGone && gone.map((p) => <p className="st-note" key={p.id} data-testid="machine-role-gone">{t("role.gone", { name: p.name })}</p>)}
    {choosing && !readFailed && full && <p className="st-note" data-testid="machine-role-full">{t("role.pick.max", { n: ROLE_PROJECTS_MAX })}</p>}
    {failed && <p className="st-note" role="alert" data-testid="machine-role-failed">{t("role.failed")}</p>}
  </section>;
}

/** The projects this machine lists, by the function that lists them to a paired device (fromMachine.ts), so a role names exactly what a device is
 *  offered. The folder behind each stays here: only the id and the name are kept. */
async function projectsHere(): Promise<RoleProject[]> {
  const all = await knownMachineProjects({ sessions: getSessions(), host: getHost() })();
  return all.map(({ id, name }) => ({ id, name }));
}

export function MachineRoleSection() {
  const [role, setRole] = useState<MachineRole>(() => readRole());
  const [listed, setListed] = useState<readonly RoleProject[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const readOnRetry = useRef<(() => void) | null>(null);
  useEffect(() => {
    let live = true;
    let latest = 0;
    // Read again when the window comes back: another window of this app may have changed the role, and a project may have been added.
    const read = () => {
      const ticket = ++latest;
      setRole(readRole());
      void projectsHere().then((all) => {
        if (!live || ticket !== latest) return;
        setListed(all);
        setReadFailed(false);
      }, () => {
        if (live && ticket === latest) setReadFailed(true);
      });
    };
    readOnRetry.current = read;
    read();
    window.addEventListener("focus", read);
    return () => {
      live = false;
      readOnRetry.current = null;
      window.removeEventListener("focus", read);
    };
  }, []);
  // A change that cannot be kept leaves the role as it was, and says so.
  const keep = (next: MachineRole) => {
    if (next === role) return;
    const kept = writeRole(next);
    setFailed(!kept);
    if (kept) setRole(readRole());
  };
  return <RoleView role={role} listed={listed} failed={failed} readFailed={readFailed} onRetry={() => readOnRetry.current?.()}
    onKind={(kind) => keep(chooseKind(role, kind))}
    onTick={(project, on) => keep(tick(role, project, on, (listed ?? []).map((p) => p.id)))} />;
}
