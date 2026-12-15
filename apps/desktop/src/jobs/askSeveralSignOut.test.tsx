// @vitest-environment jsdom
// Item 377: Ask several gives the words of an ask the lanes refused back to its box, made again with them. A deliberate sign-out while the
// lanes were being started cleared every box and its draft, this one among them, and what was typed before it must not come back in the box
// made after it.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";

const world = vi.hoisted(() => ({
  agents: [
    { id: "claude", label: "Claude Code", mode: "chat", path: "/bin/claude" },
    { id: "codex", label: "Codex", mode: "chat", path: "/bin/codex" },
  ],
  answer: null as ((r: unknown) => void) | null,
  asked: [] as string[],
}));
vi.mock("../sessions/sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../sessions/sessions")>()),
  useSessions: () => ({ agents: world.agents, recent: [] }),
  getSessions: () => ({
    getState: () => ({ list: [], agents: world.agents }),
    chatKey: () => null,
    startJob: (p: { text: string }) => {
      world.asked.push(p.text);
      return new Promise((resolve) => (world.answer = resolve));
    },
  }),
}));
vi.mock("../settings/accounts/useAccounts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../settings/accounts/useAccounts")>()),
  useAccounts: () => ({ groups: [] }),
}));
vi.mock("./choices", async (importOriginal) => ({ ...(await importOriginal<typeof import("./choices")>()), useAgentChoices: () => ({}) }));

const { AskSeveralPanel } = await import("./AskSeveralPanel");
const { clearDrafts, getDraft } = await import("../app/drafts");
const { clearHalfDone } = await import("../app/signOutClear");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Ask several and a deliberate sign-out", () => {
  let host: HTMLDivElement;
  let root: Root;
  const box = () => host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
  const type = (words: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const ask = async (words: string) => {
    await act(async () => {
      root.render(<AskSeveralPanel at="/w/shop" accountWord={() => ""} onBack={() => undefined} onClose={() => undefined} />);
    });
    await type(words);
    await act(async () => {
      box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(world.asked).toEqual([words]));
  };
  const refuse = () => act(async () => world.answer?.({ ok: false, refused: { why: "no_lane" }, ids: [] }));

  beforeEach(() => {
    setLang("en");
    world.asked = [];
    world.answer = null;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    clearDrafts();
    localStorage.clear();
  });

  it("gives the words of a refused ask back in the box made again, when nothing ended the session", async () => {
    await ask("compare the two plans");
    await refuse();
    expect(box().value).toBe("compare the two plans");
  });

  it("gives nothing back when a deliberate sign-out came while the lanes were started", async () => {
    await ask("compare the two plans");
    await act(async () => clearHalfDone());
    await refuse();
    expect(box().value).toBe("");
    expect(getDraft("agent:several")).toBe("");
  });
});
