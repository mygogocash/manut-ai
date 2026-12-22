// Per-call model trace rows on a lane's activity line (item 247c): one row per model call in developer view,
// hidden in a lane's owner view, and never displaying baht or currency estimates.
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Activity, { callTokensText } from "./Activity.slot";
import { initialState, reduce, type Action, type ActivityItem, type AppState } from "../../state/store";
import type { BridgeEvent } from "../../lib/protocol";
import { resetCodeView, setCodeView } from "../../code/codeView";
import { foldId, forceOpen } from "../find/folds";
import { DICT, LANGS, setLang } from "../../i18n";

const T0 = 1_800_000_000_000;
const LANE = "agent:s1";

const build = (evs: BridgeEvent[]): AppState =>
  evs.reduce((s, ev, i) => reduce(s, { type: "event", ev, now: T0 + i * 1000 } as Action), initialState());
const activity = (s: AppState, bot: string): ActivityItem => s.chats[bot]!.items.find((i): i is ActivityItem => i.kind === "activity")!;

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
  resetCodeView();
  forceOpen([]);
  setLang("en");
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetCodeView();
  forceOpen([]);
  setLang("en");
});

describe("per-call model trace rows (item 247c)", () => {
  it("draws one trace row per model call in developer view with tokens and model, and never baht", () => {
    const s = build([
      { event: "turn.start", bot: LANE },
      { event: "tool.start", bot: LANE, tool_id: "t1", name: "read_file", detail: "src/app.ts" },
      { event: "tool.end", bot: LANE, tool_id: "t1", name: "read_file", ok: true, ms: 300 },
      { event: "model.call", bot: LANE, call_id: "msg_1", model: "claude-sonnet-5-5", input_tokens: 1200, output_tokens: 80 },
      // repeated Claude part updates msg_1 in place rather than adding a duplicate row
      { event: "model.call", bot: LANE, call_id: "msg_1", model: "claude-sonnet-5-5", input_tokens: 1200, output_tokens: 95 },
      { event: "model.call", bot: LANE, call_id: "msg_2", model: "claude-sonnet-5-5", input_tokens: 1400, output_tokens: 40 },
      { event: "turn.end", bot: LANE, outcome: "done", usage: { input_tokens: 2600, output_tokens: 135 } },
    ]);
    const item = activity(s, LANE);
    setCodeView("developer");
    forceOpen([foldId(LANE, item.id)]);
    const html = renderToString(<Activity bot={LANE} item={item} live={false} />);
    expect(html.match(/data-testid="activity-model-call"/g)).toHaveLength(2);
    expect(html).toContain("Model call 1");
    expect(html).toContain("Model call 2");
    expect(html).toContain("claude-sonnet-5-5");
    expect(html).toContain("1,200 in · 95 out");
    expect(html).toContain("1,400 in · 40 out");
    expect(html).not.toContain("฿");
    expect(html).not.toContain("$");
  });

  it("allows opening a turn with zero tool steps when model calls were recorded, only in developer view", () => {
    const s = build([
      { event: "turn.start", bot: LANE },
      { event: "model.call", bot: LANE, call_id: "codex-T1-1", model: "gpt-5.4", input_tokens: 900, output_tokens: 30 },
      { event: "turn.end", bot: LANE, outcome: "done", usage: { input_tokens: 900, output_tokens: 30 } },
    ]);
    const item = activity(s, LANE);
    setCodeView("developer");
    const devCollapsed = renderToString(<Activity bot={LANE} item={item} live={false} />);
    expect(devCollapsed).toContain("<button");
    expect(devCollapsed).toContain('aria-expanded="false"');
    expect(devCollapsed).not.toContain("disabled");

    forceOpen([foldId(LANE, item.id)]);
    const devOpen = renderToString(<Activity bot={LANE} item={item} live={false} />);
    expect(devOpen.match(/data-testid="activity-model-call"/g)).toHaveLength(1);
    expect(devOpen).toContain("gpt-5.4");
    expect(devOpen).toContain("900 in · 30 out");

    // owner view hides model-call trace rows completely and keeps the line unclickable
    setCodeView("owner");
    const ownerHtml = renderToString(<Activity bot={LANE} item={item} live={false} />);
    expect(ownerHtml).not.toContain("<button");
    expect(ownerHtml).not.toContain("activity-details");
    expect(ownerHtml).not.toContain("activity-model-call");
    expect(ownerHtml).not.toContain("gpt-5.4");
  });

  it("formats input-only, output-only, and combined counts across all four locales", () => {
    for (const lang of LANGS) {
      setLang(lang);
      expect(DICT[lang]["act.modelCall"]).toBeTruthy();
      expect(callTokensText({ id: "a", input_tokens: 1500, output_tokens: 20 })).not.toContain("฿");
      expect(callTokensText({ id: "b", input_tokens: 1500 })).toContain("1,500");
      expect(callTokensText({ id: "c", output_tokens: 20 })).toContain("20");
    }
  });
});
