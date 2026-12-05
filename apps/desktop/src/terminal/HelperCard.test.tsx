import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { DICT, LANGS, setLang } from "../i18n";
import { HelperCardView } from "./HelperCard";
import type { HelperNote, HelperStatus } from "./helper";
import { withoutTags } from "../withoutTags";

const DEGRADED: HelperStatus = { enabled: true, state: "running", version: "0.1.1", sessions: 3, health: "degraded" };
const noop = () => undefined;
const view = (status: HelperStatus, note: HelperNote | null = null, busy = false) => renderToString(<HelperCardView status={status} busy={busy} note={note} onRestart={noop} />);
const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/\s+/g, " ");

beforeEach(() => setLang("en"));

describe("the degraded-helper card", () => {
  it("draws nothing for a helper that is off, healthy, not yet read or empty", () => {
    for (const change of [{ enabled: false }, { health: "healthy" as const }, { health: "unknown" as const }, { sessions: 0 }]) {
      expect(view({ ...DEGRADED, ...change })).toBe("");
    }
  });

  it("names the count on the one button, and says that nothing ends without it", () => {
    const html = view(DEGRADED);
    expect(html).toContain('data-testid="helper-degraded"');
    const text = words(html);
    expect(text).toContain("Terminals started before cannot reach Apple's certificate service");
    expect(text).toContain("Nothing is ended unless you press Restart.");
    expect(text).toContain("Restart these 3 terminals");
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(words(view({ ...DEGRADED, sessions: 1 }))).toContain("Restart this terminal");
  });

  it("disables the press while one is under way, and says so", () => {
    const html = view(DEGRADED, null, true);
    expect(html).toMatch(/disabled=""[^>]*data-testid="helper-restart"|data-testid="helper-restart"[^>]*disabled/);
    expect(words(html)).toContain("Restarting...");
  });

  it("says what a press found, with the number when it changed", () => {
    expect(words(view(DEGRADED, { kind: "count_changed", now: 4 }))).toContain("The number changed to 4, so nothing was ended.");
    expect(words(view({ ...DEGRADED, sessions: 4 }, { kind: "count_changed", now: 4 }))).toContain("Restart these 4 terminals");
    expect(words(view(DEGRADED, { kind: "still_running", left: 1 }))).toContain("1 did not end in time");
    expect(view(DEGRADED, { kind: "failed" })).toContain('role="alert"');
  });

  it("after a changed count names the helper's own number on the button, whatever the status counts (153i review)", () => {
    const html = renderToString(<HelperCardView status={DEGRADED} busy={false} note={{ kind: "count_changed", now: 1 }} named={1} onRestart={noop} />);
    expect(words(html)).toContain("Restart this terminal");
    expect(words(html)).not.toContain("Restart these 3 terminals");
  });

  it("stays to say how a restart went, once the helper is no longer degraded", () => {
    const html = view({ ...DEGRADED, health: "unknown", sessions: 0 }, { kind: "stopped", ended: 3 });
    expect(html).toContain('role="status"');
    expect(words(html)).toContain("Ended 3. New terminals start in a fresh helper.");
    expect(html).not.toContain('data-testid="helper-restart"');
  });

  it("has its words in all four dictionaries, and none of them is empty", () => {
    for (const key of Object.keys(DICT.en).filter((k) => k.startsWith("daemon."))) {
      for (const lang of LANGS) {
        const word = (DICT[lang] as Record<string, string>)[key];
        expect(word, `${lang} ${key}`).toBeTruthy();
        expect(word.match(/\{n\}/g)?.length ?? 0, `${lang} ${key}`).toBe((DICT.en[key as keyof typeof DICT.en].match(/\{n\}/g) ?? []).length);
      }
    }
  });
});
