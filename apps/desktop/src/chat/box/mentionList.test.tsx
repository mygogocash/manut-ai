// The `@` list (item 324, the flow's "Mention a teammate"): a face and what each member is doing, a paused member greyed with Paused and
// an offer to resume first, and the one row "Add a member" on a team with nobody else on it. In four languages.
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import type { Bot } from "../../lib/protocol";
import { resumeTeam, teammates } from "./AgentBox";
import { MentionPicker, type MentionOffer } from "./BoxParts";
import type { Member } from "./context";
import { isPaused, stateWord } from "./mentionState";

afterEach(() => setLang("en"));

const bot = (name: string, over: Partial<Bot> = {}): Bot => ({ name, display_name: name.toUpperCase(), is_default: false, model: "", provider: "", description: "", status: "online", running: false, ...over });
const members: Member[] = [
  { name: "kami", label: "Kami", state: "working" },
  { name: "ploy", label: "Ploy", state: "paused" },
  { name: "mint", label: "Mint", state: "idle" },
];
const draw = (props: Partial<Parameters<typeof MentionPicker>[0]> = {}) => renderToString(<MentionPicker items={members} active={0} onPick={() => {}} onHover={() => {}} {...props} />);
const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("teammates", () => {
  it("lists every member but the one whose chat it is, with their state when it is given", () => {
    const bots = [bot("kami"), bot("ploy", { paused: true }), bot("mint")];
    expect(teammates(bots, "kami").map((m) => m.name)).toEqual(["ploy", "mint"]);
    expect(teammates(bots, "kami")[0]).not.toHaveProperty("state");
    const withState = teammates(bots, "kami", (b) => (b.paused ? "paused" : "idle"));
    expect(withState.map((m) => m.state)).toEqual(["paused", "idle"]);
  });
});

describe("the state words", () => {
  it("are the Team page's own words, and say Paused for a paused member", () => {
    expect(stateWord("paused")).toBe("Paused");
    expect(stateWord("working")).toBe("Working");
    expect(stateWord("needs")).toBe("Needs you");
    expect(stateWord("offline")).toBe("Not connected");
    expect(stateWord("stuck")).toBe("Could not finish");
    expect(stateWord("idle")).toBe("Idle");
    expect(isPaused({ state: "paused" })).toBe(true);
    expect(isPaused({ state: "idle" })).toBe(false);
    expect(isPaused({})).toBe(false);
  });

  it("are words in ja, ko and zh, none of them the English", () => {
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      for (const s of ["paused", "working", "needs", "offline", "stuck", "idle"] as const) {
        expect(stateWord(s), `${lang} ${s}`).not.toBe("");
        expect(stateWord(s), `${lang} ${s}`).not.toMatch(/^[A-Za-z ]+$/);
      }
    }
  });
});

describe("the @ list", () => {
  it("shows each member with a face, their name and what they are doing", () => {
    const html = draw();
    expect(count(html, 'data-testid="mention-option"')).toBe(3);
    // a face beside each (the Avatar), the @name a mention is written with, the name people read, and the state word
    expect(count(html, 'class="ui-av mn-face"')).toBe(3);
    expect(html).toMatch(/@(<!-- -->)?kami/);
    expect(html).toContain(">Kami<");
    expect(html).toMatch(/data-testid="mention-state">Working</);
    expect(html).toMatch(/data-testid="mention-state">Idle</);
    expect(html).toContain('aria-selected="true"');
  });

  it("greys a paused member and says Paused, and still lists them: the person may mean to ask once the team is back", () => {
    const html = draw();
    expect(html).toMatch(/class="sk-row mn-row paused"[^>]*data-name="ploy"[^>]*data-state="paused"/);
    expect(html).toMatch(/data-testid="mention-state">Paused</);
    expect(count(html, " paused")).toBe(1);
  });

  it("is one row, Add a member, on a team with nobody else on it, which opens My team", () => {
    const html = draw({ items: [], onAdd: () => {} });
    expect(html).toContain('data-testid="mention-add"');
    expect(html).toContain(">Add a member<");
    expect(html).toContain(">My team<");
    expect(html).not.toContain("mention-option");
    expect(html).not.toContain("No teammate");
  });

  it("says nobody has that name where there is no add row to show", () => {
    const html = draw({ items: [] });
    expect(html).toContain("No teammate has that name");
    expect(html).not.toContain("mention-add");
  });

  it("keeps the text field's focus: no row or button takes it on a press", () => {
    // onMouseDown preventDefault is the app's way; the rows are not buttons or inputs, so nothing here can take the focus by itself
    const html = draw();
    expect(html).not.toContain("<button");
    expect(html).not.toContain("tabindex");
  });

  it("speaks ja, ko and zh in the add row", () => {
    for (const [lang, add] of [["ja", "メンバーを追加"], ["ko", "팀원 추가"], ["zh", "添加队友"]] as const) {
      setLang(lang);
      expect(draw({ items: [], onAdd: () => {} }), lang).toContain(`>${add}<`);
    }
  });
});

describe("the offer on a paused member", () => {
  const offer = (over: Partial<MentionOffer> = {}): MentionOffer => ({ member: members[1], busy: false, error: null, at: 0, ...over });

  it("takes the list's place and asks first, with Resume everyone and Mention anyway", () => {
    const html = draw({ offer: offer() });
    expect(html).toContain('data-testid="mention-offer"');
    expect(html).toContain("Ploy is paused");
    expect(html).not.toContain("mention-option");
    expect(html).toMatch(/<button[^>]*class="mn-btn primary on"[^>]*data-testid="mention-resume"[^>]*>Resume everyone<\/button>/);
    expect(html).toMatch(/<button[^>]*class="mn-btn"[^>]*data-testid="mention-anyway"[^>]*>Mention anyway<\/button>/);
    expect(html.indexOf("mention-resume")).toBeLessThan(html.indexOf("mention-anyway"));
  });

  it("marks the key's choice: Mention anyway when the arrows moved to it", () => {
    const html = draw({ offer: offer({ at: 1 }) });
    expect(html).toMatch(/class="mn-btn primary"[^>]*data-testid="mention-resume"/);
    expect(html).toMatch(/class="mn-btn on"[^>]*data-testid="mention-anyway"/);
  });

  it("says it is resuming while the call runs, with both buttons held", () => {
    const html = draw({ offer: offer({ busy: true }) });
    expect(html).toContain("Resuming…");
    expect(count(html, "disabled")).toBe(2);
  });

  it("says why when resuming failed, as an alert, and keeps both ways open", () => {
    const html = draw({ offer: offer({ error: "Could not resume the team. Try again from My team." }) });
    expect(html).toMatch(/role="alert"[^>]*data-testid="mention-offer-error"/);
    expect(html).toContain("Could not resume the team.");
    expect(html).not.toContain("disabled");
  });

  it("speaks ja, ko and zh", () => {
    for (const [lang, resume, anyway] of [["ja", "全員を再開", "そのままメンションする"], ["ko", "모두 다시 시작", "그래도 멘션"], ["zh", "全员恢复", "仍然提及"]] as const) {
      setLang(lang);
      const html = draw({ offer: offer() });
      expect(html, lang).toContain(`>${resume}</button>`);
      expect(html, lang).toContain(`>${anyway}</button>`);
      expect(html, lang).not.toContain("is paused");
    }
  });
});

describe("resumeTeam", () => {
  it("is null once the team is resumed", async () => {
    const teamResume = vi.fn().mockResolvedValue({ paused: false });
    await expect(resumeTeam({ teamResume })).resolves.toBeNull();
    expect(teamResume).toHaveBeenCalledTimes(1);
  });

  it("says why when the runtime refuses, in words and never an empty string", async () => {
    const why = await resumeTeam({ teamResume: vi.fn().mockRejectedValue(new Error("boom")) });
    expect(typeof why).toBe("string");
    expect(why).not.toBe("");
  });
});
