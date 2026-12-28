// A bot's threads, nested under its row in the sidebar: each one a chat you open, not a subtask (tidy, 2026-11-16).
// A rounded card per thread (fill on hover, the open chat's fill when selected, a › on hover), a chat bubble with the
// state as a small badge on its corner (spinner, amber dot, check, x; idle has none), two lines: title and the time of
// its last activity / who said the last thing ("Kami: …", "You: …"), what it is doing now, or the question it asks.
// A thin rail from the bot's avatar with a short rounded elbow into each card keeps the hierarchy (owner, 2026-11-15).
// Two levels only: bot > thread. Hover shows x, which asks first (ConfirmRemove), then stops and archives the thread.
// No "+ New thread" line under the cards (owner, 2026-11-19: a line that is always there under the bot is too much;
// it reversed 2026-11-18). A new thread opens from the bot row's + on hover, its right-click menu, or ./chat.

import { asksIn, type AppState } from "../state/store";

import { threadStatus, turnRuns, type ThreadStatus } from "./status";
import { threadKey, type ThreadRow } from "./types";

import "./threads.css";

/** A thread's state from what the store holds: its chat (turn, last turn, open asks) and the bridge's list row. */
export function rowStatus(state: AppState, bot: string, row: ThreadRow): ThreadStatus {
  const key = threadKey(bot, row.thread);
  const chat = state.chats[key];
  const asks = asksIn(state, key).length;
  return threadStatus({
    running: turnRuns(chat, row.running),
    asks: chat ? asks : row.needs ? 1 : 0,
    lastOutcome: chat?.lastTurn?.outcome ?? null,
  });
}
