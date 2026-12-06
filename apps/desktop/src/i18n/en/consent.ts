export const consent = {
  // Settings › Permission, the workspace's consent to cloud work, for the workspace's owner (src/pages/ConsentPane.tsx,
  // src/pages/consent.ts, src/runtime/http/consent.ts, src/runtime/mock/consent.ts)
  "consent.nav": "Permission",
  "consent.loading": "Reading the permission…",
  "consent.retry": "Try again",
  "consent.on": "Allowed on {day}.",
  "consent.off": "Taken back on {day}.",
  "consent.never": "Not allowed yet.",
  "consent.err.ownerOnly": "Only the workspace's owner sees or changes this permission.",
  "consent.err.noShop": "You are not in a workspace yet, so there is no permission to give.",
  "consent.err.unavailable": "The permission could not be read. Try again in a moment.",
  "consent.err.unknown": "No reply from the API, and the permission could not be read again, so it may have changed. Try again in a moment.",
  "consent.err.unreadable": "The answer was not one this version of the app can read, so the permission is not shown.",
  // The approval link's own words (apps/web/src/approve/strings.ts), as the owner decided on 3 Dec 2026. The link has them in
  // English only, so every language has them in English until the owner has them translated.
  "consent.title": "Allow Manut AI to send messages for {shop} on LINE",
  "consent.intro": "{member} writes replies to {shop}'s customers. Before the first one goes out, Manut AI needs your permission to send messages from your LINE account.",
  "consent.pointApproved": "Only replies you approve are sent, from {shop}'s LINE account.",
  "consent.pointOnce": "You give this permission once.",
  "consent.allowing": "Allowing",
  "consent.notNow": "Not now",
  "consent.takeBack": "Take it back",
  // a workspace the runtime lists with no name (Practice's own, before the first-run setup names it), inside the words above
  "consent.yourShop": "your workspace",
  // The one sentence the link does not have: what taking the permission back does, as the API does it (item 232, for the owner)
  "consent.takeBackEffect": "If you take it back, Manut AI stops working for {shop} in the cloud: nothing new starts, work already under way stops at its next step, replies waiting for you cannot be sent until you allow it again, and a reply already being sent still arrives.",
};
