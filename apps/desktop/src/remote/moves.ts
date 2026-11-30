// Moving a project, on a machine's side (item 108i; docs/multi-machine.md, part 10 and rule R12). A machine takes both parts:
// the source of a move (it lists what would go, and then hands over the bundle, the patch and the new files in chunks) and the
// target (it takes a plan and its chunks and builds a new project in a folder that did not exist). serve.ts only parses a request
// and asks for the passkey; everything that follows a passkey is here, and every file and git call is the shell's
// (src-tauri/src/move_project.rs, behind `MoveShell`), which keeps the rules of what may be read and where it may be written.
//
// The rules this file keeps:
// - A project is named by an id this machine listed (`projects`), never by a path. A folder on the target is a path the client
//   chose, and is the shell's to judge: it must not exist, and lies one level below a folder in the person's home.
// - The list the person approved is a digest (`moveDigest`). The source reads the project again, before it asks for a passkey and
//   again after, and refuses a list that changed since (`changed`). The target refuses a plan that does not hash to the digest its
//   passkey was bound to.
// - What a machine will carry is bounded: 256 MB over the relay (the limit is checked when the move is listed, when the bundle is
//   made, when the plan arrives and on every chunk), and what no road lifts on the tailnet's door.
// - A move belongs to the device and the channel that opened it, and to nothing else: another device, another channel (a
//   reconnect) or a move this machine did not make is `no_move`. A move nobody touches for ten minutes is dropped, and so is one
//   whose channel closes or whose connection is narrowed.
// - One request at a time works on a move, and a chunk goes only where the part stands: at the offset it has reached, never past
//   the size the plan gave it.
// - Nothing is deleted on either side. The one thing this removes is a move's own staging folder, by the shell, which refuses
//   any other name.
// - Every refusal is one short code. A shell error that is not one reads as `not_taken`: it may hold a path.
import {
  MOVE_IDLE_MS, MOVE_CHUNK, chunkBytes, chunkText, isDigest, moveDigest, moveLimit, movePartsOf, moveTotal, readMoveBundle, readMoveList, readMovePlan,
  type MoveBundle, type MoveList, type MovePart, type MovePlan, type MoveRoad,
} from "@manut/machine-client";
import type { Timers } from "./link";

/** What a move uses of the app's shell (`move_*` in src-tauri/src/lib.rs). Each rejects with one short code. */
export interface MoveShell {
  scan(cwd: string, picked: string[]): Promise<unknown>;
  pack(cwd: string, picked: string[], limit: number): Promise<{ staging: unknown; scan: unknown; bundle: unknown }>;
  read(staging: string, part: MovePart, index: number, offset: number): Promise<{ data: unknown; total: unknown; offset: unknown }>;
  folder(folder: string): Promise<string>;
  begin(): Promise<string>;
  plan(staging: string, plan: MovePlan, bundle: MoveBundle): Promise<void>;
  write(staging: string, part: MovePart, index: number, offset: number, data: string): Promise<void>;
  finish(staging: string, folder: string): Promise<{ folder: string; name: string }>;
  forget(staging: string): Promise<void>;
}

export interface MoveDeps {
  readonly shell: MoveShell;
  /** A project id this machine listed to its folder; undefined for an id it does not know. */
  folder(project: string): Promise<string | undefined>;
  readonly timers: Timers;
  now(): number;
  /** Whether this machine's disk is low enough that it takes no new work (as `start`'s `disk_critical`). */
  diskCritical(): Promise<boolean>;
  /** The new project is listed with the others this machine knows. */
  addProject(folder: string): void;
  /** A move's id: a UUID. */
  id?(): string;
}

export interface Why { ok: false; why: string }
type Done<T> = ({ ok: true } & T) | Why;
const no = (why: string): Why => ({ ok: false, why });

/** The most moves a machine holds open at once, as source or target: each holds a staging folder. */
export const MOVE_OPEN_MAX = 2;

/** A refusal code the shell gave, or `not_taken` for anything else: an error's own words may hold a path. */
export function codeOf(error: unknown): string {
  const text = typeof error === "string" ? error : error instanceof Error ? error.message : "";
  return /^[a-z_]{1,32}$/.test(text) ? text : "not_taken";
}

interface Transfer {
  id: string;
  role: "out" | "in";
  device: string;
  session: string;
  staging: string;
  digest: string;
  /** The target's new folder, as the client chose it and the shell judged it. */
  folder: string | null;
  timer: unknown;
  /** One request at a time works on a move. */
  busy: boolean;
  // the target's, once the plan arrived
  plan: MovePlan | null;
  bundle: MoveBundle | null;
  total: number;
  received: number;
  /** Bytes each part has reached, by `bundle`, `patch` or `file:<index>`. */
  progress: Map<string, number>;
}

const key = (part: MovePart, index: number): string => (part === "file" ? `file:${index}` : part);
const folderText = (folder: unknown): folder is string => typeof folder === "string" && folder.length > 0 && folder.length <= 1024 && !/[\u0000-\u001f\u007f-\u009f]/.test(folder);

export class MachineMoves {
  readonly #live = new Map<string, Transfer>();
  constructor(readonly deps: MoveDeps) {}

  #arm(t: Transfer): void {
    if (t.timer !== null) this.deps.timers.clear(t.timer);
    t.timer = this.deps.timers.set(() => this.#drop(t), MOVE_IDLE_MS);
  }

  /** Lets go of a move: its timer, its record and its staging folder. */
  #drop(t: Transfer): void {
    this.deps.timers.clear(t.timer);
    this.#live.delete(t.id);
    void this.deps.shell.forget(t.staging).catch(() => undefined);
  }

  #owns(device: string, session: string, move: string, role: Transfer["role"]): Transfer | undefined {
    const t = this.#live.get(move);
    return t && t.device === device && t.session === session && t.role === role ? t : undefined;
  }

  /** Runs one step of a move, one at a time, with the move's idle clock restarted after it. */
  async #step<T>(device: string, session: string, move: string, role: Transfer["role"], may: () => string | null, run: (t: Transfer) => Promise<Done<T>>): Promise<Done<T>> {
    const t = this.#owns(device, session, move, role);
    if (!t) return no("no_move");
    const denied = may();
    if (denied) return no(denied);
    if (t.busy) return no("busy");
    t.busy = true;
    try {
      const result = await run(t);
      return result;
    } catch (error) {
      return no(codeOf(error));
    } finally {
      t.busy = false;
      if (this.#live.get(t.id) === t) this.#arm(t);
    }
  }

  // ---- the source ----

  /** What would go from a project this machine listed, for the branches named (none: the current one and its base). */
  async list(project: string, branches: string[] | undefined, may: () => string | null): Promise<Done<{ list: MoveList }>> {
    const denied = may();
    if (denied) return no(denied);
    const cwd = await this.deps.folder(project);
    if (!cwd) return no("no_project");
    try {
      const list = readMoveList(await this.deps.shell.scan(cwd, branches ?? []));
      const after = may();
      if (after) return no(after);
      return list ? { ok: true, list } : no("unread");
    } catch (error) {
      return no(codeOf(error));
    }
  }

  /** What the source can refuse before the person is asked to touch anything: the list changed, it is too large for the road, the
   *  disk is low, or too many moves are open. Null when it may go on. */
  async checkOut(project: string, branches: string[], digest: string, road: MoveRoad | null, may: () => string | null): Promise<string | null> {
    const found = await this.#readOut(project, branches, digest, road, may);
    return typeof found === "string" ? found : null;
  }

  async #readOut(project: string, branches: string[], digest: string, road: MoveRoad | null, may: () => string | null): Promise<string | { cwd: string; list: MoveList }> {
    const denied = may();
    if (denied) return denied;
    if (!isDigest(digest)) return "malformed";
    if (this.#live.size >= MOVE_OPEN_MAX) return "busy";
    const cwd = await this.deps.folder(project);
    if (!cwd) return "no_project";
    if (await this.deps.diskCritical()) return "disk_critical";
    let list: MoveList | null;
    try {
      list = readMoveList(await this.deps.shell.scan(cwd, branches));
    } catch (error) {
      return codeOf(error);
    }
    if (!list) return "unread";
    // The project as it is now must be the list the person read: the same branches at the same tips, the same patch and files.
    if ((await moveDigest(list.plan)) !== digest) return "changed";
    const limit = moveLimit(road);
    if (list.estimate > limit || moveTotal(list.plan, 0) > limit) return "too_large";
    return may() ?? { cwd, list };
  }

  /** After the passkey: reads the project again, makes the bundle (no larger than what the road has left) and keeps the move. */
  async openOut(device: string, session: string, project: string, branches: string[], digest: string, road: MoveRoad | null, may: () => string | null): Promise<Done<{ move: string; bundle: MoveBundle }>> {
    const found = await this.#readOut(project, branches, digest, road, may);
    if (typeof found === "string") return no(found);
    const limit = moveLimit(road);
    const room = limit - moveTotal(found.list.plan, 0);
    if (room <= 0) return no("too_large");
    let packed: Awaited<ReturnType<MoveShell["pack"]>>;
    try {
      packed = await this.deps.shell.pack(found.cwd, branches, room);
    } catch (error) {
      return no(codeOf(error));
    }
    const staging = typeof packed.staging === "string" && /^m[0-9a-f]{32}$/.test(packed.staging) ? packed.staging : null;
    const forget = () => { if (staging) void this.deps.shell.forget(staging).catch(() => undefined); };
    const list = readMoveList(packed.scan), bundle = readMoveBundle(packed.bundle);
    if (!staging || !list || !bundle) { forget(); return no("unread"); }
    // Asked again after the wait: the person may have narrowed this connection while the bundle was made, and the project may have
    // changed since it was read.
    const denied = may();
    if (denied) { forget(); return no(denied); }
    if ((await moveDigest(list.plan)) !== digest) { forget(); return no("changed"); }
    if (moveTotal(list.plan, bundle.bytes) > limit) { forget(); return no("too_large"); }
    const move = this.deps.id?.() ?? crypto.randomUUID();
    const t: Transfer = { id: move, role: "out", device, session, staging, digest, folder: null, timer: null, busy: false, plan: list.plan, bundle, total: moveTotal(list.plan, bundle.bytes), received: 0, progress: new Map() };
    this.#live.set(move, t);
    this.#arm(t);
    return { ok: true, move, bundle };
  }

  /** One chunk of a part of the move this device opened. The shell names it by the plan's own part and index, never a path. */
  async readOut(device: string, session: string, move: string, part: MovePart, index: number, offset: number, may: () => string | null): Promise<Done<{ data: string; total: number }>> {
    return this.#step(device, session, move, "out", may, async (t) => {
      if (!t.plan || !t.bundle) return no("no_move");
      const size = movePartsOf(t.plan, t.bundle).find((p) => p.part === part && p.index === index)?.bytes;
      if (size === undefined) return no("no_part");
      const got = await this.deps.shell.read(t.staging, part, index, offset);
      const after = may();
      if (after) return no(after);
      if (!chunkText(got.data) || got.total !== size || got.offset !== offset || chunkBytes(got.data) > MOVE_CHUNK) return no("unread");
      return { ok: true, data: got.data, total: size };
    });
  }

  // ---- the target ----

  /** What the target can refuse before the person is asked to touch anything: a folder that exists, lies outside the home or is
   *  not one level new, a low disk, or too many moves open. Null when it may go on. */
  async checkIn(digest: string, folder: string, may: () => string | null): Promise<string | null> {
    const denied = may();
    if (denied) return denied;
    if (!isDigest(digest) || !folderText(folder)) return "malformed";
    if (this.#live.size >= MOVE_OPEN_MAX) return "busy";
    if (await this.deps.diskCritical()) return "disk_critical";
    try {
      await this.deps.shell.folder(folder);
    } catch (error) {
      return codeOf(error);
    }
    return may();
  }

  /** After the passkey: the folder is judged again, and a staging folder is made for what is about to arrive. */
  async openIn(device: string, session: string, digest: string, folder: string, may: () => string | null): Promise<Done<{ move: string }>> {
    const why = await this.checkIn(digest, folder, may);
    if (why) return no(why);
    let staging: string;
    try {
      staging = await this.deps.shell.begin();
    } catch (error) {
      return no(codeOf(error));
    }
    const denied = may();
    if (denied) { void this.deps.shell.forget(staging).catch(() => undefined); return no(denied); }
    const move = this.deps.id?.() ?? crypto.randomUUID();
    const t: Transfer = { id: move, role: "in", device, session, staging, digest, folder, timer: null, busy: false, plan: null, bundle: null, total: 0, received: 0, progress: new Map() };
    this.#live.set(move, t);
    this.#arm(t);
    return { ok: true, move };
  }

  /** The plan the passkey's digest named. It is read whole or not at all, must hash to that digest, must fit the road, and is
   *  then kept by the shell, which checks every path of it again. */
  async planIn(device: string, session: string, move: string, rawPlan: unknown, rawBundle: unknown, road: MoveRoad | null, may: () => string | null): Promise<Done<object>> {
    return this.#step(device, session, move, "in", may, async (t) => {
      if (t.plan) return no("planned");
      const plan = readMovePlan(rawPlan), bundle = readMoveBundle(rawBundle);
      if (!plan || !bundle) return no("bad_plan");
      if ((await moveDigest(plan)) !== t.digest) return no("changed");
      const total = moveTotal(plan, bundle.bytes);
      if (total > moveLimit(road)) return no("too_large");
      await this.deps.shell.plan(t.staging, plan, bundle);
      const after = may();
      if (after) return no(after);
      t.plan = plan; t.bundle = bundle; t.total = total;
      return { ok: true };
    });
  }

  /** One chunk, at the offset the part has reached, never past the size the plan gave it, and never past what the move declared in all. */
  async writeIn(device: string, session: string, move: string, part: MovePart, index: number, offset: number, data: string, may: () => string | null): Promise<Done<object>> {
    return this.#step(device, session, move, "in", may, async (t) => {
      if (!t.plan || !t.bundle) return no("no_plan");
      const size = movePartsOf(t.plan, t.bundle).find((p) => p.part === part && p.index === index)?.bytes;
      if (size === undefined) return no("no_part");
      if (!chunkText(data)) return no("bad_chunk");
      const n = chunkBytes(data), at = key(part, index), reached = t.progress.get(at) ?? 0;
      if (offset !== reached) return no("offset");
      if (n > MOVE_CHUNK || offset + n > size || t.received + n > t.total) return no("over");
      await this.deps.shell.write(t.staging, part, index, offset, data);
      const after = may();
      if (after) return no(after);
      t.progress.set(at, reached + n);
      t.received += n;
      return { ok: true };
    });
  }

  /** Builds the project from what arrived, if every part is whole, and lists it with this machine's others. Once the shell was asked
   *  to build, the move is over whether it built or not: a refused one is started again, never resumed. A request that comes too
   *  early (`incomplete`) leaves the move as it is. */
  async finishIn(device: string, session: string, move: string, may: () => string | null): Promise<Done<{ name: string }>> {
    return this.#step(device, session, move, "in", may, async (t) => {
      if (!t.plan || !t.bundle || !t.folder) return no("no_plan");
      const plan = t.plan, bundle = t.bundle;
      if (!movePartsOf(plan, bundle).every((p) => (t.progress.get(key(p.part, p.index)) ?? 0) === p.bytes)) return no("incomplete");
      let made: Awaited<ReturnType<MoveShell["finish"]>>;
      try {
        made = await this.deps.shell.finish(t.staging, t.folder);
      } finally {
        this.#drop(t);
      }
      if (typeof made.folder !== "string" || typeof made.name !== "string" || made.name.length > 255) return no("not_taken");
      this.deps.addProject(made.folder);
      return { ok: true, name: made.name };
    });
  }

  /** The client lets go of a move it opened: its staging folder goes. Letting go of one already gone is not an error. */
  end(device: string, session: string, move: string, role: Transfer["role"]): void {
    const t = this.#owns(device, session, move, role);
    if (t) this.#drop(t);
  }

  /** A channel closed (with its `session`), or every channel of a device went: its moves go with it. */
  endSession(device: string, session?: string): void {
    for (const t of [...this.#live.values()]) if (t.device === device && (session === undefined || t.session === session)) this.#drop(t);
  }

  /** The remote switch went off: every move is dropped. */
  clear(): void {
    for (const t of [...this.#live.values()]) this.#drop(t);
  }

  /** How many moves are open, for tests. */
  get open(): number {
    return this.#live.size;
  }
}
