// The page's side of Manut AI's own MCP servers (slice a of docs/mcp-servers.md; the shell's side is src-tauri/src/mcp_servers.rs): the four
// commands that list, save, switch and remove, and what comes back.
//
// What comes back is read here and nowhere else, and keeps only what the page may hold: each server's words as the person typed them, its
// secrets by name and whether the keychain has a value, never a value. `readList` drops anything else even if the shell sent it, as
// `readAgentConfig` does for the agents' own lists. A refusal is a field of the form and a short code (`readRefusal`), which
// `appServersForm.ts` turns into words in the person's language; it never carries text the person typed.
//
// In the browser specs, `window.__manutAppServersMock` stands in for the shell, as the other pages' do: the list is `window.__manutAppServers.list`,
// every call the page made is in `calls` (with the draft as it was sent, so a spec can see that a value went in a save and nowhere else), and a
// spec makes the next save, switch or removal refuse by setting `refuse`, or wait by setting `hold` to a promise it settles later.
import { inTauri } from "../../lib/tauri";

export type ServerKind = "program" | "address";
type RefusalField = "name" | "kind" | "program" | "args" | "address" | "secrets" | "form";
const FIELDS: readonly RefusalField[] = ["name", "kind", "program", "args", "address", "secrets", "form"];

/** A secret as the page is told of it: its name, and whether the keychain holds a value. Never the value. */
interface AppSecret {
  name: string;
  kept: boolean;
}

/** One server (`mcp_servers::Shown`). The program, its arguments and the address are the person's own words, for their Edit form. */
export interface AppServer {
  name: string;
  kind: ServerKind;
  program: string;
  args: string[];
  address: string;
  /** An address that signs in with one bearer token (its one secret is named `bearer`) and not with headers. */
  bearer: boolean;
  secrets: AppSecret[];
  /** On for every agent, or off. */
  on: boolean;
  /** When it was added and last changed, in seconds since 1970. */
  added: number;
  changed: number;
  /** Why no agent gets it, when the shell can tell from the list alone (`mcp_servers::Shown::withheld`). */
  withheld?: Withheld;
  /** With `agent_folder`: the noted folder that holds it back, which "Forget this folder" lets go (`mcp_servers::Shown::held_in`). None when only a
   *  lane's folder holds it, which a person cannot forget. */
  heldIn?: string;
  /** With `agent_folder` and no `heldIn`: the lane folder (a lane's, or the project it was made from) that alone holds it, named with no
   *  button, since it is not a noted folder (`mcp_servers::Shown::held_by`, item 298d). */
  heldBy?: string;
  /** What the server is now, as the shell last saved it (`mcp_servers::Shown::digest`): an Edit form sends it back with its save, and the
   *  shell refuses a save from a form loaded before another copy of the app changed the server (`form.list_changed`). Not a secret. */
  digest: string;
}

/** `reference`: its program or an argument holds `${`, as slice a allowed. `changed`: its program, arguments or address are not the ones its
 *  values were saved for here, so it was changed outside the app. `earlier`: saved by slice a, before each value was sealed to its server.
 *  `agent_folder`: its program, a file an argument names, or the folder programs run in is inside a folder an agent works in (a project a
 *  session started in, a lane), where that agent could rewrite what runs; it is handed on again once it is moved out. `unmarked`: it does not
 *  carry the mark only a save or a switch in Settings puts on it (`mcp_servers::Entry::mark`), so it was added or changed outside the app, its
 *  `on` included, or saved before marks; a save from its Edit form mends it, and its values are kept. */
type Withheld = "reference" | "changed" | "earlier" | "agent_folder" | "unmarked";
const WITHHELD: readonly Withheld[] = ["reference", "changed", "earlier", "agent_folder", "unmarked"];

/** The whole list (`mcp_servers::Listing`). */
export interface AppServersList {
  /** This build keeps the list: the Mac app. */
  available: boolean;
  /** The file could be read. When it could not, nothing changes it. */
  readable: boolean;
  /** The keychain answered every time it was asked, so a secret shown as not kept is one that is not. */
  keychain: boolean;
  servers: AppServer[];
}

/** One secret as the form sends it: the value goes to the keychain once. An empty value keeps the one that is kept. */
interface AppSecretIn {
  name: string;
  value: string;
}

/** A server to add or change (`mcp_servers::Draft`). `adding` says which. */
export interface AppDraft {
  adding: boolean;
  /** For a change, the server's `digest` as the form was loaded with it; empty for an addition. */
  digest: string;
  name: string;
  kind: ServerKind;
  program: string;
  args: string[];
  address: string;
  bearer: boolean;
  secrets: AppSecretIn[];
}

/** Why a command did nothing (`mcp_servers::Refusal`): the part of the form it is about, a short code, and what the code names (an agent, or the
 *  1-based number of a secret's row). */
export interface Refusal {
  field: RefusalField;
  why: string;
  with?: string;
}

export type Outcome = { ok: true; list: AppServersList } | { ok: false; refusal: Refusal };
export type CheckOutcome = { ok: true } | { ok: false; refusal: Refusal };

export interface AppServersShell {
  list(): Promise<Outcome>;
  /** Adds a server, or changes one (`draft.adding` says which). `project` is the folder Settings › MCP and Skills has chosen, if any: a new
   *  name must be new to the servers that project has of its own as well. */
  save(draft: AppDraft, project?: string): Promise<Outcome>;
  /** Checks a server draft's format and name rules without saving, reading secret values, or starting any program (UX U05). */
  check(draft: AppDraft, project?: string): Promise<CheckOutcome>;
  switch(name: string, on: boolean): Promise<Outcome>;
  remove(name: string): Promise<Outcome>;
  /** Trusts a noted folder again (`heldIn` of a server): the shell forgets it, and what it alone held back is handed again. */
  forgetFolder(folder: string): Promise<Outcome>;
}

const MAX_SERVERS = 50;
const MAX_ARGS = 64;
const MAX_SECRETS = 16;

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.length <= max ? v : null);
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);

function readServer(raw: unknown): AppServer | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const name = str(r.name, 80);
  const kind: ServerKind | null = r.kind === "program" || r.kind === "address" ? r.kind : null;
  if (!name || !kind) return null;
  const args = Array.isArray(r.args) ? r.args.slice(0, MAX_ARGS).flatMap((a) => str(a, 4096) ?? []) : [];
  const secrets = Array.isArray(r.secrets)
    ? r.secrets.slice(0, MAX_SECRETS).flatMap((s): AppSecret[] => {
        if (!s || typeof s !== "object") return [];
        // only the name and whether a value is kept: anything else the shell sent is not read
        const n = str((s as Record<string, unknown>).name, 64);
        return n ? [{ name: n, kept: (s as Record<string, unknown>).kept === true }] : [];
      })
    : [];
  return {
    name,
    kind,
    program: str(r.program, 1024) ?? "",
    args,
    address: str(r.address, 2048) ?? "",
    bearer: r.bearer === true,
    secrets,
    on: r.on === true,
    added: count(r.added),
    changed: count(r.changed),
    // one of the codes the page has words for, or none
    ...withheldOf(r.withheld),
    ...heldInOf(r.withheld, r.heldIn),
    ...heldByOf(r.withheld, r.heldIn, r.heldBy),
    digest: typeof r.digest === "string" && /^[0-9a-f]{64}$/.test(r.digest) ? r.digest : "",
  };
}

/** The noted folder named for an `agent_folder` row: a path, and only with that reason. */
const heldInOf = (why: unknown, v: unknown): { heldIn?: string } => {
  const folder = why === "agent_folder" ? str(v, 4096) : null;
  return folder ? { heldIn: folder } : {};
};

/** The lane folder named for an `agent_folder` row that no noted folder holds back: a path, only with that reason, and never beside `heldIn`. */
const heldByOf = (why: unknown, heldIn: unknown, v: unknown): { heldBy?: string } => {
  const folder = why === "agent_folder" && !str(heldIn, 4096) ? str(v, 4096) : null;
  return folder ? { heldBy: folder } : {};
};

const withheldOf =(v: unknown): { withheld?: Withheld } => {
  const w = WITHHELD.find((x) => x === v);
  return w ? { withheld: w } : {};
};

/** The shell's answer to any of the four commands. A malformed answer reads as a build that keeps no list, which offers nothing. */
export function readList(raw: unknown): AppServersList {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { available: false, readable: true, keychain: true, servers: [] };
  const r = raw as Record<string, unknown>;
  return {
    available: r.available === true,
    readable: r.readable === true,
    keychain: r.keychain !== false,
    servers: Array.isArray(r.servers) ? r.servers.slice(0, MAX_SERVERS).flatMap((s) => readServer(s) ?? []) : [],
  };
}

/** A refusal as the shell sent it, or the plain "did not work" when what came is anything else (a string from the bridge, which may hold
 *  words the person typed, is never read or shown). */
export function readRefusal(raw: unknown): Refusal {
  if (raw && typeof raw === "object") {
    const r = raw as Record<string, unknown>;
    const field = FIELDS.find((f) => f === r.field);
    if (field && typeof r.why === "string" && /^[a-z_]{1,32}$/.test(r.why)) {
      const named = typeof r.with === "string" && /^[A-Za-z0-9_.-]{1,40}$/.test(r.with) ? r.with : undefined;
      return { field, why: r.why, ...(named ? { with: named } : {}) };
    }
  }
  return { field: "form", why: "failed" };
}

type Core = () => Promise<{ invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> }>;

/** The desktop app's shell. `core` is the Tauri bridge, given in so a test can stand in for it. */
export function tauriAppServersShell(core: Core = () => import("@tauri-apps/api/core")): AppServersShell {
  const call = async (cmd: string, args?: Record<string, unknown>): Promise<Outcome> => {
    try {
      const { invoke } = await core();
      return { ok: true, list: readList(await invoke<unknown>(cmd, args)) };
    } catch (e) {
      return { ok: false, refusal: readRefusal(e) };
    }
  };
  return {
    list: () => call("mcp_servers_list"),
    save: (draft, project) => call("mcp_servers_save", { draft, cwd: project || null }),
    check: async (draft, project): Promise<CheckOutcome> => {
      try {
        const { invoke } = await core();
        await invoke<unknown>("mcp_servers_check", { draft, cwd: project || null });
        return { ok: true };
      } catch (e) {
        return { ok: false, refusal: readRefusal(e) };
      }
    },
    switch: (name, on) => call("mcp_servers_switch", { name, on }),
    remove: (name) => call("mcp_servers_remove", { name }),
    forgetFolder: (folder) => call("mcp_servers_forget_folder", { folder }),
  };
}

export interface MockCall {
  op: "list" | "save" | "check" | "switch" | "remove" | "forget";
  /** The folder a `forget` was given. */
  folder?: string;
  draft?: AppDraft;
  /** The project folder a save or check was given, when one was chosen. */
  project?: string;
  name?: string;
  on?: boolean;
}

interface MockState {
  list: AppServersList;
  calls: MockCall[];
  /** The next save, check, switch or removal is refused with this, once. */
  refuse?: Refusal;
  /** The next save, check, switch or removal waits until this settles, once, so a spec can look at the page while a command is under way. */
  hold?: Promise<void>;
  /** Hold just the next list read so a spec can observe a refresh after a stale edit. */
  holdList?: Promise<void>;
  /** Saves so far, across every shell on this list, so that no two saves ever give a server the same digest. */
  saves?: number;
}

export interface MockGlobals {
  __manutAppServersMock?: boolean;
  __manutAppServers?: MockState;
}

/** A shell of the page's own, keeping the list in `g.__manutAppServers`. It does what the real one does with the list (an empty value keeps a
 *  kept one, a new secret needs a value, a name is new, a form loaded before the server last changed is stale) and keeps no value at all, so
 *  nothing it answers could carry one. A server a spec lists without a `digest` has the empty one. */
export function mockAppServersShell(g: MockGlobals): AppServersShell {
  const m: MockState = (g.__manutAppServers ??= { list: { available: true, readable: true, keychain: true, servers: [] }, calls: [] });
  const refuse = (field: RefusalField, why: string, named?: string): { ok: false; refusal: Refusal } => ({ ok: false, refusal: { field, why, ...(named ? { with: named } : {}) } });
  const digestOf = (s: AppServer): string => (typeof s.digest === "string" ? s.digest : "");
  const answer = (): Outcome => ({ ok: true, list: structuredClone({ ...m.list, servers: m.list.servers.map((s) => ({ ...s, digest: digestOf(s) })) }) });
  // each save gives the server a new digest, as the shell's new save generation does; the count is in the shared state
  const refused = (): { ok: false; refusal: Refusal } | null => {
    const r = m.refuse;
    m.refuse = undefined;
    return r ? { ok: false, refusal: r } : null;
  };
  const held = async (): Promise<void> => {
    const h = m.hold;
    m.hold = undefined;
    if (h) await h;
  };
  /** Check only tests for a kept item. Save also verifies its seal. */
  const validateDraft = (draft: AppDraft, operation: "check" | "save"): { err: { ok: false; refusal: Refusal } } | { err: null; at: number; old: AppServer | null; names: string[]; keptBefore: string[] } => {
    if (!draft.name) return { err: refuse("name", "empty") };
    const at = m.list.servers.findIndex((s) => s.name === draft.name);
    if (draft.adding && at >= 0) return { err: refuse("name", "listed") };
    if (!draft.adding && at < 0) return { err: refuse("form", "not_listed") };
    if (!draft.adding && draft.digest !== digestOf(m.list.servers[at]!)) return { err: refuse("form", "list_changed") };
    if (draft.kind === "program") {
      if (!draft.program) return { err: refuse("program", "empty") };
    } else {
      if (!draft.address) return { err: refuse("address", "empty") };
      if (!draft.address.startsWith("https://") && !draft.address.startsWith("http://")) return { err: refuse("address", "scheme") };
      if (draft.address.startsWith("http://") && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?]|$)/i.test(draft.address)) return { err: refuse("address", "plain_http") };
    }
    // a header cannot take the name of the bearer token's one secret, as the shell's `check_secret_names` has it
    if (draft.kind === "address" && !draft.bearer) {
      const reserved = draft.secrets.findIndex((s) => s.name.toLowerCase() === "bearer");
      if (reserved >= 0) return { err: refuse("secrets", "header_reserved", String(reserved + 1)) };
    }
    const old = at >= 0 ? m.list.servers[at]! : null;
    const names = draft.bearer ? ["bearer"] : draft.secrets.map((s) => s.name);
    const keptBefore = old && old.bearer === draft.bearer ? old.secrets.filter((s) => s.kept).map((s) => s.name) : [];
    // A server changed outside the app or saved by an earlier version keeps no value: the shell's would be sealed to another entry. The
    // shell keeps one for a changed server whose program or address is put back; this stand-in knows no seal and asks for each again.
    const unsealed = old?.withheld === "changed" || old?.withheld === "earlier";
    for (const [i, s] of draft.secrets.entries()) {
      if (s.value !== "") continue;
      if (!keptBefore.includes(names[i]!)) return { err: refuse("secrets", "value_missing", String(i + 1)) };
      if (operation === "save" && unsealed) return { err: refuse("secrets", "value_again", String(i + 1)) };
    }
    return { err: null, at, old, names, keptBefore };
  };
  return {
    async list() {
      m.calls.push({ op: "list" });
      const pending = m.holdList;
      m.holdList = undefined;
      if (pending) await pending;
      return answer();
    },
    async check(draft, project) {
      m.calls.push({ op: "check", draft: structuredClone(draft), ...(project ? { project } : {}) });
      await held();
      const no = refused();
      if (no) return no;
      const checked = validateDraft(draft, "check");
      return checked.err ?? { ok: true };
    },
    async save(draft, project) {
      m.calls.push({ op: "save", draft: structuredClone(draft), ...(project ? { project } : {}) });
      await held();
      const no = refused();
      if (no) return no;
      const checked = validateDraft(draft, "save");
      if (checked.err) return checked.err;
      const { at, old, names, keptBefore } = checked;
      const now = Math.floor(Date.now() / 1000);
      const next: AppServer = {
        name: draft.name,
        kind: draft.kind,
        program: draft.kind === "program" ? draft.program : "",
        args: draft.kind === "program" ? draft.args : [],
        address: draft.kind === "address" ? draft.address : "",
        bearer: draft.bearer,
        secrets: names.map((name, i) => ({ name, kept: (draft.secrets[i]?.value ?? "") !== "" || keptBefore.includes(name) })),
        on: old ? old.on : true,
        added: old ? old.added : now,
        changed: now,
        digest: (m.saves = (m.saves ?? 0) + 1).toString(16).padStart(64, "0"),
      };
      if (at >= 0) m.list.servers[at] = next;
      else m.list.servers.push(next);
      return answer();
    },
    async switch(name, on) {
      m.calls.push({ op: "switch", name, on });
      await held();
      const no = refused();
      if (no) return no;
      const s = m.list.servers.find((x) => x.name === name);
      if (!s) return refuse("form", "not_listed");
      s.on = on;
      return answer();
    },
    async remove(name) {
      m.calls.push({ op: "remove", name });
      await held();
      const no = refused();
      if (no) return no;
      if (!m.list.servers.some((x) => x.name === name)) return refuse("form", "not_listed");
      m.list.servers = m.list.servers.filter((x) => x.name !== name);
      return answer();
    },
    async forgetFolder(folder) {
      m.calls.push({ op: "forget", folder });
      await held();
      const no = refused();
      if (no) return no;
      const held_ = m.list.servers.filter((x) => x.heldIn === folder);
      if (held_.length === 0) return refuse("form", "not_listed");
      // what the folder alone held back is handed again, as the shell hands it once the folder is not noted
      for (const s of held_) {
        delete s.withheld;
        delete s.heldIn;
      }
      return answer();
    },
  };
}

const mockOn = () => typeof window !== "undefined" && !!(window as unknown as MockGlobals).__manutAppServersMock;

/** A shell that offers nothing: a plain browser with no stand-in. */
const noShell: AppServersShell = {
  async list() {
    return { ok: true, list: { available: false, readable: true, keychain: true, servers: [] } };
  },
  async save() {
    return { ok: false, refusal: { field: "form", why: "unavailable" } };
  },
  async check() {
    return { ok: false, refusal: { field: "form", why: "unavailable" } };
  },
  async switch() {
    return { ok: false, refusal: { field: "form", why: "unavailable" } };
  },
  async remove() {
    return { ok: false, refusal: { field: "form", why: "unavailable" } };
  },
  async forgetFolder() {
    return { ok: false, refusal: { field: "form", why: "unavailable" } };
  },
};

let shell: AppServersShell | null = null;
/** The shell the page uses, made once. */
export function getAppServersShell(): AppServersShell {
  shell ??= inTauri() ? tauriAppServersShell() : mockOn() ? mockAppServersShell(window as unknown as MockGlobals) : noShell;
  return shell;
}
