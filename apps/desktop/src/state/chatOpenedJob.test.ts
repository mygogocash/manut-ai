// A reopened chat keeps what its answers say about the job they are about (item 325; CodeRabbit on #527): the draft card names the
// writer when the chat is someone else's, so `who` must survive the conversion from the runtime's message to the chat's row.
import { expect, it } from "vitest";
import { initialState, reduce } from "./store";
import type { MessageItem } from "./types";

const T0 = 1_800_000_000_000;

it("keeps who wrote the draft on the row a reopened thread shows, beside its id and draft", () => {
  const res = {
    session_id: "t-1",
    messages: [{ id: "t-1:draft", role: "assistant" as const, text: "Nam's draft", ts: T0 / 1000, job: { id: "t-1", draft: true, who: "Nam" } }],
    running: false,
    model: "",
    provider: "",
    reasoning: "",
  };
  const s = reduce(initialState(), { type: "chat.opened", bot: "fold:manut:t-1", res, now: T0 });
  expect((s.chats["fold:manut:t-1"].items[0] as MessageItem).job).toEqual({ id: "t-1", draft: true, who: "Nam" });
});
