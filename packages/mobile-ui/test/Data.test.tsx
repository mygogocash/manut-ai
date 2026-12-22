// Data controls (src/controls/DataPage.tsx, item 344b): export, the three-step chat deletion and the account's deletion. The host's
// API is a stand-in that records every call in order, so the tests can say which step was sent, in what order, that closing and Keep
// never reach the next one, that Delete my account waits for every exact name, and that a retry sends the very confirmation sent
// before.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ChatItem, DataApi, Done, OwnedConfirmation, RemovalAsk } from "../src/controls/model";
import { namesMatch } from "../src/controls/model";
import { DataPage } from "../src/controls/DataPage";
import { dataWords as w } from "./words";

const post: ChatItem = { id: "cht-1", title: "What should I post this week?", messageCount: 4 };
const late: ChatItem = { id: "cht-2", title: "Reply to the late parcels", messageCount: 6 };
const ASK: RemovalAsk = { id: "ask-1", revision: 1 };
const OWNED: OwnedConfirmation = [
  { shop: "pilot:a", name: "Northlight Studio" },
  { shop: "pilot:b", name: "Sabai Tea" },
];

const ok = <T,>(value: T): Done<T> => ({ ok: true, value });
const no = (code: string): Done<never> => ({ ok: false, code });

function host(owned: OwnedConfirmation = OWNED) {
  const calls: { name: string; args: unknown[] }[] = [];
  let held: OwnedConfirmation | null = null;
  const track = <A extends unknown[], R>(name: string, fn: (...a: A) => R) =>
    vi.fn((...a: A) => {
      calls.push({ name, args: a });
      return fn(...a);
    });
  const api = {
    owned,
    exportData: track("exportData", async (): Promise<Done<string>> => ok("manut-ai-export-a-2026-12-05.json")),
    chats: track("chats", async () => ok([post, late])),
    openChatRemoval: track("openChatRemoval", async (_chat: ChatItem): Promise<Done<RemovalAsk>> => ok(ASK)),
    decideChatRemoval: track("decideChatRemoval", async (_ask: RemovalAsk, _approve: boolean): Promise<Done<null>> => ok(null)),
    removeChat: track("removeChat", async (_chat: ChatItem, _ask: RemovalAsk): Promise<Done<null>> => ok(null)),
    pending: () => held,
    deleteAccount: track("deleteAccount", async (c: OwnedConfirmation): Promise<Done<null>> => {
      held = c;
      return no("deletion_incomplete");
    }),
  } satisfies DataApi;
  const sent = () => calls.map((c) => c.name).filter((n) => n !== "chats");
  return { api, calls, sent, hold: (c: OwnedConfirmation | null) => (held = c) };
}

async function draw(api: DataApi) {
  const view = render(<DataPage words={w} api={api} />);
  await screen.findAllByTestId("chat");
  return view;
}
const chat = (id: string) => document.querySelector<HTMLElement>(`[data-chat="${id}"]`)!;

describe("export", () => {
  it("saves once from its button and says the file's name", async () => {
    const { api, sent } = host();
    await draw(api);
    expect(sent()).toEqual([]);
    fireEvent.click(screen.getByTestId("export"));
    await waitFor(() => expect(screen.getByTestId("export-said").textContent).toBe("Saved as manut-ai-export-a-2026-12-05.json."));
    expect(sent()).toEqual(["exportData"]);
  });

  it("says an incomplete export in words, with nothing saved", async () => {
    const { api } = host();
    api.exportData.mockResolvedValueOnce(no("export_incomplete"));
    await draw(api);
    fireEvent.click(screen.getByTestId("export"));
    await waitFor(() => expect(screen.getByTestId("export-error").textContent).toBe(w.refusal.export_incomplete));
  });
});

describe("export that needs a second tap (CodeRabbit on #766)", () => {
  it("moves focus to Save a copy before Share the file goes, on a keyboard activation (CodeRabbit on #766)", async () => {
    const { api } = host();
    const finishExport = vi.fn(async (): Promise<Done<string>> => ok("manut-ai-export-a-2026-12-05.json"));
    api.exportData.mockResolvedValueOnce(no("export_ready"));
    await draw({ ...api, finishExport });
    fireEvent.click(screen.getByTestId("export"));
    const share = await screen.findByTestId("export-share");
    share.focus();
    expect(document.activeElement).toBe(share);
    fireEvent.click(share);
    await waitFor(() => expect(screen.queryByTestId("export-share")).toBeNull());
    expect(document.activeElement).toBe(screen.getByTestId("export"));
  });

  it("shows Share the file after export_ready, and the second tap hands the prepared file over once", async () => {
    const { api } = host();
    const finishExport = vi.fn(async (): Promise<Done<string>> => ok("manut-ai-export-a-2026-12-05.json"));
    const withShare: DataApi = { ...api, finishExport };
    api.exportData.mockResolvedValueOnce(no("export_ready"));
    await draw(withShare);
    expect(screen.queryByTestId("export-share")).toBeNull();
    fireEvent.click(screen.getByTestId("export"));
    await waitFor(() => expect(screen.getByTestId("export-error").textContent).toBe(w.refusal.export_ready));
    expect(finishExport).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("export-share"));
    await waitFor(() => expect(screen.getByTestId("export-said").textContent).toBe("Saved as manut-ai-export-a-2026-12-05.json."));
    expect(finishExport).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("export-share")).toBeNull();
  });
});

describe("deleting a chat", () => {
  it("opens the question naming the chat exactly, then decides yes, then removes, in that order", async () => {
    const { api, calls, sent } = host();
    await draw(api);
    fireEvent.click(within(chat("cht-1")).getByTestId("chat-delete"));
    const ask = await screen.findByTestId("chat-delete-ask");
    expect(ask.textContent).toContain("“What should I post this week?”");
    expect(sent()).toEqual(["openChatRemoval"]);
    fireEvent.click(screen.getByTestId("chat-delete-yes"));
    await waitFor(() => expect(chat("cht-1")).toBeNull());
    expect(sent()).toEqual(["openChatRemoval", "decideChatRemoval", "removeChat"]);
    expect(calls.find((c) => c.name === "decideChatRemoval")!.args).toEqual([ASK, true]);
    expect(calls.find((c) => c.name === "removeChat")!.args).toEqual([post, ASK]);
    expect(screen.getByTestId("chats-said").textContent).toBe(w.chatDeleted);
  });

  it("answers Keep as no, once, and removes nothing", async () => {
    const { api, calls, sent } = host();
    await draw(api);
    fireEvent.click(within(chat("cht-2")).getByTestId("chat-delete"));
    fireEvent.click(await screen.findByTestId("chat-delete-keep"));
    await waitFor(() => expect(sent()).toEqual(["openChatRemoval", "decideChatRemoval"]));
    expect(calls.find((c) => c.name === "decideChatRemoval")!.args).toEqual([ASK, false]);
    expect(chat("cht-2")).not.toBeNull();
  });

  it("sends nothing more on Escape, or when the page goes (Back, a swipe)", async () => {
    const { api, sent } = host();
    const view = await draw(api);
    fireEvent.click(within(chat("cht-1")).getByTestId("chat-delete"));
    await screen.findByTestId("chat-delete-ask");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("chat-delete-ask")).toBeNull());
    fireEvent.click(within(chat("cht-1")).getByTestId("chat-delete"));
    await screen.findByTestId("chat-delete-ask");
    view.unmount();
    await act(async () => {});
    expect(sent()).toEqual(["openChatRemoval", "openChatRemoval"]);
  });

  it("handles Escape as soon as the delete ask commits to the DOM, before passive effects flush", async () => {
    const { api, sent } = host();
    const view = await draw(api);
    let sawAsk = false;
    let done: () => void = () => {};
    const dispatched = new Promise<void>((resolve) => {
      done = resolve;
    });
    // MutationObserver runs on the microtask right after React commits the DOM, before React's scheduled
    // passive useEffect macrotask flushes; a listener attached in useEffect misses this Escape.
    const observer = new MutationObserver(() => {
      if (screen.queryByTestId("chat-delete-ask")) {
        sawAsk = true;
        observer.disconnect();
        fireEvent.keyDown(document, { key: "Escape" });
        done();
      }
    });
    try {
      observer.observe(view.container, { childList: true, subtree: true });
      fireEvent.click(within(chat("cht-1")).getByTestId("chat-delete"));
      await dispatched;
    } finally {
      observer.disconnect();
    }
    expect(sawAsk).toBe(true);
    expect(screen.queryByTestId("chat-delete-ask")).toBeNull();
    expect(sent()).toEqual(["openChatRemoval"]);
  });

  it("never removes when the yes did not settle", async () => {
    const { api, sent } = host();
    api.decideChatRemoval.mockResolvedValueOnce(no("approval_expired"));
    await draw(api);
    fireEvent.click(within(chat("cht-1")).getByTestId("chat-delete"));
    fireEvent.click(await screen.findByTestId("chat-delete-yes"));
    await waitFor(() => expect(within(chat("cht-1")).getByTestId("chat-error").textContent).toBe(w.refusal.approval_expired));
    // The refusal stood in for the recorded step, so it is counted on the mock itself.
    expect(api.decideChatRemoval).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual(["openChatRemoval"]);
    expect(api.removeChat).not.toHaveBeenCalled();
  });
});

describe("deleting the account", () => {
  const typeName = (name: string, value: string) => fireEvent.change(screen.getByLabelText(`Type ${name}`), { target: { value } });

  it("asks for every owned workspace's exact name, and only then can Delete be pressed", async () => {
    const { api, sent } = host();
    await draw(api);
    const button = screen.getByTestId("account-delete") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    typeName("Northlight Studio", "Northlight Studio");
    expect(button.disabled).toBe(true);
    typeName("Sabai Tea", "sabai tea");
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(sent()).toEqual([]);
    typeName("Sabai Tea", " Sabai Tea ");
    expect(button.disabled).toBe(false);
  });

  it("sends the names typed, then after deletion_incomplete sends the very same confirmation again", async () => {
    const { api, calls } = host();
    await draw(api);
    typeName("Northlight Studio", "Northlight Studio");
    typeName("Sabai Tea", "Sabai Tea ");
    fireEvent.click(screen.getByTestId("account-delete"));
    await waitFor(() => expect(screen.getByTestId("account-error").textContent).toBe(w.deletionIncomplete));
    const first = calls.find((c) => c.name === "deleteAccount")!.args[0];
    expect(first).toEqual([
      { shop: "pilot:a", name: "Northlight Studio" },
      { shop: "pilot:b", name: "Sabai Tea" },
    ]);
    // The typed fields are gone: only the held confirmation can be sent now.
    expect(screen.queryByTestId("account-name")).toBeNull();
    fireEvent.click(screen.getByTestId("account-finish"));
    await waitFor(() => expect(calls.filter((c) => c.name === "deleteAccount")).toHaveLength(2));
    expect(calls.filter((c) => c.name === "deleteAccount")[1]!.args[0]).toBe(first);
  });

  it("offers Finish deleting on opening when a stopped deletion is held, with no names to type", async () => {
    const { api, calls, hold } = host([{ shop: "pilot:a", name: "Northlight Studio (renamed)" }]);
    const original: OwnedConfirmation = [{ shop: "pilot:a", name: "Northlight Studio" }];
    hold(original);
    await draw(api);
    expect(screen.queryByTestId("account-name")).toBeNull();
    fireEvent.click(screen.getByTestId("account-finish"));
    await waitFor(() => expect(calls.filter((c) => c.name === "deleteAccount")).toHaveLength(1));
    expect(calls.find((c) => c.name === "deleteAccount")!.args[0]).toBe(original);
  });

  it("says a signed-out retry in words that send the person to sign in again", async () => {
    const { api, hold } = host();
    hold(OWNED);
    api.deleteAccount.mockResolvedValueOnce(no("signed_out"));
    await draw(api);
    fireEvent.click(screen.getByTestId("account-finish"));
    await waitFor(() => expect(screen.getByTestId("account-error").textContent).toBe(w.deletionSignIn));
    expect(screen.getByTestId("account-finish")).toBeTruthy();
  });

  it("checks names with outer spaces and accents as typed aside, as the API does", () => {
    expect(namesMatch([{ shop: "a", name: "Café" }], { a: " Café " })).toBe(true);
    expect(namesMatch([{ shop: "a", name: "Café" }], { a: "cafe" })).toBe(false);
    expect(namesMatch([{ shop: "a", name: "A" }, { shop: "b", name: "B" }], { a: "A" })).toBe(false);
  });
});
