import type { FeatureFlag } from "../../api";

/// The Switches page (SwitchesView.tsx): every capability's kill switch, in the order the pilot turns them on
/// (docs/turning-on.md, "Turning on for Cohort A"). Each row says in one line what turning it on lets happen, and shows the
/// API's own name for it, which the docs use.
export const switchesWords = {
  nav: "Switches",
  title: "Switches",
  intro:
    "Every capability is off until it is turned on here. A switch acts at once, for every workspace on this API, with no deploy. " +
    "Each workspace's owner still has their own say: their consent, and their approval of every send. Turning a switch off " +
    "stops that work at once, which is how to halt it in a hurry.",
  rows: [
    { flag: "buddyChat", name: "Manut's chat",
      does: "Owners write to Manut from the app. Each message is one model call billed to the workspace's monthly cap, and " +
        "Manut answers only once the model key is set." },
    { flag: "officeCloud", name: "Cloud work",
      does: "The team works for workspaces in the cloud: Nam, Pim and Ton's drafts, routines' runs, and every decision an owner " +
        "makes on a reply link. Each workspace's consent to cloud work still applies." },
    { flag: "officeExternalWrites", name: "Writes that leave the app",
      does: "A reply sent on LINE, a form submitted, a sheet appended: each only after its owner approves it, and only once." },
    { flag: "officeInbound", name: "Messages in",
      does: "Customers' LINE messages reach each workspace's team. While it is off, LINE's deliveries are refused, and " +
        "so is the Verify button in LINE's console." },
    { flag: "ownerLine", name: "Owner messages on LINE",
      does: "Manut AI's own LINE account sends each linked owner a card for every reply waiting for them, and a morning " +
        "brief. While it is off, nothing is sent and link codes get no answer. Set Manut AI's LINE account first." },
    { flag: "officeRoutines", name: "Routines",
      does: "Routines run on their schedules. While it is off, each run is noted as skipped." },
    { flag: "stripePayments", name: "Stripe payment links",
      does: "The Pilot gate page makes a Stripe page for a workspace's subscription, paid by PromptPay or card, and Stripe's " +
        "confirmations are recorded as payments. Set Stripe's two keys first. The slip form works either way." },
    { flag: "shopFeed", name: "Live feed",
      does: "A connected desktop sees a change at a workspace within seconds, instead of at its next read a minute later." },
    { flag: "chatJobs", name: "Jobs asked for in the chat",
      does: "What an owner asks for in Manut's chat is read into one job, and the team member whose work it is starts on it. " +
        "The team only prepares: anything sent or posted still asks first. Each reading is one more small model call billed to " +
        "the workspace's monthly cap, and so is the job. Needs Manut's chat and Cloud work on too." },
    { flag: "artifactLinks", name: "Artifact links",
      does: "Pages published as links that anyone with the link can open. Needs ARTIFACT_ORIGIN set as well." },
    { flag: "skillLinks", name: "Skill links",
      does: "Bundles of coding agent skills published as links. Needs Artifact links on too." },
    { flag: "chatLinks", name: "Chat links",
      does: "Read-only copies of a chat, shared as links that anyone with the link can open for seven days." },
    { flag: "officeSharing", name: "Sharing",
      does: "Release 4's sharing (OFC-21): people scoped, invited or shown shared work. Off until the owner opens Release 4." },
    { flag: "reports", name: "Problem reports",
      does: "People using the app can send scrubbed problem reports to the Manut team without signing in. While it is off, " +
        "POST /v1/reports answers 404, GET /v1/health reports it as off, and nothing is stored. Off until the owner " +
        "approves the privacy and consent wording and opens problem reports." },
  ] as const satisfies readonly { flag: FeatureFlag; name: string; does: string }[],
  on: "On",
  off: "Off",
  turnOn: "Turn on",
  turnOff: "Turn off",
  turnOnLabel: (name: string) => `Turn on ${name}`,
  turnOffLabel: (name: string) => `Turn off ${name}`,
  askOn: (name: string) => `Turn on ${name}?`,
  askOff: (name: string) => `Turn off ${name}?`,
  onNote: "It takes effect at once, for every workspace on this API.",
  offNote: "What it allows stops at once. Nothing already done is undone.",
  keep: "Keep it as it is",
  turning: "Turning",
  changed: (name: string, on: boolean) => `${name} is ${on ? "on" : "off"} now.`,
  loading: "Reading the switches",
  /// A row's state while the switches are being read again, and once a read has failed: never the last read's on or off.
  reading: "Reading",
  notRead: "Not read",
  unread: (why: string) =>
    `The switches could not be read again, so none is shown as on or off until they are. ${why}`,
  readAgain: "Read again",
  anotherKey: "Enter another key",
  tryAgain: "Try again",
  refresh: "Refresh",
} as const;
