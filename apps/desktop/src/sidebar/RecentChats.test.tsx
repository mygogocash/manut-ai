// @vitest-environment jsdom
// What the side menu lists of a runtime that gives the team's work beside the chats, as the connected one does (item 383c4c), drawn in a
// page over the store: a request stands there once, as the chat it was asked in. menu.test.ts has the rules of the list.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { setLang } from "../i18n";
import { getStore } from "../state/store";
import type { ThreadRow } from "../threads/types";
import { getRowMarks, setRowMarks, threadRowKey } from "./rows";
import { Sidebar } from "./Sidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const now = () => Date.now() / 1000;
const DAY = 24 * 60 * 60;
const row = (thread: string, title: string, kind: "chat" | "task", last: number, more: Partial<ThreadRow> = {}): ThreadRow => ({
  thread, title, cwd: "", started_at: last, last, running: false, needs: false, message_count: 2, kind, ...more,
});
/** The list as it is drawn: each group's name, then its rows'. */
const listed = () => [...host.querySelectorAll<HTMLElement>(".sb-h[id^='menu-'], .rec")].map((n) => n.title || n.textContent);
const give = (rows: ThreadRow[]) => act(async () => getStore().dispatch({ type: "threads", bot: "buddy", threads: rows }));

beforeEach(async () => {
  setLang("en");
  await getStore().actions.init();
  getStore().actions.firstRunEnd();
  // no row of the test before: the store keeps the latest time it knew of one, and the menu would mark a quiet one as it is drawn
  await give([]);
  setRowMarks({});
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Sidebar />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setRowMarks({});
});

it("lists a request once, as its chat, though the work it started runs, waits for the person or is done", async () => {
  const asked = row("chat-1", "Reply to the 3 customers", "chat", now());
  for (const state of [{ running: true }, { needs: true }, {}]) {
    await give([row("worker-task-1", "Replies to 3 customers", "task", now() + 1, state), asked]);
    expect(listed()).toEqual(["Today", "Reply to the 3 customers"]);
  }
});

it("says there is no chat yet while there is only the team's work", async () => {
  await give([row("worker-task-1", "Replies to 3 customers", "task", now())]);
  expect(host.querySelector('[data-testid="menu-chats-empty"]')?.textContent).toBe("No chats yet. New chat starts one.");
});

it("puts a quiet chat away by itself and leaves no mark on the team's work, which the list does not have", async () => {
  await give([row("worker-task-1", "Replies to 3 customers", "task", now() - 9 * DAY), row("chat-1", "Reply to the 3 customers", "chat", now() - 9 * DAY)]);
  expect(Object.keys(getRowMarks())).toEqual([threadRowKey("buddy", "chat-1")]);
  expect(listed()).toEqual(["Done for now", "Reply to the 3 customers"]);
});
