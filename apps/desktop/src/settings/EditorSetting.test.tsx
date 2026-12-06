// Settings › Developer › Editor for one project (item 280), drawn from props with react-dom/server: no projects says where they
// come from; a picked project shows its own editor or follows all projects' (named). What a press keeps is code/editor.test.ts's.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { ProjectEditorView, type ProjectEditorViewProps } from "./EditorSetting";
import { withoutTags } from "../withoutTags";

const VS = { id: "vscode", label: "Visual Studio Code" };
const ZED = { id: "zed", label: "Zed" };
const base: ProjectEditorViewProps = { installed: [VS, ZED], projects: [], project: null, own: null, all: "auto", onProject: () => {}, onPick: () => {} };
const draw = (over: Partial<ProjectEditorViewProps> = {}) => renderToString(createElement(ProjectEditorView, { ...base, ...over }));
const text = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

afterEach(() => setLang("en"));

describe("the editor for one project", () => {
  it("says where projects come from while there are none, and shows no choice", () => {
    const html = draw();
    expect(text(html)).toContain("Editor for one project");
    expect(text(html)).toContain("No projects yet");
    expect(html).not.toContain("dev-editor-project-editor");
  });

  it("shows a project that set none as following all projects, naming that choice", () => {
    expect(text(draw({ projects: ["/w/shop"], project: "/w/shop" }))).toContain("As all projects (Automatic)");
    expect(text(draw({ projects: ["/w/shop"], project: "/w/shop", all: "zed" }))).toContain("As all projects (Zed)");
  });

  it("selects the project's own editor, and shows an own editor not found here as following all projects", () => {
    const own = draw({ projects: ["/w/shop"], project: "/w/shop", own: "zed" });
    expect(own).toMatch(/<option value="zed" selected/);
    const gone = draw({ projects: ["/w/shop"], project: "/w/shop", own: "cursor" });
    expect(gone).toMatch(/<option value="" selected/);
  });

  it("says when this Mac could not keep a choice, in every language", () => {
    for (const l of ["en", "ja", "ko", "zh"] as const) {
      setLang(l);
      expect(draw({ notKept: true })).toContain("dev-editor-project-full");
    }
  });
});
