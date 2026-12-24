import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PilotApi } from "../src/api";
import { createFakeApi } from "../src/api/fake";
import { OpsConsole } from "../src/ops/OpsConsole";
import { readOperatorKey } from "../src/ops/operatorKey";
import { renderWithApi } from "./helpers";

/// The operator console's rule (docs/design/redesign/flows/weblinks.md, "The operator console"): it "never shows message text,
/// customer names or files; only counts, states and reasons". The owner decided on 5 Dec 2026 to hold the console to it everywhere,
/// including the Messages tab it used to have. These tests do not name the words they look for. They ask the practice API for every
/// customer's name and every text it holds (a customer's message, a reply, a draft, what a customer said that the team remembers, a
/// note a helper passed on), walk every page and tab of the console, and fail if any of them is drawn, in the page's words or in
/// an attribute such as an aria-label. A seed that changes is followed, and a seed that held none would fail the first test.

const NOW = Date.parse("2026-11-23T03:00:00Z");

function fakeApi() {
  return createFakeApi({ operatorKey: readOperatorKey, now: () => NOW, webOrigin: "https://web.test" });
}

function signedIn() {
  sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
}

type CustomerWords = { names: string[]; texts: string[] };

/// Everything the API holds that is a customer's name or the words of a message, for every shop it lists. A customer is named by their
/// display name and by the id LINE gave them (which the Memory page's chat also carries), and a message is the customer's own, the
/// team's reply to it, a draft the team wrote, a fact the team learned from a customer, or a helper's note about a request.
async function customerWords(api: PilotApi): Promise<CustomerWords> {
  const names = new Set<string>();
  const texts = new Set<string>();
  for (const shop of await api.listShops()) {
    for (const message of await api.listMessages(shop.tenant)) {
      if (message.displayName) names.add(message.displayName);
      names.add(message.lineUserId);
      texts.add(message.text);
    }
    for (const action of await api.listActions(shop.tenant)) {
      if (action.replyText) texts.add(action.replyText);
    }
    for (const job of (await api.listWorkerJobs(shop.tenant, { limit: 25 })).jobs) {
      if (job.draft?.text) texts.add(job.draft.text);
    }
    for (const fact of (await api.getMemory(shop.tenant)).facts) {
      if (fact.source.kind !== "customer") continue;
      texts.add(fact.text);
      names.add(fact.source.chat);
    }
    for (const passed of (await api.getPeople(shop.tenant)).passedOn) texts.add(passed.note);
  }
  return { names: [...names].filter(Boolean), texts: [...texts].filter(Boolean) };
}

/// Which of the words are in a page, as it is drawn: its text, and its markup, which holds attributes such as an aria-label.
function leaksIn(page: string, words: CustomerWords): string[] {
  return [...words.names, ...words.texts].filter((word) => page.includes(word));
}

/// What a page has drawn, for `leaksIn`: its text, its markup, and each attribute's own value. The markup alone is not enough, because
/// `innerHTML` writes `&` and `"` inside an attribute as entities, so a customer's words that hold either, in an aria-label say, would
/// be there as something else and be missed.
function drawn(): string {
  const values = [...document.body.querySelectorAll("*")].flatMap((element) => [...element.attributes].map((attribute) => attribute.value));
  return [document.body.textContent ?? "", document.body.innerHTML, ...values].join("\n");
}

/// An API that counts the reads it is asked for and the answers still on their way, so a test can wait until a page is drawn from
/// everything it asked for, and can say which reads it made. The answers are passed on as they are.
function watched(api: PilotApi) {
  const calls: string[] = [];
  let pending = 0;
  const proxy = new Proxy(api, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver) as unknown;
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        calls.push(String(key));
        pending += 1;
        const result = (value as (...rest: unknown[]) => unknown).apply(target, args);
        const done = () => {
          pending -= 1;
        };
        Promise.resolve(result).then(done, done);
        return result;
      };
    },
  });
  return { api: proxy, calls, pending: () => pending };
}

const TEST_ZONES = ["Asia/Bangkok", "Asia/Tokyo", "UTC", "America/New_York"];
const REAL_SUPPORTED_VALUES_OF = Object.getOwnPropertyDescriptor(Intl, "supportedValuesOf");

function stubZones() {
  Object.defineProperty(Intl, "supportedValuesOf", {
    configurable: true,
    writable: true,
    value: (key: string) => (key === "timeZone" ? TEST_ZONES : REAL_SUPPORTED_VALUES_OF?.value?.call(Intl, key) ?? []),
  });
}

function restoreZones() {
  if (REAL_SUPPORTED_VALUES_OF) {
    Object.defineProperty(Intl, "supportedValuesOf", REAL_SUPPORTED_VALUES_OF);
  } else {
    delete (Intl as { supportedValuesOf?: unknown }).supportedValuesOf;
  }
}

/// Drains pending API reads and advances fake timers past the Shops table's 80 ms batch flush (FLUSH_MS) without sleeping in real time.
async function drawnFully(seen: { pending: () => number }) {
  for (let round = 0; round < 10; round += 1) {
    await act(async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      await vi.advanceTimersByTimeAsync(120);
    });
    if (seen.pending() === 0) break;
  }
  expect(seen.pending()).toBe(0);
  // Advance once more after all reads settle so any trailing 80 ms ShopsView batch flush commits before drawn() scans the DOM.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(120);
  });
  expect(seen.pending()).toBe(0);
}

async function openConsole(setup?: (fake: PilotApi) => Promise<unknown>) {
  signedIn();
  const fake = fakeApi();
  await setup?.(fake);
  const words = await customerWords(fake);
  const seen = watched(fake);
  renderWithApi(<OpsConsole />, seen.api);
  await drawnFully(seen);
  const nav = screen.getByRole("navigation", { name: "Console" });
  expect(within(nav).getByRole("button", { name: "Northlight Studio" })).toBeTruthy();
  return { words, seen, nav };
}

const MENU_PAGES = ["Pilot gate", "Audit", "Memory", "Drafts", "People", "Model spend", "Connections", "Routines", "Switches"];
const SHOP_TABS = ["LINE account", "PromptPay", "Workspace data", "Owner on LINE"];

describe("what the practice world holds, which the console must not draw", () => {
  it("is customers' names and words in every kind the console could draw", async () => {
    signedIn();
    const words = await customerWords(fakeApi());
    // A test that looks for nothing passes for nothing, so the kinds that must be there are named.
    expect(words.names).toContain("Ploy");
    expect(words.names).toContain("Uploy");
    expect(words.names).toContain("line:Ujoy");
    expect(words.texts).toContain("สวัสดีค่ะ จ่ายมัดจำไปตั้งแต่วันพุธ ยังไม่ได้รับไฟล์งานเลยค่ะ");
    expect(words.texts).toContain("ขออภัยที่ส่งงานล่าช้านะคะ ตอนนี้ไฟล์พร้อมแล้ว คาดว่าจะส่งให้ภายในวันอังคารค่ะ");
    expect(words.texts).toContain("Closed on Mondays");
    expect(words.texts).toContain("The customer sent a photo of the broken jar. It looks right to me.");
    expect(words.texts.some((text) => text.startsWith("Hi Nok, thank you for waiting"))).toBe(true);
  });

  it("is noticed when a page does draw one: a name in its words, and words in an attribute", async () => {
    signedIn();
    const words = await customerWords(fakeApi());
    expect(leaksIn("<li>Ploy</li>", words)).toEqual(["Ploy"]);
    expect(leaksIn('<button aria-label="Closed on Mondays">x</button>', words)).toEqual(["Closed on Mondays"]);
    expect(leaksIn("<li>Northlight Studio, Willow Tutoring and 7 messages</li>", words)).toEqual([]);
  });

  it("is noticed in an attribute even when markup would write the words differently, as it does for & and a quote", () => {
    // `innerHTML` turns the & and the quotes below into entities inside the attribute, so only the attribute's own value holds the words.
    const words = { names: [], texts: ['Fish & "chips" for Ploy'] };
    const button = document.createElement("button");
    button.setAttribute("aria-label", 'Fish & "chips" for Ploy');
    document.body.append(button);
    try {
      expect(leaksIn(document.body.innerHTML, words)).toEqual([]);
      expect(leaksIn(drawn(), words)).toEqual(['Fish & "chips" for Ploy']);
    } finally {
      button.remove();
    }
  });
});

describe("the operator console draws no customer's name and no message text", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Avoid rendering ~420 datalist options when walking the Routines page; the full browser zone catalog is tested in MakeRoutineForm.test.tsx.
    stubZones();
  });

  afterEach(() => {
    restoreZones();
    vi.useRealTimers();
  });

  it("on the Shops page it opens on, and on one shop opened from its table", async () => {
    const { words, seen, nav } = await openConsole();
    expect(within(nav).getByRole("button", { name: "Workspaces" }).getAttribute("aria-current")).toBe("page");
    expect(leaksIn(drawn(), words)).toEqual([]);

    fireEvent.click(within(screen.getByRole("table")).getByRole("button", { name: "Northlight Studio" }));
    await drawnFully(seen);
    // The page really drew: the approvals waiting are counted, and not one reply's words is on it.
    expect(screen.getByText("Approvals waiting", { selector: "dt" }).nextElementSibling?.textContent).toMatch(/^\d+ · oldest /);
    expect(leaksIn(drawn(), words)).toEqual([]);
  });

  it("on every page of the side menu", async () => {
    const { words, seen, nav } = await openConsole();
    for (const label of MENU_PAGES) {
      fireEvent.click(within(nav).getByRole("button", { name: label }));
      await drawnFully(seen);
      expect(within(nav).getByRole("button", { name: label }).getAttribute("aria-current"), label).toBe("page");
      expect(leaksIn(drawn(), words), label).toEqual([]);
    }
  }, 30_000);

  it("on a shop's own page, in each of its tabs", async () => {
    const { words, seen, nav } = await openConsole();
    fireEvent.click(within(nav).getByRole("button", { name: "Northlight Studio" }));
    await drawnFully(seen);
    // There is no Messages tab: a shop's page has no tab of customers' messages or of replies to them.
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(SHOP_TABS);
    for (const name of SHOP_TABS) {
      fireEvent.click(screen.getByRole("tab", { name }));
      await drawnFully(seen);
      expect(screen.getByRole("tab", { name }).getAttribute("aria-selected"), name).toBe("true");
      expect(leaksIn(drawn(), words), name).toEqual([]);
    }
  }, 30_000);

  it("on the First week tab of a shop made from a template, which the other shops do not have", async () => {
    // The tab holds the owner's answers to the questions the template asks, which are the shop's own record and stay; no customer's
    // word may come in beside them.
    const { words, seen, nav } = await openConsole((fake) => fake.createShop({ name: "Willow Bakery", ownerName: "Dao", template: "food" }));
    fireEvent.click(within(nav).getByRole("button", { name: "Willow Bakery" }));
    await drawnFully(seen);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([...SHOP_TABS, "First week"]);
    fireEvent.click(screen.getByRole("tab", { name: "First week" }));
    await drawnFully(seen);
    expect(screen.getByRole("tab", { name: "First week" }).getAttribute("aria-selected")).toBe("true");
    expect(leaksIn(drawn(), words)).toEqual([]);
  }, 30_000);

  it("on the pages that read words beside their figures, which still show what is not a customer's", async () => {
    const { words, seen, nav } = await openConsole();

    // Drafts: who had each job, how it ended and that a draft exists, with its words gone.
    fireEvent.click(within(nav).getByRole("button", { name: "Drafts" }));
    await drawnFully(seen);
    expect(screen.getAllByText("Reply to a customer", { exact: false }).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Not sent").length).toBeGreaterThan(0);
    expect(leaksIn(drawn(), words)).toEqual([]);

    // Memory: what the owner said and what documents taught the team stay; what a customer said is a line that says so.
    fireEvent.click(within(nav).getByRole("button", { name: "Memory" }));
    await drawnFully(seen);
    expect(screen.getByText("Rush work costs 25% more.")).toBeTruthy();
    expect(screen.getAllByText("Something a customer said, waiting for Fon. Its words are not shown in this console.")).toHaveLength(2);
    expect(leaksIn(drawn(), words)).toEqual([]);

    // People: who passed a note on, when and for which request stay; the note's words do not.
    fireEvent.click(within(nav).getByRole("button", { name: "People" }));
    await drawnFully(seen);
    expect(screen.getByText("Passed on by Mint")).toBeTruthy();
    expect(screen.getByText("The words of a note are not shown in this console.")).toBeTruthy();
    expect(leaksIn(drawn(), words)).toEqual([]);
  }, 30_000);

  it("on one shop's approvals waiting, a row each with no words, before and after the owner's card is sent again", async () => {
    const { words, seen } = await openConsole();
    fireEvent.click(within(screen.getByRole("table")).getByRole("button", { name: "Northlight Studio" }));
    await drawnFully(seen);
    // The practice world has three replies waiting for Fon, who is linked on LINE: two whose cards may not have arrived (one refused,
    // one unanswered), each offered again, and one whose card arrived. A walk that drew no rows would pass for nothing.
    const list = screen.getByRole("list", { name: "Approvals waiting, oldest first" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    const sends = within(list).getAllByRole("button", { name: "Send the card again" });
    expect(sends).toHaveLength(2);
    expect(leaksIn(drawn(), words)).toEqual([]);

    fireEvent.click(sends[0]!);
    await drawnFully(seen);
    expect(seen.calls.filter((call) => call === "retryOwnerCard")).toHaveLength(1);
    // The card arrived this time, so its row offers no send; and what the answer drew holds no customer's words either.
    expect(within(list).getAllByRole("button", { name: "Send the card again" })).toHaveLength(1);
    expect(leaksIn(drawn(), words)).toEqual([]);
  });

  it("and never asks for a shop's messages or proposes a reply, and sends no owner's card unless a send is pressed", async () => {
    const { seen, nav } = await openConsole();
    for (const label of MENU_PAGES) {
      fireEvent.click(within(nav).getByRole("button", { name: label }));
      await drawnFully(seen);
    }
    fireEvent.click(within(nav).getByRole("button", { name: "Northlight Studio" }));
    await drawnFully(seen);
    for (const name of SHOP_TABS) {
      fireEvent.click(screen.getByRole("tab", { name }));
      await drawnFully(seen);
    }
    // The walk really read: a test over nothing would pass for nothing.
    expect(seen.calls).toEqual(expect.arrayContaining(["listShops", "getMemory", "listWorkerJobs", "getPeople", "getRoutines"]));
    expect(seen.calls).not.toContain("listMessages");
    expect(seen.calls).not.toContain("exportShop");
    expect(seen.calls).not.toContain("proposeReply");
    expect(seen.calls).not.toContain("retryOwnerCard");
  }, 30_000);
});
