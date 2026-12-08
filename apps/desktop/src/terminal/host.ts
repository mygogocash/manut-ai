// Where the bottom terminal panel's shells run. In the desktop app: the Tauri shell's `shell_start`
// (src-tauri/src/sessions.rs `start_shell`: the person's login shell, decided there, never named by the page) and
// then the same `session_*` commands every PTY session uses. In a plain browser (dev, e2e against the mock bridge)
// a mock shell echoes typing and answers a few commands, and records every call in `window.__manutShellCalls`.

import type { ScriptLaunch, ScriptMode } from "./scriptTypes";
import { mockPtyOut, nextMockPty } from "../sessions/fg";
import { closeLocalKeep, exitLocalKeep, registerLocalKeep, type LocalKeepGlobals } from "../sessions/localKeepMock";
import { setThisHost } from "../sessions/term/engine-marks";
import { inTauri } from "../lib/tauri";

interface ShellStarted {
  id: number;
  /** the folder the shell started in: the one asked for when it exists, else home */
  cwd: string;
  /** the shell asked for is not on this computer (any more): its name; the default shell started instead */
  missing?: string;
}

/** One shell a Shell terminal may run (src-tauri `shells_available`: fixed candidates whose files exist, the default
 *  first). Only `id` ever goes back to the shell; the program and its arguments are decided there. */
export interface ShellInfo {
  id: string;
  label: string;
  path: string;
  default: boolean;
}

/** `__manutShellHost` (e2e): the mock computer's name, as macOS reports it (with `.local`). */
type HostGlobals = { __manutShellHost?: string };
const MOCK_HOST = "mybox.local";

/** This computer's name, asked once when the app starts (`host_name`), so OSC 7 `file://<name>/…` from any terminal
 *  (a TERMINALS row or a panel shell) counts as local, with and without macOS's `.local`. Nothing else uses it.
 *  Every terminal start waits for it, so no terminal parses output before the name is known. */
let hostAsked: Promise<void> | null = null;
export function learnThisHost(): Promise<void> {
  return (hostAsked ??= (async () => {
    let n = "";
    try {
      n = inTauri()
        ? await (await import("@tauri-apps/api/core")).invoke<string>("host_name")
        : ((globalThis as HostGlobals).__manutShellHost ?? MOCK_HOST);
    } catch {
      /* no name: only an empty host and `localhost` count */
    }
    n = typeof n === "string" ? n.trim() : "";
    if (n) setThisHost([n, n.replace(/\.local\.?$/i, "")]);
  })());
}

export interface ShellHost {
  readonly kind: "tauri" | "mock";
  /** Start a shell in `cwd` (null: home): `shell`, an id from `shells()`, else the login shell. Only a folder, a size
   *  and that id go to the shell, with the full one-shot script when requested. The shell checks it before starting. */
  /** `kept`: `true` is a TERMINALS Shell row's shell (kept by the terminal helper when on, else locally across a reload);
   *  `"local"` is the bottom panel's ordinary shell (kept locally in this app across a reload only, never in the helper, item 214b).
   *  Scripts and sign-in omit `kept` so they always end with the page that started them. */
  start(cwd: string | null, cols: number, rows: number, onData: (d: Uint8Array | string) => void, onExit: (code: number | null) => void, shell?: string, script?: ScriptLaunch, kept?: boolean | "local"): Promise<ShellStarted>;
  checkScript(commands: string[], mode: ScriptMode): Promise<void>;
  /** gh's own sign-in for one more GitHub account (`gh auth login`, `--hostname <host>` when set) in a pseudo-terminal
   *  in the home folder: Settings › Accounts › GitHub. Only the host and a size go to the shell. */
  startGhLogin(host: string | null, cols: number, rows: number, onData: (d: Uint8Array | string) => void, onExit: (code: number | null) => void): Promise<ShellStarted>;
  /** The shells this computer offers for a Shell terminal, the default first. */
  shells(): Promise<ShellInfo[]>;
  write(id: number, data: string): Promise<void>;
  /** The terminal has drawn `bytes` more of shell `id`'s output (the PTY's output credit). */
  ack(id: number, bytes: number): void;
  resize(id: number, cols: number, rows: number): Promise<void>;
  /** Stop the shell (hang-up, then a hard kill) and forget it. Resolves true only when it is known to have exited, as
   *  `SessionHost.close` does (the same `session_close`, item crfj). */
  close(id: number): Promise<boolean>;
}

// ---- Tauri ----------------------------------------------------------------------------------

class TauriShellHost implements ShellHost {
  readonly kind = "tauri" as const;
  private core = () => import("@tauri-apps/api/core");
  async start(cwd: string | null, cols: number, rows: number, onData: (d: Uint8Array) => void, onExit: (c: number | null) => void, shell?: string, script?: ScriptLaunch, kept?: boolean | "local") {
    const { invoke, Channel } = await this.core();
    const data = new Channel<ArrayBuffer>();
    data.onmessage = (b) => onData(new Uint8Array(b));
    const exit = new Channel<number | null>();
    exit.onmessage = (c) => onExit(c);
    await learnThisHost();
    return invoke<ShellStarted>("shell_start", { cwd, shellId: shell || null, script: script ?? null, kept: kept === true, keepLocal: kept === "local", cols, rows, onData: data, onExit: exit });
  }
  async checkScript(commands: string[], mode: ScriptMode) {
    const { invoke } = await this.core();
    await invoke("terminal_script_check", { commands, mode });
  }
  async startGhLogin(host: string | null, cols: number, rows: number, onData: (d: Uint8Array) => void, onExit: (c: number | null) => void) {
    const { invoke, Channel } = await this.core();
    const data = new Channel<ArrayBuffer>();
    data.onmessage = (b) => onData(new Uint8Array(b));
    const exit = new Channel<number | null>();
    exit.onmessage = (c) => onExit(c);
    return invoke<ShellStarted>("gh_login_start", { host, cols, rows, onData: data, onExit: exit });
  }
  async shells() {
    const { invoke } = await this.core();
    return invoke<ShellInfo[]>("shells_available");
  }
  async write(id: number, data: string) {
    const { invoke } = await this.core();
    await invoke("session_write", { id, data });
  }
  /** Drawn bytes not yet sent, by shell: one `session_ack` per shell for everything drawn in the same task. A failed
   *  call puts its bytes back so they ride on the next one. */
  private drawn = new Map<number, number>();
  private sending = false;
  ack(id: number, bytes: number) {
    this.drawn.set(id, (this.drawn.get(id) ?? 0) + bytes);
    if (this.sending) return;
    this.sending = true;
    queueMicrotask(() => {
      this.sending = false;
      const all = [...this.drawn];
      this.drawn.clear();
      void this.core().then(({ invoke }) => {
        for (const [sid, n] of all) void invoke("session_ack", { id: sid, bytes: n }).catch(() => void this.drawn.set(sid, (this.drawn.get(sid) ?? 0) + n));
      });
    });
  }
  async resize(id: number, cols: number, rows: number) {
    const { invoke } = await this.core();
    await invoke("session_resize", { id, cols, rows });
  }
  async close(id: number) {
    this.drawn.delete(id);
    const { invoke } = await this.core();
    // Only the shell's exact true is an exit; anything else, an older shell's null included, is not confirmed.
    return (await invoke<unknown>("session_close", { id })) === true;
  }
}

// ---- Mock -----------------------------------------------------------------------------------

export type MockShellCall =
  | { op: "start"; id: number; cwd: string | null; at: string; cols: number; rows: number; shell?: string; kept?: true | "local" }
  | { op: "gh-login"; id: number; host: string | null }
  | { op: "write"; id: number; data: string }
  | { op: "resize"; id: number; cols: number; rows: number }
  | { op: "close"; id: number };

/** `__manutShellDie` (e2e): the next shells cannot start (`error`: start fails with it) or end at once with `code`,
 *  as a broken login shell does. */
type MockGlobals = LocalKeepGlobals & {
  __manutShellCalls?: MockShellCall[];
  __manutShellHome?: string;
  __manutShellFolders?: string[];
  /** A recording stand-in for the Rust checker, supplied by tests that need a refusal. */
  __manutScriptRefusal?: string;
  __manutShellDie?: { error?: string; code?: number };
  /** e2e: the shells this mock computer has (default: zsh, bash, fish) */
  __manutMockShells?: ShellInfo[];
};

/** The mock computer's shells, as `shells_available` sends them on a Mac with fish installed. */
export const MOCK_SHELLS: ShellInfo[] = [
  { id: "unix:/bin/zsh", label: "zsh", path: "/bin/zsh", default: true },
  { id: "unix:/bin/bash", label: "bash", path: "/bin/bash", default: false },
  { id: "unix:/opt/homebrew/bin/fish", label: "fish", path: "/opt/homebrew/bin/fish", default: false },
];

const MOCK_HOME = "/home/you";
const leafOf = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;

/** Coloured output a person recognises (the mock's `git log` and `pnpm test`), so a theme shot shows colours. */
const GIT_LOG = [
  "\x1b[33m4ae1eb5\x1b[0m \x1b[36m(HEAD -> \x1b[32mmain\x1b[36m, \x1b[31morigin/main\x1b[36m)\x1b[0m Merge pull request #2900 from feature/manut-turn-bubbles",
  "\x1b[33m786f610\x1b[0m Merge pull request #2899 from feature/manut-live-plans",
  "\x1b[33m354759c\x1b[0m \x1b[1mfeat(manut):\x1b[0m live plans in the side panel",
  "\x1b[33m9d01c2e\x1b[0m fix(manut): keep the chat scrolled to the newest message",
];
const TEST_RUN = [
  " \x1b[32m✓\x1b[0m src/app/shortcuts.test.ts \x1b[2m(14 tests)\x1b[0m \x1b[33m12ms\x1b[0m",
  " \x1b[32m✓\x1b[0m src/terminal/panel.test.ts \x1b[2m(6 tests)\x1b[0m \x1b[33m9ms\x1b[0m",
  " \x1b[31m✗\x1b[0m src/chat/scroll.test.ts \x1b[2m(1 failed)\x1b[0m",
  "",
  " \x1b[1mTest Files\x1b[0m  \x1b[1;31m1 failed\x1b[0m\x1b[2m | \x1b[0m\x1b[1;32m2 passed\x1b[0m \x1b[2m(3)\x1b[0m",
];

export class MockShellHost implements ShellHost {
  readonly kind = "mock" as const;
  private live = new Map<number, { line: string; cwd: string; out: (d: string) => void; exit: (c: number | null) => void; gh?: boolean }>();
  constructor(private g: MockGlobals = globalThis as MockGlobals) {}
  private log(c: MockShellCall) {
    (this.g.__manutShellCalls ??= []).push(c);
  }
  private prompt(cwd: string) {
    const home = this.g.__manutShellHome ?? MOCK_HOME;
    return `\x1b[32myou@mock\x1b[0m \x1b[34m${cwd === home ? "~" : leafOf(cwd)}\x1b[0m % `;
  }
  async shells() {
    return (this.g.__manutMockShells ?? MOCK_SHELLS).map((s) => ({ ...s }));
  }
  async checkScript(_commands: string[], _mode: ScriptMode) {
    // The browser does not copy the shell's agent parser. Tests supply the shell's public refusal label.
    if (this.g.__manutScriptRefusal) throw new Error(`terminal_script_agent:${this.g.__manutScriptRefusal}`);
  }
  /** As gh's sign-in: one question; Enter answers it and the program ends (exit 0). */
  async startGhLogin(host: string | null, _cols: number, _rows: number, onData: (d: string) => void, onExit: (c: number | null) => void) {
    const id = nextMockPty();
    const home = this.g.__manutShellHome ?? MOCK_HOME;
    this.log({ op: "gh-login", id, host });
    this.live.set(id, { line: "", cwd: home, out: onData, exit: onExit, gh: true });
    setTimeout(() => onData(`\x1b[2m(mock) gh auth login${host ? ` --hostname ${host}` : ""}\x1b[0m\r\n? Where do you use GitHub? `), 20);
    return { id, cwd: home };
  }
  async start(cwd: string | null, cols: number, rows: number, onData: (d: string) => void, onExit: (c: number | null) => void, shell?: string, script?: ScriptLaunch, kept?: boolean | "local") {
    if (script) {
      await this.checkScript(script.commands, script.mode);
      if (!cwd || (this.g.__manutShellFolders && !this.g.__manutShellFolders.includes(cwd))) throw new Error("terminal_script_folder");
    }
    await learnThisHost();
    // as the shell does: the id is looked up in this computer's list again; one that is not there starts the default
    const list = await this.shells();
    const want = shell ? list.find((s) => s.id === shell) : undefined;
    const missing = shell && !want ? shell.replace(/^unix:/, "").split("/").pop() || shell : undefined;
    const name = want && !want.default ? `${want.label} ` : "";
    const id = nextMockPty();
    const home = this.g.__manutShellHome ?? MOCK_HOME;
    // as the shell does: the folder when it exists (the mock's list; any absolute path when none is set), else home
    const folders = this.g.__manutShellFolders;
    const ok = !!cwd && cwd.startsWith("/") && (!folders || folders.includes(cwd));
    const at = ok ? cwd! : home;
    const die = this.g.__manutShellDie;
    if (die?.error) throw new Error(die.error);
    this.log({ op: "start", id, cwd, at, cols, rows, ...(shell ? { shell } : {}), ...(kept === true || kept === "local" ? { kept } : {}) });
    // Mirror Rust `ShellKeep`: a panel shell (`"local"`) and a Shell row when the helper is off keep output locally for reload adoption.
    const keepLocally = !script && (kept === "local" || (kept === true && !this.g.__manutMockDaemon?.on));
    const registered = keepLocally ? registerLocalKeep(this.g, id, "shell", at, cols, rows, onData) : null;
    const out = registered?.out ?? onData;
    const exit = (c: number | null) => {
      if (registered) exitLocalKeep(this.g, registered.id, c);
      onExit(c);
    };
    this.live.set(id, { line: "", cwd: at, out, exit });
    mockPtyOut(id, out);
    if (typeof die?.code === "number") {
      setTimeout(() => {
        out(`\x1b[31m(mock) the login shell could not read its profile\x1b[0m\r\n`);
        this.live.delete(id);
        exit(die.code!);
      }, 20);
      return { id, cwd: at };
    }
    setTimeout(() => out(`\x1b[2m(mock) ${name}login shell in ${at}\x1b[0m\r\n${this.prompt(at)}`), 20);
    if (script) {
      const commands = script.mode === "sequence" ? script.commands : [script.commands[script.index]];
      await this.write(id, `${commands.join("\r")}\r`);
    }
    return { id, cwd: at, ...(missing ? { missing } : {}) };
  }
  ack() {}
  async write(id: number, data: string) {
    this.log({ op: "write", id, data });
    const s = this.live.get(id);
    if (!s) throw new Error("no such session");
    for (const ch of data) {
      if (ch === "\r" && s.gh) {
        s.out("\r\n✓ Logged in\r\n");
        this.live.delete(id);
        setTimeout(() => s.exit(0), 10);
        return;
      }
      if (ch === "\r") {
        const line = s.line.trim();
        s.line = "";
        const quit = /^exit(?: (\d+))?$/.exec(line);
        if (quit) {
          s.out("\r\nlogout\r\n");
          this.live.delete(id);
          setTimeout(() => s.exit(Number(quit[1] ?? 0)), 10);
          return;
        }
        const body = line === "pwd" ? [s.cwd] : line === "git log --oneline" ? GIT_LOG : line === "pnpm test" ? TEST_RUN : line ? [line] : [];
        s.out(`\r\n${body.map((l) => `${l}\r\n`).join("")}${this.prompt(s.cwd)}`);
      } else if (ch === "\x04" && !s.line) {
        // Ctrl+D at an empty prompt: the shell logs out
        s.out("\r\nlogout\r\n");
        this.live.delete(id);
        setTimeout(() => s.exit(0), 10);
        return;
      } else if (ch === "\x7f") {
        if (s.line) {
          s.line = s.line.slice(0, -1);
          s.out("\b \b");
        }
      } else if (ch >= " ") {
        s.line += ch;
        s.out(ch);
      }
    }
  }
  async resize(id: number, cols: number, rows: number) {
    this.log({ op: "resize", id, cols, rows });
  }
  async close(id: number) {
    this.log({ op: "close", id });
    closeLocalKeep(this.g, id);
    // a mock shell ends at once, so its exit is confirmed; an id this page does not hold has nothing to confirm (item crfj)
    return this.live.delete(id);
  }
}

let host: ShellHost | null = null;
export function getShellHost(): ShellHost {
  return (host ??= inTauri() ? new TauriShellHost() : new MockShellHost());
}
