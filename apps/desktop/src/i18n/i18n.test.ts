import { afterEach, describe, expect, it } from "vitest";
import { createElement, isValidElement, type ReactElement } from "react";
import { detectLang, DICT, LANG_KEY, LANGS, listNodes, listText, readLang, sentenceGap, setLang, t, tx, type Key } from "./index";

const slots = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const keys = Object.keys(DICT.en) as Key[];

describe("i18n", () => {
  afterEach(() => setLang("en"));

  it("carries every key in en, th, ko, ja and zh, none empty", () => {
    expect(LANGS).toEqual(["en", "th", "ko", "ja", "zh"]);
    for (const l of LANGS) {
      expect(Object.keys(DICT[l]).sort(), l).toEqual([...keys].sort());
      for (const k of keys) expect(DICT[l][k].trim(), `${l} ${k}`).not.toBe("");
    }
  });

  it("keeps each key's {slots} the same in every language", () => {
    for (const l of LANGS) for (const k of keys) expect(slots(DICT[l][k]), `${l} ${k}`).toEqual(slots(DICT.en[k]));
  });

  it("keeps setting values, the agents' mode names and technical terms in English in every language", () => {
    // khope 2026-11-16: what needs no translation stays as written (a translated term hides which setting it is)
    const same = ["ctl.mode.ask", "ctl.mode.plan", "ctl.mode.acceptEdits", "ctl.mode.readOnly", "ctl.mode.auto", "ctl.mode.claudeAuto", "ctl.mode.bypass", "ctl.mode.fullAccess", "sq.steer",
      "pn.diff", "pn.worktree", "pn.worktrees", "pn.detached", "rn.chainHead", "rn.fallback", "graph.effort", "graph.main",
      "term.scrollback", "term.gpu", "set.machines",
      // More's entry for that page is named as the page is (item 323), and Manut is a name
      "menu.machines", "menu.manut",
      // the five tones are named as Android names them (item 131)
      "sounds.tone.heaven", "sounds.tone.highwire", "sounds.tone.iridium", "sounds.tone.krypton", "sounds.tone.kzurbSonar"] as const;
    // (the colour sets' names, Graphite, Ocean, Forest, Sunset and Rose, left with the colour picker in item 85i)
    for (const l of LANGS) for (const k of same) expect(DICT[l][k], `${l} ${k}`).toBe(DICT.en[k]);
    const banned = /노력|스티어링|워크트리|변경 내용|종료 코드|스크롤백|ステア|ワークツリー|終了コード|差分|引导|工作树|退出码|差异|游离|回滚行数|令牌/;
    for (const l of LANGS) for (const [k, v] of Object.entries(DICT[l])) expect(v, `${l} ${k}`).not.toMatch(banned);
  });

  it("names the run list Plans: แผนงาน, 계획, 計画, 计划", () => {
    expect(LANGS.map((l) => t("plans.tab", undefined, l))).toEqual(["Plans", "แผนงาน", "계획", "計画", "计划"]);
  });

  it("fills slots, and leaves a slot it has no value for as written", () => {
    expect(t("graph.done", { done: 3, total: 7 })).toBe("3 of 7 done");
    expect(t("graph.done", { done: 3 })).toBe("3 of {total} done");
    setLang("ko");
    expect(t("graph.done", { done: 3, total: 7 })).toBe("7개 중 3개 완료");
  });

  it("uses the stored language; with none, an onboarded install stays English", () => {
    const store = (v: string | null) => ({ getItem: (k: string) => (k === LANG_KEY ? v : k === "manut.onboarded" ? "1" : null) });
    expect(readLang(store(null), ["zh-CN"])).toBe("en");
    expect(readLang(store("ja"), ["zh-CN"])).toBe("ja");
    expect(readLang(store("fr"), ["ko"])).toBe("en");
    expect(readLang(undefined, ["ko"])).toBe("en");
    expect(
      readLang({
        getItem: () => {
          throw new Error("no storage");
        },
      }),
    ).toBe("en");
  });

  it("on a first run (nothing stored, not onboarded) takes the system's language; any zh-* is zh", () => {
    const fresh = { getItem: () => null };
    expect(readLang(fresh, ["zh-CN", "en-US"])).toBe("zh");
    expect(readLang(fresh, ["zh-TW"])).toBe("zh");
    expect(readLang(fresh, ["zh-Hans-CN"])).toBe("zh");
    expect(readLang(fresh, ["th-TH", "en-US"])).toBe("th");
    expect(readLang(fresh, ["ja-JP"])).toBe("ja");
    expect(readLang(fresh, ["ko-KR"])).toBe("ko");
    expect(readLang(fresh, ["fr-FR", "de"])).toBe("en");
    expect(readLang(fresh, ["fr-FR", "th"])).toBe("th");
    expect(readLang(fresh, ["fr-FR", "ko"])).toBe("ko");
    expect(readLang(fresh, undefined)).toBe("en");
    expect(detectLang(["en-GB", "zh-CN"])).toBe("en");
    expect(detectLang([])).toBe("en");
  });

  it("sets <html lang> with the language (zh is zh-CN)", () => {
    const doc = { documentElement: { lang: "en" } };
    const g = globalThis as { document?: unknown };
    const had = g.document;
    g.document = doc;
    try {
      setLang("zh");
      expect(doc.documentElement.lang).toBe("zh-CN");
      setLang("th");
      expect(doc.documentElement.lang).toBe("th");
      setLang("ja");
      expect(doc.documentElement.lang).toBe("ja");
    } finally {
      g.document = had;
    }
  });

  it("tx keeps markup in a slot and the translation's word order", () => {
    setLang("zh");
    const out = tx("pv.manual", { cmd: "CMD" }) as ReactElement<{ children: unknown[] }>;
    expect(isValidElement(out)).toBe(true);
    const flat = (n: unknown): string =>
      Array.isArray(n) ? n.map(flat).join("") : isValidElement(n) ? flat((n.props as { children?: unknown }).children) : String(n ?? "");
    expect(flat(out.props.children)).toBe("请在终端中运行 CMD。");
  });

  it("joins a list the way each language does", () => {
    expect(listText(["Slack", "Discord", "Telegram"], "en")).toBe("Slack, Discord and Telegram");
    expect(listText(["Slack", "Discord"], "zh")).toBe("Slack和Discord");
  });

  it("joins a list of elements in the very words it joins a list of names, with Thai's and set apart (item 382a)", () => {
    const flat = (n: unknown): string =>
      Array.isArray(n) ? n.map(flat).join("") : isValidElement(n) ? flat((n.props as { children?: unknown }).children) : String(n ?? "");
    const names = ["Kit", "Nam", "Pim", "Ton"];
    for (const l of LANGS) {
      for (const n of [1, 2, 3, 4]) {
        const some = names.slice(0, n);
        const words = listText(some, l);
        expect(flat(listNodes(some.map((name) => createElement("b", null, name)), l)), `${l} ${n}`).toBe(l === "th" ? words.replace(/ ?และ/, " และ ") : words);
      }
    }
  });

  it("puts a space between two sentences, and none in Japanese and Chinese", () => {
    expect(LANGS.map((l) => sentenceGap(l))).toEqual([" ", " ", " ", "", ""]);
  });

  it("keeps brand, model and command names in Latin in every language", () => {
    for (const l of LANGS) {
      for (const k of ["omh.pop.body", "update.thenMixed", "acc.headerLine", "gate.text", "cmp.skillHint"] as Key[]) {
        for (const name of DICT.en[k].match(/Claude Code|Codex|Hermes|oh-my-hermes|manut|OmO|pi\b/g) ?? []) expect(DICT[l][k], `${l} ${k}`).toContain(name);
      }
    }
  });

  it("names the assistant Manut in every language, never Buddy, and speaks no Thai with a polite particle (item 320)", () => {
    // The owner's call of 4 Dec 2026 (docs/design/redesign/README.md, "Voice"): Manut is the one name a person reads. The key
    // prefixes `buddy.` and `reach.buddy.` are identifiers and stay, so only the words are checked, in any case and next to any
    // script (a word boundary would not hold beside a Korean or Japanese particle).
    for (const l of LANGS) for (const k of keys) expect(DICT[l][k], `${l} ${k}`).not.toMatch(/buddy/i);
    // The Thai dictionary is item 334's; this holds its rule for any Thai that reaches a dictionary before then: Manut's own
    // voice has no ค่ะ, คะ or ครับ (a shop's replies to its customers are the shop's, and are not in a dictionary). A particle
    // ends a word, so one followed by another Thai letter (คะแนน, "score") is a word of its own. The informal spelling คับ is left out on
    // purpose: it is also the word for "tight", which a line about fit may need.
    for (const l of LANGS) for (const k of keys) expect(DICT[l][k], `${l} ${k}`).not.toMatch(/(ค่ะ|คะ|ครับ)(?![฀-๿])/);
    // and the brand is in Latin letters in every language: each language names Manut as "Manut" where it names it at all
    expect(DICT.en["history.emptyText"]).toBe("Chats with Manut and the team show here, newest first.");
    for (const l of LANGS) expect(DICT[l]["history.emptyText"], l).toContain("Manut");
  });

  it("the terminal's contrast hints promise 4.5:1 for text colours and say dim text can stay below it", () => {
    for (const l of LANGS) {
      for (const k of ["term.contrastAutoHint", "term.contrastHighHint"] as Key[]) {
        expect(DICT[l][k], `${l} ${k}`).toContain("4.5:1");
        expect(DICT[l][k], `${l} ${k}`).toMatch(/dim/i);
      }
      expect(DICT[l]["term.contrastThemeHint"], l).not.toMatch(/dim|4\.5/i);
    }
    expect(DICT.en["term.contrastHighHint"]).toBe("Text colours are lifted to 4.5:1 on every background. Dim text can stay below that.");
  });

  it("writes Simplified, not Traditional, Chinese", () => {
    // 窗 is left out: it is the same in both scripts (Traditional 視窗 is Simplified 视窗; 視 is what marks it).
    const traditional = /[們這個說時麼對會還點開關發連線帳號設處於與為將應單選擇檔顯視鍵輸]/;
    for (const k of keys) expect(DICT.zh[k], k).not.toMatch(traditional);
  });

  it("zh calls a bot's reply 回复, and Settings descriptions end with 。", () => {
    for (const k of ["sounds.hint", "set.reasoningHint", "key.stop", "row.answering", "ss.answering", "note.failed"] as Key[]) {
      expect(DICT.zh[k], k).toContain("回复");
      expect(DICT.zh[k], k).not.toContain("回答");
    }
    const hints = keys.filter((k) => /^(set|look)\.\w*Hint2?$/.test(k) || ["sounds.hint", "lang.hint", "set.profileDefault", "set.profileHere"].includes(k));
    for (const k of hints) expect(DICT.zh[k], k).toMatch(/。$/);
  });
});
