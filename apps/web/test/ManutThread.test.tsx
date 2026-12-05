// The Manut tab's conversation on `/app/` (src/app/ManutThread.tsx, item 342): the lifelong thread with the requests that
// wait inline at the time they were asked, each a settle-once card answered only by its own buttons; a card settled
// elsewhere says how; a helper passes a request on with a note, which decides nothing; and earlier messages are read as the
// person scrolls up. Over the practice world (src/api/practiceOwner.ts), which answers as the API's routes do.
import type { OptionEffect } from "@manut/approval-core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { PilotApi, WebAnswer } from "../src/api";
import { PRACTICE_SHOPS, practiceOwner } from "../src/api/practiceOwner";
import { ManutThread, timelineOf } from "../src/app/ManutThread";
import { readNeeds, type Ask, type NeedsRead } from "../src/app/needs";
import { en as s } from "../src/app/strings";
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
    // The live segment's messages were said 50, 49, 15 and 14 minutes ago; Baan Mali's late-parcel reply was asked 25 minutes
    // ago and Khao Soi Nimman's opening hours 18 minutes ago, so both sit between m2 and m3.
    const at = (key: string) => shown.indexOf(key);
    expect(at("cht-practice-2/m2")).toBeLessThan(at("ask:practice-bm-late"));
    expect(at("ask:practice-bm-late")).toBeLessThan(at("ask:practice-ksn-hours"));
    expect(at("ask:practice-ksn-hours")).toBeLessThan(at("cht-practice-2/m3"));
    expect(at("cht-practice-2/m4")).toBeLessThan(at("ask:practice-bm-free"));
    // Across the rollover the messages run on, segment 1's last then segment 2's first, with no divider; only what happened
    // between them in time (requests settled then) sits there.
    const messages = shown.filter((key) => key.startsWith("cht-"));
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
    fireEvent.click(within(late).getByRole("button", { name: s.approve }));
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

  it("refuses an empty note before anything is sent", async () => {
    const { api, needs, passOn } = await world();
    show(api, needs);
    const form = (await screen.findAllByTestId("companion-pass-on"))[0]!;
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: s.companion.passOn("Lek") }));
    });
    expect(within(form).getByRole("alert").textContent).toBe(s.companion.passOnBadNote);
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

