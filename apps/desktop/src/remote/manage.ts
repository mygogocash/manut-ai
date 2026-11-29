// Management stays on the machine. No caller can select an updater feed, file, version or report input.
import type { Grant } from "./levels";
import type { MayWork } from "./work";

export interface MachineManagement {
  report(): Promise<string>;
  update(now: boolean, turns: readonly string[], may: MayWork): Promise<string | null>;
}

export interface ManageDevices {
  connections(): { id: string; name: string; grant: Grant; lastSeen: number }[];
  setLevel(device: string, grant: Grant, may: MayWork): Promise<void>;
  pairCode(may: MayWork): Promise<Record<string, unknown> | null>;
  pairAllow(digits: string, grant: Grant, may: MayWork): Promise<boolean>;
}
