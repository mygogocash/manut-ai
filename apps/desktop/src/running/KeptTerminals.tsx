// What keeps running, kept terminals the page has no row for (item 153f): programs the terminal helper still runs whose record the
// page no longer has (it was cleared, or the person closed the row's list entry another way). Each has Open, which takes it up
// again as a terminal with its screen as it stands, and Stop, which is a press on that one program. Nothing here stops anything
// by itself, and a program the page does have a row for is never listed.
import { useEffect, useState } from "react";
import { Button } from "@manut/ui-kit";
import { t } from "../i18n";
import { agentLabel, folderName, type AgentId } from "../sessions/agents";
import { pathKey } from "../sessions/folders";
import { getHost } from "../sessions/host";
import { getSessions, useSessions } from "../sessions/sessions";
import type { DaemonHeld } from "../sessions/term/daemon";
import { useDaemon } from "../sessions/term/daemonFeed";

/** The programs to offer: running, held by no app now (a row's terminal, or the bottom panel's shell, which has no row), not one the
 *  page has a row for or is stopping, and in the project's folder when one is asked for. Open or Stop on one some terminal holds would
 *  take it from that terminal, or end a shell someone is typing in. */
export function keptToOffer(held: readonly DaemonHeld[], known: ReadonlySet<string>, project?: string): DaemonHeld[] {
  return held.filter((h) => h.running && !h.attached && h.local === null && !known.has(h.id) && (project === undefined || pathKey(h.folder) === pathKey(project)));
}

export interface KeptItem {
  held: DaemonHeld;
  name: string;
  folder: string;
  stopping: boolean;
  failed: boolean;
}

export function KeptTerminalsView({ items, onOpen, onStop }: { items: KeptItem[]; onOpen: (h: DaemonHeld) => void; onStop: (h: DaemonHeld) => void }) {
  if (items.length === 0) return null;
  return (
    <section className="runp" aria-labelledby="kept-title" data-testid="kept-terminals">
      <div className="band">
        <span id="kept-title">{t("daemon.known.title")}</span>
      </div>
      <p className="mut">{t("daemon.known.hint")}</p>
      <ul className="rows">
        {items.map((it) => (
          <li key={it.held.id} className="rowl" data-testid="kept-row">
            <span className="grow">
              <span className="l1" data-testid="kept-name">
                {it.name}
              </span>
              <span className="l2" data-testid="kept-folder">
                {it.folder}
              </span>
              {it.failed && (
                <span className="l2 err" role="status" data-testid="kept-failed">
                  {t("daemon.known.failed")}
                </span>
              )}
            </span>
            {/* the kit's buttons (item 328): while one program is being stopped, its Stop is the kit's busy button (it keeps the focus and
                refuses a second press) and its Open waits, as the other button of a busy group does */}
            <Button aria-label={t("daemon.known.openAria", { name: it.name })} disabled={it.stopping} onClick={() => onOpen(it.held)} testId="kept-open">
              {t("daemon.known.open")}
            </Button>
            <Button aria-label={t("daemon.known.stopAria", { name: it.name })} busy={it.stopping} onClick={() => onStop(it.held)} testId="kept-stop">
              {it.stopping ? t("daemon.known.stopping") : t("daemon.known.stop")}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** How often the list is read again while it is on the page. */
const LOOK_MS = 5000;

export function KeptTerminals({ project }: { project?: string }) {
  const { feed, state } = useDaemon(getHost());
  const ss = useSessions();
  const [stopping, setStopping] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  useEffect(() => {
    void feed.refresh();
    const timer = window.setInterval(() => void feed.refresh(), LOOK_MS);
    return () => window.clearInterval(timer);
  }, [feed]);
  const status = state.status;
  if (!status?.enabled) return null;
  const known = getSessions().keptIds();
  const items = keptToOffer(status.held, known, project).map((held): KeptItem => ({
    held,
    name: held.label === "shell" ? t("daemon.known.shell") : agentLabel(held.label as AgentId, ss.agents),
    folder: folderName(held.folder),
    stopping: stopping[held.id] === true,
    failed: failed[held.id] === true,
  }));
  return (
    <KeptTerminalsView
      items={items}
      onOpen={(h) => void getSessions().openKept(h)}
      onStop={(h) => {
        setStopping((s) => ({ ...s, [h.id]: true }));
        setFailed((f) => ({ ...f, [h.id]: false }));
        void getSessions()
          .stopKept(h)
          .then((ok) => {
            if (!ok) setFailed((f) => ({ ...f, [h.id]: true }));
          })
          .finally(() => {
            setStopping((s) => ({ ...s, [h.id]: false }));
            void feed.refresh();
          });
      }}
    />
  );
}
