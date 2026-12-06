// The banner over every page while everyone is paused (PauseBanner.tsx; the redesign's team flow, "Pause everyone": "A banner on
// every page", "the banner can't be dismissed", "Resume is the first focusable thing on every page while paused", first in the page after the side menu), drawn from the
// team's state with react-dom/server. Where it is put (first in the page) and what reads the state are PauseBanner's own and
// e2e/team-page.spec.ts's: this test reads the words and the one button.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { TeamState } from "../runtime/mission";
import { PauseBannerView } from "./PauseBanner";
import { withoutTags } from "../withoutTags";

const BOOT = new Date(2026, 10, 22, 10, 0).getTime() / 1000;
const NOW = BOOT * 1000 + 5 * 60_000;
const team = (over: Partial<TeamState> = {}): TeamState => ({ paused: true, since: BOOT, members: ["nam", "pim"], routines: 5, running: [], holds: "team", ...over });
const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const view = (over: Partial<Parameters<typeof PauseBannerView>[0]> = {}) => PauseBannerView({ state: team(), nowMs: NOW, busy: false, error: null, onResume: () => {}, ...over });
const html = (over: Partial<Parameters<typeof PauseBannerView>[0]> = {}) => {
  setLang("en");
  return renderToString(<PauseBannerView state={team()} nowMs={NOW} busy={false} error={null} onResume={() => {}} {...over} />);
};

afterEach(() => setLang("en"));

describe("the banner while everyone is paused", () => {
  it("is nothing when the team is not paused, or its state was never read", () => {
    expect(html({ state: team({ paused: false, since: null }) })).toBe("");
    expect(html({ state: null })).toBe("");
  });

  it("says since when, and that nothing is drafted, sent, posted or paid", () => {
    expect(words(html())).toContain("Everyone is paused since 10:00. Nothing is drafted, sent, posted or paid.");
    expect(html()).toContain('data-testid="pause-banner"');
  });

  it("says only what is true where a pause holds routines alone: no routine runs, and nothing is promised of members", () => {
    const text = words(html({ state: team({ holds: "routines" }) }));
    expect(text).toContain("Everyone is paused since 10:00. No routine runs until you resume.");
    expect(text).not.toContain("Nothing is drafted");
  });

  it("names the day with the time when the pause began on another day", () => {
    const yesterday = new Date(2026, 10, 21, 15, 10).getTime() / 1000;
    expect(words(html({ state: team({ since: yesterday }) }))).toMatch(/paused since Yesterday 15:10\./);
  });

  it("has one button, Resume, and no way to close it: a pause that can be dismissed can be forgotten", () => {
    const out = html();
    expect(out).toMatch(/<button[^>]*data-testid="pause-banner-resume"/);
    expect(words(out)).toContain("Resume");
    expect(out.match(/<button/g)).toHaveLength(1);
    expect(words(out)).not.toMatch(/dismiss|close|hide/i);
  });

  it("is a warning with its own icon, so the state is not shown by colour alone, and is read out once as a short sentence", () => {
    const out = html();
    expect(out).toContain('data-tone="warn"');
    expect(out).toMatch(/class="k-banner-ic"/);
    // the sentence a screen reader hears is put in its live region once the banner is on the page, so the markup alone is empty
    expect(out).toMatch(/<span role="status" class="k-vh"><\/span>/);
  });

  it("holds the button while it works, keeping its width, and says why a resume did not happen under the words", () => {
    const busy = html({ busy: true });
    expect(busy).toMatch(/aria-busy="true"/);
    expect(words(busy)).toContain("Resuming…");
    const failed = html({ error: "Not yet: Connected mode cannot show this for now." });
    expect(failed).toMatch(/role="alert"[^>]*data-testid="pause-banner-error"|data-testid="pause-banner-error"[^>]*role="alert"/);
    expect(words(failed)).toContain("Not yet: Connected mode cannot show this for now.");
  });

  it("resumes when the button is pressed", () => {
    const onResume = vi.fn();
    const banner = view({ onResume }) as ReactElement<{ children: ReactNode }>;
    // the one Banner the view draws, whose action is the button
    const [bannerEl] = flat(banner).filter((e) => "action" in e.props);
    const button = bannerEl.props.action as ReactElement<{ onClick: () => void }>;
    button.props.onClick();
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it("is in the person's words in Japanese, Korean and Chinese", () => {
    for (const [lang, word] of [
      ["ja", "一時停止"],
      ["ko", "일시중지"],
      ["zh", "暂停"],
    ] as const) {
      setLang(lang);
      expect(words(renderToString(<PauseBannerView state={team()} nowMs={NOW} busy={false} error={null} onResume={() => {}} />)), lang).toContain(word);
    }
  });
});

function flat(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(flat);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  return [el, ...flat(el.props.children as ReactNode)];
}
