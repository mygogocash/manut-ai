// What a person sees of the shared client's kept chats on the desktop (item 278c, docs/multi-machine.md part 13), drawn by the
// chat sheet from a machine this file answers by hand: a chat left and come back to shows at once as it was left, "As of" a
// time, with its asks without buttons until the machine has answered for it; a chat nothing of is held says it is loading or
// not loaded and is never drawn empty; a chat gone at the machine says so.
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import type { ChatView, Message } from "@manut/machine-client";
import { MachineChatView } from "./MachineChat";
import { clientFixture, settle } from "./testkit/client";

const TWO: ChatView = { chat: "agent:two", title: "Tidy the site", state: "working", step: "Sorting", messages: [{ id: "t1", role: "assistant", text: "Started tidying", ts: 1 }], asks: [] };

const draw = (remote: Parameters<typeof MachineChatView>[0]["remote"]) => renderToString(<MachineChatView remote={remote} machine="Shop Mac" onClose={() => {}} />);

/// The fixture's one machine, with a second chat of its own, and the answer to any `open` or `catchup` of the first held back
/// until `release` is called.
function twoChats(s: Awaited<ReturnType<typeof clientFixture>>) {
  const request = s.link.request.bind(s.link);
  const state: { hold: boolean; gate: Promise<void> | null; release: () => void; gone: Set<string> } = { hold: false, gate: null, release: () => {}, gone: new Set() };
  s.link.request = async (message: Message) => {
    if (message.t === "open" || message.t === "catchup") {
      if (state.gone.has(String(message.chat))) return { t: "refused", request: message.t, reason: "no_chat" };
      if (message.chat === "agent:two") return { t: "chat", view: TWO, cursor: { journal: "j1", seq: 0 } };
      if (state.hold && state.gate) await state.gate;
    }
    return request(message);
  };
  return {
    hold() {
      state.hold = true;
      state.gate = new Promise<void>((resolve) => (state.release = resolve));
    },
    release() {
      state.hold = false;
      state.release();
    },
    gone: state.gone,
  };
}

it("shows a chat come back to at once as of a time, its asks waiting for the machine and without buttons, then up to date", async () => {
  const s = await clientFixture();
  try {
    const mac = twoChats(s);
    await s.remote.openChat("agent:two");
    mac.hold();
    const back = s.remote.openChat("agent:one");
    await settle();
    const html = draw(s.remote);
    // The chat's words and its asks are there, as they were left, under the line that says as of when.
    expect(html).toContain("Check the shop");
    expect(html).toContain("https://example.test stays text");
    expect(html).toContain("Run checks");
    expect(html).toMatch(/data-testid="machine-chat-catching-up"[^>]*>As of [^<]*\. Bringing it up to date\.</);
    // The asks wait for the machine: no Allow, No or answer, and the words that say so. Stop stays, since it only holds back.
    for (const id of ["machine-allow", "machine-no", "machine-answer"]) expect(html).not.toContain(`data-testid="${id}"`);
    expect(html.match(/Waiting for your machine/g)).toHaveLength(2);
    expect(html).toContain('data-testid="machine-stop"');
    mac.release();
    await back;
    const after = draw(s.remote);
    expect(after).not.toContain("machine-chat-catching-up");
    expect(after).not.toContain("Waiting for your machine");
    for (const id of ["machine-allow", "machine-no", "machine-answer"]) expect(after).toContain(`data-testid="${id}"`);
  } finally {
    s.machines.dispose();
  }
});

it("shows a kept chat while the link is down as of when the machine last answered for it, with its asks and nothing to press", async () => {
  const s = await clientFixture();
  try {
    twoChats(s);
    await s.remote.openChat("agent:two");
    s.link.onEnd?.({ why: "lost" });
    await s.remote.openChat("agent:one");
    const html = draw(s.remote);
    expect(html).toContain("Check the shop");
    expect(html).toContain("Run checks");
    expect(html).toMatch(/data-testid="machine-chat-asof"[^>]*>As of [^<]+\.</);
    expect(html).not.toContain("machine-chat-catching-up");
    for (const id of ["machine-allow", "machine-no", "machine-answer", "machine-stop"]) expect(html).not.toContain(`data-testid="${id}"`);
    expect(html).toContain("You can answer when the machine is connected again.");
  } finally {
    s.machines.dispose();
  }
});

it("says a chat nothing of is held is loading while the machine is asked, and not loaded while it is away, never drawn empty", async () => {
  const s = await clientFixture();
  try {
    const request = s.link.request.bind(s.link);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    s.link.request = async (message: Message) => {
      if (message.t === "open" && message.chat === "agent:two") await gate;
      return message.t === "open" && message.chat === "agent:two" ? { t: "chat", view: TWO, cursor: { journal: "j1", seq: 0 } } : request(message);
    };
    const opening = s.remote.openChat("agent:two");
    await settle();
    const loading = draw(s.remote);
    expect(loading).toMatch(/data-testid="machine-chat-not-loaded"[^>]*>Loading</);
    expect(loading).not.toContain("Messages");
    expect(loading).not.toContain('data-testid="machine-message"');
    // Neither chat is in the machine's list, so there is no state to show for it: no "Done" tag that would be a guess.
    expect(loading).not.toContain('data-testid="machine-chat-state"');
    release();
    await opening;
    const loaded = draw(s.remote);
    expect(loaded).toContain("Started tidying");
    expect(loaded).toMatch(/data-testid="machine-chat-state"[^>]*>Working</);
    // Another chat nothing of is held, with the link down.
    s.link.onEnd?.({ why: "lost" });
    await s.remote.openChat("agent:three");
    const away = draw(s.remote);
    expect(away).toMatch(/data-testid="machine-chat-not-loaded"[^>]*>Not loaded\. Your machine is not connected\.</);
    expect(away).not.toContain('data-testid="machine-message"');
    expect(away).not.toContain("machine-chat-catching-up");
    expect(away).not.toContain('data-testid="machine-chat-state"');
  } finally {
    s.machines.dispose();
  }
});

it("shows the title and state of a chat nothing of is held when the machine's list has its row", async () => {
  const s = await clientFixture();
  try {
    const request = s.link.request.bind(s.link);
    s.link.request = async (message: Message) => {
      if (message.t === "list") return { t: "chats", chats: [{ chat: "agent:one", title: "Check the shop", state: "needs_you", updatedAt: 1 }, { chat: "agent:four", title: "Bake the bread", state: "working", updatedAt: 2 }] };
      // The machine never answers for the new chat in this test, so what is drawn is only what the list gave.
      if ((message.t === "open" || message.t === "catchup") && message.chat === "agent:four") return new Promise<never>(() => {});
      return request(message);
    };
    // A redial reads the list again, and now it has the second row.
    s.link.onEnd?.({ why: "lost" });
    s.clock.advance(1_000);
    await settle();
    void s.remote.openChat("agent:four");
    await settle();
    const html = draw(s.remote);
    expect(html).toContain("Bake the bread");
    expect(html).toMatch(/data-testid="machine-chat-state"[^>]*>Working</);
    expect(html).toMatch(/data-testid="machine-chat-not-loaded"[^>]*>Loading</);
    expect(html).not.toContain('data-testid="machine-message"');
  } finally {
    s.machines.dispose();
  }
});

it("tells the person a chat is no longer on the machine, and keeps nothing of it", async () => {
  const s = await clientFixture();
  try {
    const mac = twoChats(s);
    mac.gone.add("agent:one");
    await s.remote.openChat("agent:two");
    await s.remote.openChat("agent:one");
    await settle();
    expect(s.remote.view).toMatchObject({ phase: "paired", open: null, chatGone: true });
    expect(draw(s.remote)).toContain("That chat is no longer on your machine.");
  } finally {
    s.machines.dispose();
  }
});
