// The Your Mac tab as a person sees it (src/app/mac/MacTab.tsx), on practice mode's pretend Mac: not available, the
// code form with and without a camera reader, a link opened outside the installed app, the digits, the passkey step,
// the paired list, a chat with its asks shown whole, the four answers and nothing else, the greyed view, and Forget.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Machines, type Timers } from "@manut/machine-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { answerOf, MacTab, PRACTICE_DIGITS, practiceBackend, type Scanner, appEn as s } from "@manut/mobile-ui";
import { whenText } from "../src/ui/owner";

const m = s.mac;
/// Practice's waits, made immediate.
const quick = { set: (run: () => void) => setTimeout(run, 0), clear: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>) };
/// How long the pretend Mac takes to tell of a change (packages/mobile-ui/src/mac/practice.ts, `#change`).
const NEWS_MS = 150;
/// The same, but what the pretend Mac tells by itself waits for `tell`. The screen says "Allowed once." from the answer until the Mac
/// tells that the ask is settled, and with every wait immediate the two can come together, and then the words are never drawn.
function heldNews() {
  const news: (() => void)[] = [];
  return {
    timers: { ...quick, set: (run: () => void, ms: number) => (ms === NEWS_MS ? void news.push(run) : quick.set(run)) },
    tell: () => act(() => news.splice(0).forEach((run) => run())),
  };
}
const noCamera: Scanner = { available: false, scan: async () => null };

function show(options: { relay?: "on" | "off"; paired?: boolean; scanner?: Scanner; opened?: { link: string; installed: boolean }; timers?: Timers } = {}) {
  const practice = practiceBackend({ relay: options.relay ?? "on", paired: options.paired === true, timers: options.timers ?? quick });
  render(
    <main>
      <MacTab s={s} backend={practice} practice={practice} scanner={options.scanner ?? noCamera} opened={options.opened ?? null} />
    </main>,
  );
  return practice;
}

async function pairInPractice(practice: ReturnType<typeof practiceBackend>) {
  fireEvent.change(await screen.findByLabelText(m.pasteLabel), { target: { value: "https://dev.manut.xyz/app/#pair=practice" } });
  fireEvent.click(screen.getByRole("button", { name: m.pair }));
  expect(await screen.findByRole("img", { name: m.digitsSpoken(PRACTICE_DIGITS) })).toBeTruthy();
  expect(screen.getByRole("heading", { name: m.digitsTitle })).toBeTruthy();
  act(() => practice.typeDigits());
  fireEvent.click(await screen.findByRole("button", { name: m.makePasskey }));
  await screen.findByRole("heading", { name: m.states.needs_you });
}

describe("the Your Mac tab", () => {
  it("offers the code while the relay is off to a phone not yet paired, since a code that names the Mac's tailnet pairs over it (item 78f-2d)", async () => {
    show({ relay: "off" });
    expect(await screen.findByRole("heading", { name: m.scanTitle })).toBeTruthy();
    expect(screen.queryByText(m.unavailableTitle)).toBeNull();
  });

  it("says reaching the Mac is not available to a phone paired before with the relay off and no tailnet door: it has no way there", async () => {
    show({ relay: "off", paired: true });
    expect(await screen.findByText(m.unavailableTitle)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: m.scanTitle })).toBeNull();
  });

  it("asks for the Mac's code: Scan only where the browser can read one, and the pasted link always", async () => {
    show();
    expect(await screen.findByRole("heading", { name: m.scanTitle })).toBeTruthy();
    expect(screen.queryByRole("button", { name: m.scan })).toBeNull();
    expect(await screen.findByText(m.noScanner)).toBeTruthy();
    // Pair with nothing pasted says what to do, and pairs nothing.
    fireEvent.click(screen.getByRole("button", { name: m.pair }));
    expect(await screen.findByText(m.pasteFirst)).toBeTruthy();
    expect(screen.queryByTestId("mac-digits")).toBeNull();
  });

  it("scans only when Scan is pressed, and pairs with what it read", async () => {
    let asked = 0;
    const scanner: Scanner = {
      available: true,
      scan: async () => {
        asked += 1;
        return "https://dev.manut.xyz/app/#pair=AQID";
      },
    };
    show({ scanner });
    fireEvent.click(await screen.findByRole("button", { name: m.scan }));
    expect(await screen.findByRole("img", { name: m.digitsSpoken(PRACTICE_DIGITS) })).toBeTruthy();
    expect(asked).toBe(1);
  });

  it("says when the camera was refused, or the code is not Manut AI's, and pairs nothing", async () => {
    let answer: string | "refused" = "refused";
    show({ scanner: { available: true, scan: async () => answer } });
    fireEvent.click(await screen.findByRole("button", { name: m.scan }));
    expect(await screen.findByText(m.cameraRefused)).toBeTruthy();
    answer = "https://example.com/menu";
    fireEvent.click(screen.getByRole("button", { name: m.scan }));
    expect(await screen.findByText(m.scanNotCode)).toBeTruthy();
    expect(screen.queryByTestId("mac-digits")).toBeNull();
  });

  it("pairs nothing from a link opened outside the installed app, and offers to copy it", async () => {
    show({ opened: { link: "https://dev.manut.xyz/app/#pair=AQID", installed: false } });
    expect(await screen.findByRole("heading", { name: m.outsideTitle })).toBeTruthy();
    expect(screen.getByRole("button", { name: m.copyLink })).toBeTruthy();
    expect(screen.queryByLabelText(m.pasteLabel)).toBeNull();
    expect(screen.queryByTestId("mac-digits")).toBeNull();
  });

  it("fills in a link opened inside the installed app, and still waits for Pair", async () => {
    show({ opened: { link: "https://dev.manut.xyz/app/#pair=AQID", installed: true } });
    expect(((await screen.findByLabelText(m.pasteLabel)) as HTMLInputElement).value).toBe("https://dev.manut.xyz/app/#pair=AQID");
    expect(screen.queryByTestId("mac-digits")).toBeNull();
  });

  it("shows the four digits large, then the passkey step, then the chats as Needs you, Working and Done", async () => {
    const practice = show();
    await pairInPractice(practice);
    expect(screen.getByText(m.live)).toBeTruthy();
    const groups = ["needs_you", "working", "done"] as const;
    for (const state of groups) expect(screen.getByRole("heading", { name: m.states[state] })).toBeTruthy();
    expect(screen.getByRole("button", { name: /December client update/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: m.forget })).toBeTruthy();
  });

  it("leaves a paired Mac's chats out where its page keeps them elsewhere, and still says how the Mac is and keeps its controls (item 330)", async () => {
    // The iPhone app's More page: the app's drawer lists the chats, so this page does not list them a second time.
    const practice = practiceBackend({ paired: true, timers: quick });
    render(<MacTab s={s} backend={practice} practice={practice} scanner={noCamera} chats={false} />);
    expect(await screen.findByText(m.live)).toBeTruthy();
    expect(screen.getByRole("button", { name: m.forget })).toBeTruthy();
    expect(screen.getByRole("button", { name: m.pairMachine })).toBeTruthy();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(screen.queryByRole("button", { name: /December client update/ })).toBeNull();
    for (const state of ["needs_you", "working", "done"] as const) expect(screen.queryByRole("heading", { name: m.states[state] })).toBeNull();
  });

  it("draws a list someone else made and leaves its life to them: no session of its own opens, and leaving the tab does not close theirs (item 330)", async () => {
    // The iPhone app's frame makes one list of Macs and hands it to each page it draws, so every Mac has one session.
    const practice = practiceBackend({ paired: true, timers: quick });
    const connect = vi.spyOn(practice, "connect");
    const made = new Machines(practice);
    await made.start();
    const { unmount } = render(<MacTab s={s} backend={practice} machines={made} practice={practice} scanner={noCamera} chats={false} />);
    expect(await screen.findByText(m.live)).toBeTruthy();
    expect(connect).toHaveBeenCalledTimes(1);
    unmount();
    // `dispose` empties a list and the tab never calls it on one it was given, so its maker's list still holds the Mac.
    expect(made.entries).toHaveLength(1);
    made.dispose();
  });

  it("lists a paired Mac's chats by default, which the web app and the desktop's pages rely on", async () => {
    const practice = practiceBackend({ paired: true, timers: quick });
    render(<MacTab s={s} backend={practice} practice={practice} scanner={noCamera} />);
    expect(await screen.findByRole("button", { name: /December client update/ })).toBeTruthy();
  });

  it("shows a chat's asks whole and offers Allow once, No, an answer and Stop, and nothing else", async () => {
    const { timers, tell } = heldNews();
    const practice = show({ timers });
    await pairInPractice(practice);
    fireEvent.click(screen.getByRole("button", { name: /December client update/ }));
    const card = await waitFor(() => {
      const found = document.querySelector('[data-ask="broadcast"]');
      if (!found) throw new Error("no card");
      return found as HTMLElement;
    });
    expect(within(card).getByText("Send an email to all clients")).toBeTruthy();
    expect(within(card).getByTestId("mac-command").textContent).toBe(
      'mail send --to all-clients --subject "December update" --body "The studio closes on 22 December and opens again on 5 January."',
    );
    expect(within(card).getByText("in /Users/fon/studio")).toBeTruthy();
    expect(within(card).getAllByRole("button").map((b) => b.textContent)).toEqual([m.allowOnce, m.no]);
    // Nothing else: no Always allow, no message to send, no dial.
    expect(screen.queryByRole("button", { name: /always/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /send message/i })).toBeNull();
    expect(screen.getByRole("button", { name: m.stop })).toBeTruthy();
    // A link in a reply is plain text.
    expect(screen.getByText(/https:\/\/studio\.example\/december/).closest("a")).toBeNull();
    expect(document.querySelectorAll("main a").length).toBe(0);
    expect(screen.getByText(m.linksNote)).toBeTruthy();

    fireEvent.click(within(card).getByRole("button", { name: m.allowOnce }));
    expect(await screen.findByText(m.notes.allowed)).toBeTruthy();
    tell();
    const settled = (id: string) => within(document.querySelector<HTMLElement>(`[data-ask="${id}"]`)!);
    await waitFor(() => expect(settled("broadcast").getByText(m.outcomes.allowed)).toBeTruthy());

    const question = document.querySelector('[data-ask="day"]') as HTMLElement;
    // The card's own action is as wide as the bottom sheet's (qafix3).
    expect((within(question).getByRole("button", { name: m.sendAnswer }) as HTMLElement).style.width).toBe("100%");
    fireEvent.click(within(question).getByRole("button", { name: m.sendAnswer }));
    expect(await within(question).findByText(m.answerFirst)).toBeTruthy();
    fireEvent.click(within(question).getByRole("button", { name: "Friday" }));
    fireEvent.click(within(question).getByRole("button", { name: m.sendAnswer }));
    expect(await screen.findByText(m.notes.answered)).toBeTruthy();
    tell();
    await waitFor(() => expect(settled("day").getByText(m.outcomes.answered)).toBeTruthy());
  });

  it("greys what it shows when the Mac is out of reach, with nothing to press, and says until when it holds", async () => {
    const practice = show();
    await pairInPractice(practice);
    fireEvent.click(screen.getByRole("button", { name: /December client update/ }));
    await screen.findByRole("button", { name: m.allowOnce });
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(await screen.findByText(/You're offline\. What you see was current at/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: m.allowOnce })).toBeNull();
    expect(screen.queryByRole("button", { name: m.no })).toBeNull();
    expect(screen.queryByRole("button", { name: m.stop })).toBeNull();
    expect(document.querySelector("[data-greyed]")).not.toBeNull();
  });

  it("turns on and off being told when the Mac needs the person, saying what the notification holds (item 78d)", async () => {
    const practice = show();
    await pairInPractice(practice);
    const toggle = screen.getByRole("switch", { name: m.notifyTitle });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(m.notifyBody)).toBeTruthy();
    expect(m.notifyBody).toContain(m.pushTitle);
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.getByRole("switch", { name: m.notifyTitle }).getAttribute("aria-checked")).toBe("true"));
    expect(await practice.push!.current()).not.toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: m.notifyTitle }));
    await waitFor(() => expect(screen.getByRole("switch", { name: m.notifyTitle }).getAttribute("aria-checked")).toBe("false"));
    expect(await practice.push!.current()).toBeNull();
    // Not inside a chat: it belongs to the Mac, not to one of its chats.
    fireEvent.click(screen.getByRole("button", { name: /December client update/ }));
    await screen.findByRole("button", { name: m.allowOnce });
    expect(screen.queryByRole("switch", { name: m.notifyTitle })).toBeNull();
  });

  it("forgets the Mac after saying what that removes, and keeps nothing of a chat anywhere", async () => {
    window.history.replaceState(null, "", "/app/#mac");
    const practice = show();
    await pairInPractice(practice);
    fireEvent.click(screen.getByRole("button", { name: /December client update/ }));
    await screen.findByRole("button", { name: m.allowOnce });
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(window.location.pathname + window.location.search + window.location.hash).toBe("/app/#mac");
    fireEvent.click(screen.getByRole("button", { name: m.allChats }));
    fireEvent.click(await screen.findByRole("button", { name: m.forget }));
    expect(screen.getByText(m.forgetBody)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: m.forgetConfirm }));
    expect(await screen.findByRole("heading", { name: m.scanTitle })).toBeTruthy();
    expect(await practice.vault.load()).toBeNull();
  });
});

describe("a question's answer, as the Mac reads it", () => {
  it("is the typed text or the choice, a JSON list for several, or null", () => {
    expect(answerOf(["Friday"], "", false)).toBe("Friday");
    expect(answerOf(["Friday"], " Sunday ", false)).toBe("Sunday");
    expect(answerOf(["Friday", "Saturday"], "", true)).toBe('["Friday","Saturday"]');
    expect(answerOf([], "", true)).toBeNull();
    expect(answerOf([], "", false)).toBeNull();
  });
});

describe("Your machines with Work", () => {
  it("lists two machines, opens the chosen one, pairs another without losing either, and keeps Forget on the chat", async () => {
    const practice = practiceBackend({ paired: true, machines: 2, timers: quick });
    render(<MacTab s={s} backend={practice} practice={practice} scanner={noCamera} />);
    const list = await screen.findByRole("complementary", { name: m.machineList });
    await within(list).findByRole("button", { name: /Practice Mac mini/ });
    expect(within(list).getAllByRole("button", { name: /Online/ })).toHaveLength(2);
    fireEvent.click(within(list).getByRole("button", { name: /Practice Mac mini/ }));
    fireEvent.click(await screen.findByRole("button", { name: /December client update/ }));
    await screen.findByRole("button", { name: m.allowOnce });
    expect(screen.getAllByRole("button", { name: m.forget })).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: m.pairMachine }));
    await screen.findByLabelText(m.pasteLabel);
    expect(await practice.vault.list()).toHaveLength(2);
  });
  it("shows a named machine chip before Start, starts a coding thread, and sends a message there", async () => {
    const practice = practiceBackend({ paired: true, grant: { level: "work", terminal: false, manage: false }, timers: quick });
    render(<MacTab s={s} backend={practice} practice={practice} scanner={noCamera} />);
    fireEvent.click(await screen.findByRole("button", { name: m.newThread }));
    fireEvent.change(screen.getByLabelText(m.agent), { target: { value: "claude" } });
    expect(screen.getByTestId("machine-chip").textContent).toBe("Freest: Practice Mac");
    fireEvent.change(screen.getByLabelText(m.threadTitle), { target: { value: "Check receipts" } });
    fireEvent.change(screen.getByLabelText(m.firstMessage), { target: { value: "Run the tests" } });
    fireEvent.click(screen.getByRole("button", { name: m.start }));
    await screen.findByRole("heading", { name: "Check receipts" });
    fireEvent.change(await screen.findByLabelText(m.messageLabel), { target: { value: "Read the result" } });
    fireEvent.click(screen.getByRole("button", { name: m.sendMessage }));
    expect(await screen.findByText("Read the result")).toBeTruthy();
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });
  it("shows a chat's picture from memory when asked, a raster only, and lets its address go when the chat is left", async () => {
    const created: Blob[] = [], revoked: string[] = [];
    // jsdom has neither, so stand-ins are laid on the real URL and taken off again when the test ends.
    const had = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    Object.assign(URL, { createObjectURL: (blob: Blob) => { created.push(blob); return `blob:stand-in-${created.length}`; }, revokeObjectURL: (url: string) => { revoked.push(url); } });
    const practice = practiceBackend({ paired: true, timers: quick });
    render(<MacTab s={s} backend={practice} practice={practice} scanner={noCamera} />);
    fireEvent.click(await screen.findByRole("button", { name: /Tidy the studio's website/ }));
    expect(screen.queryByRole("img", { name: "website.png" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: m.showPicture("website.png") }));
    expect((await screen.findByRole("img", { name: "website.png" })).getAttribute("src")).toBe("blob:stand-in-1");
    expect(created).toHaveLength(1);
    expect(created[0]!.type).toBe("image/png"); expect(created[0]!.size).toBe(68);
    expect(localStorage.length + sessionStorage.length).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: m.allChats }));
    await waitFor(() => expect(revoked).toEqual(["blob:stand-in-1"]));
    Object.assign(URL, { createObjectURL: had.create, revokeObjectURL: had.revoke });
  });
  it("Watch keeps No and Stop, shows whole asks, and hides Allow and question answers", async () => {
    const practice = practiceBackend({ paired: true, grant: { level: "watch", terminal: false, manage: false }, timers: quick });
    render(<MacTab s={s} backend={practice} practice={practice} scanner={noCamera} />);
    fireEvent.click(await screen.findByRole("button", { name: /December client update/ }));
    await screen.findByRole("button", { name: m.no });
    expect(screen.getByRole("button", { name: m.stop })).toBeTruthy();
    expect(screen.queryByRole("button", { name: m.allowOnce })).toBeNull();
    expect(screen.queryByRole("button", { name: m.sendAnswer })).toBeNull();
    expect(screen.queryByRole("button", { name: m.newThread })).toBeNull();
    expect(screen.getByText("Which day should the update go out?")).toBeTruthy();
  });
});

/// Holds the pretend Mac's answers to `open` and `catchup` while `hold()` is on, so a test sees what the page shows before the Mac
/// has answered, and lets a chat be gone at the Mac.
function holding(practice: ReturnType<typeof practiceBackend>) {
  const waiting: (() => void)[] = [];
  const state = { on: false };
  const gone = new Set<string>();
  const connect = practice.connect.bind(practice);
  practice.connect = async (mac) => {
    const opened = await connect(mac);
    if (!opened.ok) return opened;
    const request = opened.link.request.bind(opened.link);
    opened.link.request = (message, ms) => {
      const asksForChat = message.t === "open" || message.t === "catchup";
      if (asksForChat && gone.has(String(message.chat))) return Promise.resolve({ t: "refused", request: message.t, reason: "no_chat" });
      if (asksForChat && state.on) return new Promise((resolve) => waiting.push(() => resolve(request(message, ms))));
      return request(message, ms);
    };
    return opened;
  };
  return {
    gone,
    hold: () => {
      state.on = true;
    },
    release: () => {
      state.on = false;
      for (const run of waiting.splice(0)) run();
    },
  };
}

describe("chats kept for going back to (item 278c)", () => {
  function showHolding() {
    const practice = practiceBackend({ paired: true, timers: quick });
    const mac = holding(practice);
    render(
      <main>
        <MacTab s={s} backend={practice} practice={practice} scanner={noCamera} />
      </main>,
    );
    return mac;
  }

  it("shows a chat come back to at once as of a time, its asks waiting for the Mac and without buttons, then up to date", async () => {
    const mac = showHolding();
    fireEvent.click(await screen.findByRole("button", { name: /December client update/ }));
    await screen.findByRole("button", { name: m.allowOnce });
    fireEvent.click(screen.getByRole("button", { name: m.allChats }));
    fireEvent.click(await screen.findByRole("button", { name: /Tidy the studio's website/ }));
    await screen.findByRole("heading", { name: "Tidy the studio's website" });
    fireEvent.click(screen.getByRole("button", { name: m.allChats }));
    mac.hold();
    fireEvent.click(await screen.findByRole("button", { name: /December client update/ }));
    // At once: the chat's words and its asks as they were left, under the line that says as of when.
    const line = await screen.findByTestId("mac-catching-up");
    expect(line.textContent).toMatch(/^As of .+\. Bringing it up to date\.$/);
    expect(screen.getByText("Send an email to all clients")).toBeTruthy();
    // The asks wait for the Mac, since one may have been settled there meanwhile: no Allow, No or answer. Stop only holds back, so it stays.
    expect(screen.queryByRole("button", { name: m.allowOnce })).toBeNull();
    expect(screen.queryByRole("button", { name: m.no })).toBeNull();
    expect(screen.queryByRole("button", { name: m.sendAnswer })).toBeNull();
    expect(screen.getAllByText(m.askWaiting)).toHaveLength(2);
    expect(screen.getByRole("button", { name: m.stop })).toBeTruthy();
    // Not dimmed: the link is up, and the Mac is only being asked.
    expect(document.querySelector("[data-greyed]")).toBeNull();
    mac.release();
    await screen.findByRole("button", { name: m.allowOnce });
    expect(screen.queryByTestId("mac-catching-up")).toBeNull();
    expect(screen.queryByText(m.askWaiting)).toBeNull();
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it("says a chat nothing of is held is loading while the Mac is asked, and not loaded while it is away, never an empty chat", async () => {
    const mac = showHolding();
    await screen.findByRole("button", { name: /December client update/ });
    mac.hold();
    fireEvent.click(screen.getByRole("button", { name: /Tidy the studio's website/ }));
    expect((await screen.findByTestId("mac-chat-not-loaded")).textContent).toBe(m.chatLoading);
    expect(screen.getByRole("heading", { name: "Tidy the studio's website" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: m.messagesTitle })).toBeNull();
    mac.release();
    await screen.findByRole("heading", { name: m.messagesTitle });
    expect(screen.queryByTestId("mac-chat-not-loaded")).toBeNull();
    // Away, and another chat nothing of is held.
    fireEvent.click(screen.getByRole("button", { name: m.allChats }));
    await screen.findByRole("button", { name: /December client update/ });
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    await screen.findByText(/You're offline/);
    fireEvent.click(screen.getByRole("button", { name: /December client update/ }));
    expect((await screen.findByTestId("mac-chat-not-loaded")).textContent).toBe(m.chatNotLoaded);
    expect(screen.queryByRole("heading", { name: m.messagesTitle })).toBeNull();
    expect(screen.queryByRole("button", { name: m.allowOnce })).toBeNull();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("greys a chat kept from before as of when the Mac last answered for it, not as of the Mac's last word about anything", async () => {
    // Only the date is moved, so the page's own waits run as they do. The minutes stay under the 15 that clear a greyed view.
    vi.useFakeTimers({ toFake: ["Date"] });
    const at = (minute: number) => new Date(2026, 11, 4, 10, minute, 0).getTime();
    vi.setSystemTime(at(0));
    showHolding();
    fireEvent.click(await screen.findByRole("button", { name: /December client update/ }));
    await screen.findByRole("button", { name: m.allowOnce });
    fireEvent.click(screen.getByRole("button", { name: m.allChats }));
    // The Mac says something of another chat five minutes later: that is its last word, and not one about the first chat.
    vi.setSystemTime(at(5));
    fireEvent.click(await screen.findByRole("button", { name: /Tidy the studio's website/ }));
    await screen.findByRole("heading", { name: "Tidy the studio's website" });
    fireEvent.click(screen.getByRole("button", { name: m.allChats }));
    vi.setSystemTime(at(10));
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    await screen.findByText(/You're offline/);
    fireEvent.click(screen.getByRole("button", { name: /December client update/ }));
    await screen.findByText("Send an email to all clients");
    const said = (minute: number) => m.greyed(whenText(s, new Date(at(minute)).toISOString(), at(10)));
    expect(screen.getByText((content) => content.includes(said(0)))).toBeTruthy();
    expect(screen.queryByText((content) => content.includes(said(5)))).toBeNull();
    expect(screen.queryByRole("button", { name: m.allowOnce })).toBeNull();
  });

  it("puts the person back at the list, told that a chat is no longer on the Mac, and takes the words away on the next chat", async () => {
    const mac = showHolding();
    const row = await screen.findByRole("button", { name: /December client update/ });
    mac.gone.add(row.getAttribute("data-chat")!);
    fireEvent.click(row);
    expect((await screen.findByTestId("mac-chat-gone")).textContent).toContain(m.chatGone);
    expect(screen.queryByRole("heading", { name: "December client update" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /Tidy the studio's website/ }));
    await screen.findByRole("heading", { name: "Tidy the studio's website" });
    expect(screen.queryByTestId("mac-chat-gone")).toBeNull();
  });

  it("opens a targeted machine and chat directly once paired, and ignores an unknown host", async () => {
    const practice = practiceBackend({ paired: true, machines: 2, timers: quick });
    const { rerender } = render(
      <MacTab s={s} backend={practice} practice={practice} scanner={noCamera} target={{ host: "Q".repeat(43), chat: "site", waiting: false }} />,
    );
    const list = await screen.findByRole("complementary", { name: m.machineList });
    const miniRow = await within(list).findByRole("button", { name: /Practice Mac mini/ });
    await waitFor(() => expect(miniRow.getAttribute("aria-pressed")).toBe("true"));
    expect(await screen.findByRole("heading", { name: "Tidy the studio's website" })).toBeTruthy();

    // Switching target to a different chat on the first machine selects it and opens that chat.
    rerender(
      <MacTab s={s} backend={practice} practice={practice} scanner={noCamera} target={{ host: "P".repeat(43), chat: "launch", waiting: true }} />,
    );
    await waitFor(() => expect(within(list).getByRole("button", { name: /^Practice Mac(?! mini)/ }).getAttribute("aria-pressed")).toBe("true"));
    expect(await screen.findByRole("heading", { name: "December client update" })).toBeTruthy();
    expect(await screen.findByText("Send an email to all clients")).toBeTruthy();

    // Unknown host leaves the current selection and chat undisturbed.
    rerender(
      <MacTab s={s} backend={practice} practice={practice} scanner={noCamera} target={{ host: "missing-host", chat: "launch", waiting: false }} />,
    );
    expect(screen.getByRole("heading", { name: "December client update" })).toBeTruthy();
  });
});
