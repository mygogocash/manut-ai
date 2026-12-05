// Settings › Source control › For one project (item 99), drawn from props with react-dom/server: no projects says where they come
// from; a picked project shows each of the three choices as all projects' (with its value) or its own. What a press does is
// lib/sourceControl.test.ts's.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { SOURCE_DEFAULTS } from "../lib/sourceControl";
import { ProjectSourceView, type ProjectSourceViewProps } from "./ProjectSource";
import { withoutTags } from "../withoutTags";

const base: ProjectSourceViewProps = { projects: [], project: null, own: {}, all: SOURCE_DEFAULTS, onProject: () => {}, onFlag: () => {}, onMethod: () => {} };
const draw = (over: Partial<ProjectSourceViewProps> = {}) => renderToString(createElement(ProjectSourceView, { ...base, ...over }));
const text = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

afterEach(() => setLang("en"));

describe("source control for one project", () => {
  it("says where projects come from while there are none, and shows no choice", () => {
    const html = draw();
    expect(text(html)).toContain("For one project");
    expect(text(html)).toContain("No projects yet: they come from your coding chats.");
    expect(html).not.toContain("src-project-autoPull");
    expect(html).not.toContain("src-project-merge");
  });

  it("shows each choice as all projects' with its value, for a project that set none", () => {
    const html = draw({ projects: ["/w/shop"], project: "/w/shop", all: { ...SOURCE_DEFAULTS, autoPull: true, mergeMethod: "squash" } });
    expect(html).toContain("/w/shop");
    expect(text(html)).toContain("Automatically pull");
    expect(text(html)).toContain("As all projects (On)");
    expect(text(html)).toContain("As all projects (Off)");
    expect(text(html)).toContain("As all projects (Squash and merge)");
    expect(html.match(/aria-checked="true"[^>]*>As all projects/g)).toHaveLength(2);
    expect(html).toContain('data-testid="src-project-pick"');
  });

  it("says the last method chosen when every project starts from it", () => {
    expect(text(draw({ projects: ["/w/shop"], project: "/w/shop" }))).toContain("As all projects (The last one I chose)");
  });

  it("shows the project's own choices as chosen, and the method it starts on", () => {
    const html = draw({ projects: ["/w/shop"], project: "/w/shop", own: { autoPull: true, dropCredits: false, mergeMethod: "rebase" } });
    expect(html).toMatch(/aria-checked="true"[^>]*>On</);
    expect(html).toMatch(/aria-checked="true"[^>]*>Off</);
    expect(html).toMatch(/<option value="rebase" selected="">Rebase and merge</);
    expect(html).not.toMatch(/<option value="" selected/);
  });

  it("offers every method, the last one chosen, and all projects' in the merge method's list", () => {
    const html = draw({ projects: ["/w/shop"], project: "/w/shop" });
    const merge = html.slice(html.indexOf('data-testid="src-project-merge"'));
    // a project that set none has "as all projects" chosen
    expect(merge).toContain('<option value="" selected="">As all projects');
    expect(merge).toContain('<option value="last">The last one I chose</option>');
    for (const m of ["merge", "squash", "rebase"]) expect(merge).toContain(`<option value="${m}"`);
  });

  it("says nothing of a choice that was kept, and says this Mac could not keep one that was not, in every language", () => {
    const shown = { projects: ["/w/shop"], project: "/w/shop" };
    expect(draw(shown)).not.toContain("src-project-full");
    expect(draw({ ...shown, notKept: false })).not.toContain("src-project-full");
    const html = draw({ ...shown, notKept: true });
    expect(html).toContain('role="alert" data-testid="src-project-full"');
    expect(text(html)).toContain("This Mac could not keep that choice. It keeps the own choices of at most 100 projects, and its storage may be full or blocked.");
    for (const [lang, word] of [["ja", "保存できませんでした"], ["ko", "저장하지 못했습니다"], ["zh", "没能保存"]] as const) {
      setLang(lang);
      expect(text(draw({ ...shown, notKept: true })), lang).toContain(word);
    }
  });

  it("says the same in the languages shown", () => {
    setLang("ja");
    expect(text(draw())).toContain("プロジェクトごとの設定");
    setLang("zh");
    expect(text(draw())).toContain("单个项目的设置");
    setLang("ko");
    expect(text(draw())).toContain("프로젝트별 설정");
  });
});
