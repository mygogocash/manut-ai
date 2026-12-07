# Item 341g: the phone reads the workspace, the rest

Row 341g of `docs/plan.md` (#571's leftovers): a reply in a task chat, what a feed post opens, and older pages of the feed.
The calls below were made while building it.

| Date | Decision | Why, and what it costs | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | A task chat has a box for the owner; a reply goes to `POST /v1/web/chat/messages` with `{ shop, thread, text }`, once, and never again by the client or the page | It is the same route the Manut tab sends through, and the API already takes a task thread id. A write's 401 is shown as it came (341f), so nothing is sent twice | Claude | Remove `chatSend` and the box in `CloudChatPage` |
| 7 Dec 2026 | A reply with no answer is said as "We couldn't confirm this was sent", not as "Didn't send"; the words stay in the box and nothing is retried | The request may have been written whose answer was lost (CodeRabbit rule 7). Cost: the person may have to look at the chat to know | Claude | Treat `unknown` as `unavailable` |
| 7 Dec 2026 | A reply's answer is added by message id only when it names the chat that was written to; otherwise the chat is read again | A mismatched or unreadable 200 is still a write, so showing nothing would hide it, and trusting a message of another chat would show it in the wrong one | Claude | Always append |
| 7 Dec 2026 | A reply and an earlier-page read of the same chat never run together | Each ends by replacing the messages held, as for the lifelong conversation (341e) | Claude | Merge results instead |
| 7 Dec 2026 | Two refusals are added for a task chat: `thread_full` (409) and `thread_gone` (404 `thread_not_found`) | The lifelong conversation's `refusalOf` has no word for them, and `/app/`'s lifted rules stay as they were | Claude | Fold them into `unavailable` |
| 7 Dec 2026 | A post opens by its kind: a job to the Manut tab, a routine to More, an app page to Settings; where the host has no Settings the post is read only | The phone has no page for one job or one routine, and the API's `opens` ids name a job or a routine, not a chat. Taking a job id for a chat id would open the wrong thing. The ids are not kept at all, only the kind. Cost: a tap does not land on the exact job | Claude | `destinationOf` in `cloud/reads.ts` |
| 7 Dec 2026 | The feed card shows five posts, and Show earlier updates shows five more of those held, reading the next page only when all held are on screen | One page is 50 posts; showing them all at once would push Home's other cards off the screen | Claude | `FEED_SHOWN` in `CloudPages.tsx` |
| 7 Dec 2026 | The phone holds at most 200 posts (`FEED_HOLD_MAX`), as many as the API keeps; a page with nothing new, or reaching the limit, ends the walk | A cursor that only repeats must not loop, and a page beyond what the API keeps has nothing to add | Claude | Remove the check in `readEarlierFeed` |
| 7 Dec 2026 | An older feed page read is dropped if the workspace, load or screen changed, and one is read at a time; a failure keeps the posts and the cursor and says so | CodeRabbit's rules 1 and 2 | Claude | None |
