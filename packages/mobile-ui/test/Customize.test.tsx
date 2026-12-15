// Customize (src/controls/CustomizePage.tsx, item 344a): what Manut remembers, and the three-step Forget. The host's API is a
// stand-in that records every call in order, so the tests can say which step was sent, in what order, and that closing, Keep and a
// refused step never reach the next one.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CustomizeApi, Done, FactItem } from "../src/controls/model";
import { CustomizePage } from "../src/controls/CustomizePage";
import { controlsWords as w } from "./words";

const closed: FactItem = { id: "f1", text: "We close on the first Monday.", status: "confirmed", source: "You told Manut", corrected: false };
const free: FactItem = { id: "f2", text: "Free delivery above 500 baht.", status: "confirmed", source: "Learned by Manut", corrected: false };
const guess: FactItem = { id: "f3", text: "Customers like their name first.", status: "waiting", source: "Learned by Manut", corrected: false };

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
    remember: track("remember", async (text: string) => ok<FactItem>({ id: "f9", text, status: "confirmed", source: "You told Manut", corrected: false })),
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
