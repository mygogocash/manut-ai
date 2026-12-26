/// The most of everything the mail holds, and what happens at each limit. OpenBot's own figures are named where they differ.

/// The longest id of a member, a person or a turn, and the longest key, in UTF-16 units (OpenBot's 128).
export const MAX_ID_CHARS = 128;
/// The longest id of a workspace, as the live service allows it.
export const MAX_WORKSPACE_ID_CHARS = 256;

/// The longest message, in characters (code points, so a Thai letter counts as any other). It is the longest answer a chat
/// keeps, so whatever a member can write in a chat it can also hand to a colleague (OpenBot allows 100,000). A longer
/// question is refused, so its writer can shorten it. A longer answer is cut and marked, because the one who asked must
/// hear back.
export const MAX_TEXT_CHARS = 32_000;

/// The most people one message goes to. Each of them is a run the workspace pays for (OpenBot allows 32). More is refused.
export const MAX_RECIPIENTS = 10;

/// How many times members may write to each other in one talk before a person has to say something in it. A message to
/// three members counts three times, and answers count too. A question past the limit is refused. An answer is always let
/// through, since it only ends what a counted question began: so for each word from a person a talk grows by at most twice
/// this many. OpenBot has no such limit, and there two members can go round in circles at the owner's cost.
export const MAX_UNATTENDED = 20;

/// The most copies of messages a workspace's mail keeps. Past it the oldest talks that are over make room, each of them
/// whole, and when none is over the next message is refused. An answer is let in even then, so the most there can ever be
/// is twice this: one answer for each copy of a question. `test/limits.test.ts` holds the record at that size under the
/// 2 MB that one stored value may safely take.
export const MAX_DELIVERIES = 500;

/// The most messages one reading hands back, the newest or the next to be read.
export const MAX_LISTED = 100;

/// The most members whose queue is held at one time (OpenBot's limit on helpers).
export const MAX_PAUSED = 100;
