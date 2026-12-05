// Settings › Artifacts (item 83): the one switch, Allow publishing public artifact links, off by default and saved on this computer,
// and the three steps. What the switch stops is tested where it stops it (src/runtime/http/artifacts.test.ts, ArtifactsPage.test.tsx).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import { ARTIFACT_DEFAULTS, artifactSettings, parseArtifactSettings, setArtifactSettings } from "../lib/artifactLinks";
import { Toggle } from "../pages/kit";
import { APP_PAGES } from "./pages";
import { ArtifactLinksPage, ArtifactLinksView } from "./ArtifactLinksPage";
import { withoutTags } from "../withoutTags";

const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/\s+/g, " ");

function fakeStorage(seed: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(seed));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(), key: () => null, length: 0 } as Storage;
}

/** The first element under `node`, through the children each element was given, that `is` picks. */
function find(node: ReactNode, is: (el: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const one of node) {
      const got = find(one, is);
      if (got) return got;
    }
    return null;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return null;
  return is(node) ? node : find(node.props.children as ReactNode, is);
}

beforeEach(() => setLang("en"));
afterEach(() => vi.unstubAllGlobals());

describe("Settings › Artifacts", () => {
  it("is an App page after Source control", () => {
    const ids = APP_PAGES.map((p) => p.id);
    expect(ids.indexOf("artifacts")).toBe(ids.indexOf("source") + 1);
  });

  it("is off by default, and says what the switch does and how links work", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    const html = renderToString(<ArtifactLinksPage />);
    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"[^>]*aria-label="Allow publishing public artifact links"/);
    const text = words(html);
    expect(text).toContain("Share HTML and Markdown files with your team and manage their public links.");
    expect(text).toContain("Publish HTML and Markdown files as links anyone with the URL can open. Each one is asked first.");
    for (const step of ["1. Choose a file to share", "2. Copy the public link", "3. Manage it"]) expect(text).toContain(step);
    // the second switch, for skills, is off by default too
    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"[^>]*aria-label="Allow sharing skills by link"/);
    // the third, for chats (gap-share-chat), is off by default as well
    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"[^>]*aria-label="Allow sharing chats by link"/);
  });

  it("saves the switch on this computer, and reads anything but a saved yes as off", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    expect(artifactSettings()).toEqual(ARTIFACT_DEFAULTS);
    setArtifactSettings({ publish: true });
    expect(artifactSettings().publish).toBe(true);
    expect(renderToString(<ArtifactLinksPage />)).toMatch(/aria-checked="true"/);
    for (const saved of [null, "", "not json", '{"publish":"yes"}', '{"publish":1}', "[true]"]) {
      expect(parseArtifactSettings(saved).publish, String(saved)).toBe(false);
    }
  });

  it("keeps skills apart: pages on leaves skills off, and only a saved yes turns skills on", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    setArtifactSettings({ publish: true });
    expect(artifactSettings()).toEqual({ publish: true, skills: false, chats: false });
    setArtifactSettings({ skills: true });
    expect(artifactSettings()).toEqual({ publish: true, skills: true, chats: false });
    for (const saved of ['{"skills":"yes"}', '{"skills":1}', '{"publish":true}']) {
      expect(parseArtifactSettings(saved).skills, saved).toBe(false);
    }
  });

  it("keeps chats apart: pages and skills on leave chats off, and only a saved yes turns chats on", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    setArtifactSettings({ publish: true, skills: true });
    expect(artifactSettings().chats).toBe(false);
    setArtifactSettings({ chats: true });
    expect(artifactSettings().chats).toBe(true);
    for (const saved of ['{"chats":"yes"}', '{"chats":1}', '{"publish":true}']) expect(parseArtifactSettings(saved).chats, saved).toBe(false);
  });

  it("tells its owner the new value when pressed", () => {
    const changes: boolean[] = [];
    const skills: boolean[] = [];
    const chats: boolean[] = [];
    const view = ArtifactLinksView({ publish: false, skills: false, chats: false, onPublish: (on) => changes.push(on), onSkills: (on) => skills.push(on), onChats: (on) => chats.push(on), onOpen: () => {} });
    const toggle = find(view, (el) => el.type === Toggle);
    expect(toggle?.props.testId).toBe("art-set-publish");
    (toggle!.props as { onChange: (on: boolean) => void }).onChange(true);
    expect(changes).toEqual([true]);
    const second = find(view, (el) => el.type === Toggle && el.props.testId === "art-set-skills");
    (second!.props as { onChange: (on: boolean) => void }).onChange(true);
    expect(skills).toEqual([true]);
    const third = find(view, (el) => el.type === Toggle && el.props.testId === "art-set-chats");
    (third!.props as { onChange: (on: boolean) => void }).onChange(true);
    expect(chats).toEqual([true]);
  });
});
