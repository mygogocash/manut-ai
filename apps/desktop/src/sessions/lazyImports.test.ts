// What must stay out of the desktop's start path (item rfb3): the split view's renderer, react-markdown and remark-gfm.
// Vite said so with INEFFECTIVE_DYNAMIC_IMPORT; this fails when a start-path file imports them statically again.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");
const read = (f: string) => readFileSync(join(SRC, f), "utf8");

describe("the start path does not import what loads late", () => {
  it("SplitView.tsx is imported only by the session page, which loads when a session opens", () => {
    for (const f of ["sessions/SessionsSection.tsx", "sessions/splitActions.tsx", "sessions/SessionPlans.tsx", "terminal/Panel.tsx", "app/menuClose.ts", "sessions/term/TermMenu.tsx", "app/shortcuts.ts"]) {
      expect(read(f), f).not.toMatch(/["']\.{1,2}\/(sessions\/)?SplitView["']/);
    }
    expect(read("sessions/SessionView.tsx")).toContain('from "./SplitView"');
    expect(read("app/App.tsx")).toContain('import("../sessions/SessionView")');
  });

  it("react-markdown and remark-gfm are imported only by the renderer chunk", () => {
    const files = ["chat/parts/Markdown.tsx", "chat/parts/Bubble.tsx", "chat/parts/Timeline.tsx", "tasks/TasksPage.tsx", "runs/NodeDrawer.tsx", "code/LaneFiles.tsx", "chat/cards/Cards.slot.tsx"];
    for (const f of files) expect(read(f), f).not.toMatch(/from ["'](react-markdown|remark-gfm)["']/);
    expect(read("chat/parts/Markdown.tsx")).toContain('import("./MarkdownRender")');
    expect(read("chat/parts/MarkdownRender.tsx")).toContain('from "react-markdown"');
  });
});
