export type ScriptMode = "sequence" | "split";
export interface ScriptLaunch { commands: string[]; mode: ScriptMode; index: number }
export interface TerminalScript {
  id: string;
  name: string;
  commands: string[];
  folder: { kind: "focused" } | { kind: "folder"; path: string };
  mode: ScriptMode;
}
