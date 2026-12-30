// What a deliberate sign-out clears on this computer (item 377; the owner, 15 Dec 2026, docs/decisions/2026-12-15-owner-answers.md): a person
// who signs out on purpose leaves nothing half done here. A session that only ran out while the person was away keeps its typing, as the
// redesign draws ("Signed out while away: Typing is kept.", docs/design/redesign/flows/account.md), so this runs when the person presses
// Sign out and when they delete their account, and for no other end of a session (runtime/http/session.ts `onSignOut` says which, and
// docs/decisions/377-signout-clears-drafts.md why).
//
// One function, for which no screen has to be open (CodeRabbit standard, "Sign-out clears everything, once"): it stops what is under way
// first, then empties every place that keeps part of a message not sent, then has the screens show it. It clears every workspace's words
// and the coding chats', not only the signed-out account's: drafts are kept by workspace and chat, and nothing says whose words a draft
// holds, while the account's list of workspaces can be empty or old at the moment of a sign-out (offline, or not read yet).
import { forgetCarried } from "../chat/box/carry";
import { forgetWaiting } from "../chat/box/later";
import { forgetReplyDestinations } from "../chat/box/replyDestination";
import { forgetRetryFiles } from "../chat/parts/retryFiles";
import { snapshotCleared } from "../computer/snapshot";
import { onSignOutOnPurpose } from "../runtime/http";
import { getStore } from "../state/store";
import { laneCleared } from "../sessions/windowHeld";
import { resetHeld } from "../tasks/pullNotes";
import { clearAnswers } from "./answers";
import { announceDraftGen, raiseDraftGen } from "./draftScope";
import { forgetDrafts } from "./drafts";
import { forgetResumeDrafts } from "./resumeBoot";
import { forgetStash } from "./stash";
import { clearDisputeSessionState } from "../disputes/reminders";
import { clearTeamReportsOnSignOut } from "../report/teamReportStore";

/** Clears what was half done on this computer, in this order:
 *
 *  1. What is under way writes nothing from now on (`draftGen` and `clearAnswers`): a send, a Set aside, a read of a draft's files, a Bring,
 *     a thread's removal, a window snapshot, a message sent when a limit reset or an approval answer that ends later puts back no words,
 *     no files and no "answered today" count, whichever box or chat it would have reached. The shell is told too (computer/snapshot.ts
 *     `snapshotCleared`), so a window it is reading for a press of the snapshot's key, the person's who pressed it, is never handed to
 *     this page; one it handed over before it heard is dropped here. The shell gives the sign-out a number of its own, which the page
 *     takes up, and no press is opened until it has. And the shell refuses from now on every send of the lane window open now and forgets
 *     the messages a lane's own window held for main (sessions/windowHeld.ts `laneCleared`), so none is taken for a later sign-in; one
 *     this page took before is settled not sent.
 *  2. Every place that keeps part of a message not sent is emptied: each chat's draft, its mark and its unsent files' words (app/drafts.ts);
 *     the Drafts list of every workspace with the saved copies of its files, the draft whose Undo is offered, the drafts handed to a chat,
 *     the files that wait in memory for a box (app/stash.ts), and the files kept for Try again after a refused send
 *     (chat/parts/retryFiles.ts); the chips each box carries (chat/box/carry.ts), the reply
 *     destinations carried from Find (chat/box/replyDestination.ts), and the notes on a pull request that wait for its lane's
 *     box (tasks/pullNotes.ts); the messages each chat holds to send after its running answer, and the
 *     words waiting for a box (the store, `drafts.cleared`); the messages coding chats keep to send when a limit resets (chat/box/later.ts);
 *     and the draft parts of the restart snapshot, written again at once (app/resumeBoot.ts).
 *     The separate log of answers already given (app/answers.ts) is cleared for every workspace too.
 *  3. What is shown follows: every box is made again, empty, with none of its file chips, folders or other chips (chat/parts/Composer.tsx
 *     keys its box by `draftGen`), and a lane in a window of its own is given back to main (windows/owner.ts puts `draftGen` in its scope).
 *
 *  A second run (for example confirming Sign out on another Settings page while the first waits on the API) clears again what was typed between the two. `store` is the
 *  app's, or a test's. */
export function clearHalfDone(store: { dispatch(a: { type: "drafts.cleared" }): void } = getStore()): void {
  raiseDraftGen();
  snapshotCleared();
  laneCleared();
  clearAnswers();
  store.dispatch({ type: "drafts.cleared" });
  forgetDrafts();
  forgetStash();
  forgetRetryFiles();
  forgetCarried();
  forgetReplyDestinations();
  resetHeld();
  forgetWaiting();
  forgetResumeDrafts();
  clearDisputeSessionState();
  clearTeamReportsOnSignOut();
  announceDraftGen();
}

let started = false;

/** Once per page load, in main (windows/main.tsx): a deliberate sign-out, from whichever screen, runs `clearHalfDone` before it waits on the
 *  API (runtime/http/index.ts `onSignOutOnPurpose`). */
export function startSignOutClear(): void {
  if (started) return;
  started = true;
  onSignOutOnPurpose(() => clearHalfDone());
}
