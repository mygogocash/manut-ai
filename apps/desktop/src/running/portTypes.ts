import type { RunningRow } from "./model";

/** Only the shell supplies listeners. A configuration label never adds a listener. */
export type PortRow = Pick<RunningRow, "kind" | "session" | "folder" | "ports"> & { config: string | null; url: string | null };
export interface LanePort { port: number; label: string; target: string | null }
