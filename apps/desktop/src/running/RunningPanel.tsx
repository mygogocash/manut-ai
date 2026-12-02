// What keeps running, on the Code page (the canvas's StatesCodeDev board, "Watching it run", "Something that keeps
// running"): each command that this app's terminals and chats started and that is still running, with how long it has
// run, the port it listens on and Stop. The shell reads them from the system (src-tauri/src/running.rs), the feed
// (feed.ts) asks for them while this is on the page, and model.ts says what a row shows. `RunningPanelView` takes what it
// shows as props and uses no hooks, so a test can draw it; `RunningPanel` reads the feed and the sessions.
import "./running.css";
import { useEffect, useSyncExternalStore } from "react";
import { useNow } from "../elsewhere/useNow";
import { t } from "../i18n";
import { folderName, termFallbackName, type SessionRec } from "../sessions/agents";
import { pathKey } from "../sessions/folders";
import { getSessions, useSessions, type SessionsState } from "../sessions/sessions";
import { chatOfPreview, usePreviewsVersion } from "../code/previewStore";
import { pickTitle } from "../sessions/titles";
import { getStore } from "../state/store";
import { POLL_MS, getRunningFeed, type RunningFeed, type RunningState } from "./feed";
import { commandLabel, inProject, listed, portsText, ranFor, rowKey, runFor, type RunningRow } from "./model";
import { getResourceFeed, usageText, type ResourceSnapshot, type ResourceRow } from "./resources";
import { KeptTerminals } from "./KeptTerminals";

/** One row, with its words made: what the view draws. */
export interface RunningItem {
  key: string;
  row: RunningRow;
  /** The command, any key in it hidden. */
  label: string;
  /** How long it has run ("42m"). */
  ran: string;
  /** "port 3000", or nothing when it listens on none. */
  ports: string;
  /** The terminal it runs in, when the page has a row for it, and what opens that row. */
  lane: string | null;
  open: (() => void) | null;
  /** A lane's preview (its tag says Preview), not a command a session ran. */
  preview: boolean;
  /** The folder's name, when the list reaches more than one project: the rows then say whose they are. */
  project: string | null;
  /** Stop was pressed and the command is still there. */
  stopping: boolean;
  /** It would not stop. */
  failed: boolean;
}

export interface ItemContext {
  now: number;
  /** One project's rows (a folder); every project's when none is given. */
  project?: string;
  /** The terminal row of a command's session, with what opens it: only a terminal has one on this page. */
  lane: (row: RunningRow) => { name: string; open: () => void } | null;
  /** The project a command belongs to: the folder its session started in (a lane's commands run in its own folder); none:
   *  the folder the shell names. */
  projectOf?: (row: RunningRow) => string;
}

/** The rows to draw, in order, with their words made at `c.now` (they follow the language as the page draws again). */
export function runningItems(s: Pick<RunningState, "rows" | "seen" | "stopping" | "failed">, c: ItemContext): RunningItem[] {
  const seen = new Map(Object.entries(s.seen));
  const projectOf = c.projectOf ?? ((r: RunningRow) => r.folder);
  const rows = listed(inProject(s.rows, c.project, projectOf), c.now, seen);
  const several = new Set(rows.map((r) => pathKey(projectOf(r)))).size > 1;
  return rows.map((row) => {
    const key = rowKey(row);
    const lane = c.lane(row);
    return {
      key,
      row,
      label: commandLabel(row.argv),
      ran: runFor(ranFor(row, c.now, seen) ?? 0),
      ports: portsText(row.ports),
      lane: lane?.name ?? null,
      open: lane?.open ?? null,
      preview: row.kind === "preview",
      project: several ? folderName(projectOf(row)) : null,
      stopping: s.stopping[key] !== undefined,
      failed: s.failed[key] === true,
    };
  });
}

/** How many commands are listed for other projects than `c.project`: what the project's own list does not show, so a dev server
 *  left running in another one is still said. None when no project is asked for (the list then holds every command). */
export function othersOf(s: Pick<RunningState, "rows" | "seen">, c: Pick<ItemContext, "now" | "project" | "projectOf">): number {
  if (c.project === undefined) return 0;
  const seen = new Map(Object.entries(s.seen));
  return listed(s.rows, c.now, seen).length - listed(inProject(s.rows, c.project, c.projectOf), c.now, seen).length;
}

export interface ResourceItem { key: string; label: string; row: ResourceRow; open: (() => void) | null }

export function resourceItems(snapshot: ResourceSnapshot | null, c: Pick<ItemContext, "project"> & { lane: (r: ResourceRow) => { name: string; open: () => void } | null; projectOf: (r: ResourceRow) => string }): ResourceItem[] {
  return (snapshot?.sessions ?? []).filter((r) => c.project === undefined || pathKey(c.projectOf(r)) === pathKey(c.project)).map((row) => {
    const lane = c.lane(row);
    return { key: rowKey(row), label: lane?.name ?? folderName(row.folder), row, open: lane?.open ?? null };
  });
}

export function RunningPanelView({ items, onStop, others = 0, resources = null, resourceRows = [] }: { items: RunningItem[]; onStop: (row: RunningRow) => void; others?: number; resources?: ResourceSnapshot | null; resourceRows?: ResourceItem[] }) {
  return (
    <section className="runp" aria-labelledby="run-title" data-testid="running-panel">
      <div className="band">
        <span id="run-title">{t("run.title")}</span>
      </div>
      <ul className="rows run-resources" aria-label={t("run.resources")} data-testid="running-resources">
        <li className="rowl" data-testid="running-app-resources">
          <span className="grow"><span className="l1">{t("run.app")}</span><span className="l2">{usageText(resources?.app ?? null)}</span></span>
        </li>
        {resourceRows.map((it) => (
          <li key={it.key} className="rowl" data-testid="running-session-resources">
            <span className="tag">{t(it.row.kind === "pty" ? "run.terminal" : it.row.kind === "chat" ? "run.lane" : "run.tag.preview")}</span>
            <span className="grow">
              {it.open ? <button type="button" className="lk" onClick={it.open}>{it.label}</button> : <span className="l1">{it.label}</span>}
              <span className="l2">{usageText(it.row.usage)}</span>
            </span>
          </li>
        ))}
      </ul>
      {items.length === 0 ? (
        <p className="mut" data-testid="running-none">
          {t("run.none")}
        </p>
      ) : (
        <ul className="rows">
          {items.map((it) => {
            const label = it.label || t("run.unnamed");
            const meta = [it.ran, it.ports].filter(Boolean).join(" · ");
            return (
              <li key={it.key} className="rowl" data-testid="running-row">
                <span className="tag run" data-testid="running-tag">
                  {it.preview ? t("run.tag.preview") : t("run.tag")}
                </span>
                <span className="grow">
                  <span className="l1 mono" title={label} data-testid="running-command">
                    {label}
                  </span>
                  <span className="l2" data-testid="running-meta">
                    {meta}
                    {it.lane && (
                      <>
                        {" · "}
                        <button type="button" className="lk" onClick={() => it.open?.()} data-testid="running-lane">
                          {it.lane}
                        </button>
                      </>
                    )}
                    {it.project && ` · ${it.project}`}
                  </span>
                  <span className="l2" data-testid="running-command-resources">
                    {usageText(resources?.commands.find((r) => rowKey(r) === it.key)?.usage ?? null)}
                  </span>
                  {it.failed && (
                    <span className="l2 err" role="status" data-testid="running-failed">
                      {t("run.stopFailed")}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  className="btn"
                  aria-label={t("run.stopAria", { command: label })}
                  aria-busy={it.stopping}
                  aria-disabled={it.stopping || undefined}
                  onClick={() => {
                    if (!it.stopping) onStop(it.row);
                  }}
                  data-testid="running-stop"
                >
                  {it.stopping ? t("run.stopping") : t("run.stop")}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {others > 0 && (
        <p className="mut" data-testid="running-others">
          {t("run.others", { n: others })}
        </p>
      )}
    </section>
  );
}

/** Asks the shell while the panel is on the page, and hands back what it said. */
function useFeed(feed: RunningFeed): RunningState {
  useEffect(() => feed.start(), [feed]);
  return useSyncExternalStore(feed.subscribe, feed.getState, feed.getState);
}

/** The session the shell's id names (a terminal's pty, or a chat's), when the page has one (none: a shell of the bottom panel). A
 *  preview's is the lane whose preview it is (previewStore.ts). */
function sessionOf(ss: SessionsState, r: Pick<RunningRow, "kind" | "session">): SessionRec | undefined {
  const sessions = getSessions();
  if (r.kind === "preview") {
    const key = chatOfPreview(r.session);
    return key ? (sessions.byKey(key) ?? undefined) : undefined;
  }
  return ss.list.find((x) => (r.kind === "pty" ? sessions.ptyOf(x.id) : sessions.chatIdOf(x.id)) === r.session);
}

/** The session the shell's id names, as the page names it, with what opens it: a terminal as its row is named, a chat or a
 *  preview, which are a lane's, as its lane is. None when the page has no session for it (a shell of the bottom panel). */
function laneOf(ss: SessionsState, r: Pick<RunningRow, "kind" | "session">): { name: string; open: () => void } | null {
  const rec = sessionOf(ss, r);
  if (!rec) return null;
  const name = pickTitle(rec, r.kind === "pty" ? termFallbackName(rec, ss.agents) : folderName(rec.cwd)).title;
  return { name, open: () => getStore().actions.openSession(rec.id) };
}

/** What keeps running for `project` (a folder, the one Kit's panel shows), with a line for what runs in the others; for every
 *  project at once when none is given. Nothing is drawn where the shell cannot say what runs (Windows), nor before it has
 *  first said. */
export function RunningPanel({ project }: { project?: string }) {
  const feed = getRunningFeed();
  const s = useFeed(feed);
  const resourceFeed = getResourceFeed();
  useEffect(() => resourceFeed.start(), [resourceFeed]);
  const resources = useSyncExternalStore(resourceFeed.subscribe, resourceFeed.getState, resourceFeed.getState);
  const ss = useSessions();
  // a preview's row names its lane once the lane's run knows the shell's id for it
  usePreviewsVersion();
  // the ages move between looks
  const now = useNow(true, POLL_MS);
  if (!s.supported || !s.loaded) return null;
  // a command is its session's project's, wherever it runs: a lane's run in the lane's own folder
  const projectOf = (r: Pick<RunningRow, "kind" | "session" | "folder">) => sessionOf(ss, r)?.cwd || r.folder;
  const items = runningItems(s, { now, project, lane: (r) => laneOf(ss, r), projectOf });
  return (
    <>
      <RunningPanelView items={items} others={othersOf(s, { now, project, projectOf })} resources={resources}
        resourceRows={resourceItems(resources, { project, projectOf, lane: (r) => laneOf(ss, r) })} onStop={(r) => void feed.stop(r)} />
      {/* programs the terminal helper still runs that the page has no row for, with Open and Stop (item 153f); nothing where it keeps none */}
      <KeptTerminals project={project} />
    </>
  );
}
