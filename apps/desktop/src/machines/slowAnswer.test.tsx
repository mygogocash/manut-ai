// Part 13 of docs/multi-machine.md: a chat the machine answers slowly says "Still loading" after 3 seconds, for as long as the
// answer takes, and only while the link is up. The shared client sets the flag (packages/machine-client/test/macRemote.test.ts
// drives each path); this is the desktop's sheet reading it, through the real client and the fixture's stand-in link.
import { SLOW_MS, type Message } from "@manut/machine-client";
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { MachineChatView } from "./MachineChat";
import { clientFixture, settle } from "./testkit/client";

const SLOW = 'data-testid="machine-chat-slow"';

it("says Still loading under a chat the machine has not answered in 3 seconds, and takes it away when the chat arrives", async () => {
  const s = await clientFixture();
  try {
    const answer = s.link.request.bind(s.link);
    let release: (reply: Message | null) => void = () => {};
    s.link.request = (message) => (message.t === "open" || message.t === "catchup" ? new Promise((resolve) => { release = resolve; }) : answer(message));
    const opening = s.remote.openChat("agent:one");
    await settle();
    const sheet = () => renderToString(<MachineChatView remote={s.remote} machine="Shop Mac" onClose={() => {}} />);
    // The chat shows from its row at once, and says nothing of loading until the 3 seconds are up.
    expect(sheet()).not.toContain(SLOW);
    s.clock.advance(SLOW_MS - 1);
    expect(sheet()).not.toContain(SLOW);
    s.clock.advance(1);
    expect(sheet()).toContain(SLOW);
    expect(sheet()).toContain("Still loading");
    // The fixture has read this chat already, so opening it again is a catch-up from the cursor kept (item 278c).
    release(await answer({ t: "open", chat: "agent:one" }));
    await opening;
    expect(sheet()).not.toContain(SLOW);
    expect(sheet()).toContain("Check the shop");
  } finally { s.machines.dispose(); }
});

it("says nothing of loading once the link goes: the sheet greys and says so in its own words", async () => {
  const s = await clientFixture();
  try {
    const answer = s.link.request.bind(s.link);
    s.link.request = (message) => (message.t === "open" || message.t === "catchup" ? new Promise(() => {}) : answer(message));
    void s.remote.openChat("agent:one");
    await settle();
    s.clock.advance(SLOW_MS);
    const sheet = () => renderToString(<MachineChatView remote={s.remote} machine="Shop Mac" onClose={() => {}} />);
    expect(sheet()).toContain(SLOW);
    s.link.onEnd?.({ why: "lost" });
    expect(sheet()).not.toContain(SLOW);
    expect(sheet()).toContain('data-testid="machine-chat-away"');
  } finally { s.machines.dispose(); }
});
