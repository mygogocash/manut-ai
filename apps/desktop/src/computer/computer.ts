// Computer use on the page (item 82, docs/computer-use.md): what Settings › Computer reads from the shell
// (src-tauri/src/computer/mod.rs) and the two panes of System Settings it opens, behind one interface so the tests use a
// stand-in. The shell reads both permissions without asking for either, and opening a pane grants nothing.
//
// In a plain browser (dev, e2e) with `window.__manutComputerMock` set, a stand-in answers with the status in
// `window.__manutComputer` and records each pane it was asked to open; without it the page says computer use is on the
// Mac only, as it does on Windows and Linux.
import { isMacPlatform } from "../lib/platform";
import type { Key } from "../i18n";
import type { ComputerAsk } from "../lib/protocol";
import { inTauri } from "../lib/tauri";

export type { ComputerAsk };

/** Where things stand, as the shell read it. */
export interface ComputerStatus {
  /** macOS lets Manut AI use accessibility: read windows' text and controls, and act in them. */
  accessibility: boolean;
  /** macOS lets Manut AI capture the screen: pictures of windows. */
  screen: boolean;
  /** This copy is signed with a Developer ID, so macOS keeps both permissions across updates. */
  signed: boolean;
}

/** A pane of System Settings › Privacy & Security the page may open, by name: the shell holds the addresses. `folders` is Files and
 *  Folders, where macOS lists the folders an app was allowed or refused (item 324b). */
export type Pane = "accessibility" | "screen" | "folders";

export interface ComputerShell {
  status(): Promise<ComputerStatus>;
  open(pane: Pane): Promise<void>;
}

type MockGlobals = { __manutComputerMock?: boolean; __manutComputer?: ComputerMock };
const mockOn = () => typeof window !== "undefined" && !!(window as unknown as MockGlobals).__manutComputerMock;

/** Computer use is offered in the Mac app, and in a browser test that asks for the stand-in. */
export const computerOffered = (): boolean => (inTauri() && isMacPlatform()) || mockOn();

/** The shell's two commands. */
export function tauriComputer(): ComputerShell {
  return {
    async status() {
      const { invoke } = await import("@tauri-apps/api/core");
      const s = await invoke<ComputerStatus & { mac: boolean }>("computer_status");
      return { accessibility: s.accessibility, screen: s.screen, signed: s.signed };
    },
    async open(pane) {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("computer_open", { pane });
    },
  };
}

/** The browser stand-in's state and record (e2e). */
interface ComputerMock {
  status: ComputerStatus;
  opened: Pane[];
}

function mockShell(): ComputerShell {
  const g = window as unknown as MockGlobals;
  const m: ComputerMock = (g.__manutComputer ??= { status: { accessibility: false, screen: false, signed: false }, opened: [] });
  return {
    async status() {
      return { ...m.status };
    },
    async open(pane) {
      m.opened.push(pane);
    },
  };
}

let shell: ComputerShell | null = null;
/** The shell this page uses, made once. */
export function getComputerShell(): ComputerShell {
  shell ??= mockOn() && !inTauri() ? mockShell() : tauriComputer();
  return shell;
}

/** The page's one status line: ready when both are on, else what is still missing. Looking at windows needs only
 *  Accessibility; pictures of them need Screen capture too. */
export function statusLine(s: ComputerStatus): Key {
  if (s.accessibility && s.screen) return "computer.ready";
  if (s.accessibility) return "computer.needScreen";
  if (s.screen) return "computer.needAccessibility";
  return "computer.needBoth";
}

// The card's reading of an ask's tool data is a leaf module a lane's own window loads too (item 221c).
export { computerAsk } from "./computerAsk";
