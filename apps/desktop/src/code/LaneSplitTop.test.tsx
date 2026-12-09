// What is drawn above an open lane (LaneSplitTop.tsx): the next step only for a lane with a folder of its own, and the main-moved box
// in the developer's view for every lane with a branch of its own, a restored one with only its branch and base included (CodeRabbit
// on #829). The step and the box are stand-ins here; each is tested where it lives.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SessionRec } from "../sessions/agents";

vi.mock("./LaneStep", () => ({ LaneTop: () => createElement("i", { "data-testid": "lane-top" }) }));
vi.mock("./LaneMovedBox", () => ({ LaneMovedBox: () => createElement("i", { "data-testid": "lane-moved-box" }) }));

const { LaneSplitTop } = await import("./LaneSplitTop");

const rec = (lane: SessionRec["lane"]): SessionRec => ({ id: "s1", agent: "claude", cwd: "/repo", status: "running", lane }) as SessionRec;
const draw = (r: SessionRec, view: "developer" | "owner" = "developer") =>
  renderToString(createElement(LaneSplitTop, { rec: r, chatKey: "s:s1", title: "QR", slot: null, view, branchNow: undefined }));

describe("above an open lane", () => {
  it("draws the moved box for a restored lane with no folder of its own, and no next step", () => {
    const html = draw(rec({ name: "kit/qr", base: "main" }));
    expect(html).toContain('data-testid="lane-moved-box"');
    expect(html).not.toContain('data-testid="lane-top"');
  });

  it("draws both for a lane with a folder of its own", () => {
    const html = draw(rec({ name: "kit/qr", base: "main", worktree: "/repo/.lanes/qr" }));
    expect(html).toContain('data-testid="lane-top"');
    expect(html).toContain('data-testid="lane-moved-box"');
  });

  it("draws no box in the owner's view, which shows no code", () => {
    expect(draw(rec({ name: "kit/qr", base: "main" }), "owner")).not.toContain("lane-moved-box");
  });
});
