export const daemon = {
  // the card for a terminal helper that cannot reach Apple's certificate service (item 153i, src/terminal/HelperCard.tsx)
  "daemon.degraded.title": "Terminals started before cannot reach Apple's certificate service",
  "daemon.degraded.body": "Tools such as gh and Codex fail their checks in them. New terminals run in the app and work. Nothing is ended unless you press Restart.",
  "daemon.degraded.ends": "Restart ends what is running in them now, and their screens are lost. New terminals then start in a fresh helper.",
  "daemon.degraded.restart.one": "Restart this terminal",
  "daemon.degraded.restart.many": "Restart these {n} terminals",
  "daemon.degraded.busy": "Restarting...",
  "daemon.degraded.done": "Ended {n}. New terminals start in a fresh helper.",
  "daemon.degraded.changed": "The number changed to {n}, so nothing was ended. The button now names the new number.",
  "daemon.degraded.left": "{n} did not end in time and are still running. Nothing else was changed.",
  "daemon.degraded.failed": "Could not restart the helper. If terminals are still running, they are shown here.",
};
