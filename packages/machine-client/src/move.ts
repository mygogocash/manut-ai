/// Moving a project to another machine (item 108i; docs/multi-machine.md, part 10 and rule R12): what both ends read, the digest
/// both passkeys are bound to, the limits, and the client that carries the chunks from one machine to the other.
///
/// A move copies, asks first and carries no secret:
/// - The source lists what would go (`move_list`): the branches picked as a bundle, the changes not committed yet in tracked files as
///   one patch, the new files git does not ignore, what was held back (a file the shared masker found a key in) and what was
///   left out, and the remote's address with no user or password. The person reads that list.
/// - `digest` is a SHA-256 of exactly that list (`moveDigest`). The person's passkey for the source and the one for the target are
///   each bound to it (the machine signs `[name, payload]` and the payload holds the digest), the source reads the project again
///   and refuses a list that changed since, and the target refuses a plan that does not hash to it. No other word of the list
///   reaches a machine before the passkeys: the bundle's content is bound by its branches' tip commits (a commit id is a hash of
///   its history), the patch by its sha256, and each new file by its own.
/// - The chunks travel in the channel, at most `MOVE_CHUNK` bytes each (so a message is well inside the channel's 4 MiB), pulled
///   one at a time from the source and pushed one at a time to the target. Over the relay a move is at most `RELAY_MOVE_LIMIT`.
/// - Both machines must give this connection Work (`move_out` at the source, `move_in` at the target, each checked by that machine
///   on every request); this client only stops offering what would be refused.
/// - When this Mac is one end, the person's press of Move at its window is that end's approval, as for every ask on the Mac that
///   does the work, and no passkey is made for it; the other end still asks for its own.
import type { Message } from "./session";

export const MOVE_REQUESTS = ["move_list", "move_out", "move_in"] as const;
/** The most bytes of one part a chunk carries. As base64url it is 2,796,203 characters. */
export const MOVE_CHUNK = 2 * 1024 * 1024;
/** What a full chunk is in characters, with one to spare: a longer text is never a chunk. */
export const MOVE_CHUNK_TEXT = Math.ceil(MOVE_CHUNK / 3) * 4;
/** Over the relay a move is at most this much (256 MB), bundle, patch and files together. */
export const RELAY_MOVE_LIMIT = 256 * 1024 * 1024;
/** On any other road: the most a plan may declare, which no road lifts. */
export const MOVE_LIMIT = 4 * 1024 * 1024 * 1024;
export const MOVE_FILES_MAX = 2000;
export const MOVE_BRANCHES_MAX = 200;
/** How long an answer to the request that makes the bundle or builds the project may take: git works the whole project. */
export const MOVE_SLOW_MS = 15 * 60_000;
/** A move one end holds open and nobody has touched for this long is dropped, and its staging folder with it. */
export const MOVE_IDLE_MS = 10 * 60_000;

/** Where a move's bytes travel: the relay's, the tailnet's door, or nowhere (this Mac itself). */
export type MoveRoad = "relay" | "door" | "local";
export type MovePart = "bundle" | "patch" | "file";
export const MOVE_PARTS: readonly MovePart[] = ["bundle", "patch", "file"];

export interface MoveBranch { name: string; tip: string }
export interface MovePatchFile { path: string; bytes: number }
export interface MoveFile { path: string; bytes: number; sha256: string; exec: boolean }
export interface MoveHeld { path: string; why: "key" | "unread"; in: "patch" | "file" }
export interface MoveLeftOut { path: string; why: "repository" | "lane" | "link" | "special" | "name" }
/** What would go, exactly: every field a person reads, and nothing else. */
export interface MovePlan {
  v: 1;
  name: string;
  current: string;
  branches: MoveBranch[];
  remote: string | null;
  patch: { bytes: number; sha256: string; files: MovePatchFile[] };
  files: MoveFile[];
  held: MoveHeld[];
  leftOut: MoveLeftOut[];
  submodules: boolean;
}
export interface MoveRow { name: string; tip: string; current: boolean; base: boolean }
/** What the person is shown: the plan, every branch they could pick, and an estimate of the bytes the move carries. */
export interface MoveList { plan: MovePlan; available: MoveRow[]; estimate: number }
export interface MoveBundle { bytes: number; sha256: string }

/** A move's answer: what it gave, or one short word for why not (the machine's own refusal codes, or `no_answer`). */
export type Out<T> = ({ ok: true } & T) | { ok: false; why: string };
const refuse = (why: string): { ok: false; why: string } => ({ ok: false, why });

// ---- reading what a machine sends --------------------------------------------------------------------------------------

const object = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const hex = (v: unknown, n: number): v is string => typeof v === "string" && v.length === n && /^[0-9a-f]+$/.test(v);
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const HFS_IGNORABLE = /[‌-‏‪-‮⁪-⁯﻿]/;
const bytesOf = (text: string): number => new TextEncoder().encode(text).length;

/** `part` without the dots and spaces it ends with, as this Mac's file system reads a name (`.git. ` is `.git`). It walks back
 *  from the end once, so its time grows with the part's length and no faster. The regular expression it replaces, `/[. ]+$/`,
 *  tried the run of dots and spaces again from each place in it, which is quadratic in a long run that does not end the part
 *  (CodeQL's js/polynomial-redos, item 202): harmless under `safeRelPath`'s 1024-byte cap, but a cap kept by a check elsewhere. */
export function withoutTrailingDotsAndSpaces(part: string): string {
  let end = part.length;
  while (end > 0 && (part[end - 1] === "." || part[end - 1] === " ")) end--;
  return part.slice(0, end);
}

/** Whether `path` is a path under a project that both ends read as that path alone: the same rule as the shell's `safe_rel`
 *  (relative, short, every part a plain name, no control character, no backslash, and no part that is `.git` on this Mac's file
 *  system in any case, with any trailing dot or space, or with an ignorable character). */
export function safeRelPath(path: string): boolean {
  if (!path || bytesOf(path) > 1024 || path.startsWith("/") || path.includes("\\") || CONTROL.test(path) || HFS_IGNORABLE.test(path)) return false;
  return path.split("/").every((part) => part !== "" && part !== "." && part !== ".." && withoutTrailingDotsAndSpaces(part).toLowerCase() !== ".git" && !part.toLowerCase().startsWith(".git ") && bytesOf(part) <= 255);
}

/** A name shown as it is: short, no control character. */
const shown = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && !CONTROL.test(v);

/** A branch name git would take as one: no space, no control character, none of `~^:?*[\`, no `..` or `@{`, no leading `-`. */
export function branchName(name: unknown): name is string {
  return typeof name === "string" && name.length > 0 && name.length <= 200 && !/[\s\u0000-\u001f\u007f~^:?*[\\]/.test(name) && !name.startsWith("-") && name !== "HEAD" && !name.endsWith(".")
    && !name.includes("..") && !name.includes("@{") && name.split("/").every((p) => p !== "" && !p.startsWith(".") && !p.endsWith(".lock"));
}

/** A plan taken whole or not at all: every field its own shape, no field it does not know, the counts and sizes bounded. */
export function readMovePlan(value: unknown): MovePlan | null {
  const p = object(value), patch = object(p?.patch);
  if (!p || !patch || p.v !== 1 || !shown(p.name, 400) || !branchName(p.current) || !Array.isArray(p.branches) || !Array.isArray(p.files) || !Array.isArray(p.held) || !Array.isArray(p.leftOut)
    || !Array.isArray(patch.files) || typeof p.submodules !== "boolean" || !(p.remote === null || typeof p.remote === "string" && p.remote.length <= 512 && !CONTROL.test(p.remote))
    || !count(patch.bytes) || !hex(patch.sha256, 64) || p.branches.length < 1 || p.branches.length > MOVE_BRANCHES_MAX || p.files.length > MOVE_FILES_MAX || patch.files.length > MOVE_FILES_MAX
    || p.held.length > 2 * MOVE_FILES_MAX || p.leftOut.length > 2 * MOVE_FILES_MAX) return null;
  const branches: MoveBranch[] = [];
  for (const raw of p.branches) {
    const b = object(raw);
    if (!b || !branchName(b.name) || typeof b.tip !== "string" || !(hex(b.tip, 40) || hex(b.tip, 64))) return null;
    branches.push({ name: b.name, tip: b.tip });
  }
  if (new Set(branches.map((b) => b.name)).size !== branches.length || !branches.some((b) => b.name === p.current)) return null;
  const patchFiles: MovePatchFile[] = [];
  for (const raw of patch.files) {
    const f = object(raw);
    if (!f || typeof f.path !== "string" || !safeRelPath(f.path) || !count(f.bytes)) return null;
    patchFiles.push({ path: f.path, bytes: f.bytes });
  }
  const files: MoveFile[] = [];
  for (const raw of p.files) {
    const f = object(raw);
    if (!f || typeof f.path !== "string" || !safeRelPath(f.path) || !count(f.bytes) || !hex(f.sha256, 64) || typeof f.exec !== "boolean") return null;
    files.push({ path: f.path, bytes: f.bytes, sha256: f.sha256, exec: f.exec });
  }
  const held: MoveHeld[] = [];
  for (const raw of p.held) {
    const h = object(raw);
    if (!h || !shown(h.path, 1024) || !["key", "unread"].includes(String(h.why)) || !["patch", "file"].includes(String(h.in))) return null;
    held.push({ path: h.path, why: h.why as MoveHeld["why"], in: h.in as MoveHeld["in"] });
  }
  const leftOut: MoveLeftOut[] = [];
  for (const raw of p.leftOut) {
    const l = object(raw);
    if (!l || !shown(l.path, 1024) || !["repository", "lane", "link", "special", "name"].includes(String(l.why))) return null;
    leftOut.push({ path: l.path, why: l.why as MoveLeftOut["why"] });
  }
  return { v: 1, name: p.name, current: p.current as string, branches, remote: p.remote as string | null, patch: { bytes: patch.bytes, sha256: patch.sha256, files: patchFiles }, files, held, leftOut, submodules: p.submodules };
}

export function readMoveList(value: unknown): MoveList | null {
  const l = object(value);
  const plan = readMovePlan(l?.plan);
  if (!l || !plan || !Array.isArray(l.available) || l.available.length > MOVE_BRANCHES_MAX || !count(l.estimate)) return null;
  const available: MoveRow[] = [];
  for (const raw of l.available) {
    const r = object(raw);
    if (!r || !branchName(r.name) || typeof r.tip !== "string" || !(hex(r.tip, 40) || hex(r.tip, 64)) || typeof r.current !== "boolean" || typeof r.base !== "boolean") return null;
    available.push({ name: r.name, tip: r.tip, current: r.current, base: r.base });
  }
  return { plan, available, estimate: l.estimate };
}

export function readMoveBundle(value: unknown): MoveBundle | null {
  const b = object(value);
  return b && count(b.bytes) && b.bytes > 0 && hex(b.sha256, 64) ? { bytes: b.bytes, sha256: b.sha256 } : null;
}

/** A move's id, as the machine made it: a UUID, never a path and never a number the shell uses. */
export const MOVE_ID = /^[a-f0-9-]{36}$/i;

/** What a chunk's text is: unpadded base64url, no longer than a full chunk. */
export function chunkText(data: unknown): data is string {
  return typeof data === "string" && data.length > 0 && data.length <= MOVE_CHUNK_TEXT && data.length % 4 !== 1 && /^[A-Za-z0-9_-]+$/.test(data);
}

/** How many bytes an unpadded base64url text holds. */
export const chunkBytes = (data: string): number => Math.floor((data.length * 3) / 4);

/** The plan's parts that carry bytes, in the order they travel: the bundle, the patch, then each new file. */
export function movePartsOf(plan: MovePlan, bundle: MoveBundle): { part: MovePart; index: number; bytes: number }[] {
  return [
    { part: "bundle", index: 0, bytes: bundle.bytes },
    ...(plan.patch.bytes > 0 ? [{ part: "patch" as const, index: 0, bytes: plan.patch.bytes }] : []),
    ...plan.files.flatMap((f, index) => (f.bytes > 0 ? [{ part: "file" as const, index, bytes: f.bytes }] : [])),
  ];
}

/** What a move carries in all, for the limit. */
export const moveTotal = (plan: MovePlan, bundle: number): number => bundle + plan.patch.bytes + plan.files.reduce((n, f) => n + f.bytes, 0);

/** The most bytes a move may carry on a road: 256 MB over the relay, the declared maximum on the tailnet's door or this Mac. */
export const moveLimit = (road: MoveRoad | null | undefined): number => (road === "door" || road === "local" ? MOVE_LIMIT : RELAY_MOVE_LIMIT);

/** The digest both passkeys are bound to: SHA-256, in hex, of the plan written in one fixed order and spelling. The same function
 *  runs at the client, at the source (which hashes what it reads again) and at the target (which hashes the plan it is sent). */
export async function moveDigest(plan: MovePlan): Promise<string> {
  const canonical = JSON.stringify([
    1, plan.name, plan.current, plan.branches.map((b) => [b.name, b.tip]), plan.remote,
    [plan.patch.bytes, plan.patch.sha256, plan.patch.files.map((f) => [f.path, f.bytes])],
    plan.files.map((f) => [f.path, f.bytes, f.sha256, f.exec ? 1 : 0]),
    plan.held.map((h) => [h.path, h.why, h.in]),
    plan.leftOut.map((l) => [l.path, l.why]),
    plan.submodules ? 1 : 0,
  ]);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical)));
  return [...hash].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const isDigest = (v: unknown): v is string => hex(v, 64);

// ---- the two ends -------------------------------------------------------------------------------------------------------

/** A machine, or this Mac, in the source's part of a move. */
export interface MoveSource {
  readonly road: MoveRoad;
  list(project: string, branches: readonly string[] | undefined): Promise<Out<{ list: MoveList }>>;
  /** The request that asks for a passkey (on a machine): reads the project again and makes the bundle. */
  open(project: string, branches: readonly string[], digest: string): Promise<Out<{ move: string; bundle: MoveBundle }>>;
  read(move: string, part: MovePart, index: number, offset: number): Promise<Out<{ data: string; total: number }>>;
  end(move: string): Promise<void>;
}

/** A machine, or this Mac, in the target's part of a move. */
export interface MoveTarget {
  readonly road: MoveRoad;
  /** The request that asks for a passkey (on a machine): the folder is checked before it does. */
  open(digest: string, folder: string): Promise<Out<{ move: string }>>;
  plan(move: string, plan: MovePlan, bundle: MoveBundle): Promise<Out<object>>;
  write(move: string, part: MovePart, index: number, offset: number, data: string): Promise<Out<object>>;
  finish(move: string): Promise<Out<{ name: string }>>;
  end(move: string): Promise<void>;
}

export interface MoveJob {
  source: MoveSource;
  target: MoveTarget;
  /** The source's project, as its `projects` named it (or this Mac's folder). */
  project: string;
  /** What the person was shown. The digest is computed from it, never taken from the machine. */
  list: MoveList;
  /** The new folder on the target. */
  folder: string;
  signal?: AbortSignal;
  progress?(done: number, total: number): void;
}

/** Carries the project from `source` to `target`, as the person was shown it, or stops and says why. Each end asks for its own
 *  passkey (the target's first, so a folder it refuses costs the person no touch), both bound to the digest of the list shown.
 *  Whatever happens, both ends are told to let go of the move. */
export async function runMove(job: MoveJob): Promise<Out<{ name: string }>> {
  const { source, target, list } = job;
  if (job.signal?.aborted) return refuse("cancelled");
  if (!branchName(list.plan.current) || list.plan.branches.length === 0) return refuse("bad_plan");
  const digest = await moveDigest(list.plan);
  const branches = list.plan.branches.map((b) => b.name);
  const limit = Math.min(moveLimit(source.road), moveLimit(target.road));
  // Before any prompt: a move too large for a road is refused with its reason, not after a person touched a sensor.
  if (list.estimate > limit || moveTotal(list.plan, 0) > limit) return refuse("too_large");
  const opened = await target.open(digest, job.folder);
  if (!opened.ok) return opened;
  let from: string | null = null;
  try {
    const packed = await source.open(job.project, branches, digest);
    if (!packed.ok) return packed;
    from = packed.move;
    const total = moveTotal(list.plan, packed.bundle.bytes);
    if (total > limit) return refuse("too_large");
    const planned = await target.plan(opened.move, list.plan, packed.bundle);
    if (!planned.ok) return planned;
    let done = 0;
    for (const { part, index, bytes } of movePartsOf(list.plan, packed.bundle)) {
      for (let offset = 0; offset < bytes;) {
        if (job.signal?.aborted) return refuse("cancelled");
        const got = await source.read(from, part, index, offset);
        if (!got.ok) return got;
        // The part is exactly as long as the plan said, at both ends, or it is not this move's part.
        if (got.total !== bytes || !chunkText(got.data)) return refuse("changed");
        const n = chunkBytes(got.data);
        if (n <= 0 || n > MOVE_CHUNK || offset + n > bytes) return refuse("changed");
        const put = await target.write(opened.move, part, index, offset, got.data);
        if (!put.ok) return put;
        offset += n;
        done += n;
        job.progress?.(done, total);
      }
    }
    if (job.signal?.aborted) return refuse("cancelled");
    return await target.finish(opened.move);
  } finally {
    // Idempotent at the machine: a move already finished or dropped is not an error. Nothing on either side is deleted here but
    // the move's own staging folders.
    await Promise.allSettled([from === null ? Promise.resolve() : source.end(from), target.end(opened.move)]);
  }
}

// ---- a machine as an end ---------------------------------------------------------------------------------------------------

/** The view fields a project move reads from a machine client, declared structurally here so `move.ts` does not import `remote.ts`
 *  (`MacView` satisfies this shape, including if new unpaired phases are added later). */
export interface MoveRemoteView {
  readonly phase: string;
  readonly road?: "relay" | "tailnet" | "local" | null | undefined;
  readonly operation?: { readonly note: string | null } | undefined;
}

/** The slice of a paired machine client that a project move calls (`MacRemote` satisfies this structurally), keeping the module
 *  dependency between `remote.ts` and `move.ts` strictly one-way (`remote.ts -> move.ts`). */
export interface MoveRemote {
  readonly view: MoveRemoteView;
  may(name: "move_out" | "move_in"): boolean;
  moveOpen(name: "move_out" | "move_in", payload: Message): Promise<Message | null>;
  moveAsk(message: Message, ms?: number): Promise<Message | null>;
}

/** The road a machine's session came by, as the move names it: the tailnet's door and the local network's door (item 108j)
 *  both carry what a move declares, up to `MOVE_LIMIT`, where the relay is held to its smaller one. A session whose road is not
 *  known counts as the relay: the smaller limit is the safe one. (The move's own "local" is this Mac as an end, not a road.) */
export function moveRoadOf(remote: MoveRemote): MoveRoad {
  const view = remote.view;
  return view.phase === "paired" && (view.road === "tailnet" || view.road === "local") ? "door" : "relay";
}

/** Whether this connection may move a project out of, and into, this machine now: Work, the machine serves both, and it is live. */
export const mayMove = (remote: MoveRemote): { out: boolean; in: boolean } => ({ out: remote.may("move_out"), in: remote.may("move_in") });

function reasonOf(answer: Message | null, remote: MoveRemote): string {
  if (answer?.t === "refused") return typeof answer.reason === "string" && /^[a-z_]{1,32}$/.test(answer.reason) ? answer.reason : "not_taken";
  const note = remote.view.phase === "paired" ? remote.view.operation?.note ?? null : null;
  return typeof note === "string" && note !== "done" && note !== "confirm" ? note : "no_answer";
}

async function step(remote: MoveRemote, message: Message, ms?: number): Promise<Message | null> {
  return remote.moveAsk(message, ms);
}

/** A paired machine in the source's part. `open` is the one request that asks for a passkey; the rest name the move it made. */
export function remoteSource(remote: MoveRemote): MoveSource {
  return {
    get road() { return moveRoadOf(remote); },
    async list(project, branches) {
      const answer = await step(remote, { t: "move_list", project, ...(branches ? { branches: [...branches] } : {}) }, MOVE_SLOW_MS);
      const list = answer?.t === "move_list" ? readMoveList(answer.list) : null;
      return list ? { ok: true, list } : refuse(reasonOf(answer, remote));
    },
    async open(project, branches, digest) {
      const answer = await remote.moveOpen("move_out", { step: "open", project, branches: [...branches], digest });
      const bundle = answer?.t === "done" ? readMoveBundle(answer.bundle) : null;
      return answer?.t === "done" && typeof answer.move === "string" && MOVE_ID.test(answer.move) && bundle ? { ok: true, move: answer.move, bundle } : refuse(reasonOf(answer, remote));
    },
    async read(move, part, index, offset) {
      const answer = await step(remote, { t: "move_out", step: "read", move, part, index, offset });
      const ok = answer?.t === "move_data" && answer.part === part && answer.index === index && answer.offset === offset && chunkText(answer.data) && count(answer.total);
      return ok ? { ok: true, data: answer.data as string, total: answer.total as number } : refuse(reasonOf(answer, remote));
    },
    async end(move) { await step(remote, { t: "move_out", step: "end", move }); },
  };
}

/** A paired machine in the target's part. */
export function remoteTarget(remote: MoveRemote): MoveTarget {
  const done = (answer: Message | null): Out<object> => (answer?.t === "done" ? { ok: true } : refuse(reasonOf(answer, remote)));
  return {
    get road() { return moveRoadOf(remote); },
    async open(digest, folder) {
      const answer = await remote.moveOpen("move_in", { step: "open", digest, folder });
      return answer?.t === "done" && typeof answer.move === "string" && MOVE_ID.test(answer.move) ? { ok: true, move: answer.move } : refuse(reasonOf(answer, remote));
    },
    async plan(move, plan, bundle) { return done(await step(remote, { t: "move_in", step: "plan", move, plan, bundle })); },
    async write(move, part, index, offset, data) { return done(await step(remote, { t: "move_in", step: "write", move, part, index, offset, data })); },
    async finish(move) {
      const answer = await step(remote, { t: "move_in", step: "finish", move }, MOVE_SLOW_MS);
      const moved = object(answer?.moved);
      return answer?.t === "done" && moved && typeof moved.name === "string" ? { ok: true, name: moved.name } : refuse(reasonOf(answer, remote));
    },
    async end(move) { await step(remote, { t: "move_in", step: "end", move }); },
  };
}
