// Settings › Sharing and access, "What this machine is for" (item 278e; docs/multi-machine.md, part 14): the machine's own say, for every
// device that reaches it, of what new work it takes on from afar. A role narrows and is not a permission, so no word here promises more
// than a connection's level allows. The design's own sentences are `role.gone` and `role.allGone`.
export const role = {
  "role.title": "What this machine is for",
  "role.hint": "Chosen here, for every device that reaches this machine. It narrows the new work this machine takes on from afar and never gives a device more than its level allows.",
  "role.any": "Anything",
  "role.projects": "These projects only",
  "role.named": "Only when picked by name",
  "role.any.hint": "New work from afar may start in any project on this machine. This is how every machine works until you choose.",
  "role.projects.hint": "New work from afar starts only in the projects ticked below, at most {n}. Work already running is not changed.",
  "role.named.hint": "This machine reports this choice to paired devices. The choice does not restrict new work from afar in this build.",
  "role.pick": "Projects this machine is for",
  "role.pick.empty": "Tick the projects this machine is for. Until you do, nothing starts here from afar.",
  "role.pick.none": "This machine lists no projects yet. Open a project in Manut AI first.",
  "role.pick.max": "At most {n} projects. Untick one to choose another.",
  "role.gone": "{name} is no longer on this machine.",
  "role.allGone": "None of these projects is on this machine now. Choose again.",
  "role.reading": "Reading this machine's projects...",
  "role.readFailed": "Could not read this machine's projects.",
  "role.retry": "Retry",
  "role.failed": "Could not keep this choice. It stays as it was.",
};
