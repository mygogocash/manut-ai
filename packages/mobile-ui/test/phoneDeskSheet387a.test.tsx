// Tests for item 387a Part 2 (docs/design/team-first, "The desk" rules 2–6, 9, 10; mirrors desktop 384a + 384d):
// - Five-language desk strings (`en`, `th`, `ja`, `ko`, `zh`) exact key/placeholder parity & hygiene;
// - Pure desk model (`dedupePhoneDeskSteps`, `phoneDeskPageInHand`, `phoneDeskHeadline`, `phoneDeskLiveLine`,
//   `phoneDeskTypedNotice`, `deskSnapshotFromChat`): never fabricates steps, masks secrets, stops cleanly;
// - `LiveDeskLine` + `DeskDoneLine` + `DeskSheet` UI & `ChatPage` integration:
//   one live line above the composer box, sliding `.pf-drag-sheet` (never `.pf-sheet`), Page in hand first,
//   lookback + "Back to now", Stop, truthful stopped state, focus return on close, zero Approve/Decline buttons.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

  it("deduplicates consecutive identical steps, preserves changed source/snapshot, and keeps strictly one row for one known step", () => {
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

    // Distinct source or snapshot is never dropped even when words/state/time match.
    const distinct = dedupePhoneDeskSteps([
      { id: "1", words: "Reading sheet", state: "done", source: "Prices A", snapshot: "100" },
      { id: "2", words: "Reading sheet", state: "done", source: "Prices B", snapshot: "120" },
    ]);
    expect(distinct).toHaveLength(2);
    expect(distinct[1]?.step.source).toBe("Prices B");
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

  it("builds a desk snapshot truthfully: never fabricates unsent on Stop, never labels a prior-turn reply as current draft, and hides keyed/hidden ask plans (H2)", () => {
    const snap = deskSnapshotFromChat({
      chat: "agent:7",
      title: "Fix menu prices",
      state: "working",
      step: "Comparing last year's rates",
      messages: [
        { id: "m1", role: "user", text: "Old request", ts: 50 },
        { id: "m2", role: "assistant", text: "Old completed reply from last turn", ts: 60 },
        { id: "m3", role: "user", text: "Update prices for Friday", ts: 100 },
      ],
      asks: [],
    });
    expect(snap.member).toBe("kit");
    expect(snap.name).toBe("Kit");
    expect(snap.stage).toBe("working");
    expect(snap.draft).toBeNull();
    expect(snap.steps).toHaveLength(1);
    expect(snap.steps[0]?.words).toBe("Comparing last year's rates");
    expect(snap.steps[0]?.snapshot).toBe("Update prices for Friday");

    // Stopped without explicit unsent proof must NOT fabricate "Stopped. Nothing was sent".
    const stoppedUnproven = deskSnapshotFromChat({
      chat: "agent:7",
      title: "Fix menu prices",
      state: "done",
      step: null,
      messages: [{ id: "m1", role: "user", text: "Update prices", ts: 100 }],
      asks: [],
      stopped: true,
    });
    expect(stoppedUnproven.stage).toBe("stopped");
    expect(stoppedUnproven.unsent).toBe(false);
    expect(phoneDeskHeadline(stoppedUnproven, [], words).text).toBe("Stopped");

    // Keyed/hidden approval ask plan is never exposed as desk draft.
    const keyedSnap = deskSnapshotFromChat({
      chat: "agent:7",
      title: "Run deploy",
      state: "needs_you",
      step: null,
      messages: [{ id: "m1", role: "user", text: "Deploy", ts: 100 }],
      asks: [
        {
          kind: "approval",
          id: "a1",
          revision: 1,
          open: true,
          ts: 110,
          title: "Run command",
          command: "",
          keyed: true,
          plan: "Sensitive plan",
          offers: [],
        },
      ],
    });
    expect(keyedSnap.draft).toBeNull();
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

  it("stacks DeskSheet scrim strictly below .dk-sheet and strictly below AskSheet across loaded stylesheets (B1)", () => {
    const deskCss = readFileSync(resolve(__dirname, "../src/desk/desk.css"), "utf8");
    const frameCss = readFileSync(resolve(__dirname, "../src/frame/frame.css"), "utf8");
    const zOf = (css: string, selector: string) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = new RegExp(`${escaped}\\s*\\{[^}]*z-index:\\s*(\\d+)`).exec(css);
      return match ? Number(match[1]) : null;
    };
    const dkScrimZ = zOf(deskCss, ".pf-scrim.dk-scrim");
    const dkSheetZ = zOf(deskCss, ".dk-sheet");
    const askScrimZ = zOf(frameCss, ".pf-sheet-scrim");
    expect(dkScrimZ).not.toBeNull();
    expect(dkSheetZ).not.toBeNull();
    expect(askScrimZ).not.toBeNull();
    expect(dkScrimZ!).toBeLessThan(dkSheetZ!);
    expect(dkSheetZ!).toBeLessThan(askScrimZ!);

    render(<DeskSheet desk={sampleDesk()} words={words} open onClose={vi.fn()} />);
    const scrim = screen.getByTestId("phone-desk-scrim");
    expect(scrim.classList.contains("dk-scrim")).toBe(true);
    expect(scrim.classList.contains("pf-modal-scrim")).toBe(false);
  });

  it("masks secrets in desk.name and normalizes unknown desk.member for direct component callers (M1)", () => {
    const body = "Xy8z".repeat(8);
    const token = ["sk", body].join("-");
    const rawDesk = sampleDesk({ name: `Agent ${token}`, member: "unknown-id" });
    render(
      <>
        <LiveDeskLine desk={rawDesk} words={words} onOpen={vi.fn()} />
        <DeskDoneLine desk={{ ...rawDesk, stage: "stopped" }} words={words} onOpen={vi.fn()} />
        <DeskSheet desk={rawDesk} words={words} open onClose={vi.fn()} />
      </>,
    );
    for (const id of ["phone-live-desk-line", "phone-desk-title"] as const) {
      const el = screen.getByTestId(id);
      expect(el.textContent).toContain("••••");
      expect(el.textContent).not.toContain(body.slice(0, 12));
    }
    const doneAria = screen.getByTestId("phone-desk-done-line").getAttribute("aria-label") ?? "";
    expect(doneAria).toContain("••••");
    expect(doneAria).not.toContain(body.slice(0, 12));
    expect(screen.getByTestId("phone-live-desk-line").querySelector("[data-face=manut]")).not.toBeNull();
  });

  it("supports keyboard Tab/Shift+Tab trapping, document Escape, safe Stop/Back-to-now focus, and never steals focus from another dialog (H4/M1)", () => {
    const onStop = vi.fn();
    const onClose = vi.fn();
    const fallbackFocus = vi.fn();
    const trigger = document.createElement("button");
    trigger.textContent = "Open desk";
    document.body.append(trigger);
    trigger.focus();

    const { rerender, unmount } = render(
      <DeskSheet
        desk={sampleDesk()}
        words={words}
        open
        canStop
        onStop={onStop}
        fallbackFocus={fallbackFocus}
        onClose={onClose}
      />,
    );
    const sheet = screen.getByTestId("phone-desk-sheet");
    expect(document.activeElement).toBe(sheet);

    // Tab wrap from last focusable back to first; Shift+Tab wrap from first to last.
    const focusables = [...sheet.querySelectorAll<HTMLElement>("button:not([disabled])")];
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    last.focus();
    fireEvent.keyDown(sheet, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    first.focus();
    fireEvent.keyDown(sheet, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);

    // Clicking Back to now moves focus inside the sheet instead of dropping to document.body.
    fireEvent.click(screen.getByTestId("phone-desk-step-0"));
    const backBtn = screen.getByTestId("phone-desk-back-to-now");
    backBtn.focus();
    fireEvent.click(backBtn);
    expect(document.activeElement).not.toBe(document.body);
    expect(sheet.contains(document.activeElement)).toBe(true);

    // Clicking Stop moves focus off Stop to Close before Stop disables/unmounts.
    const stopBtn = screen.getByTestId("phone-desk-stop");
    stopBtn.focus();
    fireEvent.click(stopBtn);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByTestId("phone-desk-close"));

    // Document-level Escape closes via useEscape even when focus is inside the sheet.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    // If another dialog (e.g. AskSheet) already took focus before DeskSheet closes, cleanup must NOT steal it.
    const askButton = document.createElement("button");
    askButton.textContent = "Allow once";
    document.body.append(askButton);
    askButton.focus();
    rerender(
      <DeskSheet
        desk={sampleDesk()}
        words={words}
        open={false}
        canStop
        onStop={onStop}
        fallbackFocus={fallbackFocus}
        onClose={onClose}
      />,
    );
    expect(document.activeElement).toBe(askButton);
    expect(fallbackFocus).not.toHaveBeenCalled();

    // When opener unmounts before close while focus is inside the sheet, fallbackFocus runs.
    trigger.focus();
    rerender(
      <DeskSheet
        desk={sampleDesk()}
        words={words}
        open
        canStop
        onStop={onStop}
        fallbackFocus={fallbackFocus}
        onClose={onClose}
      />,
    );
    trigger.remove();
    unmount();
    expect(fallbackFocus).toHaveBeenCalledTimes(1);
    askButton.remove();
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
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(onStop).not.toHaveBeenCalled();

    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
});

describe("ChatPage integration (item 387a Part 2)", () => {
  function openView(
    over: Partial<OpenChat["view"]> = {},
    extra: {
      link?: "live" | "down";
      stopNote?: OpenChat["stopNote"];
      loaded?: boolean;
      current?: boolean;
      partial?: true;
      cleared?: boolean;
    } = {},
  ): MacView {
    const link = extra.link ?? "live";
    return {
      phase: "paired",
      link,
      down: link === "down" ? "lost" : null,
      confirmedAt: NOW,
      cleared: extra.cleared ?? false,
      forgotten: false,
      ...(extra.partial ? { partial: true } : {}),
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
        loaded: extra.loaded ?? true,
        current: extra.current ?? link === "live",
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

  it("renders LiveDeskLine above the composer box, marks ChatPage siblings inert when DeskSheet opens, and closes cleanly", () => {
    const stop = vi.fn(async () => undefined);
    const remote = {
      view: openView(),
      may: (name: string) => name === "stop" || name === "send",
      stop,
    } as unknown as MacRemote;

    render(<ChatPage s={s} words={f} remote={remote} place={{ host: "mac0", chat: "agent:7" }} now={NOW} />);

    // Live line sits inside footer above the composer box.
    const foot = document.querySelector<HTMLElement>("footer.pf-foot")!;
    const scroll = document.querySelector<HTMLElement>(".pc-scroll")!;
    const liveLine = within(foot).getByTestId("phone-live-desk-line");
    expect(liveLine.textContent).toContain("Working");
    expect(liveLine.textContent).toContain("Comparing last year's rates");
    expect(screen.queryByTestId("phone-desk-sheet")).toBeNull();
    expect(foot.hasAttribute("inert")).toBe(false);

    // Tapping opens the member desk bottom sheet, marks siblings inert, and supports Stop.
    fireEvent.click(liveLine);
    const sheet = screen.getByTestId("phone-desk-sheet");
    expect(sheet).toBeTruthy();
    expect(foot.hasAttribute("inert")).toBe(true);
    expect(scroll.hasAttribute("inert")).toBe(true);
    expect(within(sheet).getByTestId("phone-desk-title").textContent).toBe("Kit");
    expect(within(sheet).getByTestId("phone-desk-stop")).toBeTruthy();
    fireEvent.click(within(sheet).getByTestId("phone-desk-stop"));
    expect(stop).toHaveBeenCalledTimes(1);

    // Closing dismisses the sheet and removes inert.
    fireEvent.click(within(sheet).getByTestId("phone-desk-close"));
    expect(screen.queryByTestId("phone-desk-sheet")).toBeNull();
    expect(foot.hasAttribute("inert")).toBe(false);
    expect(scroll.hasAttribute("inert")).toBe(false);
  });

  it("hides LiveDeskLine and DeskDoneLine fail-closed on offline, catchingUp (!current), unloaded, partial, and cleared states (H1)", () => {
    const cases: Array<{ label: string; view: MacView }> = [
      { label: "link down", view: openView({}, { link: "down" }) },
      { label: "catchingUp (!current)", view: openView({}, { link: "live", current: false }) },
      { label: "unloaded", view: openView({}, { link: "live", loaded: false }) },
      { label: "partial", view: openView({}, { link: "live", partial: true }) },
      { label: "cleared", view: openView({}, { link: "live", cleared: true }) },
      { label: "offline after stop", view: openView({ state: "done" }, { link: "down", stopNote: "stopped" }) },
    ];
    for (const c of cases) {
      const remote = { view: c.view, may: () => true, stop: vi.fn(async () => undefined) } as unknown as MacRemote;
      const { unmount } = render(
        <ChatPage s={s} words={f} remote={remote} place={{ host: "mac0", chat: "agent:7" }} now={NOW} />,
      );
      expect(screen.queryByTestId("phone-live-desk-line"), c.label).toBeNull();
      expect(screen.queryByTestId("phone-desk-done-line"), c.label).toBeNull();
      unmount();
    }
  });

  it("closes DeskSheet on approval arrival, chat/host switch, or link drop, never auto-reopens on reconnect, and recovers focus when LiveDeskLine unmounts (H4)", () => {
    const mkRemote = (v: MacView) => ({ view: v, may: () => true, stop: vi.fn(async () => undefined) }) as unknown as MacRemote;
    const { rerender } = render(
      <ChatPage s={s} words={f} remote={mkRemote(openView())} place={{ host: "mac0", chat: "agent:7" }} now={NOW} />,
    );

    // 1. Open DeskSheet, then drop link -> closes, recovers focus off body (even after React 19 inert teardown); reconnect -> MUST NOT auto-reopen!
    fireEvent.click(screen.getByTestId("phone-live-desk-line"));
    expect(screen.getByTestId("phone-desk-sheet")).toBeTruthy();
    rerender(
      <ChatPage
        s={s}
        words={f}
        remote={mkRemote(openView({}, { link: "down" }))}
        place={{ host: "mac0", chat: "agent:7" }}
        now={NOW}
      />,
    );
    expect(screen.queryByTestId("phone-desk-sheet")).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    rerender(
      <ChatPage s={s} words={f} remote={mkRemote(openView())} place={{ host: "mac0", chat: "agent:7" }} now={NOW} />,
    );
    expect(screen.queryByTestId("phone-desk-sheet")).toBeNull();

    // 1b. Open DeskSheet, then turn finishes normally (working -> done) -> closes and recovers focus off document.body!
    fireEvent.click(screen.getByTestId("phone-live-desk-line"));
    expect(screen.getByTestId("phone-desk-sheet")).toBeTruthy();
    rerender(
      <ChatPage
        s={s}
        words={f}
        remote={mkRemote(openView({ state: "done", step: null }))}
        place={{ host: "mac0", chat: "agent:7" }}
        now={NOW}
      />,
    );
    expect(screen.queryByTestId("phone-desk-sheet")).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    rerender(
      <ChatPage s={s} words={f} remote={mkRemote(openView())} place={{ host: "mac0", chat: "agent:7" }} now={NOW} />,
    );

    // 2. Open DeskSheet, then an approval arrives -> closes synchronously with zero overlap.
    fireEvent.click(screen.getByTestId("phone-live-desk-line"));
    expect(screen.getByTestId("phone-desk-sheet")).toBeTruthy();
    rerender(
      <ChatPage
        s={s}
        words={f}
        remote={mkRemote(
          openView({
            asks: [
              {
                kind: "approval",
                id: "ask-1",
                revision: 1,
                open: true,
                ts: NOW / 1000,
                title: "Send invoice",
                command: "send",
                offers: [],
              },
            ],
          }),
        )}
        place={{ host: "mac0", chat: "agent:7" }}
        now={NOW}
      />,
    );
    expect(screen.queryByTestId("phone-desk-sheet")).toBeNull();

    // 3. Open DeskSheet, then switch host with same chat id -> closes.
    rerender(
      <ChatPage s={s} words={f} remote={mkRemote(openView())} place={{ host: "mac0", chat: "agent:7" }} now={NOW} />,
    );
    fireEvent.click(screen.getByTestId("phone-live-desk-line"));
    expect(screen.getByTestId("phone-desk-sheet")).toBeTruthy();
    rerender(
      <ChatPage s={s} words={f} remote={mkRemote(openView())} place={{ host: "mac1", chat: "agent:7" }} now={NOW} />,
    );
    expect(screen.queryByTestId("phone-desk-sheet")).toBeNull();

    // 4. Focusing LiveDeskLine when turn finishes (working -> done) moves focus off document.body.
    const liveBtn = screen.getByTestId("phone-live-desk-line");
    liveBtn.focus();
    expect(document.activeElement).toBe(liveBtn);
    rerender(
      <ChatPage
        s={s}
        words={f}
        remote={mkRemote(openView({ state: "done", step: null }))}
        place={{ host: "mac1", chat: "agent:7" }}
        now={NOW}
      />,
    );
    expect(screen.queryByTestId("phone-live-desk-line")).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });

  it("does not leak sentDuringRun across direct working -> working chat switches and uses sequential display numbers in lookback heading", () => {
    // 1. Lookback heading uses deduplicated displayIndex + 1 (not rawIndex + 1) for [A, A, B].
    const dupedDesk = sampleDesk({
      steps: [
        { id: "a1", words: "Checked prices", state: "done", time: "10:00", snapshot: "Prices v1" },
        { id: "a2", words: "Checked prices", state: "done", time: "10:00", snapshot: "Prices v1" },
        { id: "b1", words: "Drafting reply", state: "working", time: "10:01", snapshot: "Draft text" },
      ],
    });
    const rDesk = render(<DeskSheet desk={dupedDesk} words={DESK_SHEET_WORDS.en} open onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId("phone-desk-step-2"));
    expect(screen.getByTestId("phone-desk-page-heading").textContent).toBe("Looking back at step 2");
    rDesk.unmount();

    // 2. Sending a message in working chat A must NOT leak "has read this." / "queued" into working chat B on direct switch.
    const sendMessage = vi.fn(async () => ({ t: "done" }));
    const chatAView = openView({
      chat: "agent:7",
      state: "working",
      messages: [{ id: "m1", role: "user", text: "Hello", ts: NOW / 1000 - 10, seenAt: NOW }],
    });
    const chatBView = openView({
      chat: "agent:8",
      state: "working",
      messages: [{ id: "m2", role: "user", text: "Start B", ts: NOW / 1000 - 10, seenAt: NOW }],
    });
    const mkRemote = (v: MacView) =>
      ({ view: v, may: () => true, sendMessage, stop: vi.fn(async () => undefined) }) as unknown as MacRemote;

    const { rerender } = render(
      <ChatPage s={s} words={f} remote={mkRemote(chatAView)} place={{ host: "mac0", chat: "agent:7" }} now={NOW} />,
    );
    const textarea = document.querySelector<HTMLTextAreaElement>(".pf-send textarea")!;
    fireEvent.change(textarea, { target: { value: "Follow-up during work" } });
    fireEvent.submit(textarea.closest("form")!);
    expect(sendMessage).toHaveBeenCalledTimes(1);

    // Switch directly to live working chat B (whose opening prompt already has seenAt) and open DeskSheet.
    rerender(
      <ChatPage s={s} words={f} remote={mkRemote(chatBView)} place={{ host: "mac0", chat: "agent:8" }} now={NOW} />,
    );
    fireEvent.click(screen.getByTestId("phone-live-desk-line"));
    const typed = screen.getByTestId("phone-desk-typed").textContent ?? "";
    expect(typed).toBe("Kit reads new messages next.");
    expect(typed).not.toContain("has read this");
    expect(typed).not.toContain("will read this");
  });
});
