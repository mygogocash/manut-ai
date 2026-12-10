// The Manut tab's conversation on `/app/` (src/app/ManutThread.tsx, item 342): the lifelong thread with the requests that
// wait inline at the time they were asked, each a settle-once card answered only by its own buttons; a card settled
// elsewhere says how; a helper passes a request on with a note, which decides nothing; and earlier messages are read as the
// person scrolls up. Over the practice world (src/api/practiceOwner.ts), which answers as the API's routes do.
import type { OptionEffect } from "@manut/approval-core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { PilotApi, WebAnswer } from "../src/api";
import { PRACTICE_SHOPS, practiceOwner } from "../src/api/practiceOwner";
import { askId } from "../src/app/asks";
import { ManutThread, passable, timelineOf } from "../src/app/ManutThread";
import type { Tone } from "../src/app/AskCard";
import { readNeeds, type Ask, type NeedsRead } from "../src/app/needs";
import { appEn as s } from "@manut/mobile-ui";
import { stubApi } from "./helpers";

const NOW = Date.parse("2026-12-05T03:00:00Z");

async function world(over: Partial<PilotApi> = {}) {
  const practice = await practiceOwner(() => NOW);
  const decide = vi.fn(async (): Promise<WebAnswer> => ({ status: 500, body: {} }));
  const passOn = vi.fn((input: Parameters<PilotApi["webPassOn"]>[0]) => practice.passOn(input));
  const api = stubApi({
    webApprovals: (shop, state) => practice.approvals(shop, state),
    webDecide: decide,
    webPassOn: passOn,
    webCompanion: async (shop) => practice.companion.read(shop),
    webChatThread: async (shop, id, page) => practice.companion.page(shop, id, page),
    webCompanionSend: async (input) => practice.companion.send(input.shop, input.text, input.file),
    ...over,
  });
  const needs = await readNeeds(api, PRACTICE_SHOPS);
  return { api, needs, decide, passOn };
}

function show(api: PilotApi, needs: NeedsRead, onAnswer = vi.fn((_ask: Ask, _effect: OptionEffect) => undefined), onPassedOn = vi.fn()) {
  const page = () => (
    <ManutThread s={s} api={api} shops={PRACTICE_SHOPS} needs={needs} answered={new Map()} busy={null} live onAnswer={onAnswer} onPassedOn={onPassedOn} now={NOW} />
  );
  const rendered = render(page());
  return { ...rendered, onAnswer, onPassedOn, again: () => rendered.rerender(page()), page };
}

const order = () =>
  [...screen.getByTestId("companion-thread").querySelectorAll("[data-message], [data-ask]")].map((el) => el.getAttribute("data-message") ?? `ask:${el.getAttribute("data-ask")}`);

describe("the Manut tab's conversation", () => {
  it("draws the companion's messages in bubbles with the waiting requests inline, each at the time it was asked", async () => {
    const { api, needs } = await world();
    show(api, needs);
    await waitFor(() => expect(order()).toContain("cht-practice-2/m4"));
    const shown = order();
    // The live segment's messages were said 50, 49, 15 and 14 minutes ago; Northlight Studio's late-parcel reply was asked 25 minutes
    // ago and Khao Soi Nimman's opening hours 18 minutes ago, so both sit between m2 and m3.
    const at = (key: string) => shown.indexOf(key);
    expect(at("cht-practice-2/m2")).toBeLessThan(at("ask:practice-bm-late"));
    expect(at("ask:practice-bm-late")).toBeLessThan(at("ask:practice-ksn-hours"));
    expect(at("ask:practice-ksn-hours")).toBeLessThan(at("cht-practice-2/m3"));
    expect(at("cht-practice-2/m4")).toBeLessThan(at("ask:practice-bm-free"));
    // Across the rollover the messages run on, segment 1's last then segment 2's first, with no divider; only what happened
    // between them in time (requests settled then) sits there.
    const messages = shown.filter((key) => key.startsWith("cht-"));
    // Both ends must be there: a missing one gives -1, and -1 + 1 is 0, the live segment's first message.
    expect(messages).toContain("cht-practice-1/m8");
    expect(messages).toContain("cht-practice-2/m1");
    expect(messages.indexOf("cht-practice-1/m8") + 1).toBe(messages.indexOf("cht-practice-2/m1"));
    expect(screen.getByTestId("companion-thread").querySelector("hr, [role=separator]")).toBeNull();
    expect(document.querySelectorAll("article.pc-bubbled").length).toBeGreaterThan(0);
  });

  it("is answered only by a card's own buttons: no scroll, swipe, redraw or reopening answers a request", async () => {
    const { api, needs, decide } = await world();
    const shown = show(api, needs);
    await screen.findAllByTestId("companion-ask");
    const scroller = screen.getByTestId("companion-scroll");
    fireEvent.scroll(scroller, { target: { scrollTop: 0 } });
    fireEvent.touchStart(scroller, { touches: [{ clientX: 300, clientY: 400 }] });
    fireEvent.touchMove(scroller, { touches: [{ clientX: 20, clientY: 400 }] });
    fireEvent.touchEnd(scroller);
    fireEvent.keyDown(scroller, { key: "Enter" });
    shown.again();
    shown.unmount();
    const reopened = show(api, needs, shown.onAnswer);
    await screen.findAllByTestId("companion-ask");
    expect(shown.onAnswer).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();

    const late = screen.getAllByTestId("companion-ask").find((el) => el.querySelector("[data-ask=practice-bm-late]"))!;
    fireEvent.click(within(late).getByRole("button", { name: new RegExp(`^${s.approve}\\b`) }));
    expect(reopened.onAnswer).toHaveBeenCalledTimes(1);
    expect(reopened.onAnswer.mock.calls[0]![0].approval.record.request.id).toBe("practice-bm-late");
    expect(reopened.onAnswer.mock.calls[0]![1]).toBe("approve");
    // The card's answer goes up to the app's one road; this view sends no decision of its own.
    expect(decide).not.toHaveBeenCalled();
  });

  it("shows a request settled elsewhere with how it was settled, and no buttons", async () => {
    const { api, needs } = await world();
    show(api, needs);
    const settled = await screen.findAllByTestId("companion-settled");
    const mint = settled.find((el) => el.getAttribute("data-ask") === "practice-bm-mint")!;
    expect(mint.textContent).toContain("Approved by a helper");
    expect(within(mint).queryByRole("button")).toBeNull();
  });

  it("lets a helper pass on a request they may not decide, with a note, deciding nothing", async () => {
    const { api, needs, passOn, decide } = await world();
    const shown = show(api, needs);
    const forms = await screen.findAllByTestId("companion-pass-on");
    // Only Khao Soi Nimman's books, which wait for Lek; the replies there Noi decides herself.
    expect(forms).toHaveLength(1);
    const form = forms[0]!;
    fireEvent.change(within(form).getByLabelText(s.companion.passOnNote("Lek")), { target: { value: "  Please look at the books.  " } });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: s.companion.passOn("Lek") }));
    });
    expect(passOn).toHaveBeenCalledWith({ shop: PRACTICE_SHOPS[1]!.id, requestId: "practice-ksn-books", note: "Please look at the books." });
    expect(await screen.findByTestId("companion-passed")).toBeTruthy();
    expect(shown.onPassedOn).toHaveBeenCalledTimes(1);
    expect(shown.onAnswer).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();
  });

  it("offers Pass on only for a request the route accepts: never a helper's message or reply, whatever its options", async () => {
    const { needs } = await world();
    if (!needs.ok) throw new Error("needs");
    const helperAsks = needs.asks.filter((one) => one.shop.role === "helper");
    const books = helperAsks.find((one) => one.approval.record.request.id === "practice-ksn-books")!;
    const reply = helperAsks.find((one) => one.approval.record.request.id === "practice-ksn-hours")!;
    expect(passable(books)).toBe(true);
    expect(passable(reply)).toBe(false);
    // A reply with no approve or decline option cannot be answered, but the route still refuses it with decide_yourself.
    const optionless = { ...reply, approval: { ...reply.approval, record: { ...reply.approval.record, request: { ...reply.approval.record.request, options: [] } } } } as Ask;
    expect(passable(optionless)).toBe(false);
  });

  it("does not send a retry while the composer is locked offline, and sends it again once back online", async () => {
    const calls: unknown[] = [];
    const { api, needs } = await world({ webCompanionSend: async (input) => (calls.push(input), { status: 503, body: { error: "provider_error", retryable: true } }) });
    const view = (live: boolean) => (
      <ManutThread s={s} api={api} shops={PRACTICE_SHOPS} needs={needs} answered={new Map()} busy={null} live={live} onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />
    );
    const rendered = render(view(true));
    fireEvent.change(await screen.findByRole("textbox", { name: s.companion.messageLabel }), { target: { value: "hello" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    const again = await screen.findByTestId("companion-again");
    rendered.rerender(view(false));
    expect((screen.getByTestId("companion-again") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(again);
    expect(calls).toHaveLength(1);
    rendered.rerender(view(true));
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-again"));
    });
    expect(calls).toHaveLength(2);
  });

  it("refuses an empty note before anything is sent", async () => {
    const { api, needs, passOn } = await world();
    show(api, needs);
    const form = (await screen.findAllByTestId("companion-pass-on"))[0]!;
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: s.companion.passOn("Lek") }));
    });
    expect(within(form).getByRole("status").textContent).toBe(s.companion.passOnBadNote);
    expect(passOn).not.toHaveBeenCalled();
  });

  it("sends with the composer and shows the answer at the end", async () => {
    const sent: unknown[] = [];
    const { api, needs } = await world();
    const recording: PilotApi = { ...api, webCompanionSend: async (input) => (sent.push(input), api.webCompanionSend(input)) };
    show(recording, needs);
    const box = await screen.findByRole("textbox", { name: s.companion.messageLabel });
    fireEvent.change(box, { target: { value: "ส่งฟรีเลย" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    expect(sent).toEqual([{ shop: PRACTICE_SHOPS[0]!.id, text: "ส่งฟรีเลย" }]);
    await waitFor(() => expect(order().at(-2)).toBe("cht-practice-2/m5"));
  });

  it("offers Earlier after a send into a conversation that was held empty when another tab has written more since", async () => {
    let sentOnce = false;
    const row = (id: string, n: number) => ({ id: `m${n}`, from: n % 2 ? "owner" : "buddy", text: `${id} ${n}`, at: new Date(NOW - (100 - n) * 60_000).toISOString() });
    const { api, needs } = await world({
      webCompanion: async () => ({ status: 200, body: sentOnce ? { current: { id: "cht-b", segment: 2 }, earlier: [{ id: "cht-a", segment: 1 }] } : { current: null, earlier: [] } }),
      webChatThread: async (_shop, id, page) => {
        const all = Array.from({ length: id === "cht-b" ? 42 : 40 }, (_, i) => row(id, i + 1));
        const end = page?.before ? all.findIndex((one) => one.id === page.before) : all.length;
        const start = Math.max(0, end - (page?.limit ?? 50));
        return { status: 200, body: { messages: all.slice(start, end), next: start > 0 ? all[start]!.id : null } };
      },
      webCompanionSend: async () => {
        sentOnce = true;
        return { status: 200, body: { thread: { id: "cht-b", segment: 2 }, message: row("cht-b", 41), answer: row("cht-b", 42) } };
      },
    });
    show(api, needs);
    const box = await screen.findByRole("textbox", { name: s.companion.messageLabel });
    fireEvent.change(box, { target: { value: "hello" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    await waitFor(() => expect(order()).toContain("cht-b/m42"));
    expect(screen.getByTestId("companion-earlier")).toBeTruthy();
  });

  it("keeps the messages contiguous when an earlier page lands after a send merged the tail it missed", async () => {
    let total = 120;
    let sentOnce = false;
    let release: () => void = () => undefined;
    const row = (n: number) => ({ id: `m${n}`, from: n % 2 ? "owner" : "buddy", text: `cht-b ${n}`, at: new Date(NOW - (200 - n) * 60_000).toISOString() });
    const { api, needs } = await world({
      webCompanion: async () => ({ status: 200, body: { current: { id: "cht-b", segment: 1 }, earlier: [] } }),
      webChatThread: async (_shop, _id, page) => {
        const all = Array.from({ length: total }, (_, i) => row(i + 1));
        const end = page?.before ? all.findIndex((one) => one.id === page.before) : all.length;
        const start = Math.max(0, end - (page?.limit ?? 50));
        const body = { status: 200, body: { messages: all.slice(start, end), next: start > 0 ? all[start]!.id : null } };
        // The first earlier read is held, as one still on its way when the send finishes.
        if (page?.before && !sentOnce) await new Promise<void>((resolve) => { release = resolve; });
        return body;
      },
      webCompanionSend: async () => {
        sentOnce = true;
        total = 160;
        return { status: 200, body: { thread: { id: "cht-b", segment: 1 }, message: row(159), answer: row(160) } };
      },
    });
    show(api, needs);
    await waitFor(() => expect(order()).toContain("cht-b/m120"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-earlier"));
    });
    fireEvent.change(await screen.findByRole("textbox", { name: s.companion.messageLabel }), { target: { value: "hello" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    await waitFor(() => expect(order()).toContain("cht-b/m160"));
    await act(async () => {
      release();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    // The send's missing tail is merged into the pager that was held, so the page read for it (m61 to m90) still belongs
    // above it. Whatever is shown runs on without a hole, which is what the old guard protected.
    const numbers = order().filter((key) => key.startsWith("cht-b/m")).map((key) => Number(key.split("/m")[1]));
    expect(numbers).toEqual(numbers.map((_, i) => numbers[0]! + i));
    expect(numbers.at(-1)).toBe(160);
  });

  it("says why a message did not go, with Try again only where sending again could change it", async () => {
    const { api, needs } = await world({ webCompanionSend: async () => ({ status: 403, body: { error: "feature_disabled", feature: "buddyChat" } }) });
    show(api, needs);
    fireEvent.change(await screen.findByRole("textbox", { name: s.companion.messageLabel }), { target: { value: "hello" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    expect((await screen.findByTestId("companion-receipt")).textContent).toBe(`${s.companion.notSent}. ${s.companion.why.switched_off}`);
    expect(screen.queryByTestId("companion-again")).toBeNull();
  });

  it("reads earlier messages as the person scrolls up, from the segment before once the live one's start is reached", async () => {
    // A companion of two segments of 40 messages: the first read takes 30 of the live one.
    const segment = (n: number) => Array.from({ length: 40 }, (_, i) => ({ id: `m${i + 1}`, from: i % 2 ? "buddy" : "owner", text: `s${n} ${i + 1}`, at: new Date(NOW - (2 - n) * 86_400_000 - (40 - i) * 60_000).toISOString() }));
    const pages: string[] = [];
    const { api, needs } = await world({
      webCompanion: async () => ({ status: 200, body: { current: { id: "cht-b", segment: 2 }, earlier: [{ id: "cht-a", segment: 1 }] } }),
      webChatThread: async (_shop, id, page) => {
        pages.push(`${id}<${page?.before ?? ""}:${page?.limit}`);
        const all = segment(id === "cht-b" ? 2 : 1);
        const end = page?.before ? all.findIndex((one) => one.id === page.before) : all.length;
        const start = Math.max(0, end - (page?.limit ?? 50));
        return { status: 200, body: { messages: all.slice(start, end), next: start > 0 ? all[start]!.id : null } };
      },
    });
    show(api, needs);
    await waitFor(() => expect(order()).toContain("cht-b/m40"));
    expect(order()).not.toContain("cht-b/m10");
    expect(screen.getByTestId("companion-earlier")).toBeTruthy();
    await act(async () => {
      fireEvent.scroll(screen.getByTestId("companion-scroll"), { target: { scrollTop: 0 } });
    });
    await waitFor(() => expect(order()).toContain("cht-a/m40"));
    expect(pages).toEqual(["cht-b<:30", "cht-b<m11:30", "cht-a<:20"]);
    const shown = order().filter((key) => key.startsWith("cht-"));
    expect(shown.indexOf("cht-a/m40") + 1).toBe(shown.indexOf("cht-b/m1"));
  });

  it("is an owner's: a person who owns no open workspace sees the requests that wait, and no composer", async () => {
    const { api, needs } = await world();
    render(<ManutThread s={s} api={api} shops={[PRACTICE_SHOPS[1]!]} needs={needs} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />);
    expect(screen.getByTestId("companion-no-owned").textContent).toBe(s.companion.noOwned);
    expect(screen.queryByRole("textbox", { name: s.companion.messageLabel })).toBeNull();
    expect((await screen.findAllByTestId("companion-ask")).length).toBeGreaterThan(0);
  });
});

describe("what review of #520 found", () => {
  it("keeps the first pass-on note and refuses a second pass, as the API does", async () => {
    const practice = await practiceOwner(() => NOW);
    const input = { shop: PRACTICE_SHOPS[1]!.id, requestId: "practice-ksn-books" };
    expect((await practice.passOn({ ...input, note: "First." })).status).toBe(200);
    const second = await practice.passOn({ ...input, note: "Second." });
    expect(second.status).toBe(409);
    expect((second.body as { error: string }).error).toBe("already_passed");
  });

  it("draws the shop's record of a request over an answer kept here that came back unclear", async () => {
    const { needs } = await world();
    if (!needs.ok) throw new Error("needs");
    const settled = needs.recent[0]!;
    const kept = new Map([[askId(settled.approval), { outcome: { kind: "unclear" } as never, tone: "warn" as Tone, text: "", ask: settled }]]);
    const items = timelineOf([], needs, kept, true);
    const mine = items.filter((item) => "ask" in item && item.ask === settled);
    expect(mine).toHaveLength(1);
    expect(mine[0] && "settled" in mine[0] && mine[0].settled).toBe(true);
  });

  it("offers Try again after an opening that failed, and opens the conversation when it is pressed", async () => {
    let calls = 0;
    const { api, needs } = await world({
      webCompanion: async (shop) => {
        calls += 1;
        if (calls === 1) throw new Error("offline");
        return (await practiceOwner(() => NOW)).companion.read(shop);
      },
    });
    show(api, needs);
    const retry = await screen.findByTestId("companion-retry");
    expect(screen.queryByRole("textbox", { name: s.companion.messageLabel })).toBeNull();
    await act(async () => {
      fireEvent.click(retry);
    });
    expect(await screen.findByRole("textbox", { name: s.companion.messageLabel })).toBeTruthy();
    expect(screen.queryByTestId("companion-problem")).toBeNull();
  });

  it("says Manut's answer aloud once, in a polite status apart from the thread", async () => {
    const { api, needs } = await world();
    show(api, needs);
    fireEvent.change(await screen.findByRole("textbox", { name: s.companion.messageLabel }), { target: { value: "hello" } });
    expect(screen.getByTestId("companion-announce").textContent).toBe("");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    await waitFor(() => expect(screen.getByTestId("companion-announce").textContent).not.toBe(""));
    expect(screen.getByTestId("companion-announce").getAttribute("aria-live")).toBe("polite");
  });

  it("starts the conversation afresh when the owned workspace changes, so a message waiting in one is never sent to the other", async () => {
    const other = { ...PRACTICE_SHOPS[0]!, id: "other-shop", name: "Other" };
    const sent: { shop: string; text: string }[] = [];
    const { api, needs } = await world({ webCompanionSend: async (input) => (sent.push(input), { status: 503, body: {} }) });
    const props = { s, api, needs, answered: new Map(), busy: null, live: true, onAnswer: vi.fn(), onPassedOn: vi.fn(), now: NOW };
    const view = render(<ManutThread {...props} shops={PRACTICE_SHOPS} />);
    fireEvent.change(await screen.findByRole("textbox", { name: s.companion.messageLabel }), { target: { value: "for the first" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    expect(await screen.findByTestId("companion-outgoing")).toBeTruthy();
    view.rerender(<ManutThread {...props} shops={[other, ...PRACTICE_SHOPS.slice(1)]} />);
    await waitFor(() => expect(screen.queryByTestId("companion-outgoing")).toBeNull());
    expect(sent.map((one) => one.shop)).toEqual([PRACTICE_SHOPS[0]!.id]);
  });
});

describe("the thread kept mounted while another tab shows", () => {
  it("scrolls to the newest message when it becomes visible, having loaded while hidden", async () => {
    const { api, needs } = await world();
    const props = { s, api, shops: PRACTICE_SHOPS, needs, answered: new Map(), busy: null, live: true, onAnswer: vi.fn(), onPassedOn: vi.fn(), now: NOW };
    // jsdom has no layout, so the scroller's height is stood in for; a hidden scroller would really report zero.
    const height = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => 5000);
    try {
      const view = render(<ManutThread {...props} visible={false} />);
      await screen.findAllByTestId("companion-ask");
      const scroller = screen.getByTestId("companion-scroll");
      scroller.scrollTop = 0;
      view.rerender(<ManutThread {...props} visible />);
      expect(scroller.scrollTop).toBe(5000);
    } finally {
      height.mockRestore();
    }
  });
});

describe("an older page that arrives while the thread is hidden", () => {
  it("does not keep the hidden scroller's zero height as the reader's place, so showing it again never jumps to the bottom", async () => {
    const segment = Array.from({ length: 40 }, (_, i) => ({ id: `m${i + 1}`, from: i % 2 ? "buddy" : "owner", text: `t ${i + 1}`, at: new Date(NOW - (40 - i) * 60_000).toISOString() }));
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let calls = 0;
    const { api, needs } = await world({
      webCompanion: async () => ({ status: 200, body: { current: { id: "cht-b", segment: 1 }, earlier: [] } }),
      webChatThread: async (_shop, _id, page) => {
        // Only the second read, the older page, waits, so the reader can hide the tab while it is on its way.
        if (++calls > 1) await gate;
        const end = page?.before ? segment.findIndex((one) => one.id === page.before) : segment.length;
        const start = Math.max(0, end - (page?.limit ?? 50));
        return { status: 200, body: { messages: segment.slice(start, end), next: start > 0 ? segment[start]!.id : null } };
      },
    });
    const props = { s, api, shops: PRACTICE_SHOPS, needs, answered: new Map(), busy: null, live: true, onAnswer: vi.fn(), onPassedOn: vi.fn(), now: NOW };
    // jsdom has no layout: a hidden scroller reports zero height, a shown one 5000.
    let shown = true;
    const height = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => (shown ? 5000 : 0));
    try {
      const view = render(<ManutThread {...props} visible />);
      await screen.findAllByTestId("companion-earlier");
      const scroller = screen.getByTestId("companion-scroll");
      await act(async () => {
        fireEvent.scroll(scroller, { target: { scrollTop: 0 } });
      });
      shown = false;
      view.rerender(<ManutThread {...props} visible={false} />);
      await act(async () => {
        release();
      });
      // The page waits while hidden, so the browser's kept scrollTop is never left pointing at content that moved.
      expect(screen.queryByText("t 1")).toBeNull();
      shown = true;
      view.rerender(<ManutThread {...props} visible />);
      await screen.findByText("t 1");
      expect(scroller.scrollTop).toBe(0);
    } finally {
      height.mockRestore();
    }
  });
});

describe("the timeline's order", () => {
  it("keeps a waiting request even older than every message read, and a settled one only within what was read", async () => {
    const { needs } = await world();
    if (!needs.ok) throw new Error("needs");
    const late = [{ key: "x/m1", from: "owner" as const, text: "hi", at: NOW - 60_000 }];
    const items = timelineOf(late, needs, new Map(), false);
    const asks = items.filter((item) => "ask" in item);
    expect(asks.every((item) => "ask" in item && !item.settled)).toBe(true);
    expect(asks.length).toBe(needs.asks.length);
    const all = timelineOf(late, needs, new Map(), true);
    expect(all.filter((item) => "ask" in item && item.settled).length).toBe(needs.recent.length);
  });
});

describe("Seen and the + sheet (item 343)", () => {
  const page = (messages: { id: string; from: "owner" | "buddy"; text: string; seenAt?: string; file?: { name: string; chars: number } }[]) => ({
    webCompanion: async () => ({ status: 200, body: { current: { id: "cht-x", segment: 1 }, earlier: [] } }),
    webChatThread: async () => ({ status: 200, body: { thread: { id: "cht-x", segment: 1 }, next: null,
      messages: messages.map((one, i) => ({ ...one, at: new Date(NOW - (messages.length - i) * 60_000).toISOString() })) } }),
  });

  it("shows Seen under the person's newest message only when the server says it let it through", async () => {
    const { api, needs } = await world(page([
      { id: "m1", from: "owner", text: "first", seenAt: new Date(NOW - 299_000).toISOString() },
      { id: "m2", from: "buddy", text: "answer" },
      { id: "m3", from: "owner", text: "second", seenAt: new Date(NOW - 119_000).toISOString() },
      { id: "m4", from: "buddy", text: "answer" },
    ]));
    show(api, needs);
    const seen = await screen.findAllByTestId("companion-seen");
    expect(seen).toHaveLength(1);
    expect(seen[0]!.textContent).toBe(s.companion.seen);
    expect(seen[0]!.closest("[data-testid=companion-mine]")!.querySelector("[data-message]")!.getAttribute("data-message")).toBe("cht-x/m3");
    expect(document.querySelector('[data-message="cht-x/m3"]')!.getAttribute("aria-label")).toContain(s.companion.seen);
  });

  it("never shows Seen on a message the server gave no seenAt, nor on Manut's answer, nor from a seenAt it cannot read", async () => {
    const { api, needs } = await world(page([
      { id: "m1", from: "owner", text: "kept before item 343", seenAt: new Date(NOW - 299_000).toISOString() },
      { id: "m2", from: "buddy", text: "answer", seenAt: new Date(NOW - 200_000).toISOString() },
      { id: "m3", from: "owner", text: "no seenAt" },
    ]));
    show(api, needs);
    await waitFor(() => expect(order()).toContain("cht-x/m3"));
    expect(screen.queryByTestId("companion-seen")).toBeNull();
    const { api: garbled } = await world(page([{ id: "m1", from: "owner", text: "hi", seenAt: "not a time" }]));
    cleanup();
    show(garbled, needs);
    await waitFor(() => expect(order()).toContain("cht-x/m1"));
    expect(screen.queryByTestId("companion-seen")).toBeNull();
  });

  it("shows no Seen while a message is on its way or after it did not go: only Sending or Didn't send", async () => {
    let release: (answer: WebAnswer) => void = () => undefined;
    const { api, needs } = await world({ ...page([]), webCompanionSend: () => new Promise<WebAnswer>((done) => (release = done)) });
    show(api, needs);
    fireEvent.change(await screen.findByRole("textbox", { name: s.companion.messageLabel }), { target: { value: "hello" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    expect(screen.getByTestId("companion-receipt").textContent).toBe(s.companion.sending);
    expect(screen.queryByTestId("companion-seen")).toBeNull();
    await act(async () => release({ status: 503, body: { error: "provider_error", retryable: true } }));
    expect(screen.getByTestId("companion-receipt").textContent).toContain(s.companion.notSent);
    expect(screen.queryByTestId("companion-seen")).toBeNull();
  });

  it("shows Seen once the server answers the send with the message's seenAt", async () => {
    const { api, needs } = await world();
    show(api, needs);
    fireEvent.change(await screen.findByRole("textbox", { name: s.companion.messageLabel }), { target: { value: "ส่งฟรีเลย" } });
    expect(screen.queryByTestId("companion-seen")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    const seen = await screen.findByTestId("companion-seen");
    expect(seen.closest("[data-testid=companion-mine]")!.querySelector("[data-message]")!.getAttribute("data-message")).toBe("cht-practice-2/m5");
  });

  it("attaches pasted text from the + sheet, sends it once with the next message, and shows its name and length", async () => {
    const sent: unknown[] = [];
    const { api, needs } = await world();
    const recording: PilotApi = { ...api, webCompanionSend: async (input) => (sent.push(input), api.webCompanionSend(input)) };
    show(recording, needs);
    fireEvent.click(await screen.findByRole("button", { name: s.companion.attach.attach }));
    expect(screen.getByTestId("chat-attach-sheet").textContent).toContain(s.companion.attach.textOnly);
    fireEvent.change(screen.getByTestId("chat-attach-text"), { target: { value: "rice,48\neggs,5" } });
    fireEvent.change(screen.getByTestId("chat-attach-name"), { target: { value: "prices.csv" } });
    fireEvent.click(screen.getByTestId("chat-attach-add"));
    expect(screen.getByTestId("chat-attached").textContent).toContain("prices.csv");
    fireEvent.change(screen.getByRole("textbox", { name: s.companion.messageLabel }), { target: { value: "What changed?" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    expect(sent).toEqual([{ shop: PRACTICE_SHOPS[0]!.id, text: "What changed?", file: { name: "prices.csv", text: "rice,48\neggs,5" } }]);
    expect(screen.queryByTestId("chat-attached")).toBeNull();
    const line = await screen.findByTestId("companion-file");
    expect(line.textContent).toBe(`prices.csv, ${s.companion.attach.chars(14)}`);
    // the next message goes without it
    fireEvent.change(screen.getByRole("textbox", { name: s.companion.messageLabel }), { target: { value: "Thanks" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    expect(sent[1]).toEqual({ shop: PRACTICE_SHOPS[0]!.id, text: "Thanks" });
  });

  it("refuses a picture in the sheet and sends nothing for it", async () => {
    const sent: unknown[] = [];
    const { api, needs } = await world();
    show({ ...api, webCompanionSend: async (input) => (sent.push(input), api.webCompanionSend(input)) }, needs);
    fireEvent.click(await screen.findByRole("button", { name: s.companion.attach.attach }));
    await act(async () => {
      fireEvent.change(screen.getByTestId("chat-attach-input"), { target: { files: [new File(["\u0089PNG"], "shop.png", { type: "image/png" })] } });
    });
    expect(screen.getByTestId("chat-attach-refused").textContent).toBe(s.companion.attach.why.binary);
    expect(screen.queryByTestId("chat-attached")).toBeNull();
    expect(sent).toEqual([]);
  });

  it("says why when the server refuses the file, with no Try again", async () => {
    const { api, needs } = await world({ webCompanionSend: async () => ({ status: 400, body: { error: "file_too_long", maxChars: 20_000 } }) });
    show(api, needs);
    fireEvent.change(await screen.findByRole("textbox", { name: s.companion.messageLabel }), { target: { value: "hello" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    expect((await screen.findByTestId("companion-receipt")).textContent).toBe(`${s.companion.notSent}. ${s.companion.why.bad_file}`);
    expect(screen.queryByTestId("companion-again")).toBeNull();
  });
});

describe("what review of #520 found, round 5", () => {
  it("draws a request found in both lists only in its settled form, even one too old to be drawn", async () => {
    const { needs } = await world();
    if (!needs.ok) throw new Error("needs");
    const both = needs.asks[0]!;
    const raced: NeedsRead = { ...needs, recent: [both, ...needs.recent] };
    const mine = (read: NeedsRead, done: boolean, messages = [{ key: "x/m1", from: "owner" as const, text: "hi", at: NOW }]) =>
      timelineOf(messages, read, new Map(), done).filter((item) => "ask" in item && item.ask === both);
    const drawn = mine(raced, true);
    expect(drawn).toHaveLength(1);
    expect(drawn[0] && "settled" in drawn[0] && drawn[0].settled).toBe(true);
    // Older than the messages read so far, the settled record is not drawn, and the open one must not come back in its place.
    expect(mine(raced, false)).toHaveLength(0);
    // A request only in the open list stays open.
    expect(mine(needs, false)).toHaveLength(1);
  });

  it("says a workspace's requests could not be read, and how many entries could not", async () => {
    const { api, needs } = await world();
    if (!needs.ok) throw new Error("needs");
    show(api, { ...needs, problems: [{ shop: PRACTICE_SHOPS[1]!, why: "unavailable" }], unreadable: 2 });
    await screen.findAllByTestId("companion-ask");
    expect(screen.getByText(s.shopUnreadable(PRACTICE_SHOPS[1]!.name))).toBeTruthy();
    expect(screen.getByText(s.unreadable(2))).toBeTruthy();
  });

  it("draws a request settled after a revision once, in its settled form, whichever revision the open read saw", async () => {
    const { needs } = await world();
    if (!needs.ok) throw new Error("needs");
    const open = needs.asks[0]!;
    const next = structuredClone(open) as { approval: { record: { request: { revision: number } } } } & Ask;
    next.approval.record.request.revision = open.approval.record.request.revision + 1;
    const raced: NeedsRead = { ...needs, recent: [next, ...needs.recent] };
    const drawn = timelineOf([], raced, new Map(), true).filter((item) => "ask" in item && item.ask.approval.record.request.id === open.approval.record.request.id);
    expect(drawn).toHaveLength(1);
    expect(drawn[0] && "settled" in drawn[0] && drawn[0].settled).toBe(true);
  });

  it("does not say the answer's arrival is unclear on a card the shop's record has settled", async () => {
    const { api, needs } = await world();
    if (!needs.ok) throw new Error("needs");
    const settled = needs.recent[0]!;
    const kept = new Map([[askId(settled.approval), { outcome: { kind: "unclear" } as never, tone: "warn" as Tone, text: s.unclear, ask: settled }]]);
    render(<ManutThread s={s} api={api} shops={PRACTICE_SHOPS} needs={needs} answered={kept} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />);
    const card = (await screen.findAllByTestId("companion-settled")).find((el) => el.getAttribute("data-ask") === settled.approval.record.request.id)!;
    expect(within(card).queryByTestId("companion-settled-outcome")).toBeNull();
  });

  it("keeps a warning from the person's own answer on the card once the shop's record settles it", async () => {
    const { api, needs } = await world();
    if (!needs.ok) throw new Error("needs");
    const settled = needs.recent[0]!;
    const kept = new Map([[askId(settled.approval), { outcome: { kind: "approved" } as never, tone: "warn" as Tone, text: "The reply did not go out.", ask: settled }]]);
    render(<ManutThread s={s} api={api} shops={PRACTICE_SHOPS} needs={needs} answered={kept} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />);
    const card = (await screen.findAllByTestId("companion-settled")).find((el) => el.getAttribute("data-ask") === settled.approval.record.request.id)!;
    expect(within(card).getByTestId("companion-settled-outcome").textContent).toBe("The reply did not go out.");
    expect(within(card).queryByRole("button")).toBeNull();
  });
});

describe("what review of #520 found, round 7", () => {
  it("keeps no place for an older page that adds nothing, so the next send leaves the reader at the newest message", async () => {
    const removed: string[] = [];
    // The send never answers, so the layout effect that its pending entry starts is the one looked at: an answer would run it again.
    const segment = Array.from({ length: 60 }, (_, i) => ({ id: `m${i + 1}`, from: i % 2 ? "buddy" : "owner", text: `t ${i + 1}`, at: new Date(NOW - (40 - i) * 60_000).toISOString() }));
    const { api, needs } = await world({
      webCompanionSend: () => new Promise(() => {}),
      webCompanion: async () => ({ status: 200, body: { current: { id: "cht-b", segment: 2 }, earlier: [{ id: "cht-a", segment: 1 }] } }),
      webChatThread: async (_shop, id, page) => {
        // The earlier segment was removed since the companion was read, so scrolling up finds nothing to add.
        if (id === "cht-a") return (removed.push(id), { status: 404, body: {} });
        const end = page?.before ? segment.findIndex((one) => one.id === page.before) : segment.length;
        const start = Math.max(0, end - (page?.limit ?? 50));
        return { status: 200, body: { messages: segment.slice(start, end), next: start > 0 ? segment[start]!.id : null } };
      },
    });
    const height = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(5000);
    try {
      show(api, needs);
      await screen.findAllByTestId("companion-earlier");
      const scroller = screen.getByTestId("companion-scroll");
      // Two older reads take the live segment's 60 messages, and the third finds only the removed segment, which adds nothing.
      for (let i = 0; i < 4 && removed.length === 0; i += 1) {
        await act(async () => {
          fireEvent.scroll(scroller, { target: { scrollTop: 0 } });
        });
        await waitFor(() => expect(screen.queryByTestId("companion-earlier")?.getAttribute("aria-busy") ?? null).toBeNull());
      }
      expect(removed).toEqual(["cht-a"]);
      await waitFor(() => expect(screen.queryByTestId("companion-earlier")).toBeNull());
      scroller.scrollTop = 0;
      fireEvent.change(await screen.findByRole("textbox", { name: s.companion.messageLabel }), { target: { value: "hello" } });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
      });
      expect(scroller.scrollTop).toBe(5000);
    } finally {
      height.mockRestore();
    }
  });

  it("opens an ended workspace session again once before it posts a pass-on note again", async () => {
    const { api, needs, passOn } = await world();
    const calls: string[] = [];
    let ended = true;
    const shops = vi.fn(async () => (calls.push("shops"), (ended = false), { signedIn: true, shops: PRACTICE_SHOPS }) as never);
    const flaky: PilotApi = {
      ...api,
      webShops: shops,
      webPassOn: async (input) => {
        calls.push("pass");
        return ended ? { status: 401, body: { error: "session_ended" } } : passOn(input);
      },
    };
    show(flaky, needs);
    const form = (await screen.findAllByTestId("companion-pass-on"))[0]!;
    fireEvent.change(within(form).getByLabelText(s.companion.passOnNote("Lek")), { target: { value: "Please look." } });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: s.companion.passOn("Lek") }));
    });
    expect(await screen.findByTestId("companion-passed")).toBeTruthy();
    expect(calls).toEqual(["pass", "shops", "pass"]);
  });
});

describe("what review of #569 found", () => {
  it("matches a kept answer to its settled record by request, whichever revision each is of", async () => {
    const { needs } = await world();
    if (!needs.ok) throw new Error("needs");
    const open = needs.asks[0]!;
    const settled = structuredClone(open) as { approval: { record: { request: { revision: number } } } } & Ask;
    settled.approval.record.request.revision = open.approval.record.request.revision + 1;
    // The settled record is older than every message read, so only the kept answer's request makes it drawn; the kept answer
    // is of the earlier revision, so a lookup by the record's own key would miss it and bring the open card back.
    const kept = new Map([[askId(open.approval), { outcome: { kind: "approved" } as never, tone: "ok" as Tone, text: "Sent.", ask: open }]]);
    const read: NeedsRead = { ...needs, asks: [open], recent: [settled] };
    const old = [{ key: "x/m1", from: "owner" as const, text: "hi", at: settled.approval.record.request.createdAt + 60_000 }];
    const drawn = timelineOf(old, read, kept, false).filter((item) => "ask" in item && item.ask.approval.record.request.id === open.approval.record.request.id);
    expect(drawn).toHaveLength(1);
    expect(drawn[0] && "settled" in drawn[0] && drawn[0].settled).toBe(true);
  });

  it("says why earlier messages did not load, keeps what was read, and reads again from the button", async () => {
    let fail = true;
    const { api, needs } = await world({
      webCompanion: async () => ({ status: 200, body: { current: { id: "cht-b", segment: 2 }, earlier: [{ id: "cht-a", segment: 1 }] } }),
      webChatThread: async (_shop, id, page) => {
        const all = Array.from({ length: 40 }, (_, i) => ({ id: `m${i + 1}`, from: i % 2 ? "buddy" : "owner", text: `${id} ${i + 1}`, at: new Date(NOW - (40 - i) * 60_000).toISOString() }));
        if (page?.before && fail) throw new Error("offline");
        const end = page?.before ? all.findIndex((one) => one.id === page.before) : all.length;
        const start = Math.max(0, end - (page?.limit ?? 50));
        return { status: 200, body: { messages: all.slice(start, end), next: start > 0 ? all[start]!.id : null } };
      },
    });
    show(api, needs);
    await waitFor(() => expect(order()).toContain("cht-b/m40"));
    const held = order().filter((key) => key.startsWith("cht-"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-earlier"));
    });
    const why = (await screen.findByTestId("companion-earlier-why")).textContent ?? "";
    // Paging only reads: it must not say anything about a send, nor tell the person to check before retrying one.
    expect(why).toBe(s.companion.olderOffline);
    expect(why).not.toMatch(/was sent/i);
    expect(order().filter((key) => key.startsWith("cht-"))).toEqual(held);
    fail = false;
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-earlier"));
    });
    await waitFor(() => expect(order().filter((key) => key.startsWith("cht-")).length).toBeGreaterThan(held.length));
    expect(screen.queryByTestId("companion-earlier-why")).toBeNull();
  });

  it("stops the box at the API's 8,000 characters, so a longer message is never cleared into a receipt that cannot be sent again", async () => {
    const { api, needs } = await world();
    show(api, needs);
    const box = (await screen.findByRole("textbox", { name: s.companion.messageLabel })) as HTMLTextAreaElement;
    expect(box.maxLength).toBe(8000);
  });

  it("keeps Voice and Call off when a switch read that began before a refusal answers after it", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const practice = await practiceOwner(() => NOW);
      let release: () => void = () => undefined;
      let reads = 0;
      const api = stubApi({
        webApprovals: (shop, state) => practice.approvals(shop, state),
        webCompanion: async (shop) => {
          reads += 1;
          // The opening read answers at once; the periodic read that follows is held until the test lets it go.
          if (reads > 1) await new Promise<void>((resolve) => (release = resolve));
          return practice.companion.read(shop);
        },
        webChatThread: async (shop, id, page) => practice.companion.page(shop, id, page),
        webCompanionSend: async () => ({ status: 403, body: { error: "feature_disabled", feature: "buddyChat" } }),
      });
      const needs = await readNeeds(api, PRACTICE_SHOPS);
      const onCanSend = vi.fn();
      render(<ManutThread s={s} api={api} shops={PRACTICE_SHOPS} needs={needs} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} onCanSend={onCanSend} />);
      fireEvent.change(await screen.findByRole("textbox", { name: s.companion.messageLabel }), { target: { value: "hello" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(reads).toBe(2);
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
      });
      await screen.findByTestId("companion-receipt");
      await act(async () => {
        release();
      });
      expect(onCanSend).toHaveBeenLastCalledWith(expect.any(String), false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a newer switch read's answer when an older read answers after it", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const practice = await practiceOwner(() => NOW);
      const held: Array<() => void> = [];
      let reads = 0;
      const api = stubApi({
        webApprovals: (shop, state) => practice.approvals(shop, state),
        webCompanion: async (shop) => {
          reads += 1;
          const mine = reads;
          const answer = await practice.companion.read(shop);
          // The opening read answers at once. Poll A (second) is held and says on; poll B (third) answers off at once.
          if (mine === 2) {
            await new Promise<void>((resolve) => held.push(resolve));
            return answer;
          }
          return mine === 3 ? { ...answer, body: { ...(answer.body as object), canSend: false } } : answer;
        },
        webChatThread: async (shop, id, page) => practice.companion.page(shop, id, page),
      });
      const needs = await readNeeds(api, PRACTICE_SHOPS);
      const onCanSend = vi.fn();
      render(<ManutThread s={s} api={api} shops={PRACTICE_SHOPS} needs={needs} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} onCanSend={onCanSend} />);
      await screen.findByRole("textbox", { name: s.companion.messageLabel });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(reads).toBe(3);
      // Poll B's answer lands through real promise turns, so wait for it rather than assume the timer advance flushed it.
      await waitFor(() => expect(onCanSend).toHaveBeenLastCalledWith(expect.any(String), false));
      await act(async () => {
        held.forEach((release) => release());
      });
      expect(onCanSend).toHaveBeenLastCalledWith(expect.any(String), false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not say nothing was sent when the answer to a send never came", async () => {
    const { api, needs } = await world({ webCompanionSend: async () => Promise.reject(new Error("connection lost")) });
    show(api, needs);
    fireEvent.change(await screen.findByRole("textbox", { name: s.companion.messageLabel }), { target: { value: "hello" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    const receipt = (await screen.findByTestId("companion-receipt")).textContent ?? "";
    expect(receipt).toContain(s.companion.why.offline);
    expect(receipt).not.toMatch(/nothing was sent/i);
    // The transport failure is the uncertain label, never the definite "Didn't send".
    expect(receipt).not.toContain(s.companion.notSent);
    expect(receipt.startsWith(s.companion.notConfirmed)).toBe(true);
    expect(receipt).toMatch(/could not confirm/i);
  });

  it("keeps what a settled request was in the history when it carries no text", async () => {
    const { api, needs } = await world();
    if (!needs.ok) throw new Error("needs");
    const bare = structuredClone(needs.recent[0]!) as Ask;
    const detail = bare.approval.record.request.detail as Record<string, unknown>;
    delete detail.text;
    detail.operationType = "command.run";
    detail.targetResourceId = "bookings";
    show(api, { ...needs, recent: [bare] });
    const card = (await screen.findAllByTestId("companion-settled")).find((el) => el.getAttribute("data-ask") === bare.approval.record.request.id)!;
    expect(card.textContent).toContain(s.otherAction("command.run", "bookings"));
  });
});

describe("a summary inserted among the messages already read (CodeRabbit, #575)", () => {
  it("keeps a reader at the end at the end", async () => {
    const { api, needs } = await world();
    const props = { s, api, shops: PRACTICE_SHOPS, needs, answered: new Map(), busy: null, live: true, onAnswer: vi.fn(), onPassedOn: vi.fn(), now: NOW };
    let height = 5000;
    const spy = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => height);
    try {
      const view = render(<ManutThread {...props} briefs={[]} />);
      await screen.findAllByTestId("companion-ask");
      const scroller = screen.getByTestId("companion-scroll");
      expect(scroller.scrollTop).toBe(5000);
      // The summary lands between two messages, so the last entry and the message count are as they were.
      height = 6000;
      view.rerender(<ManutThread {...props} briefs={[{ id: "s-mid", text: "A quiet day.", at: NOW - 30 * 60_000 }]} />);
      expect(scroller.scrollTop).toBe(6000);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("item crfd: CodeRabbit on #569", () => {
  it("shows the latest answer's warning on a settled card, not an earlier revision's", async () => {
    const { api, needs } = await world();
    if (!needs.ok) throw new Error("needs");
    const settled = needs.recent[0]!;
    const entry = (tone: Tone, text: string) => ({ outcome: { kind: "approved" } as never, tone, text, ask: settled });
    // One request answered on revision 1 and again on revision 2: both stay, each under its own revision key, in that order.
    const staleWarning = new Map([
      [`${askId(settled.approval)}#1`, entry("warn", "The first answer's warning.")],
      [`${askId(settled.approval)}#2`, entry("ok", "Done.")],
    ]);
    const first = render(<ManutThread s={s} api={api} shops={PRACTICE_SHOPS} needs={needs} answered={staleWarning} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />);
    const card = (await screen.findAllByTestId("companion-settled")).find((el) => el.getAttribute("data-ask") === settled.approval.record.request.id)!;
    expect(within(card).queryByTestId("companion-settled-outcome")).toBeNull();
    first.unmount();
    const laterWarning = new Map([
      [`${askId(settled.approval)}#1`, entry("ok", "Done.")],
      [`${askId(settled.approval)}#2`, entry("err", "The second answer's error.")],
    ]);
    render(<ManutThread s={s} api={api} shops={PRACTICE_SHOPS} needs={needs} answered={laterWarning} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />);
    const again = (await screen.findAllByTestId("companion-settled")).find((el) => el.getAttribute("data-ask") === settled.approval.record.request.id)!;
    expect(within(again).getByTestId("companion-settled-outcome").textContent).toBe("The second answer's error.");
  });
});

describe("item 342c: shared ManutThread workspace isolation", () => {
  it("never applies an answer from one workspace to a different workspace's request with the same id", async () => {
    const { api, needs } = await world();
    if (!needs.ok) throw new Error("needs");
    const first = needs.asks[0]!;
    const second: Ask = {
      shop: PRACTICE_SHOPS[1]!,
      approval: structuredClone(first.approval),
    };
    const answered = new Map([[askId(first.approval), { outcome: { kind: "decided", approved: true, action: "confirmed" } as never, tone: "ok" as Tone, text: s.sent, ask: first }]]);
    render(
      <ManutThread
        s={s}
        api={api}
        shops={PRACTICE_SHOPS}
        needs={{ ...needs, asks: [first, second], recent: [] }}
        answered={answered}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={NOW}
      />,
    );
    const cards = await screen.findAllByTestId("companion-ask");
    expect(cards).toHaveLength(2);
    // First workspace's card is settled (no buttons); second workspace's card with the identical request id stays open.
    const settledCard = cards.find((el) => el.textContent?.includes(first.shop.name))!;
    const openCard = cards.find((el) => el.textContent?.includes(second.shop.name))!;
    expect(within(settledCard).queryByRole("button", { name: new RegExp(`^${s.approve}\\b`) })).toBeNull();
    expect(within(openCard).getByRole("button", { name: new RegExp(`^${s.approve}\\b`) })).toBeTruthy();
  });
});
