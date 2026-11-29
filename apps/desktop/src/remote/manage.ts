// Management stays on the machine. No caller can select an updater feed, file, version or report input.
import type { Grant } from "./levels";
import type { MayWork } from "./work";
import { clean } from "../report/report";

/** Remote status and reports omit paths as well as the report's usual secret and account masking. */
export const machineText = (text: string): string => text.split("\n").map((line) => clean(line, "").replace(/(?:~\/|\/[A-Za-z0-9._-]+)[^\s,;)]*/g, "[path]")).join("\n");

export interface MachineManagement {
  report(): Promise<string>;
  update(now: boolean, turns: readonly string[], may: MayWork, expectedVersion: string): Promise<string | null>;
}

export interface ManageDevices {
  connections(): { id: string; name: string; grant: Grant; lastSeen: number }[];
  setLevel(device: string, grant: Grant, may: MayWork): Promise<void>;
  pairCode(may: MayWork): Promise<Record<string, unknown> | null>;
  pairAllow(digits: string, grant: Grant, may: MayWork): Promise<boolean>;
}
