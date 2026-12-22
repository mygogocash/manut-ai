// Customize (src/controls/CustomizePage.tsx, item 344a): what Manut remembers, and the three-step Forget. The host's API is a
// stand-in that records every call in order, so the tests can say which step was sent, in what order, and that closing, Keep and a
// refused step never reach the next one.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { notUsedOf, orderedFacts, type CustomizeApi, type Done, type FactItem } from "../src/controls/model";
import { CustomizePage } from "../src/controls/CustomizePage";
import { en } from "../src/strings/app";
import { fill } from "../src/strings/frame";
import { controlsWords as w } from "./words";

const closed: FactItem = { id: "f1", text: "We close on the first Monday.", status: "confirmed", source: "You told Manut", corrected: false, notUsed: null };
const free: FactItem = { id: "f2", text: "Free delivery above 500 baht.", status: "confirmed", source: "Learned by Manut", corrected: false, notUsed: null };
const guess: FactItem = { id: "f3", text: "Customers like their name first.", status: "waiting", source: "Learned by Manut", corrected: false, notUsed: null };

const ok = <T,>(value: T): Done<T> => ({ ok: true, value });
const ASK = { id: "ask-1", revision: 1 };

function host(facts: FactItem[] = [closed, free, guess]) {
  const calls: string[] = [];
  const track = <A extends unknown[], R>(name: string, fn: (...a: A) => R) =>
    vi.fn((...a: A) => {
      calls.push(name);
      return fn(...a);
    });
  const api = {
    list: track("list", async () => ok(facts)),
    remember: track("remember", async (text: string) => ok<FactItem>({ id: "f9", text, status: "confirmed", source: "You told Manut", corrected: false, notUsed: null })),
    confirm: track("confirm", async (id: string) => ok({ ...facts.find((f) => f.id === id)!, status: "confirmed" as const })),
    correct: track("correct", async (id: string, text: string) => ok({ ...facts.find((f) => f.id === id)!, text, status: "confirmed" as const, corrected: true })),
    openForget: track("openForget", async (_fact: FactItem): Promise<Done<typeof ASK>> => ok(ASK)),
    decideForget: track("decideForget", async (_ask: typeof ASK, _approve: boolean): Promise<Done<null>> => ok(null)),
    forget: track("forget", async (_fact: FactItem, _ask: typeof ASK): Promise<Done<null>> => ok(null)),
  } satisfies CustomizeApi;
  return { api, calls };
}

async function draw(api: CustomizeApi) {
  const view = render(<CustomizePage words={w} api={api} />);
  await waitFor(() => expect(screen.queryByText(w.loading)).toBeNull(), { timeout: 3000 });
  return view;
}
const fact = (id: string) => document.querySelector<HTMLElement>(`[data-fact="${id}"]`)!;

describe("what it shows", () => {
  it("lists what waits for the person's OK first, with where each fact came from", async () => {
    await draw(host().api);
    expect([...document.querySelectorAll("[data-fact]")].map((e) => e.getAttribute("data-fact"))).toEqual(["f3", "f1", "f2"]);
    expect(fact("f3").textContent).toContain(w.waiting);
    expect(fact("f1").textContent).toContain("You told Manut");
    expect(within(fact("f3")).getByTestId("fact-confirm")).toBeTruthy();
    expect(within(fact("f1")).queryByTestId("fact-confirm")).toBeNull();
  });

  it("says nothing is remembered yet, and reads once and sends nothing", async () => {
    const { api, calls } = host([]);
    await draw(api);
    expect(screen.getByTestId("customize-empty").textContent).toBe(w.customizeEmpty);
    expect(calls).toEqual(["list"]);
  });
});

describe("remember, confirm and correct", () => {
  it("offers Remember only for words the API would take, and adds the fact", async () => {
    const { api } = host();
    await draw(api);
    const button = screen.getByTestId("remember");
    expect(button.getAttribute("aria-disabled") === "true" || (button as HTMLButtonElement).disabled).toBe(true);
    const field = screen.getByTestId("remember-field") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "   " } });
    fireEvent.click(button);
    expect(api.remember).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "  We deliver on Sundays.  " } });
    fireEvent.click(screen.getByTestId("remember"));
    await waitFor(() => expect(document.querySelectorAll("[data-fact]")).toHaveLength(4));
    expect(api.remember).toHaveBeenCalledWith("We deliver on Sundays.");
    expect(field.value).toBe("");
  });

  it("says in words that Manut already knows what the owner tells it again", async () => {
    const { api } = host();
    api.remember.mockResolvedValueOnce({ ok: false, code: "already_known" });
    await draw(api);
    fireEvent.change(screen.getByTestId("remember-field"), { target: { value: "We close on the first Monday." } });
    fireEvent.click(screen.getByTestId("remember"));
    expect((await screen.findByTestId("remember-error")).textContent).toBe(w.alreadyKnown);
  });

  // Item 364: the API refuses what memory never keeps by what it looked like; the page says so and keeps the owner's words to
  // change (the number is made up).
  it.each([
    ["looks_like_password", "looksLikePassword"],
    ["looks_like_card_number", "looksLikeCardNumber"],
    ["looks_like_id_number", "looksLikeIdNumber"],
  ] as const)("says what the words looked like when the API refuses them as %s, keeping them in the field", async (code, word) => {
    const { api } = host();
    api.remember.mockResolvedValueOnce({ ok: false, code });
    await draw(api);
    const field = screen.getByTestId("remember-field") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "Card 4111 1111 1111 1111" } });
    fireEvent.click(screen.getByTestId("remember"));
    expect((await screen.findByTestId("remember-error")).textContent).toBe(w[word]);
    expect(field.value).toBe("Card 4111 1111 1111 1111");
    expect(document.querySelectorAll("[data-fact]")).toHaveLength(3);
  });

  // A fact kept before item 364 whose words look private: It's true is refused for them, and the row says so in words that never
  // say it is not kept.
  it.each([
    ["looks_like_password", "looksLikePasswordKept"],
    ["looks_like_card_number", "looksLikeCardNumberKept"],
    ["looks_like_id_number", "looksLikeIdNumberKept"],
  ] as const)("says It's true would not let Manut use a kept fact refused as %s, and leaves it waiting", async (code, word) => {
    const { api } = host();
    api.confirm.mockResolvedValueOnce({ ok: false, code });
    await draw(api);
    fireEvent.click(within(fact("f3")).getByTestId("fact-confirm"));
    expect((await within(fact("f3")).findByTestId("fact-error")).textContent).toBe(w[word]);
    expect(fact("f3").getAttribute("data-status")).not.toBe("confirmed");
  });

  it("confirms a waiting fact with It's true, and only that one", async () => {
    const { api } = host();
    await draw(api);
    fireEvent.click(within(fact("f3")).getByTestId("fact-confirm"));
    await waitFor(() => expect(fact("f3").getAttribute("data-status")).toBe("confirmed"));
    expect(api.confirm).toHaveBeenCalledWith("f3");
    expect(api.confirm).toHaveBeenCalledTimes(1);
  });

  it("corrects a fact's words, and Cancel sends nothing", async () => {
    const { api } = host();
    await draw(api);
    fireEvent.click(within(fact("f1")).getByTestId("fact-correct"));
    fireEvent.change(within(fact("f1")).getByTestId("correct-field"), { target: { value: "We close on the second Monday." } });
    fireEvent.click(within(fact("f1")).getByTestId("correct-cancel"));
    expect(api.correct).not.toHaveBeenCalled();
    fireEvent.click(within(fact("f1")).getByTestId("fact-correct"));
    fireEvent.change(within(fact("f1")).getByTestId("correct-field"), { target: { value: "We close on the second Monday." } });
    fireEvent.click(within(fact("f1")).getByTestId("correct-save"));
    await waitFor(() => expect(fact("f1").textContent).toContain("We close on the second Monday."));
    expect(api.correct).toHaveBeenCalledWith("f1", "We close on the second Monday.");
    expect(fact("f1").textContent).toContain(w.corrected);
  });
});

describe("Forget, in three steps", () => {
  it("opens the ask on Forget without forgetting or answering, and shows the exact words with Forget it and Keep it", async () => {
    const { api, calls } = host();
    await draw(api);
    fireEvent.click(within(fact("f1")).getByTestId("fact-forget"));
    const ask = await within(fact("f1")).findByTestId("forget-ask");
    expect(ask.textContent).toContain("We close on the first Monday.");
    expect(calls).toEqual(["list", "openForget"]);
    expect(api.openForget).toHaveBeenCalledWith(closed);
  });

  it("answers yes and then forgets, in that order, only from Forget it, and removes the fact", async () => {
    const { api, calls } = host();
    await draw(api);
    fireEvent.click(within(fact("f1")).getByTestId("fact-forget"));
    fireEvent.click(await within(fact("f1")).findByTestId("forget-yes"));
    await waitFor(() => expect(fact("f1")).toBeNull());
    expect(calls).toEqual(["list", "openForget", "decideForget", "forget"]);
    expect(api.decideForget).toHaveBeenCalledWith(ASK, true);
    expect(api.forget).toHaveBeenCalledWith(closed, ASK);
    expect(screen.getByTestId("customize-said").textContent).toBe(w.forgotten);
  });

  it("answers no on Keep it, forgets nothing and keeps the fact", async () => {
    const { api, calls } = host();
    await draw(api);
    fireEvent.click(within(fact("f1")).getByTestId("fact-forget"));
    fireEvent.click(await within(fact("f1")).findByTestId("forget-keep"));
    await waitFor(() => expect(api.decideForget).toHaveBeenCalledWith(ASK, false));
    expect(calls).toEqual(["list", "openForget", "decideForget"]);
    expect(api.forget).not.toHaveBeenCalled();
    expect(within(fact("f1")).queryByTestId("forget-ask")).toBeNull();
    expect(fact("f1")).toBeTruthy();
  });

  it("sends nothing more when Escape closes the ask, or the page is left with it open", async () => {
    const { api, calls } = host();
    const view = await draw(api);
    fireEvent.click(within(fact("f1")).getByTestId("fact-forget"));
    await within(fact("f1")).findByTestId("forget-ask");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(within(fact("f1")).queryByTestId("forget-ask")).toBeNull());
    fireEvent.click(within(fact("f1")).getByTestId("fact-forget"));
    await within(fact("f1")).findByTestId("forget-ask");
    view.unmount();
    expect(calls).toEqual(["list", "openForget", "openForget"]);
    expect(api.decideForget).not.toHaveBeenCalled();
    expect(api.forget).not.toHaveBeenCalled();
  });

  it("handles Escape as soon as the forget ask commits to the DOM, before passive effects flush", async () => {
    const { api, calls } = host();
    const view = await draw(api);
    let sawAsk = false;
    let done: () => void = () => {};
    const dispatched = new Promise<void>((resolve) => {
      done = resolve;
    });
    // MutationObserver runs on the microtask right after React commits the DOM, before React's scheduled
    // passive useEffect macrotask flushes; a listener attached in useEffect misses this Escape.
    const observer = new MutationObserver(() => {
      if (within(fact("f1")).queryByTestId("forget-ask")) {
        sawAsk = true;
        observer.disconnect();
        fireEvent.keyDown(document, { key: "Escape" });
        done();
      }
    });
    try {
      observer.observe(view.container, { childList: true, subtree: true });
      fireEvent.click(within(fact("f1")).getByTestId("fact-forget"));
      await dispatched;
    } finally {
      observer.disconnect();
    }
    expect(sawAsk).toBe(true);
    expect(within(fact("f1")).queryByTestId("forget-ask")).toBeNull();
    expect(calls).toEqual(["list", "openForget"]);
    expect(api.decideForget).not.toHaveBeenCalled();
    expect(api.forget).not.toHaveBeenCalled();
  });

  it("never forgets when the yes is not settled, and says the question ran out", async () => {
    const { api } = host();
    api.decideForget.mockResolvedValueOnce({ ok: false, code: "approval_expired" });
    await draw(api);
    fireEvent.click(within(fact("f1")).getByTestId("fact-forget"));
    fireEvent.click(await within(fact("f1")).findByTestId("forget-yes"));
    expect((await within(fact("f1")).findByTestId("fact-error")).textContent).toBe(w.askEnded);
    expect(api.forget).not.toHaveBeenCalled();
    expect(fact("f1")).toBeTruthy();
  });

  it("keeps the fact when the last step is refused, and says why", async () => {
    const { api } = host();
    api.forget.mockResolvedValueOnce({ ok: false, code: "approval_consumed" });
    await draw(api);
    fireEvent.click(within(fact("f1")).getByTestId("fact-forget"));
    fireEvent.click(await within(fact("f1")).findByTestId("forget-yes"));
    expect((await within(fact("f1")).findByTestId("fact-error")).textContent).toBe(w.askEnded);
    expect(fact("f1")).toBeTruthy();
  });

  it("opens no ask, and says so, when the fact changed under the person", async () => {
    const { api } = host();
    api.openForget.mockResolvedValueOnce({ ok: false, code: "fact_changed" });
    await draw(api);
    fireEvent.click(within(fact("f1")).getByTestId("fact-forget"));
    expect((await within(fact("f1")).findByTestId("fact-error")).textContent).toBe(w.factChanged);
    expect(within(fact("f1")).queryByTestId("forget-ask")).toBeNull();
    expect(api.decideForget).not.toHaveBeenCalled();
  });
});

describe("one request at a time, a fact found gone, and where the focus goes (item 378's review)", () => {
  const button = (id: string, testId: string) => within(fact(id)).getByTestId(testId) as HTMLButtonElement;
  /** A step that waits until the test answers it. */
  function held<T>() {
    let answer: (value: Done<T>) => void = () => {};
    const promise = new Promise<Done<T>>((resolve) => {
      answer = resolve;
    });
    return { promise, answer };
  }

  it("sends one request for two presses of Forget in one frame, and one yes for two presses of Forget it", async () => {
    const { api, calls } = host();
    await draw(api);
    // Both presses land before the page draws the first one's busy state.
    act(() => {
      button("f1", "fact-forget").click();
      button("f1", "fact-forget").click();
    });
    await within(fact("f1")).findByTestId("forget-ask");
    const yes = button("f1", "forget-yes");
    await act(async () => {
      yes.click();
      yes.click();
    });
    await waitFor(() => expect(document.querySelector('[data-fact="f1"]')).toBeNull());
    expect(calls).toEqual(["list", "openForget", "decideForget", "forget"]);
  });

  it("closes nothing on Escape while the yes is on its way, and forgets once it is answered", async () => {
    const { api } = host();
    const yes = held<null>();
    api.decideForget.mockImplementationOnce(() => yes.promise);
    await draw(api);
    fireEvent.click(button("f1", "fact-forget"));
    fireEvent.click(await within(fact("f1")).findByTestId("forget-yes"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(within(fact("f1")).getByTestId("forget-ask")).toBeTruthy();
    await act(async () => yes.answer(ok(null)));
    await waitFor(() => expect(document.querySelector('[data-fact="f1"]')).toBeNull());
    expect(api.forget).toHaveBeenCalledWith(closed, ASK);
  });

  it("never forgets when the page is left before the yes answers", async () => {
    const { api } = host();
    const yes = held<null>();
    api.decideForget.mockImplementationOnce(() => yes.promise);
    const view = await draw(api);
    fireEvent.click(button("f1", "fact-forget"));
    fireEvent.click(await within(fact("f1")).findByTestId("forget-yes"));
    view.unmount();
    await act(async () => yes.answer(ok(null)));
    expect(api.decideForget).toHaveBeenCalledWith(ASK, true);
    expect(api.forget).not.toHaveBeenCalled();
  });

  it("holds every other row's buttons, the ask's and Remember while one row's request is on its way", async () => {
    const { api } = host();
    const confirmed = held<FactItem & { status: "confirmed" }>();
    await draw(api);
    fireEvent.change(screen.getByTestId("remember-field"), { target: { value: "We open at nine." } });
    fireEvent.click(button("f1", "fact-forget"));
    await within(fact("f1")).findByTestId("forget-ask");
    api.confirm.mockImplementationOnce(() => confirmed.promise);
    fireEvent.click(button("f3", "fact-confirm"));
    for (const [id, testId] of [["f1", "forget-yes"], ["f1", "forget-keep"], ["f1", "fact-forget"], ["f2", "fact-forget"], ["f2", "fact-correct"]] as const)
      expect(button(id, testId).disabled, `${id} ${testId}`).toBe(true);
    expect((screen.getByTestId("remember") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => confirmed.answer(ok({ ...guess, status: "confirmed" as const })));
    expect(button("f1", "forget-yes").disabled).toBe(false);
    expect(button("f1", "forget-keep").disabled).toBe(false);
  });

  it("takes away the row of a fact found gone on opening its ask, says so, reads the list again and gives the focus to the next row", async () => {
    const { api } = host();
    await draw(api);
    api.list.mockImplementation(async () => ok([free, guess]));
    api.openForget.mockResolvedValueOnce({ ok: false, code: "not_found" });
    const opener = button("f1", "fact-forget");
    opener.focus();
    fireEvent.click(opener);
    await waitFor(() => expect(document.querySelector('[data-fact="f1"]')).toBeNull());
    expect(screen.getByTestId("customize-said").textContent).toBe(w.factGone);
    expect(document.activeElement).toBe(fact("f2"));
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("fact-error")).toBeNull();
  });

  it("takes away the row of a fact found gone on Forget it, and of one the API kept not using, never leaving its words", async () => {
    const pin: FactItem = { id: "f4", text: "Ships in 2 days, door PIN 4821", status: "confirmed", source: "You told Manut", corrected: false, notUsed: "looks_like_password" };
    const { api } = host([closed, pin]);
    await draw(api);
    api.list.mockImplementation(async () => ok([closed]));
    api.forget.mockResolvedValueOnce({ ok: false, code: "not_found" });
    fireEvent.click(button("f4", "fact-forget"));
    fireEvent.click(await within(fact("f4")).findByTestId("forget-yes"));
    await waitFor(() => expect(document.querySelector('[data-fact="f4"]')).toBeNull());
    expect(screen.getByTestId("customize-said").textContent).toBe(w.factGone);
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    expect(document.body.textContent).not.toContain("4821");
  });

  it("gives the focus back to the row's Forget after Keep it or Escape", async () => {
    const { api } = host();
    await draw(api);
    fireEvent.click(button("f1", "fact-forget"));
    const keep = await within(fact("f1")).findByTestId("forget-keep");
    keep.focus();
    fireEvent.click(keep);
    await waitFor(() => expect(within(fact("f1")).queryByTestId("forget-ask")).toBeNull());
    expect(document.activeElement).toBe(button("f1", "fact-forget"));
    await waitFor(() => expect(api.decideForget).toHaveBeenCalledWith(ASK, false));
    fireEvent.click(button("f1", "fact-forget"));
    (await within(fact("f1")).findByTestId("forget-yes")).focus();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(within(fact("f1")).queryByTestId("forget-ask")).toBeNull());
    expect(document.activeElement).toBe(button("f1", "fact-forget"));
  });

  it("hands the focus of a forgotten row to the next row, or the one before, or the Remember box when none is left", async () => {
    const { api } = host([closed, free]);
    await draw(api);
    fireEvent.click(button("f1", "fact-forget"));
    const yes = await within(fact("f1")).findByTestId("forget-yes");
    yes.focus();
    fireEvent.click(yes);
    await waitFor(() => expect(document.querySelector('[data-fact="f1"]')).toBeNull());
    expect(document.activeElement).toBe(fact("f2"));
    fireEvent.click(button("f2", "fact-forget"));
    const last = await within(fact("f2")).findByTestId("forget-yes");
    last.focus();
    fireEvent.click(last);
    await waitFor(() => expect(document.querySelector('[data-fact="f2"]')).toBeNull());
    expect(document.activeElement).toBe(screen.getByTestId("remember-field"));
  });
});

describe("a fact Manut keeps but does not use (item 378)", () => {
  // Facts kept before memory refused words that look private (made-up numbers), as the API names them.
  const pin: FactItem = { id: "f4", text: "Ships in 2 days, door PIN 4821", status: "confirmed", source: "You told Manut", corrected: false, notUsed: "looks_like_password" };
  const card: FactItem = { id: "f5", text: "Pay to card 4111 1111 1111 1111", status: "waiting", source: "Learned by Manut", corrected: false, notUsed: "looks_like_card_number" };
  const odd: FactItem = { id: "f6", text: "Words a newer reading holds back", status: "confirmed", source: "You told Manut", corrected: false, notUsed: "other" };

  it("reads the API's word as it says it, and anything else it sends as not used, never as used", () => {
    expect([undefined, null, "looks_like_password", "looks_like_card_number", "looks_like_id_number", "looks_like_bank_account", "", 7, {}].map(notUsedOf))
      .toEqual([null, null, "looks_like_password", "looks_like_card_number", "looks_like_id_number", "other", "other", "other", "other"]);
    expect(orderedFacts([pin, closed, card, guess, odd, free]).map((f) => f.id)).toEqual(["f3", "f1", "f2", "f4", "f5", "f6"]);
  });

  it("lists it last, tagged Not used, with the reason under it and only Forget, whatever its status", async () => {
    await draw(host([pin, closed, card, guess, odd]).api);
    expect([...document.querySelectorAll("[data-fact]")].map((e) => e.getAttribute("data-fact"))).toEqual(["f3", "f1", "f4", "f5", "f6"]);
    for (const [f, why] of [[pin, w.looksLikePasswordKept], [card, w.looksLikeCardNumberKept], [odd, w.notUsedOther]] as const) {
      const row = fact(f.id);
      expect(row.getAttribute("data-not-used"), f.id).toBe(f.notUsed);
      expect(row.querySelector(".pc-meta")?.textContent, f.id).toBe(`${w.notUsed} · ${f.source}`);
      expect(within(row).getByTestId("fact-not-used-why").textContent, f.id).toBe(why);
      expect(within(row).queryByTestId("fact-confirm"), f.id).toBeNull();
      expect(within(row).queryByTestId("fact-correct"), f.id).toBeNull();
      const forget = within(row).getByTestId("fact-forget");
      expect(forget.getAttribute("aria-describedby")?.split(" "), f.id).toContain(`not-used-${f.id}`);
      expect(document.getElementById(`not-used-${f.id}`)?.textContent, f.id).toBe(why);
    }
    // A fact the team uses keeps its own card, with no reason.
    expect(fact("f1").getAttribute("data-not-used")).toBeNull();
    expect(within(fact("f1")).queryByTestId("fact-not-used-why")).toBeNull();
    expect(within(fact("f1")).getByTestId("fact-correct")).toBeTruthy();
  });

  it("says nothing of waiting for the OK when the only fact that waits is one Manut does not use", async () => {
    await draw(host([closed, card]).api);
    expect(screen.queryByText(w.waitingNote)).toBeNull();
    expect(fact("f5").textContent).not.toContain(w.waiting);
  });

  it("asks Forget in words that say Manut does not use it now, and forgets it in the three steps, leaving no word of it", async () => {
    const { api, calls } = host([closed, pin]);
    await draw(api);
    fireEvent.click(within(fact("f4")).getByTestId("fact-forget"));
    const ask = await screen.findByTestId("forget-ask");
    expect(ask.querySelector("p")?.textContent).toBe(fill(w.forgetAskNotUsed, { text: pin.text }));
    fireEvent.click(within(ask).getByTestId("forget-yes"));
    await waitFor(() => expect(document.querySelector('[data-fact="f4"]')).toBeNull());
    expect(calls).toEqual(["list", "openForget", "decideForget", "forget"]);
    expect(api.decideForget).toHaveBeenCalledWith(ASK, true);
    expect(document.body.textContent).not.toContain("4821");
    expect(screen.getByTestId("customize-said").textContent).toBe(w.forgotten);
  });

  it("asks Forget of a fact whose reason it cannot show without naming a password or number", async () => {
    await draw(host([closed, odd]).api);
    fireEvent.click(within(fact("f6")).getByTestId("fact-forget"));
    const ask = await screen.findByTestId("forget-ask");
    expect(ask.querySelector("p")?.textContent).toBe(fill(w.forgetAskNotUsedOther, { text: odd.text }));
    expect(fill(en.controls.forgetAskNotUsedOther, { text: odd.text })).toBe("Forget “Words a newer reading holds back”? Manut already doesn't use it, and forgetting removes it for good.");
  });

  // The words the phone and the web's /app/ show. Saying the same words again would be refused (item 364), so the question says
  // to tell the rest again without the private part, never that saying it again teaches Manut.
  it("asks it in the app's own words, which say Manut already does not use it and promise nothing memory refuses", () => {
    expect(fill(en.controls.forgetAskNotUsed, { text: pin.text })).toBe(
      "Forget “Ships in 2 days, door PIN 4821”? Manut already doesn't use it, and forgetting removes it for good. If Manut still needs the rest, tell it again without the password or number.");
    expect(en.controls.forgetAskNotUsed).not.toBe(en.controls.forgetAsk);
  });
});
