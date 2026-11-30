// Stand-ins for moving a project (item 108i): a source project as the shell would read it, and a shell that holds a few projects and a
// few staging folders in memory and can only forget a staging folder it made, so a test sees what a move removed by what it was asked
// to forget. Used by the machine's own tests (remote/moves.test.ts) and the desktop's (machines/moveRun.test.ts).
import { fromBase64Url, toBase64Url } from "@manut/remote-channel";
import { MOVE_CHUNK, type MoveBundle, type MoveList, type MovePart, type MovePlan } from "@manut/machine-client";
import { vi } from "vitest";
import type { MoveShell } from "../moves";

export const HOME = "/home/person";
export const TIP_FEAT = "a".repeat(40), TIP_MAIN = "b".repeat(40);

export const sha = async (bytes: Uint8Array): Promise<string> => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>))].map((b) => b.toString(16).padStart(2, "0")).join("");
export const filled = (n: number, v: number): Uint8Array => new Uint8Array(n).fill(v);
export const join = (chunks: Uint8Array[]): Uint8Array => { const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0)); let at = 0; for (const c of chunks) { out.set(c, at); at += c.length; } return out; };

/** A source project as the shell would read it: what a bundle, a patch and the new files hold, and what was held back. */
export interface Tree {
  name: string;
  bundle: Uint8Array;
  patch: Uint8Array;
  files: { path: string; data: Uint8Array; exec?: boolean }[];
  held?: MovePlan["held"];
  leftOut?: MovePlan["leftOut"];
  /** The bytes the list says the move would carry, when a test needs a size no stand-in could hold. */
  estimate?: number;
}

export function tree(extra: Partial<Tree> = {}): Tree {
  return { name: "shop", bundle: filled(5000, 7), patch: filled(700, 9), files: [{ path: "notes.txt", data: filled(300, 3) }, { path: "run.sh", data: filled(40, 4), exec: true }], ...extra };
}

export async function listOf(t: Tree): Promise<MoveList> {
  const total = t.bundle.length + t.patch.length + t.files.reduce((n, f) => n + f.data.length, 0);
  const plan: MovePlan = {
    v: 1, name: t.name, current: "feat", branches: [{ name: "feat", tip: TIP_FEAT }, { name: "main", tip: TIP_MAIN }], remote: "https://example.com/shop/till.git",
    patch: { bytes: t.patch.length, sha256: await sha(t.patch), files: t.patch.length ? [{ path: "app.txt", bytes: t.patch.length }] : [] },
    files: await Promise.all(t.files.map(async (f) => ({ path: f.path, bytes: f.data.length, sha256: await sha(f.data), exec: !!f.exec }))),
    held: t.held ?? [], leftOut: t.leftOut ?? [], submodules: false,
  };
  return { plan, available: [{ name: "feat", tip: TIP_FEAT, current: true, base: false }, { name: "main", tip: TIP_MAIN, current: false, base: true }], estimate: t.estimate ?? total };
}

/** A shell that holds a few projects and a few staging folders in memory, and can only forget a staging folder it made: it has no
 *  way to delete anything else, so a test sees what a move removed by what it was asked to forget. */
export function fakeShell(trees: Map<string, Tree>, existing: string[] = []) {
  type Out = { kind: "out"; tree: Tree };
  type In = { kind: "in"; plan?: MovePlan; bundle?: MoveBundle; parts: Map<string, Uint8Array[]> };
  const staging = new Map<string, Out | In>();
  const forgotten: string[] = [];
  const made: string[] = [];
  const built: { folder: string; plan: MovePlan; bundle: Uint8Array; patch: Uint8Array; files: Uint8Array[] }[] = [];
  let n = 0;
  const newId = () => { const id = `m${(++n).toString(16).padStart(32, "0")}`; made.push(id); return id; };
  const bytesOf = (t: Tree, part: MovePart, index: number): Uint8Array => (part === "bundle" ? t.bundle : part === "patch" ? t.patch : t.files[index]!.data);
  const gate: { hold: Promise<void> | null } = { hold: null };
  const shell = {
    scan: vi.fn(async (cwd: string, _picked: string[]) => { const t = trees.get(cwd); if (!t) throw "no_folder"; return listOf(t); }),
    pack: vi.fn(async (cwd: string, _picked: string[], limit: number) => {
      const t = trees.get(cwd);
      if (!t) throw "no_folder";
      if (t.bundle.length > limit) throw "too_large";
      const id = newId();
      staging.set(id, { kind: "out", tree: t });
      return { staging: id, scan: await listOf(t), bundle: { bytes: t.bundle.length, sha256: await sha(t.bundle) } };
    }),
    read: vi.fn(async (id: string, part: MovePart, index: number, offset: number) => {
      const s = staging.get(id);
      if (!s || s.kind !== "out") throw "no_move";
      const bytes = bytesOf(s.tree, part, index);
      if (offset >= bytes.length) throw "range";
      return { data: toBase64Url(bytes.slice(offset, offset + MOVE_CHUNK)), total: bytes.length, offset };
    }),
    folder: vi.fn(async (folder: string) => {
      if (!folder.startsWith(`${HOME}/`) || folder.includes("..")) throw "outside_home";
      if (existing.includes(folder)) throw "exists";
      return folder;
    }),
    begin: vi.fn(async () => { const id = newId(); staging.set(id, { kind: "in", parts: new Map() }); return id; }),
    plan: vi.fn(async (id: string, plan: MovePlan, bundle: MoveBundle) => {
      const s = staging.get(id);
      if (!s || s.kind !== "in") throw "no_move";
      s.plan = plan; s.bundle = bundle;
    }),
    write: vi.fn(async (id: string, part: MovePart, index: number, offset: number, data: string) => {
      if (gate.hold) await gate.hold;
      const s = staging.get(id);
      if (!s || s.kind !== "in") throw "no_move";
      const k = `${part}:${index}`, have = s.parts.get(k) ?? [];
      if (have.reduce((x, c) => x + c.length, 0) !== offset) throw "offset";
      have.push(fromBase64Url(data));
      s.parts.set(k, have);
    }),
    finish: vi.fn(async (id: string, folder: string) => {
      const s = staging.get(id);
      if (!s || s.kind !== "in" || !s.plan || !s.bundle) throw "no_move";
      const part = (k: string) => join(s.parts.get(k) ?? []);
      if (existing.includes(folder)) throw "exists";
      // The target checks every part against its hash before it builds anything, as the shell does.
      if ((await sha(part("bundle:0"))) !== s.bundle.sha256 || (await sha(part("patch:0"))) !== s.plan.patch.sha256) throw "hash";
      for (const [i, f] of s.plan.files.entries()) if ((await sha(part(`file:${i}`))) !== f.sha256) throw "hash";
      built.push({ folder, plan: s.plan, bundle: part("bundle:0"), patch: part("patch:0"), files: s.plan.files.map((_, i) => part(`file:${i}`)) });
      return { folder, name: folder.split("/").pop()! };
    }),
    forget: vi.fn(async (id: string) => { forgotten.push(id); staging.delete(id); }),
  };
  return { shell: shell as MoveShell & typeof shell, staging, forgotten, made, built, gate };
}
