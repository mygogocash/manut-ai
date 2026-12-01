// Run as a machine has its own consent, independent of the relay and Tailscale choices. Only accepting this sheet
// reaches the shell's login-item writer; loading status and opening or cancelling the sheet are reads only.
import { inTauri } from "../lib/tauri";
import { mockStatus as mockHelper, type HelperStatus } from "../terminal/helper";

/** The consent sheet's version, the shell's `run_as_machine::CONSENT_VERSION`. 2: item 153i's line about terminals and agents that keep
 *  running (the owner's words, 1 Dec 2026), so a person who accepted version 1 is asked again and sees it. */
export const MACHINE_CONSENT_VERSION = 2;
/** The sheet without that line, as it reads while the terminal helper's switch is off (`CONSENT_VERSION_WITHOUT_HELPER`). */
export const MACHINE_CONSENT_VERSION_WITHOUT_HELPER = 1;
/** The version of the sheet a person is shown, which is what their yes is to: the line, and so version 2, only while the helper's
 *  switch is on (`run_as_machine::sheet_version`). With the switch off the sheet reads as version 1 did, and a yes to it stands. */
const sheetVersion = (helper: HelperStatus | undefined): number => (helper?.enabled ? MACHINE_CONSENT_VERSION : MACHINE_CONSENT_VERSION_WITHOUT_HELPER);
export type LoginItemState = "notRegistered" | "enabled" | "requiresApproval" | "notFound" | "unavailable";
export interface MachineStatus {
  readonly on: boolean;
  readonly loginItem: LoginItemState;
  readonly keepAwake: { readonly enabled: boolean; readonly held: boolean };
  readonly hidden: boolean;
  /** The terminal helper (item 153i): what the shell reads of it, so this page can say what it keeps. Off, and so shown as
   *  nothing, until its switch is on. */
  readonly helper?: HelperStatus;
}
export interface MachineShell {
  read(): Promise<MachineStatus>;
  set(on: boolean, consentVersion?: number): Promise<MachineStatus>;
}
export interface MachineSnapshot {
  readonly status: MachineStatus | null;
  readonly consenting: boolean;
  readonly busy: boolean;
  readonly failed: boolean;
}

export class MachineSetting {
  #snapshot: MachineSnapshot = { status: null, consenting: false, busy: false, failed: false };
  readonly #listeners = new Set<() => void>();
  #revision = 0;
  constructor(readonly shell: MachineShell) {}
  snapshot = (): MachineSnapshot => this.#snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  #publish(change: Partial<MachineSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...change };
    for (const listener of this.#listeners) listener();
  }
  async load(): Promise<void> {
    // A refresh during a write could return the old OS state after the write's completion. The write itself reads
    // back its result; focus and refresh reads wait until it has finished.
    if (this.#snapshot.busy) return;
    const revision = ++this.#revision;
    try {
      const status = await this.shell.read();
      if (revision === this.#revision) this.#publish({ status, failed: false });
    } catch {
      if (revision === this.#revision) this.#publish({ failed: true });
    }
  }
  async switch(on: boolean): Promise<void> {
    if (this.#snapshot.busy) return;
    if (on) {
      this.#publish({ consenting: true, failed: false });
      return;
    }
    await this.#set(false);
  }
  cancel(): void {
    this.#publish({ consenting: false });
  }
  async accept(): Promise<void> {
    if (!this.#snapshot.consenting || this.#snapshot.busy) return;
    await this.#set(true);
  }
  async #set(on: boolean): Promise<void> {
    // the sheet as it was drawn from this status: the shell takes the yes only if it still reads so
    const consent = on ? sheetVersion(this.#snapshot.status?.helper) : undefined;
    ++this.#revision;
    this.#publish({ consenting: false, busy: true, failed: false });
    try {
      const status = await this.shell.set(on, consent);
      this.#publish({ status });
    } catch {
      // A failed OS or disk write may have changed its state. Read it back, without retrying any write.
      try {
        this.#publish({ status: await this.shell.read(), failed: true });
      } catch {
        this.#publish({ status: null, failed: true });
      }
    } finally {
      this.#publish({ busy: false });
    }
  }
}

let setting: MachineSetting | undefined;

/** Browser previews record stand-in operations only. The installed app always uses the shell-owned preference. */
function shell(): MachineShell {
  if (inTauri()) {
    const invoke = async <T>(cmd: string, args?: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args);
    return { read: () => invoke("machine_status"), set: (on, consentVersion) => invoke("machine_set", { on, consentVersion }) };
  }
  const read = async (): Promise<MachineStatus> => {
    const on = localStorage.getItem("manut.mock.machine") === "on";
    return { on, loginItem: on ? "enabled" : "notRegistered", keepAwake: { enabled: on || localStorage.getItem("manut.awake") !== "off", held: false }, hidden: false, helper: mockHelper() };
  };
  return {
    read,
    async set(on, consentVersion) {
      // as the shell compares: a yes to the sheet as it reads now, for the stand-in helper's switch
      if (on && consentVersion !== sheetVersion(mockHelper())) throw new Error("consent required");
      const mock = window as unknown as { __manutMachineCalls?: string[] };
      (mock.__manutMachineCalls ??= []).push(on ? "register" : "unregister");
      localStorage.setItem("manut.mock.machine", on ? "on" : "off");
      return read();
    },
  };
}

export const machineSetting = (): MachineSetting => (setting ??= new MachineSetting(shell()));
export const machineEnabled = (): boolean => setting?.snapshot().status?.on === true;
