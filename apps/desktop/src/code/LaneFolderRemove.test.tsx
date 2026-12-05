// Remove a lane's folder from the lane's own row (item 256, LaneFolderRemove.tsx). The press and the panel's numbers are the
// kept list's own (KeptLanes.test.tsx); here: which rows offer it, and that it is drawn from the host's calls.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LaneFolderRemove, folderRemovable } from "./LaneFolderRemove";
import type { LaneStatus } from "./lane";

describe("a lane's own row offers to remove its folder", () => {
  it("only while the agent is not at work and not waiting for an answer", () => {
    const all: LaneStatus[] = ["needs_you", "working", "failed", "reverted", "checked", "tests_failed", "unconfirmed", "not_run"];
    expect(all.filter(folderRemovable)).toEqual(["failed", "reverted", "checked", "tests_failed", "unconfirmed", "not_run"]);
  });

  it("draws the link for a resting lane and nothing for a working one", () => {
    const rest = renderToString(createElement(LaneFolderRemove, { worktree: "/Users/fon/.manut/lanes/web/qr", status: "checked" }));
    expect(rest).toContain('data-testid="lane-folder-remove"');
    expect(rest).toContain("Remove this lane&#x27;s folder…");
    // nothing is asked or removed by drawing it
    expect(rest).not.toContain("kept-confirm");
    for (const status of ["working", "needs_you"] as const) {
      expect(renderToString(createElement(LaneFolderRemove, { worktree: "/w", status }))).toBe("");
    }
  });
});
