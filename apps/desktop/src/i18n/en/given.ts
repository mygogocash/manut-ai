export const given = {
  // The line in a chat with Manut where a request was given to a member of the team, and under it how the work stands (item 383c3a,
  // src/chat/given/). {lead} is Manut and {who} the member: in given.to both are drawn with their faces, and {who} opens the member. Each of
  // them stands alone in its line, so none ends with a full stop.
  "given.to": "{lead} gave this to {who}",
  "given.working": "{who} is working on it",
  "given.asks": "{who} needs your answer",
  "given.drafted": "{who}'s draft is ready",
  "given.done": "{who} is done",
  "given.failed": "{who} couldn't finish this",
  "given.unconfirmed": "We couldn't confirm whether this went out",
  "given.stopped": "Stopped. Nothing was sent",
  // the connection is gone, the server is in trouble, or the jobs could not be read: true of all three
  "given.lost": "Can't see what {who} is doing right now",
  // the service pruned finished run history older than 30 days (item 383h)
  "given.pruned": "Work details older than 30 days are no longer kept",
  "given.why": "See why",
};
