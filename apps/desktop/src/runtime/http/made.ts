// What the team made, on the connected runtime (item 237q; runtime/made.ts). It reads nothing new: the drafts are the ones the read
// of the viewed workspace already holds (shop.ts, a task's newest `draft`), from the same tasks the activity log lists
// (`shownTasks`, so Show older brings older ones in here too, and a helper sees exactly the tasks their own read of the workspace
// shows them). A member's post draft is a post; the daily summary a member writes for the owner is a file. A reply's draft is a
// message to one customer, private, and stays in the activity log only: it is not something the team made to keep.
//
// The API keeps no page, sheet or other file a member made yet (docs/decisions/237q-artifacts-all.md), so those kinds are named
// `missing`, and the page says so beside the public links it lists as before, rather than show an empty filter as if the team had
// made none.
import { MADE_KINDS, type MadeItem, type MadeKind, type MadeStatus } from "../made";
import { shownTasks } from "./older";
import type { ShopSnapshot, ShopTask } from "./shop";
import { memberOf, taskRunning, TEAM, titleOf } from "./view";

/** A draft's job, as the kind of thing it is; a job not here is not listed. */
const KIND_OF_DRAFT: Readonly<Record<string, MadeKind>> = { post: "post", daily_summary: "file" };

/** The kinds the API keeps nowhere yet. */
export const CONNECTED_MISSING: readonly MadeKind[] = MADE_KINDS.filter((k) => !Object.values(KIND_OF_DRAFT).includes(k));

/** A task's draft as an item, or null for a task with no draft of a kind listed. A task still running is `making`, and its draft so
 *  far is shown; a finished one waits for the owner, since a member here drafts and never sends. Its chat is Manut's, where the
 *  task's thread is, with the job beside it. */
function itemOf(task: ShopTask, nowMs: number): MadeItem | null {
  const draft = task.draft;
  const kind = draft ? KIND_OF_DRAFT[draft.job] : undefined;
  if (!draft || !kind || draft.at === null || draft.text === "") return null;
  const status: MadeStatus = taskRunning(task, nowMs) ? "making" : "draft";
  return {
    id: `${task.id}:draft`,
    kind,
    title: titleOf(task),
    who: draft.member || memberOf(task),
    at: draft.at / 1000,
    status,
    body: { format: kind === "post" ? "text" : "markdown", text: draft.text },
    chat: { bot: TEAM, job: task.id },
  };
}

/** Every item the read of the viewed workspace holds, in no order (`pageOf` sorts). */
export function madeOf(s: ShopSnapshot, nowMs: number): MadeItem[] {
  return shownTasks(s).flatMap((task) => itemOf(task, nowMs) ?? []);
}
