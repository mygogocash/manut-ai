// Tests for item 387a Part 2 (docs/design/team-first, "The desk" rules 2–6, 9, 10; mirrors desktop 384a + 384d):
// - Five-language desk strings (`en`, `th`, `ja`, `ko`, `zh`) exact key/placeholder parity & hygiene;
// - Pure desk model (`dedupePhoneDeskSteps`, `phoneDeskPageInHand`, `phoneDeskHeadline`, `phoneDeskLiveLine`,
//   `phoneDeskTypedNotice`, `deskSnapshotFromChat`): never fabricates steps, masks secrets, stops cleanly;
// - `LiveDeskLine` + `DeskDoneLine` + `DeskSheet` UI & `ChatPage` integration:
//   one live line above the composer box, sliding `.pf-drag-sheet` (never `.pf-sheet`), Page in hand first,
//   lookback + "Back to now", Stop, truthful stopped state, focus return on close, zero Approve/Decline buttons.
import type { MacRemote, MacView, OpenChat } from "@manut/machine-client";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChatPage } from "../src/frame/ChatPage";
import {
  DESK_SHEET_LOCALES,
  DESK_SHEET_WORDS,
  DeskDoneLine,
  DeskSheet,
  LiveDeskLine,
  dedupePhoneDeskSteps,
  deskSheetLangOf,
  deskSheetWordsFor,
  deskSnapshotFromChat,
  phoneDeskDoneSummary,
  phoneDeskHeadline,
  phoneDeskLiveLine,
  phoneDeskPageInHand,
  phoneDeskTypedNotice,
  type PhoneDeskSnapshot,
} from "../src/shell";
import { phoneStrings, phoneWords } from "./words";

const s = phoneStrings();
const f = phoneWords.frame;
const NOW = Date.parse("2026-12-05T03:00:00Z");

const placeholdersOf = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

function sampleDesk(over: Partial<PhoneDeskSnapshot> = {}): PhoneDeskSnapshot {
  return {
    member: "mali",
    name: "Nam",
    stage: "working",
    title: "Answer LINE messages",
    stepText: "Reading Ploy's order message",
    draft: "Your parcel ships today at 14:00.",
    summary: null,
    unsent: false,
    liveService: false,
    steps: [
      {
        id: "s1",
        words: "Checked order #412",
        state: "done",
        source: "Order sheet",
        snapshot: "Order #412: 2 mango sets, paid.",
        time: "10:01",
      },
      {
        id: "s2",
        words: "Reading Ploy's order message",
        state: "working",
        source: "LINE chat",
        snapshot: "Ploy: Will my parcel arrive before Friday?",
        time: "10:02",
      },
    ],
    ...over,
  };
}

describe("five-language phone desk sheet strings (item 387a Part 2)", () => {
  it("provides exact key and placeholder parity across all 5 languages (en, th, ja, ko, zh)", () => {
    expect(DESK_SHEET_LOCALES).toEqual(["en", "th", "ja", "ko", "zh"]);
    const base = DESK_SHEET_WORDS.en;
    const baseKeys = Object.keys(base).filter((k) => k !== "lang").sort();
    expect(baseKeys.length).toBeGreaterThan(20);

    for (const lang of DESK_SHEET_LOCALES) {
      const table = DESK_SHEET_WORDS[lang];
      expect(table.lang).toBe(lang);
      const keys = Object.keys(table).filter((k) => k !== "lang").sort();
      expect(keys, `${lang}: key parity`).toEqual(baseKeys);
      for (const key of keys) {
        const text = table[key as keyof typeof table];
        const baseText = base[key as keyof typeof base];
        expect(text.trim().length, `${lang}.${key}: empty`).toBeGreaterThan(0);
        expect(placeholdersOf(text), `${lang}.${key}: placeholder parity`).toEqual(placeholdersOf(baseText));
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

  it("resolves BCP 47 locales and falls back to English", () => {
    expect(deskSheetLangOf("th-TH")).toBe("th");
    expect(deskSheetLangOf("ja-JP")).toBe("ja");
    expect(deskSheetLangOf("ko-KR")).toBe("ko");
    expect(deskSheetLangOf("zh-CN")).toBe("zh");
    expect(deskSheetLangOf("de-DE")).toBe("en");
    expect(deskSheetWordsFor("th").openDesk).toBe("เปิดโต๊ะงาน");
    expect(deskSheetWordsFor("ja").backToNow).toBe("いまに戻る");
    expect(deskSheetWordsFor("ko").backToNow).toBe("지금으로 돌아가기");
    expect(deskSheetWordsFor("zh").backToNow).toBe("回到现在");
  });
});

describe("phone desk pure model (item 387a Part 2)", () => {
  const words = DESK_SHEET_WORDS.en;

  it("deduplicates consecutive identical steps and keeps strictly one row for one known step", () => {
    const one = dedupePhoneDeskSteps([{ id: "1", words: "Reading prices", state: "working", time: "10:00" }]);
    expect(one).toHaveLength(1);
    expect(one[0]?.rawIndex).toBe(0);

    const dupes = dedupePhoneDeskSteps([
      { id: "1", words: "Reading prices", state: "done", time: "10:00" },
      { id: "2", words: "Reading prices", state: "done", time: "10:00" },
      { id: "3", words: "Writing draft", state: "working", time: "10:01" },
    ]);
    expect(dupes.map((d) => [d.step.words, d.rawIndex])).toEqual([
      ["Reading prices", 0],
      ["Writing draft", 2],
    ]);
  });

  it("derives Page in hand for live, lookback, waiting, done, and stopped states, masking secrets", () => {
    const body = "Ab9c".repeat(8);
    const secret = ["sk", body].join("-");
    const desk = sampleDesk({
      steps: [
        { id: "s1", words: "Read config", state: "done", source: "Notes", snapshot: `Key is ${secret}` },
        { id: "s2", words: "Drafting reply", state: "working", source: "LINE", snapshot: "Ploy asked about Friday." },
      ],
    });

    const livePage = phoneDeskPageInHand(desk, null, words);
    expect(livePage.mode).toBe("live");
    expect(livePage.busy).toBe(true);
    expect(livePage.content).toBe("Ploy asked about Friday.");

    // Lookback into step 0 sets busy: false and masks the secret snapshot.
    const lookback = phoneDeskPageInHand(desk, 0, words);
    expect(lookback.mode).toBe("lookback");
    expect(lookback.busy).toBe(false);
    expect(lookback.heading).toBe("Looking back at step 1");
    expect(lookback.content).toContain("••••");
    expect(lookback.content).not.toContain(body.slice(0, 12));

    // Stopped state sets busy: false and never looks active.
    const stoppedPage = phoneDeskPageInHand(sampleDesk({ stage: "stopped", unsent: true }), null, words);
    expect(stoppedPage.mode).toBe("stopped");
    expect(stoppedPage.busy).toBe(false);
  });

  it("derives truthful stopped headlines and avoids duplicating a lone identical step", () => {
    const unsent = phoneDeskHeadline(sampleDesk({ stage: "stopped", unsent: true, steps: [] }), [], words);
    expect(unsent).toEqual({ text: "Stopped. Nothing was sent", stopped: true, matchesSingleStep: false });

    const plainStop = phoneDeskHeadline(sampleDesk({ stage: "stopped", unsent: false, steps: [] }), [], words);
    expect(plainStop).toEqual({ text: "Stopped", stopped: true, matchesSingleStep: false });

    const single = sampleDesk({
      stage: "working",
      stepText: "Comparing rates",
      steps: [{ id: "1", words: "Comparing rates", state: "working" }],
    });
    const deduped = dedupePhoneDeskSteps(single.steps);
    expect(phoneDeskHeadline(single, deduped, words).matchesSingleStep).toBe(true);
  });

  it("always pairs status dots with explicit status words on the live line and clears busy on Stop", () => {
    const live = phoneDeskLiveLine(sampleDesk(), words);
    expect(live.dot).toBe("work");
    expect(live.statusWord).toBe("Working");
    expect(live.faceState).toBe("work");
    expect(live.busy).toBe(true);

    const waiting = phoneDeskLiveLine(sampleDesk({ stage: "waiting" }), words);
    expect(waiting.dot).toBe("wait");
    expect(waiting.statusWord).toBe("Needs your yes");
    expect(waiting.faceState).toBe("ask");
    expect(waiting.busy).toBe(false);

    const stopped = phoneDeskLiveLine(sampleDesk({ stage: "stopped", unsent: true }), words);
    expect(stopped.dot).toBeNull();
    expect(stopped.statusWord).toBe("Stopped");
    expect(stopped.text).toBe("Stopped. Nothing was sent");
    expect(stopped.faceState).toBe("idle");
    expect(stopped.busy).toBe(false);
  });

  it("distinguishes live service vs Practice words for messages typed during work (rule 6 / 384d)", () => {
    expect(phoneDeskTypedNotice({ working: true, liveService: true, who: "Nam", phase: "idle" }, words)).toBe(
      "Nam reads new messages after this job.",
    );
    expect(phoneDeskTypedNotice({ working: true, liveService: true, who: "Nam", phase: "queued" }, words)).toBe(
      "Nam will read this after this job.",
    );
    expect(phoneDeskTypedNotice({ working: true, liveService: false, who: "Nam", phase: "queued" }, words)).toBe(
      "Nam will read this next.",
    );
    expect(phoneDeskTypedNotice({ working: false, liveService: true, who: "Nam", phase: "read" }, words)).toBe(
      "Nam has read this.",
    );
    expect(phoneDeskDoneSummary(1, words)).toBe("1 step");
    expect(phoneDeskDoneSummary(3, words)).toBe("3 steps");
  });

  it("builds a desk snapshot from paired-Mac chat state without inventing steps", () => {
    const snap = deskSnapshotFromChat({
      chat: "agent:7",
      title: "Fix menu prices",
      state: "working",
      step: "Comparing last year's rates",
      messages: [{ id: "m1", role: "user", text: "Update prices", ts: 100 }],
      asks: [],
    });
    expect(snap.member).toBe("kit");
    expect(snap.name).toBe("Kit");
    expect(snap.stage).toBe("working");
    expect(snap.steps).toHaveLength(1);
    expect(snap.steps[0]?.words).toBe("Comparing last year's rates");
  });
});

describe("LiveDeskLine, DeskDoneLine, and DeskSheet UI (item 387a Part 2)", () => {
  const words = DESK_SHEET_WORDS.en;

  it("opens DeskSheet from LiveDeskLine, supports step lookback + Back to now, Stop, and zero Approve/Decline buttons", () => {
    const onStop = vi.fn();
    const desk = sampleDesk();
    const { rerender } = render(
      <>
        <LiveDeskLine desk={desk} words={words} onOpen={() => undefined} />
        <DeskSheet
          desk={desk}
          words={words}
          open
          canStop
          onStop={onStop}
          typedNotice="Nam will read this next."
          onClose={vi.fn()}
        />
      </>,
    );

    // Live line pairs blue dot with visible "Working" status word and member face.
    const liveLine = screen.getByTestId("phone-live-desk-line");
    expect(liveLine.getAttribute("data-busy")).toBe("true");
    expect(liveLine.textContent).toContain("Working");
    expect(liveLine.textContent).toContain("Reading Ploy's order message");
    expect(liveLine.querySelector(".dk-dot.work")).not.toBeNull();

    // DeskSheet uses sliding .pf-drag-sheet (NEVER stationary approval .pf-sheet).
    const sheet = screen.getByTestId("phone-desk-sheet");
    expect(sheet.getAttribute("role")).toBe("dialog");
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    expect(sheet.classList.contains("pf-drag-sheet")).toBe(true);
    expect(sheet.classList.contains("pf-sheet")).toBe(false);

    // Page in hand comes before steps in DOM order.
    const page = screen.getByTestId("phone-desk-page");
    const steps = screen.getByTestId("phone-desk-steps");
    expect(page.compareDocumentPosition(steps) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId("phone-desk-page-content").textContent).toBe("Ploy: Will my parcel arrive before Friday?");
    expect(screen.getByTestId("phone-desk-typed").textContent).toBe("Nam will read this next.");

    // Look back at step 1 -> data-mode="lookback", data-busy="false", shows step 1 snapshot + "Back to now".
    fireEvent.click(screen.getByTestId("phone-desk-step-0"));
    expect(sheet.getAttribute("data-mode")).toBe("lookback");
    expect(sheet.getAttribute("data-busy")).toBe("false");
    expect(screen.getByTestId("phone-desk-page-content").textContent).toBe("Order #412: 2 mango sets, paid.");
    fireEvent.click(screen.getByTestId("phone-desk-back-to-now"));
    expect(sheet.getAttribute("data-mode")).toBe("live");
    expect(sheet.getAttribute("data-busy")).toBe("true");

    // Stop button invokes onStop once.
    fireEvent.click(screen.getByTestId("phone-desk-stop"));
    expect(onStop).toHaveBeenCalledTimes(1);

    // Zero Approve/Allow/Decline/Deny buttons anywhere in LiveDeskLine or DeskSheet.
    const labels = screen.getAllByRole("button").map((b) => b.textContent ?? "");
    expect(labels.some((l) => /\b(approve|allow|decline|deny)\b/i.test(l))).toBe(false);

    // After Stop, nobody looks busy and headline says "Stopped. Nothing was sent".
    const stoppedDesk = sampleDesk({ stage: "stopped", unsent: true });
    rerender(
      <>
        <DeskDoneLine desk={stoppedDesk} words={words} onOpen={() => undefined} />
        <DeskSheet desk={stoppedDesk} words={words} open canStop onStop={onStop} onClose={vi.fn()} />
      </>,
    );
    expect(screen.getByTestId("phone-desk-done-line").getAttribute("data-busy")).toBe("false");
    expect(screen.getByTestId("phone-desk-sheet").getAttribute("data-busy")).toBe("false");
    expect(screen.getByTestId("phone-desk-headline").textContent).toBe("Stopped. Nothing was sent");
    expect(screen.queryByTestId("phone-desk-stop")).toBeNull();
  });

  it("closes via Close, scrim tap, and Escape, returning focus to trigger without calling onStop", () => {
    const onStop = vi.fn();
    const onClose = vi.fn();
    const trigger = document.createElement("button");
    trigger.textContent = "Open desk";
    document.body.append(trigger);
    trigger.focus();

    const { unmount } = render(
      <DeskSheet desk={sampleDesk()} words={words} open canStop onStop={onStop} onClose={onClose} />,
    );
    expect(document.activeElement).toBe(screen.getByTestId("phone-desk-sheet"));

    fireEvent.click(screen.getByTestId("phone-desk-close"));
    fireEvent.click(screen.getByTestId("phone-desk-scrim"));
    fireEvent.keyDown(screen.getByTestId("phone-desk-sheet"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(onStop).not.toHaveBeenCalled();

    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
});

describe("ChatPage integration (item 387a Part 2)", () => {
  function openView(over: Partial<OpenChat["view"]> = {}, extra: { link?: "live" | "down"; stopNote?: OpenChat["stopNote"] } = {}): MacView {
    const link = extra.link ?? "live";
    return {
      phase: "paired",
      link,
      down: link === "down" ? "lost" : null,
      confirmedAt: NOW,
      cleared: false,
      forgotten: false,
      chats: [],
      listed: link === "live",
      open: {
        view: {
          chat: "agent:7",
          title: "Rates for next year",
          state: "working",
          step: "Comparing last year's rates",
          messages: [{ id: "m1", role: "user", text: "Update rates", ts: NOW / 1000 - 60 }],
          asks: [],
          ...over,
        },
        asks: new Map(),
        stopping: false,
        stopNote: extra.stopNote ?? null,
        loaded: true,
        current: link === "live",
        asOf: NOW,
        slow: false,
      },
      chatGone: false,
      forgetting: false,
      notify: null,
      machine: null,
      projects: [],
      operation: { busy: false, note: null, confirm: null },
    } as unknown as MacView;
  }

  it("renders LiveDeskLine above the composer box while working on a live Mac and opens DeskSheet on tap", () => {
    const stop = vi.fn(async () => undefined);
    const remote = {
      view: openView(),
      may: (name: string) => name === "stop" || name === "send",
      stop,
    } as unknown as MacRemote;

    render(<ChatPage s={s} words={f} remote={remote} place={{ host: "mac0", chat: "agent:7" }} now={NOW} />);

    // Live line sits inside footer above the composer box.
    const foot = document.querySelector<HTMLElement>("footer.pf-foot")!;
    const liveLine = within(foot).getByTestId("phone-live-desk-line");
    expect(liveLine.textContent).toContain("Working");
    expect(liveLine.textContent).toContain("Comparing last year's rates");
    expect(screen.queryByTestId("phone-desk-sheet")).toBeNull();

    // Tapping opens the member desk bottom sheet with Stop and Page in hand.
    fireEvent.click(liveLine);
    const sheet = screen.getByTestId("phone-desk-sheet");
    expect(sheet).toBeTruthy();
    expect(within(sheet).getByTestId("phone-desk-title").textContent).toBe("Kit");
    expect(within(sheet).getByTestId("phone-desk-stop")).toBeTruthy();
    fireEvent.click(within(sheet).getByTestId("phone-desk-stop"));
    expect(stop).toHaveBeenCalledTimes(1);

    // Closing dismisses the sheet cleanly.
    fireEvent.click(within(sheet).getByTestId("phone-desk-close"));
    expect(screen.queryByTestId("phone-desk-sheet")).toBeNull();
  });

  it("hides LiveDeskLine when the Mac link is down (fail-closed honesty)", () => {
    const remote = {
      view: openView({}, { link: "down" }),
      may: () => false,
      stop: vi.fn(async () => undefined),
    } as unknown as MacRemote;

    render(<ChatPage s={s} words={f} remote={remote} place={{ host: "mac0", chat: "agent:7" }} now={NOW} />);
    expect(screen.queryByTestId("phone-live-desk-line")).toBeNull();
  });
});
