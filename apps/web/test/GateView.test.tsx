import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, isAwaitingOwner, type CheckoutLink, type FeatureFlags, type GateShop, type PilotApi, type PilotGate,
  type SubscriptionPayment } from "../src/api";
import { createFakeApi } from "../src/api/fake";
import { GateView } from "../src/ops/GateView";
import { OpsConsole } from "../src/ops/OpsConsole";
import { readOperatorKey } from "../src/ops/operatorKey";
import { renderWithApi, stubApi } from "./helpers";

const RULES = { trialDays: 14, priceSatang: 49900, activeWindowDays: 7 };

function shop(overrides: Partial<GateShop> & Pick<GateShop, "tenant" | "name">): GateShop {
  return { trialStartedAt: null, day: null, trialEnded: false, paid: false, paidSatang: 0, activeOnDay14: "not_yet",
    ...overrides };
}

// Measured at 10:00 in Bangkok on 22 December 2026.
const NORTHLIGHT = shop({ tenant: "t1", name: "Northlight Studio", trialStartedAt: "2026-12-07T03:00:00.000Z", day: 16,
  trialEnded: true, paid: true, paidAt: "2026-12-21T05:00:00.000Z", paidSatang: 49900, activeOnDay14: "yes",
  lastDecisionAt: "2026-12-20T08:00:00.000Z" });
const SABAI_TEA = shop({ tenant: "t2", name: "Willow Tutoring", trialStartedAt: "2026-12-06T03:00:00.000Z", day: 17,
  trialEnded: true, paidSatang: 25000, activeOnDay14: "no", lastDecisionAt: "2026-12-09T08:00:00.000Z" });
const SOM_TAM = shop({ tenant: "t3", name: "Som Tam Nua", trialStartedAt: "2026-12-14T03:00:00.000Z", day: 9,
  lastDecisionAt: "2026-12-22T02:00:00.000Z" });
const KANOM_JEEN = shop({ tenant: "t4", name: "Kanom Jeen" });

function gateOf(shops: GateShop[], cohort: PilotGate["cohort"]): PilotGate {
  return { asOf: "2026-12-22T03:00:00.000Z", rules: RULES, shops, cohort };
}

const measure = (count: number, percent: number | null, thresholdPercent: number, met: boolean) =>
  ({ count, percent, thresholdPercent, met });

function renderGate(gate: PilotGate | (() => Promise<PilotGate>), onForget = () => {}) {
  const getGate = vi.fn(typeof gate === "function" ? gate : () => Promise.resolve(gate));
  const api = stubApi({ getGate, listSubscriptionPayments: () => Promise.resolve([]) });
  renderWithApi(<GateView onForget={onForget} />, api);
  return { getGate };
}

/// Each body row of the cohort table: the shop, then its cells, as an operator reads them.
function tableRows(): string[][] {
  const table = screen.getByRole("table", { name: "Workspaces" });
  return within(table).getAllByRole("row").slice(1).map((row) => [
    within(row).getByRole("rowheader").textContent ?? "",
    ...within(row).getAllByRole("cell").map((cell) => cell.textContent ?? ""),
  ]);
}

describe("the Pilot gate view", () => {
  it("shows the two shares against their lines and every workspace's trial, payment and activity", async () => {
    renderGate(gateOf([NORTHLIGHT, SABAI_TEA, SOM_TAM, KANOM_JEEN], { counted: 2, paid: measure(1, 50, 25, true),
      active: measure(1, 50, 50, true), status: "on_track" }));

    expect(await screen.findByText("On track")).toBeTruthy();
    expect(screen.getByText("Both shares are at or above their lines, counting 2 workspaces.")).toBeTruthy();
    expect(screen.getByText(/Phase 1 passes when at least 25% of workspaces pay ฿499 after their 14 free days, and at least 50% are still active on day 14\./)).toBeTruthy();

    const paid = screen.getByRole("region", { name: "Paid ฿499" });
    expect(within(paid).getByText("50%")).toBeTruthy();
    expect(within(paid).getByText("1 of 2 workspaces.")).toBeTruthy();
    expect(within(paid).getByText("At or above 25%")).toBeTruthy();
    const active = screen.getByRole("region", { name: "Active on day 14" });
    expect(within(active).getByText("50%")).toBeTruthy();
    expect(within(active).getByText("At or above 50%")).toBeTruthy();
    expect(within(active).getByText("The owner decided a reply in the 7 days up to and including day 14.")).toBeTruthy();

    expect(screen.getByText("2 of 4 counted")).toBeTruthy();
    const table = screen.getByRole("table", { name: "Workspaces" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Workspace", "Trial started",
      "Today", "Paid", "Active on day 14", "Owner's last decision"]);
    expect(tableRows()).toEqual([
      ["Northlight Studio", "7 December", "Day 16 Trial ended", "Paid 21 December", "Yes", "20 December 15:00"],
      ["Willow Tutoring", "6 December", "Day 17 Trial ended", "฿250 of ฿499", "No", "9 December 15:00"],
      ["Som Tam Nua", "14 December", "Day 9 of 14", "Not yet", "Not yet", "09:00"],
      ["Kanom Jeen", "Not started", "Starts when LINE is connected", "Not yet", "Not yet", "None yet"],
    ]);
    // No shop was left out (and an API from before shops were left out sends no list): nothing to name.
    expect(screen.queryByRole("region", { name: "Left out of the count" })).toBeNull();
  });

  it("lists a workspace its owner made in the app as not counted, past its day 14 and paid, and says when an operator added one", async () => {
    const own = shop({ tenant: "t5", name: "Khao Hom", trialStartedAt: "2026-12-07T03:00:00.000Z", day: 16, trialEnded: true,
      paid: true, paidAt: "2026-12-21T05:00:00.000Z", paidSatang: 49900, activeOnDay14: "yes", selfServe: true, inCohort: false });
    const added = shop({ tenant: "t6", name: "Baan Fon", selfServe: true, inCohort: true });
    renderGate(gateOf([NORTHLIGHT, own, added], { counted: 1, paid: measure(1, 100, 25, true), active: measure(1, 100, 50, true),
      status: "on_track" }));
    expect(await screen.findByText("1 of 3 counted")).toBeTruthy();
    const rows = tableRows();
    expect(rows[0]![0]).toBe("Northlight Studio");
    expect(rows[1]![0]).toBe("Khao HomMade by its ownerNot counted: its owner made it in the app, and no operator has added it. Its team waits until one doesCount it");
    expect(rows[2]![0]).toBe("Baan FonMade by its ownerCounted: an operator added itLeave it out");
    // A shop an operator made has nothing to add or leave out.
    expect(screen.queryByRole("button", { name: "Count Northlight Studio in the pilot gate" })).toBeNull();
  });

  it("counts a workspace its owner made when the operator adds it, reads the gate again, and says so when the change fails", async () => {
    const own = shop({ tenant: "t5", name: "Khao Hom", selfServe: true, inCohort: false });
    const left = gateOf([own], { counted: 0, paid: measure(0, null, 25, false), active: measure(0, null, 50, false),
      status: "not_enough_data" });
    const added = gateOf([{ ...own, inCohort: true }], left.cohort);
    const getGate = vi.fn().mockResolvedValueOnce(left).mockResolvedValue(added);
    const setGateCohort = vi.fn().mockRejectedValueOnce(new ApiError(503, "shop_unavailable")).mockResolvedValue({ tenant: "t5", counted: true });
    renderWithApi(<GateView onForget={() => {}} />, stubApi({ getGate, setGateCohort, listSubscriptionPayments: () => Promise.resolve([]) }));
    fireEvent.click(await screen.findByRole("button", { name: "Count Khao Hom in the pilot gate" }));
    expect(await screen.findByText("Khao Hom could not be changed. Try again.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Count Khao Hom in the pilot gate" }));
    expect(await screen.findByRole("button", { name: "Leave Khao Hom out of the pilot gate" })).toBeTruthy();
    expect(setGateCohort.mock.calls).toEqual([["t5", true], ["t5", true]]);
    expect(getGate).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Counted: an operator added it")).toBeTruthy();
  });

  it("counts a workspace its owner made only once an operator adds it, in practice as on the API", async () => {
    const { pilotGate } = await import("../src/api/gate");
    const ended = { name: "Khao Hom", trialStartedAt: "2026-12-07T03:00:00.000Z", decisions: ["2026-12-18T05:00:00.000Z"],
      subscriptionPayments: [] };
    const now = Date.parse("2027-01-10T03:00:00.000Z");
    const left = pilotGate([{ tenant: "t1", ...ended }, { tenant: "t2", ...ended, selfServe: true }], now, []);
    expect(left.shops.map((one) => [one.selfServe, one.inCohort])).toEqual([[undefined, true], [true, false]]);
    expect(left.cohort.counted).toBe(1);
    expect(pilotGate([{ tenant: "t2", ...ended, selfServe: true, addedToCohort: true }], now, []).cohort.counted).toBe(1);
  });

  it("leaves a workspace out from its owner's yes to deleting it and names it, in practice as on the API", async () => {
    const { pilotGate } = await import("../src/api/gate");
    const ended = { trialStartedAt: "2026-12-07T03:00:00.000Z", decisions: ["2026-12-18T05:00:00.000Z"],
      subscriptionPayments: [] };
    const now = Date.parse("2027-01-10T03:00:00.000Z");
    const shops = [{ tenant: "t1", name: "Northlight Studio", ...ended }, { tenant: "t2", name: "Willow Tutoring", ...ended }];
    expect(pilotGate(shops, now, []).cohort.counted).toBe(2);
    // Willow Tutoring is still being deleted, so its records are still read; Khao Hom's deletion finished and it is gone.
    const gate = pilotGate(shops, now, [
      { tenant: "t2", name: "Willow Tutoring", confirmedAt: "2027-01-08T03:00:00.000Z" },
      { tenant: "t3", name: "Khao Hom", confirmedAt: "2027-01-02T03:00:00.000Z", deletedAt: "2027-01-02T03:00:04.000Z" },
    ]);
    expect(gate.shops.map((one) => one.tenant)).toEqual(["t1"]);
    expect(gate.cohort.counted).toBe(1);
    expect(gate.leftOut).toEqual([
      { tenant: "t3", name: "Khao Hom", reason: "deletion_confirmed", confirmedAt: "2027-01-02T03:00:00.000Z",
        deletedAt: "2027-01-02T03:00:04.000Z" },
      { tenant: "t2", name: "Willow Tutoring", reason: "deletion_confirmed", confirmedAt: "2027-01-08T03:00:00.000Z" },
    ]);
  });

  it("names each workspace left out because its owner said yes to deleting it, and why, under the workspaces it counts", async () => {
    const gate = gateOf([NORTHLIGHT, SOM_TAM], { counted: 1, paid: measure(1, 100, 25, true), active: measure(1, 100, 50, true),
      status: "on_track" });
    renderGate({ ...gate, leftOut: [
      { tenant: "t2", name: "Willow Tutoring", reason: "deletion_confirmed", confirmedAt: "2026-12-12T08:00:00.000Z",
        deletedAt: "2026-12-12T08:00:03.000Z" },
      { tenant: "t7", name: "Khao Man Gai", reason: "deletion_confirmed", confirmedAt: "2026-12-21T02:00:00.000Z" },
    ] });

    const left = await screen.findByRole("region", { name: "Left out of the count" });
    expect(within(left).getByText("2 workspaces")).toBeTruthy();
    expect(within(left).getByText(
      "A workspace leaves the count once its owner says yes to deleting its data, even before the deletion finishes. The shares above do not include these workspaces.",
    )).toBeTruthy();
    const items = within(within(left).getByRole("list", { name: "Left out of the count" })).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Willow TutoringDeleted 12 DecemberIts owner said yes to deleting its data on 12 December.",
      "Khao Man GaiDeletion not finishedIts owner said yes to deleting its data on 21 December.",
    ]);
    // They have no row among the shops counted.
    expect(tableRows().map((row) => row[0])).toEqual(["Northlight Studio", "Som Tam Nua"]);
  });

  it("says which share is under its line when the pilot is below the line", async () => {
    renderGate(gateOf([SABAI_TEA], { counted: 1, paid: measure(0, 0, 25, false), active: measure(0, 0, 50, false),
      status: "below_line" }));
    expect(await screen.findByText("Below the line")).toBeTruthy();
    expect(screen.getByText("Paying workspaces are under 25% and workspaces active on day 14 under 50%, counting 1 workspace."))
      .toBeTruthy();
    const paid = screen.getByRole("region", { name: "Paid ฿499" });
    expect(within(paid).getByText("0%")).toBeTruthy();
    expect(within(paid).getByText("0 of 1 workspace.")).toBeTruthy();
    expect(within(paid).getByText("Under 25%")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Active on day 14" })).getByText("Under 50%")).toBeTruthy();
  });

  it("counts nothing until some workspace's day 14 has passed, and shows no share before then", async () => {
    const none = measure(0, null, 25, false);
    renderGate(gateOf([SOM_TAM, KANOM_JEEN], { counted: 0, paid: none, active: { ...none, thresholdPercent: 50 },
      status: "not_enough_data" }));
    expect(await screen.findByText("Not enough data yet")).toBeTruthy();
    expect(screen.getByText("No workspace has reached the end of day 14 yet, so nothing is counted.")).toBeTruthy();
    for (const name of ["Paid ฿499", "Active on day 14"]) {
      const tile = screen.getByRole("region", { name });
      expect(within(tile).getByText("No workspaces yet")).toBeTruthy();
      expect(within(tile).getByText("No workspace has finished its free days.")).toBeTruthy();
      expect(within(tile).queryByText(/^(Under|At or above) /)).toBeNull();
    }
    expect(screen.getByText("0 of 2 counted")).toBeTruthy();
  });

  it("says the gate was not measured rather than show a cohort with a workspace left out, and tries again", async () => {
    let calls = 0;
    const { getGate } = renderGate(() => {
      calls += 1;
      return calls === 1 ? Promise.reject(new ApiError(503, "gate_unavailable")) : Promise.resolve(gateOf([KANOM_JEEN],
        { counted: 0, paid: measure(0, null, 25, false), active: measure(0, null, 50, false), status: "not_enough_data" }));
    });
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /The API could not read every workspace's records, so it did not measure the gate rather than leave a workspace out\./);
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Not enough data yet")).toBeTruthy();
    expect(getGate).toHaveBeenCalledTimes(2);
  });

  it("offers another key when the API refuses this one", async () => {
    const onForget = vi.fn();
    renderGate(() => Promise.reject(new ApiError(403, "forbidden")), onForget);
    expect((await screen.findByRole("alert")).textContent).toMatch(/The API refused the operator key/);
    fireEvent.click(screen.getByRole("button", { name: "Enter another key" }));
    expect(onForget).toHaveBeenCalled();
  });
});

describe("the Pilot gate in the console", () => {
  // Practice mode's world is made at 10:00 in Bangkok on 23 November, Northlight Studio's day 14. A day later its day 14
  // has passed: Fon was active on it but has not paid.
  const MADE = Date.parse("2026-11-23T03:00:00Z");
  const NEXT_DAY = Date.parse("2026-11-24T03:00:00Z");

  /// The console on the Pilot gate, a day after practice mode's world was made.
  async function openGate() {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    let now = MADE;
    const api = createFakeApi({ operatorKey: readOperatorKey, now: () => now, webOrigin: "https://web.test" });
    now = NEXT_DAY;
    const record = vi.spyOn(api, "recordSubscriptionPayment");
    renderWithApi(<OpsConsole />, api);
    const nav = await screen.findByRole("button", { name: "Pilot gate" });
    fireEvent.click(nav);
    expect(await screen.findByText("Below the line")).toBeTruthy();
    const form = screen.getByRole("form", { name: "Record a subscription payment" });
    return { api, record, nav, form };
  }

  it("opens from the side menu on Northlight Studio past its day 14: active, not yet paid, below the line", async () => {
    const { nav, form } = await openGate();
    expect(nav.getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("heading", { level: 1, name: "Pilot gate" })).toBeTruthy();
    expect(screen.getByText("Paying workspaces are under 25%, counting 1 workspace.")).toBeTruthy();
    expect(tableRows()[0]).toEqual(["Northlight Studio", "10 November", "Day 15 Trial ended", "Not yet", "Yes", "23 November 05:18"]);
    // Customers' order payments stay in each shop's PromptPay tab: this form is the shop paying Manut AI.
    expect(screen.queryByRole("tab", { name: "PromptPay" })).toBeNull();
    expect((within(form).getByLabelText("Workspace") as HTMLSelectElement).value).toBe("shop_northlight");
    expect((within(form).getByLabelText("Amount in baht") as HTMLInputElement).value).toBe("499");
    const list = within(form.parentElement!).getByRole("region", { name: "Northlight Studio's payments to Manut AI" });
    expect(await within(list).findByText("None recorded yet.")).toBeTruthy();
  });

  it("records Northlight Studio's payment against a slip, counts it, and refuses the same slip again", async () => {
    const { api, record, form } = await openGate();
    // Nothing leaves without a slip reference and an amount in baht.
    fireEvent.change(within(form).getByLabelText("Amount in baht"), { target: { value: "4.995" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record payment" }));
    expect(within(form).getByText("Write the amount in baht, like 499 or 499.50.")).toBeTruthy();
    expect(within(form).getByText("Write the reference printed on the slip.")).toBeTruthy();
    expect(record).not.toHaveBeenCalled();

    fireEvent.change(within(form).getByLabelText("Amount in baht"), { target: { value: "499" } });
    fireEvent.change(within(form).getByLabelText("Slip reference"), { target: { value: " KB-20261124-0001 " } });
    fireEvent.change(within(form).getByLabelText("Note (optional)"), { target: { value: "KBank 09:41" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record payment" }));
    expect((await within(form).findByRole("status")).textContent).toBe(
      "Recorded ฿499 from Northlight Studio, slip KB-20261124-0001.");
    expect(record).toHaveBeenCalledWith({ tenant: "shop_northlight", amountSatang: 49900, slipRef: "KB-20261124-0001",
      slipNote: "KBank 09:41" });
    const list = within(form.parentElement!).getByRole("region", { name: "Northlight Studio's payments to Manut AI" });
    expect(await within(list).findByText("฿499, slip KB-20261124-0001")).toBeTruthy();
    // The gate measures again: Northlight Studio has paid, and both shares meet their lines.
    expect(await screen.findByText("On track")).toBeTruthy();
    expect(tableRows()[0]?.[3]).toBe("Paid 24 November");

    fireEvent.change(within(form).getByLabelText("Slip reference"), { target: { value: "kb-20261124-0001" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record payment" }));
    expect((await within(form).findByRole("alert")).textContent).toBe(
      "This slip is already recorded for Northlight Studio. Nothing was recorded again.");
    expect(await api.listSubscriptionPayments("shop_northlight")).toHaveLength(1);
  });

  it("leaves Northlight Studio out once Fon says yes to deleting it and names it, never a deletion page's demo workspace", async () => {
    const { api } = await openGate();
    expect(tableRows().map((row) => row[0])).toContain("Northlight Studio");
    const asked = await api.deleteShop({ tenant: "shop_northlight", confirmName: "Northlight Studio" });
    if (!isAwaitingOwner(asked)) throw new Error("expected Fon to be asked first");
    const token = decodeURIComponent(asked.confirmUrl.split("/delete/")[1]!);
    expect(await api.decideDeletion(token, true)).toMatchObject({ state: "deleted" });

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    const left = await screen.findByRole("region", { name: "Left out of the count" });
    expect(within(left).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Northlight StudioDeleted 24 NovemberIts owner said yes to deleting its data on 24 November.",
    ]);
    expect(tableRows().map((row) => row[0])).not.toContain("Northlight Studio");
    // The deletion page's demo links are about copies of Noi Photography, a shop the console never lists.
    expect(within(left).queryByText(/Noi Photography/)).toBeNull();
    // Northlight Studio was the one shop past its day 14, so nothing is counted now, and its payments are no longer offered.
    expect(screen.getByText("Not enough data yet")).toBeTruthy();
    const form = screen.getByRole("form", { name: "Record a subscription payment" });
    expect((within(form).getByLabelText("Workspace") as HTMLSelectElement).value).not.toBe("shop_northlight");
  });

  it("shows each workspace's own payments, and a workspace in the side menu goes back to its own page", async () => {
    const { nav, form } = await openGate();
    fireEvent.change(within(form).getByLabelText("Workspace"), { target: { value: "shop_sabaitea" } });
    const other = within(form.parentElement!).getByRole("region", { name: "Willow Tutoring's payments to Manut AI" });
    expect(await within(other).findByText("None recorded yet.")).toBeTruthy();

    const menu = screen.getByRole("navigation", { name: "Console" });
    fireEvent.click(within(menu).getByRole("button", { name: "Northlight Studio" }));
    // The shop's own page opens on its LINE account: the console has no page of its customers' messages.
    expect(await screen.findByRole("heading", { level: 1, name: "Northlight Studio" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "LINE account" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("region", { name: "Customer messages" })).toBeNull();
    expect(nav.getAttribute("aria-current")).toBeNull();
    await waitFor(() => expect(within(menu).getByRole("button", { name: "Northlight Studio" }).getAttribute("aria-current")).toBe("page"));
  });
});

describe("the Pilot gate's payment link", () => {
  // Stripe payment links (docs/pilot-api.md, "Stripe payment links"): beside the slip form, only while the stripePayments
  // switch reads on, and never as if making a link sent it to anyone.
  const SWITCHES: FeatureFlags = { officeCloud: true, officeRoutines: false, officeExternalWrites: true, officeInbound: true,
    officeSharing: false, shopFeed: false, artifactLinks: false, skillLinks: false, chatLinks: false, buddyChat: false, chatJobs: false,
    ownerLine: false, stripePayments: false, reports: false };
  const ON = { ...SWITCHES, stripePayments: true };
  const LINK: CheckoutLink = { checkoutId: "cs_test_a1", tenant: "t1", url: "https://checkout.stripe.com/c/pay/cs_test_a1",
    amountSatang: 49900, currency: "thb", createdAt: "2026-12-22T03:00:00.000Z", expiresAt: "2026-12-23T03:00:00.000Z" };
  const GATE = gateOf([NORTHLIGHT, SABAI_TEA], { counted: 2, paid: measure(1, 50, 25, true), active: measure(1, 50, 50, true),
    status: "on_track" });

  function renderWith(overrides: Partial<PilotApi>) {
    const api = stubApi({ getGate: () => Promise.resolve(GATE), listSubscriptionPayments: () => Promise.resolve([]),
      ...overrides });
    return renderWithApi(<GateView onForget={() => {}} />, api);
  }

  it("is not there while the switch is off, or while the switches cannot be read", async () => {
    for (const getFlags of [() => Promise.resolve(SWITCHES), () => Promise.reject(new ApiError(503, "auth_unavailable"))]) {
      const read = vi.fn(getFlags);
      const create = vi.fn(() => Promise.resolve(LINK));
      const view = renderWith({ getFlags: read, createSubscriptionCheckout: create });
      await screen.findByRole("form", { name: "Record a subscription payment" });
      await waitFor(() => expect(read).toHaveBeenCalled());
      await act(async () => {});
      expect(screen.queryByRole("region", { name: "Payment link" })).toBeNull();
      expect(screen.queryByRole("button", { name: /payment link/ })).toBeNull();
      expect(create).not.toHaveBeenCalled();
      view.unmount();
    }
  });

  it("makes one link for the chosen workspace on a double press, shows it to copy, and says nothing was sent", async () => {
    const create = vi.fn(() => Promise.resolve(LINK));
    renderWith({ getFlags: () => Promise.resolve(ON), createSubscriptionCheckout: create });
    const section = await screen.findByRole("region", { name: "Payment link" });
    expect(section.textContent).toContain("Northlight Studio's owner pays ฿499 by PromptPay or card. Making it sends nothing to anyone");
    const button = within(section).getByRole("button", { name: "Make a payment link for Northlight Studio" });
    fireEvent.click(button);
    fireEvent.click(button);
    const field = (await within(section).findByLabelText("Payment link for Northlight Studio")) as HTMLInputElement;
    expect(field.value).toBe(LINK.url);
    expect(field.readOnly).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith("t1");
    expect(within(section).getByRole("button", { name: "Copy the payment link for Northlight Studio" })).toBeTruthy();
    expect(within(section).getByRole("status").textContent)
      .toMatch(/^Made for Northlight Studio\. It works until .+\. Nothing was sent to anyone\.$/);

    // A link is one shop's: choosing another shop puts it away.
    const form = screen.getByRole("form", { name: "Record a subscription payment" });
    fireEvent.change(within(form).getByLabelText("Workspace"), { target: { value: "t2" } });
    expect(within(section).queryByLabelText(/^Payment link for/)).toBeNull();
    expect(within(section).getByRole("button", { name: "Make a payment link for Willow Tutoring" })).toBeTruthy();
  });

  it("says why no link was made, and shows no link", async () => {
    renderWith({ getFlags: () => Promise.resolve(ON), createSubscriptionCheckout: () =>
      Promise.reject(new ApiError(502, "stripe_refused", undefined, { stripeCode: "amount_too_small" })) });
    const section = await screen.findByRole("region", { name: "Payment link" });
    fireEvent.click(within(section).getByRole("button", { name: "Make a payment link for Northlight Studio" }));
    expect((await within(section).findByRole("alert")).textContent)
      .toBe("Stripe refused the request (amount_too_small), so no link was made.");
    expect(within(section).queryByLabelText(/^Payment link for/)).toBeNull();
  });

  it("lists a payment Stripe confirmed by Stripe's payment id, apart from a bank slip", async () => {
    const payments: SubscriptionPayment[] = [
      { id: "sub-2", tenant: "t1", amountSatang: 49900, slipRef: "pi_3Mfixture", source: "stripe", checkoutId: "cs_test_a1",
        confirmedAt: "2026-12-21T05:00:00.000Z" },
      { id: "sub-1", tenant: "t1", amountSatang: 25000, slipRef: "KB-1", confirmedAt: "2026-12-20T05:00:00.000Z" },
    ];
    renderWith({ getFlags: () => Promise.resolve(SWITCHES), listSubscriptionPayments: () => Promise.resolve(payments) });
    expect(await screen.findByText("฿499 by Stripe, pi_3Mfixture")).toBeTruthy();
    expect(screen.getByText("฿250, slip KB-1")).toBeTruthy();
  });

  it("in practice, which has no Stripe, is offered once its switch is on and makes no link", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    const api = createFakeApi({ operatorKey: readOperatorKey, now: () => Date.parse("2026-11-24T03:00:00Z") });
    await api.setFlag("stripePayments", true);
    const create = vi.spyOn(api, "createSubscriptionCheckout");
    renderWithApi(<GateView onForget={() => {}} />, api, "fake");
    const section = await screen.findByRole("region", { name: "Payment link" });
    fireEvent.click(within(section).getByRole("button", { name: "Make a payment link for Northlight Studio" }));
    expect((await within(section).findByRole("alert")).textContent).toMatch(
      /^Stripe's key is not set on this API \(STRIPE_SECRET_KEY\), so no link was made\./);
    expect(create).toHaveBeenCalledWith("shop_northlight");
  });
});
