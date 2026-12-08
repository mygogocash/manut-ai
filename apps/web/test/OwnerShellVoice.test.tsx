// Voice on `/app/` with the shell on (item 346b): Home's Voice and Call in the shell's top right, the microphone in the Manut
// view's composer, and the rule that voice never answers an ask, over the practice world and a stand-in for the browser's
// speech engine (the real one is item 346a's, packages/mobile-ui/test/webSpeech.test.ts).
import { PAUSE_MS, PREF_KEYS, voiceWords as consentWords } from "@manut/voice";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { standIn } from "../../../packages/mobile-ui/test/voiceStandIn";
import { practiceCompanion } from "../src/api/practiceCompanion";
import { PRACTICE_SHOPS, practiceOwner } from "../src/api/practiceOwner";
import { practiceBackend, MobileHostProvider, appEn as s } from "@manut/mobile-ui";
import { mayAnswer, readNeeds, type NeedsRead } from "../src/app/needs";
import { ManutThread } from "../src/app/ManutThread";
import { OwnerShell, type ShellView } from "../src/app/OwnerShell";
import { stubApi } from "./helpers";

const held = vi.hoisted(() => ({ engines: null as unknown }));
vi.mock("@manut/mobile-ui/voice", () => ({ webSpeechVoice: () => held.engines }));

const NOW = Date.parse("2026-12-05T03:00:00Z");
const flush = async () => {
  for (let i = 0; i < 12; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

/** The practice world with no request waiting, so the conversation can be talked to. */
const quiet = (w: Awaited<ReturnType<typeof world>>) => ({ ...w, needs: w.needs.ok ? { ...w.needs, asks: [], recent: [] } : w.needs });

async function world(canSend = true) {
  const practice = await practiceOwner(() => NOW);
  const send = vi.fn(async (input: { shop: string; text: string }) => practice.companion.send(input.shop, input.text));
  const decide = vi.fn(async () => ({ status: 500, body: {} }));
  const api = stubApi({
    webApprovals: (shop, state) => practice.approvals(shop, state),
    webDecide: decide,
    webCompanion: async (shop) => {
      const read = await practice.companion.read(shop);
      return { ...read, body: { ...(read.body as object), canSend } };
    },
    webChatThread: async (shop, id, page) => practice.companion.page(shop, id, page),
    webCompanionSend: send,
  });
  const needs = await readNeeds(api, PRACTICE_SHOPS);
  return { api, needs, send, decide };
}

function tree(view: ShellView, o: { api: ReturnType<typeof stubApi>; needs: NeedsRead | null; live?: boolean; shops?: typeof PRACTICE_SHOPS }, onAnswer = vi.fn(), pretend = practiceBackend()) {
  return (
    <OwnerShell
      s={s}
      view={view}
      signedIn
      waiting={3}
      practice={null}
      body={<p>the view</p>}
      home={{ name: "Noi", waiting: 0, oldest: null, read: true }}
      mac={{ backend: pretend, practice: pretend }}
      thread={{ api: o.api, shops: o.shops ?? PRACTICE_SHOPS, needs: o.needs, answered: new Map(), busy: null, live: o.live ?? true, onAnswer, onPassedOn: vi.fn(), now: NOW }}
    />
  );
}

function draw(view: ShellView, o: Parameters<typeof tree>[1], onAnswer = vi.fn()) {
  return render(tree(view, o, onAnswer));
}

beforeEach(() => localStorage.setItem(PREF_KEYS.lang, "en-US"));
afterEach(() => {
  held.engines = null;
  vi.restoreAllMocks();
});

describe("Home's ask pill", () => {
  it("is the Ask anything pill where a chat with Manut may be started, and opens the Manut view", async () => {
    const w = await world();
    draw("today", w);
    await flush();
    const pill = screen.getByTestId("home-composer");
    expect(pill.textContent).toBe(s.shell.askAnything);
    expect(screen.queryByTestId("home-composer-reason")).toBeNull();
    fireEvent.click(pill);
    expect(window.location.hash).toBe("#chat");
  });

  it("says why in one line while the API will not accept a message, and until that is read", async () => {
    const off = await world(false);
    const home = draw("today", off);
    expect(screen.getByTestId("home-composer-reason").textContent).toBe(s.shell.cannotStart);
    await flush();
    expect(screen.getByTestId("home-composer-reason").textContent).toBe(s.shell.cannotStart);
    expect(screen.queryByTestId("home-composer")).toBeNull();
    home.unmount();
  });

  it("says why while the conversation's connection is down", async () => {
    const w = await world();
    draw("today", { ...w, live: false });
    await flush();
    expect(screen.getByTestId("home-composer-reason").textContent).toBe(s.shell.cannotStart);
    expect(screen.queryByTestId("home-composer")).toBeNull();
  });
});

describe("where voice is offered", () => {
  it("shows no Voice, Call or microphone where the browser cannot listen", async () => {
    const w = await world();
    draw("today", w);
    expect(screen.queryByTestId("home-voice")).toBeNull();
    draw("chat", w);
    await flush();
    expect(screen.queryByTestId("chat-call")).toBeNull();
    expect(screen.queryByTestId("chat-mic")).toBeNull();
  });

  it("puts Voice in Home's top right, Call in the Manut view's, and the microphone in its composer", async () => {
    held.engines = standIn().engines;
    const w = await world();
    const home = draw("today", w);
    await flush();
    expect(screen.getByTestId("home-voice").getAttribute("aria-label")).toBe("Voice");
    home.unmount();
    draw("chat", quiet(w));
    await flush();
    expect(screen.getByTestId("chat-call").getAttribute("aria-pressed")).toBe("false");
    expect(await screen.findByTestId("chat-mic")).not.toBeNull();
  });

  it("offers none of them while the API will not accept a message (its chat switch is off), since each utterance would be refused (CodeRabbit, #531)", async () => {
    held.engines = standIn().engines;
    const off = quiet(await world(false));
    const home = draw("today", off);
    await flush();
    expect(screen.queryByTestId("home-voice")).toBeNull();
    home.unmount();
    draw("chat", off);
    await flush();
    expect(screen.queryByTestId("chat-call")).toBeNull();
    expect(screen.queryByTestId("chat-mic")).toBeNull();
  });

  it("offers neither while offline, when nothing can be sent", async () => {
    held.engines = standIn().engines;
    const w = await world();
    draw("chat", { ...w, live: false });
    await flush();
    expect(screen.queryByTestId("chat-call")).toBeNull();
  });
});

describe("the Manut view's microphone", () => {
  it("puts the words in the composer after what was typed and sends nothing until Send", async () => {
    const engine = standIn();
    held.engines = engine.engines;
    const w = await world();
    draw("chat", quiet(w));
    await flush();
    const box = screen.getByLabelText(s.companion.messageLabel) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Remind me" } });
    fireEvent.click(screen.getByTestId("chat-mic"));
    await flush();
    act(() => engine.hear("to call the florist"));
    expect(box.value).toBe("Remind me to call the florist");
    expect(w.send).not.toHaveBeenCalled();
  });

  it("the rule: while a request waits, the microphone is not offered and what is heard settles nothing", async () => {
    const engine = standIn();
    held.engines = engine.engines;
    const w = await world();
    // the practice world has requests waiting
    expect(w.needs.ok && w.needs.asks.filter(mayAnswer).length).toBeGreaterThan(0);
    const onAnswer = vi.fn();
    draw("chat", w, onAnswer);
    await flush();
    expect(screen.queryByTestId("chat-mic")).toBeNull();
    for (const word of ["yes", "approve", "อนุมัติ"]) act(() => engine.hear(word, true));
    expect(onAnswer).not.toHaveBeenCalled();
    expect(w.decide).not.toHaveBeenCalled();
    expect(w.send).not.toHaveBeenCalled();
  });
});

describe("Call", () => {
  it("runs voice mode on the Manut conversation: what is said is sent through the conversation's own send, and Call shows it is on", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const engine = standIn();
    held.engines = engine.engines;
    const w = await world();
    draw("chat", quiet(w));
    await flush();
    fireEvent.click(screen.getByTestId("chat-call"));
    await flush();
    expect(screen.getByTestId("chat-call").getAttribute("aria-pressed")).toBe("true");
    expect(engine.listening()).toBe(true);
    expect(screen.queryByTestId("chat-mic")).toBeNull();
    act(() => engine.hear("how is the shop"));
    act(() => void vi.advanceTimersByTime(PAUSE_MS + 300));
    act(() => engine.end());
    await flush();
    // It went to the workspace the person owns and has open, and that workspace's answer is in the conversation.
    const owned = PRACTICE_SHOPS.find((one) => one.role === "owner" && one.ready)!;
    expect(w.send).toHaveBeenCalledExactlyOnceWith({ shop: owned.id, text: "how is the shop" });
    const sent = (await w.send.mock.results[0]!.value) as { status: number; body: { answer: { text: string } } };
    expect(sent.status).toBe(200);
    expect(screen.getByTestId("companion-thread").textContent).toContain(sent.body.answer.text);
    // Stop gives the button back
    fireEvent.click(screen.getByTestId("voice-stop"));
    expect(engine.listening()).toBe(false);
    expect(screen.getByTestId("chat-call").getAttribute("aria-pressed")).toBe("false");
  });

  it("the rule: Call is not started while a request waits, and nothing is listened to or sent", async () => {
    const engine = standIn();
    held.engines = engine.engines;
    const w = await world();
    draw("chat", w);
    await flush();
    fireEvent.click(screen.getByTestId("chat-call"));
    await flush();
    expect(engine.log.listens).toEqual([]);
    expect(screen.getByTestId("chat-call").getAttribute("aria-pressed")).toBe("false");
    // it says why, in the line and aloud
    expect(screen.getByTestId("voice-mode-line").textContent).toContain("There is something to approve");
    expect(engine.log.spoken).toEqual([consentWords("en-US").askSpoken]);
    expect(w.send).not.toHaveBeenCalled();
    expect(w.decide).not.toHaveBeenCalled();
  });

  it("the rule: a request that arrives while Call listens stops it at once and says the one sentence", async () => {
    const engine = standIn();
    held.engines = engine.engines;
    const w = await world();
    const q = quiet(w);
    const view = draw("chat", q);
    await flush();
    fireEvent.click(screen.getByTestId("chat-call"));
    await flush();
    expect(engine.listening()).toBe(true);
    // a request arrives: the app reads what waits again and draws the same view with it
    const pretend = practiceBackend();
    const onAnswer = vi.fn();
    view.rerender(
      <OwnerShell
        s={s}
        view="chat"
        signedIn
        waiting={3}
        practice={null}
        body={<p>the view</p>}
        home={null}
        mac={{ backend: pretend, practice: pretend }}
        thread={{ api: w.api, shops: PRACTICE_SHOPS, needs: w.needs, answered: new Map(), busy: null, live: true, onAnswer, onPassedOn: vi.fn(), now: NOW }}
      />,
    );
    await flush();
    expect(engine.listening()).toBe(false);
    expect(engine.log.spoken).toEqual([consentWords("en-US").askSpoken]);
    // The ask cancelled the recognition, so words heard now arrive only as a late result of the cancelled one.
    for (const word of ["yes", "allow", "approve"]) act(() => engine.late(word));
    expect(onAnswer).not.toHaveBeenCalled();
    expect(w.send).not.toHaveBeenCalled();
    expect(w.decide).not.toHaveBeenCalled();
  });
});

describe("the chat switch changing while the conversation is open (CodeRabbit, #531)", () => {
  it("takes Voice, Call and the microphone away when a send is refused as switched off, and a later read brings them back", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    held.engines = standIn().engines;
    const practice = await practiceOwner(() => NOW);
    let on = true;
    const api = stubApi({
      webApprovals: (shop, state) => practice.approvals(shop, state),
      webCompanion: async (shop) => {
        const read = await practice.companion.read(shop);
        return { ...read, body: { ...(read.body as object), canSend: on } };
      },
      webChatThread: async (shop, id, page) => practice.companion.page(shop, id, page),
      webCompanionSend: async () => ({ status: 403, body: { error: "feature_disabled", feature: "buddyChat" } }),
    });
    const w = quiet({ api, needs: await readNeeds(api, PRACTICE_SHOPS), send: vi.fn(), decide: vi.fn() });
    draw("chat", w);
    await flush();
    expect(screen.getByTestId("chat-call")).not.toBeNull();
    // The operator turns the switch off; the person's next message is refused for it.
    on = false;
    fireEvent.change(screen.getByLabelText(s.companion.messageLabel), { target: { value: "hello" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: s.companion.send }));
    });
    await flush();
    expect(screen.queryByTestId("chat-call")).toBeNull();
    expect(screen.queryByTestId("chat-mic")).toBeNull();
    // The operator turns it back on; the open conversation finds out without being reopened.
    on = true;
    await act(async () => void vi.advanceTimersByTime(31_000));
    await flush();
    expect(screen.getByTestId("chat-call")).not.toBeNull();
  });

  it("finds out on its own, with no send, that the switch was turned off", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    held.engines = standIn().engines;
    const practice = await practiceOwner(() => NOW);
    let on = true;
    const api = stubApi({
      webApprovals: (shop, state) => practice.approvals(shop, state),
      webCompanion: async (shop) => {
        const read = await practice.companion.read(shop);
        return { ...read, body: { ...(read.body as object), canSend: on } };
      },
      webChatThread: async (shop, id, page) => practice.companion.page(shop, id, page),
    });
    const w = quiet({ api, needs: await readNeeds(api, PRACTICE_SHOPS), send: vi.fn(), decide: vi.fn() });
    draw("chat", w);
    await flush();
    expect(screen.getByTestId("chat-call")).not.toBeNull();
    on = false;
    await act(async () => void vi.advanceTimersByTime(31_000));
    await flush();
    expect(screen.queryByTestId("chat-call")).toBeNull();
  });
});

describe("what is heard once Call's readiness is lost (CodeRabbit, #531)", () => {
  it("is dropped: a final result that arrives after an incomplete approvals read sends nothing", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const engine = standIn();
    held.engines = engine.engines;
    const w = quiet(await world());
    const partial = { ...w, needs: w.needs.ok ? { ...w.needs, problems: [{ shop: "x", why: "unavailable" }] } : w.needs } as typeof w;
    const host = { YourMac: () => null, voice: engine.engines, voicePlatform: "web" as const };
    const draws = (needs: typeof w.needs) => (
      <MobileHostProvider host={host}><ManutThread s={s} api={w.api} shops={PRACTICE_SHOPS} needs={needs} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} call={{ on: true, set: vi.fn() }} /></MobileHostProvider>
    );
    const view = render(draws(w.needs));
    await flush();
    expect(engine.log.listens).toHaveLength(1);
    act(() => engine.hear("how is the shop"));
    view.rerender(draws(partial.needs));
    await flush();
    act(() => void vi.advanceTimersByTime(PAUSE_MS + 300));
    act(() => engine.end());
    act(() => engine.late("how is the shop"));
    await flush();
    expect(w.send).not.toHaveBeenCalled();
  });
});

describe("what is heard once Chat is hidden (CodeRabbit, #531)", () => {
  it("is dropped: a final result that arrives between the hide and voice mode's own stop sends nothing", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const engine = standIn();
    held.engines = engine.engines;
    const w = quiet(await world());
    // The thread alone, with Call on, so the same tree is drawn again hidden with Call still on: the render between the hide
    // and voice mode's own passive stop.
    const host = { YourMac: () => null, voice: engine.engines, voicePlatform: "web" as const };
    const draws = (visible: boolean) => (
      <MobileHostProvider host={host}><ManutThread s={s} api={w.api} shops={PRACTICE_SHOPS} needs={w.needs} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} visible={visible} call={{ on: true, set: vi.fn() }} /></MobileHostProvider>
    );
    const view = render(draws(true));
    await flush();
    expect(engine.log.listens).toHaveLength(1);
    act(() => engine.hear("how is the shop"));
    view.rerender(draws(false));
    await flush();
    act(() => void vi.advanceTimersByTime(PAUSE_MS + 300));
    act(() => engine.end());
    await flush();
    expect(w.send).not.toHaveBeenCalled();
  });
});

describe("Call and the workspace it was asked for (CodeRabbit, #531)", () => {
  it("is not inherited by another workspace's conversation when the companion changes during a call", async () => {
    const engine = standIn();
    held.engines = engine.engines;
    const w = quiet(await world());
    const pretend = practiceBackend();
    const view = render(tree("chat", w, vi.fn(), pretend));
    await flush();
    fireEvent.click(screen.getByTestId("chat-call"));
    await flush();
    expect(engine.log.listens).toHaveLength(1);
    // a session refresh makes another owned workspace the companion: the first one is no longer open
    // The replacement is a workspace the practice API knows: a second owned workspace, in the API's own shop list and in the
    // test's, so its conversation really loads and a leaked Call flag would have started it listening.
    const other = { ...PRACTICE_SHOPS[0]!, id: "shop_other", name: "Other" };
    const known = [PRACTICE_SHOPS[0]!, other];
    const companion = practiceCompanion(() => NOW, known);
    const api = stubApi({
      webApprovals: w.api.webApprovals,
      webDecide: w.api.webDecide,
      webCompanion: async (shop) => companion.read(shop),
      webChatThread: async (shop, id, page) => companion.page(shop, id, page),
      webCompanionSend: w.send,
    });
    const shops = [{ ...PRACTICE_SHOPS[0]!, ready: false }, other];
    view.rerender(tree("chat", { ...w, api, shops }, vi.fn(), pretend));
    await flush();
    // The new conversation is open and its composer is ready, so a leaked flag would have started it listening.
    expect(await screen.findByTestId("companion-thread")).not.toBeNull();
    expect(await screen.findByTestId("chat-composer")).not.toBeNull();
    expect(await screen.findByTestId("chat-mic")).not.toBeNull();
    expect(screen.getByTestId("chat-call").getAttribute("aria-pressed")).toBe("false");
    expect(engine.log.listens).toHaveLength(1);
    expect(engine.listening()).toBe(false);
  });

  it("does not start before the first read of the approvals has answered, since an ask may already wait", async () => {
    const engine = standIn();
    held.engines = engine.engines;
    const w = quiet(await world());
    const pretend = practiceBackend();
    const view = render(tree("chat", { ...w, needs: null }, vi.fn(), pretend));
    await flush();
    fireEvent.click(screen.getByTestId("chat-call"));
    await flush();
    expect(engine.log.listens).toEqual([]);
    // the read answers with nothing waiting: the Call that was asked for then starts
    view.rerender(tree("chat", w, vi.fn(), pretend));
    await flush();
    expect(engine.log.listens).toHaveLength(1);
  });

  it("does not start while a workspace's approvals could not be read in full, since its ask may wait (CodeRabbit, #531)", async () => {
    const engine = standIn();
    held.engines = engine.engines;
    const w = quiet(await world());
    const partial = { ...w, needs: w.needs.ok ? { ...w.needs, problems: [{ shop: "x", why: "unavailable" }] } : w.needs } as typeof w;
    const pretend = practiceBackend();
    const view = render(tree("chat", partial, vi.fn(), pretend));
    await flush();
    fireEvent.click(screen.getByTestId("chat-call"));
    await flush();
    expect(engine.log.listens).toEqual([]);
    view.rerender(tree("chat", w, vi.fn(), pretend));
    await flush();
    expect(engine.log.listens).toHaveLength(1);
  });

  it("a request queued while the approvals are unread is cleared when the connection is lost, and does not start on its return (CodeRabbit, #531)", async () => {
    const engine = standIn();
    held.engines = engine.engines;
    const w = quiet(await world());
    const pretend = practiceBackend();
    const view = render(tree("chat", { ...w, needs: null }, vi.fn(), pretend));
    await flush();
    fireEvent.click(screen.getByTestId("chat-call"));
    await flush();
    view.rerender(tree("chat", { ...w, needs: null, live: false }, vi.fn(), pretend));
    await flush();
    view.rerender(tree("chat", w, vi.fn(), pretend));
    await flush();
    expect(engine.log.listens).toEqual([]);
    expect(screen.getByTestId("chat-call").getAttribute("aria-pressed")).toBe("false");
  });

  it("the microphone is withheld until the approvals have been read in full (CodeRabbit, #531)", async () => {
    held.engines = standIn().engines;
    const w = quiet(await world());
    const pretend = practiceBackend();
    const view = render(tree("chat", { ...w, needs: null }, vi.fn(), pretend));
    await flush();
    expect(screen.queryByTestId("chat-mic")).toBeNull();
    const partial = { ...w, needs: w.needs.ok ? { ...w.needs, problems: [{ shop: "x", why: "unavailable" }] } : w.needs } as typeof w;
    view.rerender(tree("chat", partial, vi.fn(), pretend));
    await flush();
    expect(screen.queryByTestId("chat-mic")).toBeNull();
    view.rerender(tree("chat", w, vi.fn(), pretend));
    await flush();
    expect(await screen.findByTestId("chat-mic")).not.toBeNull();
  });

  it("Home's Voice keeps its request while the view is still Home, and starts Call when Chat shows (CodeRabbit, #531)", async () => {
    const engine = standIn();
    held.engines = engine.engines;
    const w = quiet(await world());
    const pretend = practiceBackend();
    const view = render(tree("today", w, vi.fn(), pretend));
    await flush();
    fireEvent.click(screen.getByTestId("home-voice"));
    await flush();
    // The request is held, but nothing listens while Chat is hidden.
    expect(engine.log.listens).toHaveLength(0);
    view.rerender(tree("chat", w, vi.fn(), pretend));
    await flush();
    expect(screen.getByTestId("chat-call").getAttribute("aria-pressed")).toBe("true");
    expect(engine.log.listens).toHaveLength(1);
  });
});
