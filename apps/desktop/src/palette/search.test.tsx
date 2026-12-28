// ⌘K as the sidebar's Search (item 323, chat.md "Search everything"). Before anything is typed it opens on the newest chats;
// typed, it also finds the members by name and More's pages by their own titles; when nothing matches, its way forward is Ask
// Manut instead, which only hands the words to Home's box; and a screen reader hears how many results there are.
import { beforeEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import { buildGroups, flat, noneWords, RECENT_LIMIT, resultCount, type Group } from "./groups";
import { memberRoute, memberRows, moreRoutes, type PaletteCtx } from "./registry";
import { moreEntries } from "../sidebar/menu";
import { PaletteView } from "./Palette";

const calls: string[] = [];
const spy = (name: string) => (...a: unknown[]) => void calls.push(`${name}(${a.join(",")})`);
const noop = () => {};

function ctx(over: Partial<PaletteCtx> = {}): PaletteCtx {
  return {
    lang: "en",
    bots: [
      { name: "buddy", displayName: "Buddy" },
      { name: "nam", displayName: "Nam" },
    ],
    buddy: { name: "buddy", displayName: "Buddy" },
    people: false,
    places: {},
    openPage: spy("openPage"),
    openHistory: spy("openHistory"),
    openSettings: spy("openSettings"),
    newThread: spy("newThread"),
    setLanguage: spy("setLanguage"),
    openNewSessionMenu: spy("openNewSessionMenu"),
    openKeySheet: spy("openKeySheet"),
    openLaneSwitcher: spy("openLaneSwitcher"),
    toggleSide: spy("toggleSide"),
    workflows: [],
    runWorkflow: spy("runWorkflow"),
    openMember: spy("openMember"),
    openActivity: spy("openActivity"),
    openAutomations: spy("openAutomations"),
    askManut: spy("askManut"),
    ...over,
  };
}

const chat = (n: number, label = `Refund ${n}`) => ({ id: `chat:${n}`, label, hint: "Nam", run: spy(`chat${n}`) });
const keys = (groups: Group[]) => groups.map((g) => g.key);
const ids = (groups: Group[]) => flat(groups).map((r) => r.id);

beforeEach(() => {
  calls.length = 0;
  setLang("en");
});

describe("before anything is typed", () => {
  it("opens on the newest chats, at most a few and in the order given, before the pages and what can be done", () => {
    const chats = Array.from({ length: RECENT_LIMIT + 2 }, (_, i) => chat(i));
    const groups = buildGroups(ctx(), "", chats);
    expect(keys(groups)).toEqual(["recent", "go", "do"]);
    expect(groups[0].heading).toBe("pal.recent");
    expect(groups[0].rows.map((r) => r.id)).toEqual(chats.slice(0, RECENT_LIMIT).map((r) => r.id));
    groups[0].rows[1].run();
    expect(calls).toEqual(["chat1()"]);
  });

  it("leaves Recent out with no chat yet, and once something is typed, groups chats under Chats", () => {
    expect(keys(buildGroups(ctx(), "", []))).toEqual(["go", "do"]);
    expect(keys(buildGroups(ctx(), "refund", [chat(1)]))).toEqual(["chats", "history"]);
  });

  it("lists no member and no way forward: the team is My team's list, and nothing has been missed yet", () => {
    expect(ids(buildGroups(ctx(), "", [chat(1)])).filter((id) => id.startsWith("member:") || id === "ask:manut")).toEqual([]);
  });

  it("names New chat and My team as the sidebar does", () => {
    const go = buildGroups(ctx(), "", []).find((g) => g.key === "go")!.rows;
    expect(go.filter((r) => r.id === "go:new" || r.id === "go:team").map((r) => r.label)).toEqual(["New chat", "My team"]);
  });

  it("goes to More's Activity and Automations with the menu's pages, under More's names", () => {
    const go = buildGroups(ctx(), "", []).find((g) => g.key === "go")!.rows;
    expect(go.filter((r) => r.id === "go:activity" || r.id === "go:automations").map((r) => r.label)).toEqual(["Activity", "Automations"]);
  });
});

describe("typed", () => {
  it("finds a member by the name shown, says Team member beside them, and opens them by the name the runtime knows them by", () => {
    const nam = flat(buildGroups(ctx(), "nam", [])).find((r) => r.id === "member:nam")!;
    expect(nam.label).toBe("Nam");
    expect(nam.hint).toBe("Team member");
    nam.run();
    expect(calls).toEqual(["openMember(nam)"]);
  });

  it("finds a member by the name the runtime knows them by too", () => {
    const c = ctx({ bots: [{ name: "kai-shop", displayName: "Kai" }] });
    expect(ids(buildGroups(c, "kai-shop", []))).toContain("member:kai-shop");
  });

  // "⌘K, then type a member's name" is a way in to the member's page (item 359, flows/team.md); only a person who helps at the shop has
  // no such page, and goes on getting the member's main chat.
  it("sends a found member to their page, and to their main chat where the person only helps", () => {
    const opened: string[] = [];
    const open = { page: (bot: string) => void opened.push(`page:${bot}`), chat: (bot: string) => void opened.push(`chat:${bot}`) };
    for (const helper of [false, true]) {
      flat(buildGroups(ctx({ openMember: memberRoute(helper, open) }), "nam", []))
        .find((r) => r.id === "member:nam")!
        .run();
    }
    expect(opened).toEqual(["page:nam", "chat:nam"]);
  });

  it("does not list the whole team for the words beside them", () => {
    const found = ids(buildGroups(ctx(), "team", []));
    expect(found).toContain("go:team");
    expect(found.filter((id) => id.startsWith("member:"))).toEqual([]);
    expect(memberRows(ctx()).every((r) => !r.keywords?.includes("Team member"))).toBe(true);
  });

  it("keeps a member and a page of the same name separated in their own source groups", () => {
    const groups = buildGroups(ctx({ bots: [{ name: "code", displayName: "Code" }] }), "code", []);
    expect(groups.find((g) => g.key === "members")?.rows.map((r) => r.id)).toContain("member:code");
    expect(groups.find((g) => g.key === "actions")?.rows.map((r) => r.id)).toContain("go:code");
  });

  it("finds Activity and Automations by their names and by their pages' own titles, and opens them", () => {
    const cases = [
      ["activity", "go:activity", "openActivity()"],
      ["activity log", "go:activity", "openActivity()"],
      ["automations", "go:automations", "openAutomations()"],
      ["routines", "go:automations", "openAutomations()"],
      ["memory", "go:customize", "openPage(customize)"],
      ["connections", "go:customize", "openPage(customize)"],
    ] as const;
    for (const [q, id, call] of cases) {
      calls.length = 0;
      const row = flat(buildGroups(ctx(), q, [])).find((r) => r.id === id);
      expect(row, q).toBeDefined();
      row!.run();
      expect(calls, q).toEqual([call]);
    }
  });

  it("offers no member, Activity or Automations while the app gives the palette no way to open them", () => {
    const c = ctx({ openMember: undefined, openActivity: undefined, openAutomations: undefined });
    // "a" would find Nam and Activity, and does with them offered
    expect(ids(buildGroups(ctx(), "a", []))).toEqual(expect.arrayContaining(["member:nam", "go:activity", "go:automations"]));
    expect(ids(buildGroups(c, "a", [])).filter((id) => id.startsWith("member:") || id === "go:activity" || id === "go:automations")).toEqual([]);
  });

  it("offers Activity and Automations to whom More lists them for: the owner, and never a helper", () => {
    const open = { activity: spy("openActivity"), automations: spy("openAutomations") };
    const more = (helper: boolean) => (["activity", "automations"] as const).filter((e) => moreEntries(helper).includes(e)).map((e) => `go:${e}`);
    const found = (helper: boolean) => ids(buildGroups(ctx({ openActivity: undefined, openAutomations: undefined, ...moreRoutes(helper, open) }), "a", [])).filter((id) => id === "go:activity" || id === "go:automations");
    expect(found(false)).toEqual(["go:activity", "go:automations"]);
    expect(found(true)).toEqual([]);
    // one rule for both: what Search offers is what More lists
    for (const helper of [false, true]) expect(found(helper)).toEqual(more(helper));
    // the owner's rows open what More opens
    for (const [q, id] of [["activity", "go:activity"], ["automations", "go:automations"]] as const) flat(buildGroups(ctx({ ...moreRoutes(false, open) }), q, [])).find((r) => r.id === id)!.run();
    expect(calls).toEqual(["openActivity()", "openAutomations()"]);
  });
});

describe("when nothing matches", () => {
  it("offers Ask Manut instead with the words, then History's search; the ask only hands the words over", () => {
    const groups = buildGroups(ctx(), "zzzz", []);
    expect(keys(groups)).toEqual(["ask", "history"]);
    const ask = groups[0].rows[0];
    expect(ask.label).toBe("Ask Manut instead");
    expect(ask.hint).toBe("zzzz");
    ask.run();
    expect(calls).toEqual(["askManut(zzzz)"]);
  });

  it("asks with the words as typed, without the spaces round them", () => {
    flat(buildGroups(ctx(), "  zz top  ", [])).find((r) => r.id === "ask:manut")!.run();
    expect(calls).toEqual(["askManut(zz top)"]);
  });

  it("offers no ask while something matches, or while no member can take a new chat", () => {
    expect(ids(buildGroups(ctx(), "refund", [chat(1)]))).not.toContain("ask:manut");
    expect(keys(buildGroups(ctx({ askManut: undefined }), "zzzz", []))).toEqual(["history"]);
  });

  it("says what was searched and in how many chats, and only that nothing was found with no chat at all", () => {
    expect(noneWords("zzzz", 128)).toBe('Nothing matches "zzzz" in 128 chats');
    expect(noneWords("zzzz", 1)).toBe('Nothing matches "zzzz" in 1 chat');
    expect(noneWords("zzzz", 0)).toBe("Nothing found");
    setLang("ja");
    expect(noneWords("在庫", 3)).toBe("3 件のチャットに「在庫」に一致するものはありません");
  });

  it("asks in the person's language", () => {
    setLang("ko");
    expect(flat(buildGroups(ctx(), "zzzz", []))[0].label).toBe("대신 Manut에게 묻기");
  });
});

describe("the count a screen reader hears", () => {
  it("counts the ranked results only, not the ways forward after them", () => {
    expect(resultCount(buildGroups(ctx(), "zq", [chat(1, "Parcel zq one"), chat(2, "Parcel zq two")]))).toBe(2);
    expect(resultCount(buildGroups(ctx(), "zzzz", []))).toBe(0);
    expect(resultCount(buildGroups(ctx(), "", [chat(1)]))).toBe(0);
  });

  const one: Group = { key: "results", rows: [{ id: "chat:1", label: "Refund", run: noop }], icon: "search" };
  const two: Group = { ...one, rows: [...one.rows, { id: "chat:2", label: "Refund 2", run: noop }] };
  const draw = (query: string, groups: Group[]) =>
    renderToString(<PaletteView query={query} onQuery={noop} groups={groups} cursor={0} onPick={noop} onHover={noop} onKeyDown={noop} onBackdrop={noop} />);
  const countOf = (html: string) => html.match(/data-testid="palette-count"[^>]*>([^<]*)</)?.[1];

  it("says one and many in a polite status while something is typed, and nothing before", () => {
    expect(draw("ref", [one])).toMatch(/role="status" aria-live="polite" data-testid="palette-count"/);
    expect(countOf(draw("ref", [one]))).toBe("1 result");
    expect(countOf(draw("ref", [two]))).toBe("2 results");
    expect(countOf(draw("", [one]))).toBe("");
    expect(countOf(draw("   ", [one]))).toBe("");
  });

  it("says it in the person's language", () => {
    setLang("zh");
    expect(countOf(draw("ref", [two]))).toBe("2 个结果");
    setLang("ja");
    expect(countOf(draw("ref", [one]))).toBe("1 件の結果");
  });
});

describe("the field's words", () => {
  const field = (mode: "commands" | "files") =>
    renderToString(<PaletteView mode={mode} query="" onQuery={noop} groups={[]} cursor={0} onPick={noop} onHover={noop} onKeyDown={noop} onBackdrop={noop} />).match(/placeholder="([^"]*)"/)?.[1];

  it("name every source Search looks in, distinct from the file finder", () => {
    expect(field("commands")).toBe("Search chats, files, drafts, members and actions");
    expect(field("files")).not.toBe(field("commands"));
  });

  it("say it in the person's language", () => {
    setLang("ja");
    expect(field("commands")).toBe("チャット、ファイル・下書き、メンバー、操作を検索");
    setLang("ko");
    expect(field("commands")).toBe("채팅, 파일 및 초안, 팀원, 작업 검색");
    setLang("zh");
    expect(field("commands")).toBe("搜索聊天、文件与草稿、成员和操作");
  });
});
