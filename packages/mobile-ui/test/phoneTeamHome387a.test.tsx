// Tests for item 387a Part 1 (docs/design/team-first/README.md, step 8):
// - Phone Home opens with one sentence of news about the team (never fabricating "free" or "nothing needs your yes"
//   when reads fail or a Mac is unreachable, masking secrets before clipping);
// - Needs a yes surface (stationary top card + oldest-first follow-up rows + "See all N", never approving inline);
// - Team as a chat list (face, name, time, status dot paired with words, opening chats without answering);
// - All three bottom tabs (`home`, `manut`, `more`) stay intact in MobileShell;
// - Five-language strings (`en`, `th`, `ja`, `ko`, `zh`) hold vocabulary & hygiene rules.
import type { ChatRow, ChatState, MacRemote, MacView, Machines } from "@manut/machine-client";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MobileHostProvider } from "../src/host";
import { chatsOf } from "../src/frame/model";
import {
  HOME_NEEDS_MAX,
  HomeComposer,
  HomeScreen,
  NEWS_TITLE_MAX,
  TEAM_HOME_LOCALES,
  TEAM_HOME_WORDS,
  clipNewsTitle,
  faceIdForMember,
  formatPhoneTeamNews,
  phoneNeedsItems,
  phoneTeamNews,
  phoneTeamRows,
  teamHomeLangOf,
  teamHomeWordsFor,
} from "../src/shell";
import { MobileShell, ROOT_TABS, type ShellWords } from "../src/shell";
import { PhoneHome } from "../src/screens/home/PhoneHome";
import { phoneStrings, phoneWords } from "./words";

const s = phoneStrings();
const f = phoneWords.frame;
const NOW = Date.parse("2026-12-05T03:00:00Z");
const SEC = NOW / 1000;

const shellWords: ShellWords = {
  home: f["phone.home"],
  manut: f["phone.manut"],
  more: f["phone.more"],
  back: f["phone.back"],
  menu: f["phone.menu"],
  tabs: f["phone.tabs"],
  practice: f["phone.practice"],
  exitPractice: f["phone.exitPractice"],
};

const row = (chat: string, state: ChatState, minutesAgo: number, title = `Chat ${chat}`): ChatRow => ({
  chat,
  title,
  state,
  updatedAt: SEC - minutesAgo * 60,
});

function view(over: {
  chats?: ChatRow[];
  phase?: "paired" | "checking" | "unavailable";
  link?: "live" | "connecting" | "down";
  listed?: boolean;
  forgotten?: boolean;
  partial?: boolean;
  name?: string;
} = {}): MacView {
  const phase = over.phase ?? "paired";
  if (phase !== "paired") {
    return { phase };
  }
  const link = over.link ?? "live";
  return {
    phase: "paired",
    link,
    down: link === "down" ? "lost" : null,
    confirmedAt: NOW,
    cleared: false,
    forgotten: over.forgotten ?? false,
    partial: over.partial ?? false,
    chats: over.chats ?? [],
    listed: over.listed ?? link === "live",
    open: null,
    chatGone: false,
    forgetting: false,
    notify: { offered: "no", on: false, busy: false, note: null },
    machine: over.name ? { status: { name: over.name } } : null,
    projects: [],
    operation: { busy: false, note: null, confirm: null },
  } as unknown as MacView;
}

const machinesOf = (...views: MacView[]): Machines =>
  ({
    ready: true,
    entries: views.map((v, i) => ({ id: `mac${i}`, remote: { view: v } as unknown as MacRemote })),
    notify: { offered: "no", on: false, busy: false, note: null },
    notifyOn: vi.fn(async () => undefined),
    notifyOff: vi.fn(async () => undefined),
  }) as unknown as Machines;

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectStrings(item, out);
  }
  return out;
}

describe("five-language phone team-first strings (item 387a)", () => {
  it("provides complete non-empty strings across all 5 languages (en, th, ja, ko, zh)", () => {
    expect(TEAM_HOME_LOCALES).toEqual(["en", "th", "ja", "ko", "zh"]);
    for (const lang of TEAM_HOME_LOCALES) {
      const table = TEAM_HOME_WORDS[lang];
      expect(table.lang).toBe(lang);
      const { sentenceGap, ...newsRest } = table.news;
      expect(typeof sentenceGap).toBe("string");
      const strings = collectStrings({ ...table, news: newsRest });
      expect(strings.length).toBeGreaterThan(25);
      for (const text of strings) {
        expect(text.trim().length, `${lang}: empty string`).toBeGreaterThan(0);
      }
    }
  });

  it("resolves BCP 47 locales and falls back to English", () => {
    expect(teamHomeLangOf("th-TH")).toBe("th");
    expect(teamHomeLangOf("ja-JP")).toBe("ja");
    expect(teamHomeLangOf("ko-KR")).toBe("ko");
    expect(teamHomeLangOf("zh-Hans-CN")).toBe("zh");
    expect(teamHomeLangOf("en-GB")).toBe("en");
    expect(teamHomeLangOf("fr-FR")).toBe("en");
    expect(teamHomeLangOf(undefined)).toBe("en");
    expect(teamHomeWordsFor("th").team.heading).toBe("ทีม");
    expect(teamHomeWordsFor("ja").team.heading).toBe("チーム");
    expect(teamHomeWordsFor("ko").team.heading).toBe("팀");
    expect(teamHomeWordsFor("zh").team.heading).toBe("团队");
  });

  it("keeps Thai strings free of polite particles, Buddy, shop words, em-dashes, and emojis", () => {
    const all = collectStrings(TEAM_HOME_WORDS.th);
    for (const text of all) {
      expect(text, text).not.toMatch(/(ค่ะ|คะ|ครับ)(?![\u0e00-\u0e7f])/);
      expect(text, text).not.toMatch(/buddy/i);
      expect(text, text).not.toContain("ร้าน");
      expect(text, text).not.toContain("\u2014");
      expect(text, text).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});

describe("teamHomeModel rules (item 387a Part 1)", () => {
  const words = TEAM_HOME_WORDS.en;
  const formatTime = () => "10:00";

  it("maps runtime member ids to approved Cast faces and guards prototype keys", () => {
    expect(faceIdForMember("nam")).toBe("mali");
    expect(faceIdForMember("pim")).toBe("ploy");
    expect(faceIdForMember("ton")).toBe("arm");
    expect(faceIdForMember("kit")).toBe("kit");
    expect(faceIdForMember("buddy")).toBe("manut");
    expect(faceIdForMember("manut")).toBe("manut");
    expect(faceIdForMember("constructor")).toBe("manut");
    expect(faceIdForMember("__proto__")).toBe("manut");
  });

  it("masks secrets BEFORE clipping a long job title at 48 characters", () => {
    // Build a synthetic key with mixed case + digits at runtime so no literal token pattern appears in source.
    const body = "Ab9c".repeat(8);
    const token = ["sk", body].join("-");
    const clipped = clipNewsTitle(`Draft reply using ${token} for customer inquiry about delivery dates`);
    expect(clipped.length).toBeLessThanOrEqual(NEWS_TITLE_MAX);
    expect(clipped).not.toContain(body.slice(0, 12));
    expect(clipped).toContain("••••");
  });

  it("sorts the Team chat list with needs first (oldest first), then working, then free, and groups chats per member", () => {
    const machines = machinesOf(
      view({
        chats: [
          row("ton", "done", 2, "Monthly sheet"),
          row("nam", "working", 3, "LINE replies"),
          row("pim", "needs_you", 10, "Facebook post"),
          row("agent:a1", "needs_you", 25, "Fix checkout"),
          row("agent:a2", "working", 1, "Update menu"),
        ],
      }),
    );
    const chats = chatsOf(machines);
    const rows = phoneTeamRows({ machines, chats, multi: false, settled: true, now: NOW, words, formatTime });

    expect(rows.map((r) => [r.id, r.face, r.status])).toEqual([
      ["kit", "kit", "needs"],
      ["pim", "ploy", "needs"],
      ["nam", "mali", "working"],
      ["ton", "arm", "idle"],
    ]);
    // Working member shows "Now" when live, dot "work", and faceState "work"
    const nam = rows.find((r) => r.id === "nam")!;
    expect(nam.time).toBe("Now");
    expect(nam.dot).toBe("work");
    expect(nam.faceState).toBe("work");
    // Waiting member shows amber dot "wait", faceState "ask", and waitingCount
    const pim = rows.find((r) => r.id === "pim")!;
    expect(pim.dot).toBe("wait");
    expect(pim.faceState).toBe("ask");
    expect(pim.waitingCount).toBe(1);
    expect(pim.line).toContain("Needs your yes");
  });

  it("builds the team news sentence honestly for working, waiting, free, and 4+ working members", () => {
    const oneWorking = machinesOf(view({ chats: [row("nam", "working", 2, "LINE replies"), row("pim", "done", 5, "Post")] }));
    const oneRows = phoneTeamRows({ machines: oneWorking, chats: chatsOf(oneWorking), multi: false, settled: true, now: NOW, words, formatTime });
    const oneParts = phoneTeamNews({ machines: oneWorking, chats: chatsOf(oneWorking), rows: oneRows, settled: true, waitingCount: 0, cloudUnread: false });
    expect(formatPhoneTeamNews(oneParts, words)).toBe("Nam is working on “LINE replies”. Nothing needs your yes.");

    const fourWorking = machinesOf(
      view({
        chats: [
          row("nam", "working", 1, "LINE"),
          row("pim", "working", 2, "Post"),
          row("ton", "working", 3, "Books"),
          row("kit", "working", 4, "Site"),
        ],
      }),
    );
    const fourRows = phoneTeamRows({ machines: fourWorking, chats: chatsOf(fourWorking), multi: false, settled: true, now: NOW, words, formatTime });
    const fourParts = phoneTeamNews({ machines: fourWorking, chats: chatsOf(fourWorking), rows: fourRows, settled: true, waitingCount: 2, cloudUnread: false });
    expect(formatPhoneTeamNews(fourParts, words)).toBe("Nam, Pim and 2 others are working. Two things need your yes.");

    const allFree = machinesOf(view({ chats: [row("nam", "done", 10, "LINE"), row("pim", "done", 20, "Post")] }));
    const freeRows = phoneTeamRows({ machines: allFree, chats: chatsOf(allFree), multi: false, settled: true, now: NOW, words, formatTime });
    const freeParts = phoneTeamNews({ machines: allFree, chats: chatsOf(allFree), rows: freeRows, settled: true, waitingCount: 0, cloudUnread: false });
    expect(formatPhoneTeamNews(freeParts, words)).toBe("Everyone is free. Nothing needs your yes.");
  });

  it("never claims Everyone is free or Nothing needs your yes when a Mac is down, partial, or cloud asks are unread", () => {
    const down = machinesOf(view({ link: "down", chats: [] }));
    const downRows = phoneTeamRows({ machines: down, chats: [], multi: false, settled: true, now: NOW, words, formatTime });
    expect(downRows[0]?.status).toBe("unread");
    expect(downRows[0]?.line).toBe("Couldn't check");
    expect(downRows[0]?.go).toBeNull();
    const downParts = phoneTeamNews({ machines: down, chats: [], rows: downRows, settled: true, waitingCount: 0, cloudUnread: false });
    const downText = formatPhoneTeamNews(downParts, words);
    expect(downText).toContain("Can't see what the team is doing right now.");
    expect(downText).not.toContain("Everyone is free");
    expect(downText).not.toContain("Nothing needs your yes");

    const partial = machinesOf(view({ partial: true, chats: [row("nam", "done", 5)] }));
    const partialRows = phoneTeamRows({ machines: partial, chats: chatsOf(partial), multi: false, settled: true, now: NOW, words, formatTime });
    const partialParts = phoneTeamNews({ machines: partial, chats: chatsOf(partial), rows: partialRows, settled: true, waitingCount: 0, cloudUnread: false });
    const partialText = formatPhoneTeamNews(partialParts, words);
    expect(partialText).not.toContain("Everyone is free");
    expect(partialText).not.toContain("Nothing needs your yes");

    const cloudUnread = machinesOf(view({ chats: [row("nam", "done", 5)] }));
    const cuRows = phoneTeamRows({ machines: cloudUnread, chats: chatsOf(cloudUnread), multi: false, settled: true, now: NOW, words, formatTime, cloudUnread: true });
    const cuParts = phoneTeamNews({ machines: cloudUnread, chats: chatsOf(cloudUnread), rows: cuRows, settled: true, waitingCount: 0, cloudUnread: true });
    const cuText = formatPhoneTeamNews(cuParts, words);
    expect(cuText).toContain("Can't see what is waiting for you right now.");
    expect(cuText).not.toContain("Nothing needs your yes");
  });

  it("caps Home Needs a yes items at 3 oldest-first and preserves total count for See all", () => {
    const machines = machinesOf(
      view({
        chats: [
          row("nam", "needs_you", 1, "Newest"),
          row("pim", "needs_you", 5, "Third"),
          row("ton", "needs_you", 15, "Second"),
          row("kit", "needs_you", 30, "Oldest"),
        ],
      }),
    );
    const data = phoneNeedsItems({ chats: chatsOf(machines), words, formatTime });
    expect(data.total).toBe(4);
    expect(data.items).toHaveLength(HOME_NEEDS_MAX);
    expect(data.items.map((item) => item.title)).toEqual(["Oldest", "Second", "Third"]);
  });
});

describe("PhoneHome + MobileShell integration (item 387a Part 1)", () => {
  it("keeps all three bottom tabs intact while rendering team news, Needs a yes, and Team as a chat list", () => {
    const go = vi.fn();
    const onTab = vi.fn();
    const machines = machinesOf(
      view({
        chats: [
          row("kit", "needs_you", 30, "Send invoice to Ploy"),
          row("pim", "needs_you", 10, "Post Friday menu"),
          row("nam", "working", 2, "Answer LINE messages"),
          row("ton", "done", 45, "Reconcile April"),
        ],
      }),
    );
    const chats = chatsOf(machines);

    render(
      <MobileHostProvider host={{ YourMac: () => null, userName: "Mali" }}>
        <MobileShell
          words={shellWords}
          tab="home"
          onTab={onTab}
          title={f["phone.home"]}
          keyboard={0}
          wide={false}
          modal={false}
          pill={<HomeComposer words={f} state="start" onStart={vi.fn()} />}
        >
          <PhoneHome s={s} words={f} machines={machines} chats={chats} multi={false} settled now={NOW} go={go} brief={null} />
        </MobileShell>
      </MobileHostProvider>,
    );

    // 1. All three bottom tabs stay strictly intact.
    expect(ROOT_TABS).toEqual(["home", "manut", "more"]);
    const tabs = screen.getByTestId("shell-tabs");
    expect(within(tabs).getByTestId("shell-tab-home")).toBeTruthy();
    expect(within(tabs).getByTestId("shell-tab-manut")).toBeTruthy();
    expect(within(tabs).getByTestId("shell-tab-more")).toBeTruthy();
    expect(within(tabs).getAllByRole("button")).toHaveLength(3);
    fireEvent.click(within(tabs).getByTestId("shell-tab-manut"));
    expect(onTab).toHaveBeenCalledWith("manut");

    // 2. Greeting + one sentence of news about the team.
    expect(screen.getByTestId("home-greeting").textContent).toMatch(/Mali$/);
    const news = screen.getByTestId("home-news");
    expect(news.textContent).toContain("Nam is working on “Answer LINE messages”.");
    expect(news.textContent).toContain("Two things need your yes.");

    // 3. Needs a yes: Card 1 stationary at top (oldest) + follow-up row below (second oldest), zero Approve/Decline buttons.
    const topNeeds = screen.getByTestId("phone-home-needs");
    expect(topNeeds.textContent).toContain("Send invoice to Ploy");
    expect(topNeeds.textContent).not.toContain("Post Friday menu");
    const needsSurface = screen.getByTestId("phone-needs-surface");
    expect(within(needsSurface).getAllByTestId("phone-needs-row")).toHaveLength(1);
    expect(needsSurface.textContent).toContain("Post Friday menu");
    const allButtons = screen.getAllByRole("button").map((b) => b.textContent ?? "");
    expect(allButtons.some((label) => /\b(approve|allow|decline|deny)\b/i.test(label))).toBe(false);

    // Clicking the follow-up Needs a yes row opens that chat with its sheet (navigation only).
    fireEvent.click(within(needsSurface).getByTestId("phone-needs-row"));
    expect(go).toHaveBeenCalledWith({ kind: "chat", place: { host: "mac0", chat: "pim" } }, true);

    // 4. Team as a chat list: face, name, time, dot + what each member is doing.
    const teamList = screen.getByTestId("phone-team-list");
    const items = within(teamList).getAllByRole("listitem");
    expect(items).toHaveLength(4);
    const namRow = screen.getByTestId("phone-team-row-nam");
    expect(namRow.getAttribute("data-team-status")).toBe("working");
    expect(namRow.querySelector("[data-face=mali]")).not.toBeNull();
    expect(namRow.textContent).toContain("Nam");
    expect(namRow.textContent).toContain("Now");
    expect(namRow.textContent).toContain("Answer LINE messages");
    expect(namRow.querySelector(".hs-team-dot.work")).not.toBeNull();

    // Tapping a team row opens that member's chat.
    fireEvent.click(namRow);
    expect(go).toHaveBeenCalledWith({ kind: "chat", place: { host: "mac0", chat: "nam" } }, true);
  });

  it("shows See all N when more than 3 asks wait and navigates to Needs you", () => {
    const go = vi.fn();
    const machines = machinesOf(
      view({
        chats: [
          row("kit", "needs_you", 40, "Ask 1"),
          row("pim", "needs_you", 30, "Ask 2"),
          row("nam", "needs_you", 20, "Ask 3"),
          row("ton", "needs_you", 10, "Ask 4"),
        ],
      }),
    );
    render(
      <MobileHostProvider host={{ YourMac: () => null }}>
        <PhoneHome s={s} words={f} machines={machines} chats={chatsOf(machines)} multi={false} settled now={NOW} go={go} brief={null} />
      </MobileHostProvider>,
    );

    const seeAll = screen.getByTestId("phone-needs-see-all");
    expect(seeAll.textContent).toBe("See all 4");
    fireEvent.click(seeAll);
    expect(go).toHaveBeenCalledWith({ kind: "needs" });
  });

  it("renders team news and Team chat list in Thai, Japanese, Korean, and Chinese", () => {
    const machines = machinesOf(view({ chats: [row("nam", "working", 2, "LINE"), row("pim", "done", 10, "Post")] }));
    const chats = chatsOf(machines);
    for (const [locale, expectedHeading, expectedNow] of [
      ["th", "ทีม", "ตอนนี้"],
      ["ja", "チーム", "いま"],
      ["ko", "팀", "지금"],
      ["zh", "团队", "现在"],
    ] as const) {
      const { unmount } = render(
        <MobileHostProvider host={{ YourMac: () => null }}>
          <PhoneHome
            s={{ ...s, locale }}
            words={f}
            machines={machines}
            chats={chats}
            multi={false}
            settled
            now={NOW}
            go={vi.fn()}
            brief={null}
          />
        </MobileHostProvider>,
      );
      expect(screen.getByTestId("phone-home-team").textContent).toContain(expectedHeading);
      expect(screen.getByTestId("phone-team-row-nam").textContent).toContain(expectedNow);
      expect(screen.getByTestId("home-news").textContent).toContain(TEAM_HOME_WORDS[locale].news.nothing);
      unmount();
    }
  });

  it("keeps HomeScreen backwards-compatible for callers that omit teamNews (fallback prompt line)", () => {
    render(
      <MobileHostProvider host={{ YourMac: () => null }}>
        <HomeScreen
          words={f}
          greeting="Good morning"
          name="Fon"
          needs={null}
          open={vi.fn()}
          deck={[]}
          clear
          openNeeds={vi.fn()}
        />
      </MobileHostProvider>,
    );
    expect(screen.getByText(f["phone.homeAsk"])).toBeTruthy();
    expect(screen.getByTestId("home-clear").textContent).toBe(f["phone.allClear"]);
    expect(screen.queryByTestId("phone-home-team")).toBeNull();
  });
});
