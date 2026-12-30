// Tests for item 387a Part 1 (docs/design/team-first/README.md, step 8):
// - Phone Home opens with one sentence of news about the team (per-host fail-closed honesty on cached chats,
//   unseenRest when mixed with healthy Macs, never fabricating "free" or "nothing needs your yes" on cloud-only/
//   helper/offline/partial/checking state, masking secrets before grapheme-safe clipping);
// - Needs a yes surface (stationary Card 1 with secret masking + oldest-first follow-up rows + grouped cloud badge +
//   "See all N" preserving Back stack and routing cloud-only asks to Manut, never approving inline);
// - Team as a chat list (face, name, guarded clock/date time, status dot paired with visible status words, opening
//   chats without answering, merging cloud needs onto Manut with `{ kind: "manut" }` target);
// - All three bottom tabs (`home`, `manut`, `more`) stay intact in MobileShell;
// - Five-language strings (`en`, `th`, `ja`, `ko`, `zh`) hold exact key/placeholder parity and hygiene rules.
import type { ChatRow, ChatState, MacRemote, MacView, Machines } from "@manut/machine-client";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MobileHostProvider } from "../src/host";
import { chatsOf } from "../src/frame/model";
import {
  HOME_NEEDS_MAX,
  HomeComposer,
  HomeScreen,
  MobileShell,
  NEWS_TITLE_MAX,
  ROOT_TABS,
  TEAM_HOME_LOCALES,
  TEAM_HOME_WORDS,
  clipNewsTitle,
  faceIdForMember,
  formatPhoneTeamNews,
  phoneNeedsItems,
  phoneTeamNews,
  phoneTeamRows,
  safeFormatTime,
  teamHomeLangOf,
  teamHomeWordsFor,
  type ShellWords,
} from "../src/shell";
import { PhoneHome } from "../src/screens/home/PhoneHome";
import { HomeNeedsList } from "../src/screens/home/TeamChatList";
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

function flattenStrings(value: unknown, prefix = "", out: Record<string, string> = {}): Record<string, string> {
  if (typeof value === "string") {
    out[prefix] = value;
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (k === "lang") continue;
      flattenStrings(v, prefix ? `${prefix}.${k}` : k, out);
    }
  }
  return out;
}

const placeholdersOf = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

describe("five-language phone team-first strings (item 387a)", () => {
  it("provides exact key and placeholder parity across all 5 languages (en, th, ja, ko, zh)", () => {
    expect(TEAM_HOME_LOCALES).toEqual(["en", "th", "ja", "ko", "zh"]);
    const base = flattenStrings(TEAM_HOME_WORDS.en);
    const baseKeys = Object.keys(base).sort();
    expect(baseKeys.length).toBeGreaterThan(25);

    for (const lang of TEAM_HOME_LOCALES) {
      const table = TEAM_HOME_WORDS[lang];
      expect(table.lang).toBe(lang);
      const flat = flattenStrings(table);
      expect(Object.keys(flat).sort(), `${lang}: key parity`).toEqual(baseKeys);
      for (const [key, text] of Object.entries(flat)) {
        if (key === "news.sentenceGap") {
          expect(typeof text).toBe("string");
          continue;
        }
        expect(text.trim().length, `${lang}.${key}: empty string`).toBeGreaterThan(0);
        expect(placeholdersOf(text), `${lang}.${key}: placeholder parity`).toEqual(placeholdersOf(base[key]!));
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

  it("keeps all 5 locales free of Buddy, shop words, em-dashes, and emojis, and Thai free of polite particles", () => {
    for (const lang of TEAM_HOME_LOCALES) {
      const flat = flattenStrings(TEAM_HOME_WORDS[lang]);
      for (const [key, text] of Object.entries(flat)) {
        expect(text, `${lang}.${key}`).not.toMatch(/buddy/i);
        expect(text, `${lang}.${key}`).not.toMatch(/\bshop\b/i);
        expect(text, `${lang}.${key}`).not.toContain("ร้าน");
        expect(text, `${lang}.${key}`).not.toContain("\u2014");
        expect(text, `${lang}.${key}`).not.toMatch(/\p{Extended_Pictographic}/u);
        if (lang === "th") {
          expect(text, `${lang}.${key}`).not.toMatch(/(ค่ะ|คะ|ครับ)(?![\u0e00-\u0e7f])/);
        }
      }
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

  it("masks secrets BEFORE clipping and preserves grapheme clusters (Thai combining marks + max <= 1)", () => {
    // Build a synthetic key with mixed case + digits at runtime so no literal token pattern appears in source.
    const body = "Ab9c".repeat(8);
    const token = ["sk", body].join("-");
    const clipped = clipNewsTitle(`Draft reply using ${token} for customer inquiry about delivery dates`);
    expect(clipped.length).toBeLessThanOrEqual(NEWS_TITLE_MAX);
    expect(clipped).not.toContain(body.slice(0, 12));
    expect(clipped).toContain("••••");

    // Thai grapheme cluster ("ที่" = ท + ี + ่, 3 code points, 1 grapheme): clipping at 4 graphemes keeps complete clusters.
    const thai = "ที่".repeat(10);
    const clippedThai = clipNewsTitle(thai, 4);
    expect(clippedThai).toBe("ที่ที่ที่…");
    expect(clipNewsTitle("Hello", 1)).toBe("…");
    expect(clipNewsTitle("Hello", 0)).toBe("");
  });

  it("guards non-finite, zero/negative, and future-skewed timestamps so formatTime never throws or prints tomorrow", () => {
    const throwing = vi.fn((ms: number) => new Date(ms).toISOString());
    expect(safeFormatTime(Number.NaN, NOW, throwing)).toBeNull();
    expect(safeFormatTime(0, NOW, throwing)).toBeNull();
    expect(safeFormatTime(-5000, NOW, throwing)).toBeNull();
    // Future-skewed timestamp clamps to NOW instead of formatting tomorrow.
    const seen: number[] = [];
    const res = safeFormatTime(NOW + 86_400_000, NOW, (ms) => {
      seen.push(ms);
      return "10:00 today";
    });
    expect(seen).toEqual([NOW]);
    expect(res).toBe("10:00 today");
  });

  it("sorts the Team chat list with needs first (oldest first), pairs Working text with blue dot, and groups chats per member", () => {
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
    // Working member shows "Now", blue dot "work", faceState "work", AND visible "Working" status word beside title.
    const nam = rows.find((r) => r.id === "nam")!;
    expect(nam.time).toBe("Now");
    expect(nam.dot).toBe("work");
    expect(nam.faceState).toBe("work");
    expect(nam.line).toBe("Working · LINE replies");
    // Waiting member shows amber dot "wait", faceState "ask", waitingCount, and visible "Needs your yes" status word.
    const pim = rows.find((r) => r.id === "pim")!;
    expect(pim.dot).toBe("wait");
    expect(pim.faceState).toBe("ask");
    expect(pim.waitingCount).toBe(1);
    expect(pim.line).toBe("Needs your yes · Facebook post");
  });

  it("enforces per-host fail-closed honesty on cached chats for down, forgotten, partial, and checking Macs (HIGH-1 + MEDIUM-2)", () => {
    // Disconnected Mac with cached working + done chats must NEVER claim Free, live Working, or blue dot.
    const downCached = machinesOf(
      view({
        link: "down",
        listed: false,
        chats: [row("nam", "working", 2, "LINE replies"), row("pim", "done", 10, "Post")],
      }),
    );
    const downRows = phoneTeamRows({
      machines: downCached,
      chats: chatsOf(downCached),
      multi: false,
      settled: true,
      now: NOW,
      words,
      formatTime,
    });
    expect(downRows.every((r) => r.status === "offline")).toBe(true);
    expect(downRows.every((r) => r.dot === null && r.faceState === "idle")).toBe(true);
    expect(downRows.some((r) => r.line.includes("Free") || r.line.includes("Working"))).toBe(false);
    expect(downRows[0]?.line).toContain("Offline");

    const downParts = phoneTeamNews({
      machines: downCached,
      chats: chatsOf(downCached),
      rows: downRows,
      settled: true,
      waitingCount: 0,
      cloudUnread: false,
    });
    const downText = formatPhoneTeamNews(downParts, words);
    expect(downText).toBe("Can't see what the team is doing right now.");
    expect(downText).not.toContain("Nam is working");
    expect(downText).not.toContain("Everyone is free");
    expect(downText).not.toContain("Nothing needs your yes");

    // Mixed hosts: Mac 0 live with Nam working, Mac 1 down with cached Pim chat.
    // Mac 0 keeps "Now" and faceState "work" (per-host live), Mac 1 stays offline, and news adds unseenRest!
    const mixed = machinesOf(
      view({ name: "Studio Mac", link: "live", listed: true, chats: [row("nam", "working", 1, "LINE replies")] }),
      view({ name: "Home Mac", link: "down", listed: false, chats: [row("pim", "working", 5, "Old post")] }),
    );
    const mixedRows = phoneTeamRows({
      machines: mixed,
      chats: chatsOf(mixed),
      multi: true,
      settled: true,
      now: NOW,
      words,
      formatTime,
    });
    const nam = mixedRows.find((r) => r.id === "nam")!;
    const pim = mixedRows.find((r) => r.id === "pim")!;
    expect(nam.status).toBe("working");
    expect(nam.time).toBe("Now");
    expect(nam.faceState).toBe("work");
    expect(nam.dot).toBe("work");
    expect(pim.status).toBe("offline");
    expect(pim.dot).toBeNull();
    expect(pim.faceState).toBe("idle");

    const mixedParts = phoneTeamNews({
      machines: mixed,
      chats: chatsOf(mixed),
      rows: mixedRows,
      settled: true,
      waitingCount: 0,
      cloudUnread: false,
    });
    const mixedText = formatPhoneTeamNews(mixedParts, words);
    expect(mixedText).toContain("Nam is working on “LINE replies”.");
    expect(mixedText).toContain("Can't see what the others are doing right now.");
    expect(mixedText).not.toContain("Nothing needs your yes");

    // Partial Mac cached done chat shows unread ("Couldn't check"), never Free.
    const partial = machinesOf(view({ partial: true, chats: [row("ton", "done", 5, "Books")] }));
    const partialRows = phoneTeamRows({
      machines: partial,
      chats: chatsOf(partial),
      multi: false,
      settled: true,
      now: NOW,
      words,
      formatTime,
    });
    expect(partialRows[0]?.status).toBe("unread");
    expect(partialRows[0]?.line).toContain("Couldn't check");
    expect(partialRows[0]?.line).not.toContain("Free");
  });

  it("routes merged cloudNeeds on an idle or working Mac Manut row to { kind: 'manut' } (HIGH-3)", () => {
    const machines = machinesOf(view({ chats: [row("buddy", "done", 5, "Earlier chat")] }));
    const rows = phoneTeamRows({
      machines,
      chats: chatsOf(machines),
      multi: false,
      settled: true,
      now: NOW,
      words,
      formatTime,
      cloudNeeds: { count: 2, title: "Send reply to Ploy" },
    });
    const manut = rows.find((r) => r.id === "manut")!;
    expect(manut.status).toBe("needs");
    expect(manut.dot).toBe("wait");
    expect(manut.waitingCount).toBe(2);
    expect(manut.line).toBe("Needs your yes · Send reply to Ploy");
    expect(manut.go).toEqual({ kind: "manut" });
  });

  it("never emits Everyone is free on a cloud-only phone with a Morning Brief (MEDIUM-1)", () => {
    const noMacs = machinesOf();
    const rows = phoneTeamRows({
      machines: noMacs,
      chats: [],
      multi: false,
      settled: true,
      now: NOW,
      words,
      formatTime,
      cloudBriefTitle: "Morning brief",
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe("manut");
    const parts = phoneTeamNews({
      machines: noMacs,
      chats: [],
      rows,
      settled: true,
      waitingCount: 0,
      cloudUnread: false,
    });
    const text = formatPhoneTeamNews(parts, words);
    expect(text).toBe("Nothing needs your yes.");
    expect(text).not.toContain("Everyone is free");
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

  it("caps Home Needs a yes items at 3 oldest-first, carries grouped cloud count, and preserves total for See all", () => {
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
    const data = phoneNeedsItems({ chats: chatsOf(machines), now: NOW, words, formatTime });
    expect(data.total).toBe(4);
    expect(data.items).toHaveLength(HOME_NEEDS_MAX);
    expect(data.items.map((item) => item.title)).toEqual(["Oldest", "Second", "Third"]);

    // Mixed Mac + grouped cloud asks carry count > 1 on the cloud row.
    const mixed = machinesOf(view({ chats: [row("kit", "needs_you", 30, "Mac ask")] }));
    const mixedData = phoneNeedsItems({
      chats: chatsOf(mixed),
      cloudNeeds: { count: 3, title: "Cloud reply" },
      now: NOW,
      words,
      formatTime,
    });
    expect(mixedData.total).toBe(4);
    expect(mixedData.items[1]).toMatchObject({ id: "cloud:needs", count: 3, go: { kind: "manut" } });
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

    // 4. Team as a chat list: face, name, time, blue dot paired with visible "Working" status word.
    const teamList = screen.getByTestId("phone-team-list");
    const items = within(teamList).getAllByRole("listitem");
    expect(items).toHaveLength(4);
    const namRow = screen.getByTestId("phone-team-row-nam");
    expect(namRow.getAttribute("data-team-status")).toBe("working");
    expect(namRow.querySelector("[data-face=mali]")).not.toBeNull();
    expect(namRow.textContent).toContain("Nam");
    expect(namRow.textContent).toContain("Now");
    expect(namRow.textContent).toContain("Working · Answer LINE messages");
    expect(namRow.querySelector(".hs-team-dot.work")).not.toBeNull();

    // Tapping a team row opens that member's chat.
    fireEvent.click(namRow);
    expect(go).toHaveBeenCalledWith({ kind: "chat", place: { host: "mac0", chat: "nam" } }, true);
  });

  it("masks secrets in stationary Card 1 (phone-home-needs) (HIGH-2)", () => {
    const body = "Xy8z".repeat(8);
    const token = ["sk", body].join("-");
    const machines = machinesOf(view({ chats: [row("nam", "needs_you", 10, `Send key ${token} to client`)] }));
    render(
      <MobileHostProvider host={{ YourMac: () => null }}>
        <PhoneHome s={s} words={f} machines={machines} chats={chatsOf(machines)} multi={false} settled now={NOW} go={vi.fn()} brief={null} />
      </MobileHostProvider>,
    );
    const card1 = screen.getByTestId("phone-home-needs");
    expect(card1.textContent).toContain("••••");
    expect(card1.textContent).not.toContain(body.slice(0, 12));
  });

  it("pushes NeedsPage with Back stack for Mac asks and routes cloud-only See all N to cloud.open() (HIGH-4)", () => {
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
    const first = render(
      <MobileHostProvider host={{ YourMac: () => null }}>
        <PhoneHome s={s} words={f} machines={machines} chats={chatsOf(machines)} multi={false} settled now={NOW} go={go} brief={null} />
      </MobileHostProvider>,
    );

    const seeAll = screen.getByTestId("phone-needs-see-all");
    expect(seeAll.textContent).toBe("See all 4");
    fireEvent.click(seeAll);
    expect(go).toHaveBeenCalledWith({ kind: "needs" }, true);
    first.unmount();

    // Cloud-only 4 waiting asks: See all 4 opens cloud.open() (Manut tab), never Mac-only NeedsPage.
    const openCloud = vi.fn();
    const goCloud = vi.fn();
    render(
      <MobileHostProvider host={{ YourMac: () => null }}>
        <PhoneHome
          s={s}
          words={f}
          machines={machinesOf()}
          chats={[]}
          multi={false}
          settled
          now={NOW}
          go={goCloud}
          cloudNeeds={{ count: 4, title: "Cloud ask 1", open: openCloud }}
          brief={null}
        />
      </MobileHostProvider>,
    );
    fireEvent.click(screen.getByTestId("phone-needs-see-all"));
    expect(openCloud).toHaveBeenCalledTimes(1);
    expect(goCloud).not.toHaveBeenCalled();
  });

  it("never leaks legacy home-clear when phoneTeamNews suppresses nothing (helper role or unsettled) (MEDIUM-1)", () => {
    const machines = machinesOf(view({ chats: [row("nam", "done", 10, "LINE")] }));
    render(
      <MobileHostProvider host={{ YourMac: () => null }}>
        <PhoneHome
          s={s}
          words={f}
          machines={machines}
          chats={chatsOf(machines)}
          multi={false}
          settled
          now={NOW}
          go={vi.fn()}
          brief={null}
          workspaceContext={{
            scope: {
              shopId: "s-1",
              shopName: "Studio",
              role: "helper",
              refreshSeq: 1,
              refreshedAt: NOW,
              status: "live",
              disambiguator: null,
            },
            counts: { waitingJobs: 0, openDecisions: 0, unreadResults: 0 },
            kind: "empty",
          }}
        />
      </MobileHostProvider>,
    );
    expect(screen.queryByTestId("home-clear")).toBeNull();
  });

  it("uses unique useId heading IDs when two Home trees mount and keeps focus off body when a focused row disappears (MEDIUM-4)", () => {
    const one = machinesOf(view({ chats: [row("nam", "working", 2, "Task A"), row("pim", "working", 5, "Task B")] }));
    const two = machinesOf(view({ chats: [row("pim", "working", 5, "Task B")] }));
    const tree = (m: Machines) => (
      <MobileHostProvider host={{ YourMac: () => null }}>
        <PhoneHome s={s} words={f} machines={m} chats={chatsOf(m)} multi={false} settled now={NOW} go={vi.fn()} brief={null} />
      </MobileHostProvider>
    );

    const { unmount } = render(
      <>
        {tree(one)}
        {tree(one)}
      </>,
    );
    const headings = screen.getAllByRole("heading", { name: "Team" });
    expect(headings).toHaveLength(2);
    expect(headings[0]!.id).not.toBe(headings[1]!.id);
    unmount();

    const single = render(tree(one));
    const namRow = screen.getByTestId("phone-team-row-nam");
    namRow.focus();
    expect(document.activeElement).toBe(namRow);
    single.rerender(tree(two));
    expect(document.activeElement).toBe(screen.getByTestId("phone-team-row-pim"));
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

  it("reserves a visible slot for cloud:needs and never sends mixed Mac+cloud counts to Mac-only NeedsPage ((1,3), (2,2), (3,1)) (R2 HIGH)", () => {
    // (1 Mac, 3 cloud): Card 1 has Mac ask, HomeNeedsList has cloud:needs (badge 3) opening cloud.open(), no misleading "See all 4".
    const openCloud13 = vi.fn();
    const go13 = vi.fn();
    const m13 = machinesOf(view({ chats: [row("nam", "needs_you", 10, "Mac ask 1")] }));
    const r13 = render(
      <MobileHostProvider host={{ YourMac: () => null }}>
        <PhoneHome
          s={s}
          words={f}
          machines={m13}
          chats={chatsOf(m13)}
          multi={false}
          settled
          now={NOW}
          go={go13}
          cloudNeeds={{ count: 3, title: "Cloud ask 1", open: openCloud13 }}
          brief={null}
        />
      </MobileHostProvider>,
    );
    expect(screen.queryByTestId("phone-needs-see-all")).toBeNull();
    const cloudRow13 = within(screen.getByTestId("phone-needs-surface")).getByTestId("phone-needs-row");
    expect(cloudRow13.getAttribute("data-needs-id")).toBe("cloud:needs");
    expect(within(cloudRow13).getByTestId("phone-needs-row-count").textContent).toBe("3");
    fireEvent.click(cloudRow13);
    expect(openCloud13).toHaveBeenCalledTimes(1);
    expect(go13).not.toHaveBeenCalled();
    r13.unmount();

    // (2 Mac, 2 cloud): both Mac asks visible (Card 1 + row 1), cloud:needs visible (row 2, badge 2), no misleading "See all 4".
    const openCloud22 = vi.fn();
    const m22 = machinesOf(
      view({ chats: [row("nam", "needs_you", 20, "Mac ask 1"), row("pim", "needs_you", 10, "Mac ask 2")] }),
    );
    const r22 = render(
      <MobileHostProvider host={{ YourMac: () => null }}>
        <PhoneHome
          s={s}
          words={f}
          machines={m22}
          chats={chatsOf(m22)}
          multi={false}
          settled
          now={NOW}
          go={vi.fn()}
          cloudNeeds={{ count: 2, title: "Cloud ask 1", open: openCloud22 }}
          brief={null}
        />
      </MobileHostProvider>,
    );
    expect(screen.queryByTestId("phone-needs-see-all")).toBeNull();
    const rows22 = within(screen.getByTestId("phone-needs-surface")).getAllByTestId("phone-needs-row");
    expect(rows22.map((el) => el.getAttribute("data-needs-id"))).toEqual(["mac:mac0:pim", "cloud:needs"]);
    fireEvent.click(rows22[1]!);
    expect(openCloud22).toHaveBeenCalledTimes(1);
    r22.unmount();

    // (3 Mac, 1 cloud): reserves slot 3 for cloud:needs AND shows "See all 3" (the exact Mac count matching NeedsPage).
    const openCloud31 = vi.fn();
    const go31 = vi.fn();
    const m31 = machinesOf(
      view({
        chats: [
          row("kit", "needs_you", 30, "Mac ask 1"),
          row("pim", "needs_you", 20, "Mac ask 2"),
          row("nam", "needs_you", 10, "Mac ask 3"),
        ],
      }),
    );
    render(
      <MobileHostProvider host={{ YourMac: () => null }}>
        <PhoneHome
          s={s}
          words={f}
          machines={m31}
          chats={chatsOf(m31)}
          multi={false}
          settled
          now={NOW}
          go={go31}
          cloudNeeds={{ count: 1, title: "Cloud ask 1", open: openCloud31 }}
          brief={null}
        />
      </MobileHostProvider>,
    );
    const rows31 = within(screen.getByTestId("phone-needs-surface")).getAllByTestId("phone-needs-row");
    expect(rows31.map((el) => el.getAttribute("data-needs-id"))).toEqual(["mac:mac0:pim", "cloud:needs"]);
    const seeAll31 = screen.getByTestId("phone-needs-see-all");
    expect(seeAll31.textContent).toBe("See all 3");
    fireEvent.click(seeAll31);
    expect(go31).toHaveBeenCalledWith({ kind: "needs" }, true);
    fireEvent.click(rows31[1]!);
    expect(openCloud31).toHaveBeenCalledTimes(1);
  });

  it("recovers focus cleanly when HomeNeedsList unmounts (2 -> 1), TeamChatList unmounts (1 -> 0), or See all disappears (4 -> 3) (R2 MEDIUM + LOW)", () => {
    const renderHome = (m: Machines) => (
      <MobileHostProvider host={{ YourMac: () => null }}>
        <PhoneHome s={s} words={f} machines={m} chats={chatsOf(m)} multi={false} settled now={NOW} go={vi.fn()} brief={null} />
      </MobileHostProvider>
    );

    // 1. Waiting asks drop 2 -> 1 -> 0: 2 -> 1 moves focus to phone-home-needs, and 1 -> 0 moves focus to home-greeting (never body).
    const twoAsks = machinesOf(
      view({ chats: [row("nam", "needs_you", 20, "Ask 1"), row("pim", "needs_you", 10, "Ask 2")] }),
    );
    const oneAsk = machinesOf(view({ chats: [row("nam", "needs_you", 20, "Ask 1")] }));
    const zeroAsks = machinesOf(view({ chats: [row("nam", "done", 20, "Ask 1")] }));
    const rNeeds = render(renderHome(twoAsks));
    const followRow = within(screen.getByTestId("phone-needs-surface")).getByTestId("phone-needs-row");
    followRow.focus();
    expect(document.activeElement).toBe(followRow);
    rNeeds.rerender(renderHome(oneAsk));
    expect(screen.queryByTestId("phone-needs-surface")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("phone-home-needs"));
    rNeeds.rerender(renderHome(zeroAsks));
    expect(screen.queryByTestId("phone-home-needs")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("home-greeting"));
    rNeeds.unmount();

    // 1b. Cloud-only overflow (0,4) -> (0,3): HomeNeedsList unmounts while focused on See all 4 -> moves focus to phone-home-needs.
    const renderCloud = (count: number) => (
      <MobileHostProvider host={{ YourMac: () => null }}>
        <PhoneHome
          s={s}
          words={f}
          machines={machinesOf()}
          chats={[]}
          multi={false}
          settled
          now={NOW}
          go={vi.fn()}
          cloudNeeds={{ count, title: "Cloud ask", open: vi.fn() }}
          brief={null}
        />
      </MobileHostProvider>
    );
    const rCloud = render(renderCloud(4));
    const cloudSeeAll = screen.getByTestId("phone-needs-see-all");
    cloudSeeAll.focus();
    expect(document.activeElement).toBe(cloudSeeAll);
    rCloud.rerender(renderCloud(3));
    expect(screen.queryByTestId("phone-needs-surface")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("phone-home-needs"));
    rCloud.unmount();

    // 2. TeamChatList unmounts (1 -> 0 while focused on the lone team row): focus moves to home-greeting, never body.
    const oneMember = machinesOf(view({ chats: [row("nam", "working", 2, "Task A")] }));
    const noMembers = machinesOf(view({ chats: [] }));
    const rTeam = render(renderHome(oneMember));
    const namRow = screen.getByTestId("phone-team-row-nam");
    namRow.focus();
    expect(document.activeElement).toBe(namRow);
    rTeam.rerender(renderHome(noMembers));
    expect(screen.queryByTestId("phone-home-team")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("home-greeting"));
    rTeam.unmount();

    // 3. "See all 4" disappears (4 -> 3 while focused on See all): focus moves to Needs section heading, NOT row 0.
    const fourAsks = machinesOf(
      view({
        chats: [
          row("kit", "needs_you", 40, "Ask 1"),
          row("pim", "needs_you", 30, "Ask 2"),
          row("nam", "needs_you", 20, "Ask 3"),
          row("ton", "needs_you", 10, "Ask 4"),
        ],
      }),
    );
    const threeAsks = machinesOf(
      view({
        chats: [
          row("kit", "needs_you", 40, "Ask 1"),
          row("pim", "needs_you", 30, "Ask 2"),
          row("nam", "needs_you", 20, "Ask 3"),
        ],
      }),
    );
    const rSeeAll = render(renderHome(fourAsks));
    const seeAllBtn = screen.getByTestId("phone-needs-see-all");
    seeAllBtn.focus();
    expect(document.activeElement).toBe(seeAllBtn);
    rSeeAll.rerender(renderHome(threeAsks));
    expect(screen.queryByTestId("phone-needs-see-all")).toBeNull();
    const needsHeading = within(screen.getByTestId("phone-needs-surface")).getByRole("heading", { name: "Needs a yes" });
    expect(document.activeElement).toBe(needsHeading);
  });

  it("guards now <= 0 in safeFormatTime and never renders literal 0 for item.count = 0 in HomeNeedsList (R2 LOW)", () => {
    expect(safeFormatTime(NOW - 60_000, 0, () => "should-not-run")).toBeNull();
    expect(safeFormatTime(NOW - 60_000, -1000, () => "should-not-run")).toBeNull();

    render(
      <HomeNeedsList
        items={[
          { id: "mac:0:a", title: "First", face: "manut", who: "Manut", time: null, go: { kind: "manut" } },
          { id: "cloud:needs", title: "Second", face: "manut", who: "Manut", time: null, count: 0, go: { kind: "manut" } },
        ]}
        total={2}
        words={TEAM_HOME_WORDS.en}
        open={vi.fn()}
      />,
    );
    const rowEl = screen.getByTestId("phone-needs-row");
    expect(within(rowEl).queryByTestId("phone-needs-row-count")).toBeNull();
    expect(rowEl.textContent).not.toContain("0");
  });
});
