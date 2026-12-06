// A machine's status naming its simulator tools (item 277): read with its shape checked, and a machine that says nothing of
// them reads as unknown, never as having none.
import { expect, it } from "vitest";
import { readMachine } from "../src/work";

const base = { t: "status", binding: "b", requests: ["status"], grant: { level: "work", terminal: false, manage: false },
  status: { name: "Mini", atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 1 }, agents: [] } };
const withTools = (tools: unknown) => ({ ...base, status: { ...base.status, tools } });

it("reads the tools a machine names, and nothing more than the two names", () => {
  expect(readMachine(withTools({ ios: true, android: false, path: "/Applications/Xcode.app" }))?.status.tools).toEqual({ ios: true, android: false });
});
it("leaves tools out for a machine that says nothing, and refuses a status whose tools are malformed", () => {
  expect(readMachine(base)?.status.tools).toBeUndefined();
  for (const bad of [null, "yes", [], { ios: true }, { ios: "true", android: false }]) expect(readMachine(withTools(bad))).toBeNull();
});

it("reads the tools' versions as plain numbers only, dropping the others and never the status (item 277b)", () => {
  const read = (versions: unknown) => readMachine(withTools({ ios: true, android: true, versions }))?.status.tools;
  expect(read({ xcode: "16.2", emulator: "35.4.9", platformTools: "35.0.2", path: "/x" })?.versions).toEqual({ xcode: "16.2", emulator: "35.4.9", platformTools: "35.0.2" });
  expect(read({ xcode: "16.2 /Users/me", emulator: "<b>1</b>", platformTools: 35 })).toEqual({ ios: true, android: true });
  expect(read({ xcode: "1".repeat(30) })).toEqual({ ios: true, android: true });
  expect(read("16.2")).toEqual({ ios: true, android: true });
  expect(read({ xcode: "16.2", emulator: "x" })?.versions).toEqual({ xcode: "16.2" });
});
