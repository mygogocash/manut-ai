import { listOf, moneyText } from "./helpers";

/// The Shops overview: every pilot shop on one page, from the routes the console already reads (the shop list, the pilot
/// gate, each shop's model spend and its audit log), with a link to each of the shop's other pages. A part that could not
/// be read is said so, with the shop it belongs to, and is never left out in silence.
export const shopsWords = {
  nav: "Workspaces",
  title: "Workspaces",
  intro:
    "Every pilot workspace at a glance: where its free trial stands, whether it has paid and is active, what its AI team has spent this month against the workspace's cap, and when its audit log last changed. Each row opens that workspace's other pages.",
  refresh: "Refresh",
  tryAgain: "Try again",
  anotherKey: "Enter another key",
  loading: "Loading the workspaces overview",
  noShops: "No workspaces yet.",
  noShopsHint: "Add a workspace with POST /v1/admin/pilot/shops, then connect its LINE account.",
  tableLabel: "Every workspace",
  /// A shop its owner made in the app, with no operator (docs/pilot-api.md, "Making a shop of your own").
  selfServe: "Made by its owner",
  selfServeHelp: "Its owner made it in the app, signed in, with no operator. The pilot gate leaves it out unless an operator adds it.",
  unreadable: "Could not be read",
  nothingRecorded: "Nothing recorded",
  gateFailed: "The pilot gate could not be read, so trials, payments and activity are not shown. Try again.",
  parts: { usage: "model spend", audit: "audit log" },
  shopsFailed: (failures: { name: string; parts: string[] }[]) =>
    `Some workspaces could not be read in full: ${listOf(failures.map((failure) => `${failure.name} (${listOf(failure.parts)})`))}. Try again.`,
  columns: {
    shop: "Workspace",
    trial: "Trial",
    paid: "Paid",
    active: (day: number) => `Active on day ${day}`,
    activeUnknown: "Active",
    spend: "Model spend this month",
    audit: "Audit log last changed",
    open: "Open",
  },
  spendOf: (spentSatang: number, capSatang: number) => `${moneyText(spentSatang)} of ${moneyText(capSatang)}`,
  /// The pages a shop's row opens, in the order its links are laid out.
  open: {
    shop: "Workspace page", drafts: "Drafts", audit: "Audit", memory: "Memory", people: "People", model: "Model spend",
    connections: "Connections", routines: "Routines",
  },
  openLabel: (page: string, shop: string) => `${page} for ${shop}`,
} as const;
