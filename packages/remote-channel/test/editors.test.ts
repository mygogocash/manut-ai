// editors.ts (item 278k): the fixed list a request from afar names an editor by, and how a client reads the ids a machine's
// `status` says it has.
import { expect, it } from "vitest";
import { REMOTE_EDITOR_IDS, REMOTE_EDITOR_NAMES, isRemoteEditorId, readRemoteEditors } from "../src/index";

it("is item 107's five editors, each with its own name", () => {
  expect(REMOTE_EDITOR_IDS).toEqual(["vscode", "cursor", "windsurf", "zed", "xcode"]);
  expect(Object.keys(REMOTE_EDITOR_NAMES)).toEqual([...REMOTE_EDITOR_IDS]);
});

it("takes an id of the list exactly, and never a path, a flag, a command or another case", () => {
  for (const id of REMOTE_EDITOR_IDS) expect(isRemoteEditorId(id)).toBe(true);
  for (const value of ["/Applications/Visual Studio Code.app", "code", "--new-window", "vscode --goto", "VSCode", " zed", "", null, 1, ["vscode"], { id: "vscode" }]) {
    expect(isRemoteEditorId(value), JSON.stringify(value)).toBe(false);
  }
});

it("reads a machine's editors in the list's order, and anything else as none", () => {
  expect(readRemoteEditors(["zed", "vscode"])).toEqual(["vscode", "zed"]);
  expect(readRemoteEditors([])).toEqual([]);
  expect(readRemoteEditors(["vscode", "/usr/bin/vim"])).toBeNull();
  expect(readRemoteEditors("vscode")).toBeNull();
  expect(readRemoteEditors(undefined)).toBeNull();
  expect(readRemoteEditors(["vscode", "vscode", "vscode", "vscode", "vscode", "vscode"])).toBeNull();
});
