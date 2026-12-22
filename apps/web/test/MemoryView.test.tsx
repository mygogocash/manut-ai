import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type Fact, type Memory, type PilotApi, type Shop } from "../src/api";
import { createFakeApi } from "../src/api/fake";
import { MemoryView } from "../src/ops/MemoryView";
import { OpsConsole } from "../src/ops/OpsConsole";
import { readOperatorKey } from "../src/ops/operatorKey";
import { deferred, renderWithApi, stubApi } from "./helpers";

// The Memory page: what Buddy's team knows about one shop, laid out as the design canvas's "Customize: memory and
// routines" board. Most tests run against the practice-mode fake, which keeps the API's rules, so each screen is
// exercised the way the real backend would answer it; a stub stands in where a test needs an answer the fake never gives.

const NOW = Date.parse("2026-11-23T03:00:00Z");

const SHOPS: Shop[] = [
  { tenant: "shop_northlight", name: "Northlight Studio", ownerName: "Fon", lineConnectionId: "line_northlight", consent: false },
  { tenant: "shop_sabaitea", name: "Willow Tutoring", ownerName: "Dao", consent: false },
];

const KNOWN = "What your team knows";
// The waiting group's name for assistive technology and its list; the band shows the board's two parts, "Waiting for your
// OK" and "Not used until you confirm".
const WAITING = "Waiting for your OK: not used until you confirm";
const TELL = "Tell Manut something to remember";

// Northlight Studio's sample facts, the board's own: two a customer said, which wait, and two of the five the team knows. What a customer said
// is never drawn (the console holds no message text and no customer's name), so these are the words the page must not show.
const CLOSED = "Closed on Mondays";
const DISCOUNT = "Clients expect 20% off when they book 5 projects";
const JASMINE = "Brand identity is the most asked for project";
const WRAPPING = "Rush work costs 25% more.";
// A fact's source line is shown whatever the row is doing, so it finds a row while its words are being edited.
const JASMINE_SOURCE = "From the last 90 days of orders";
const WRAPPING_SOURCE = "Told to the team by Fon";
/// What stands in a customer's fact's place, said of a fact that waits for the owner and of one the owner has said is true.
const WAITING_CUSTOMER = "Something a customer said, waiting for Fon. Its words are not shown in this console.";
const CONFIRMED_CUSTOMER = "Something a customer said, which Fon said is true. Its words are not shown in this console.";

/// The practice-mode fake as the page uses it: any key is accepted. The console test reads the key it stored instead.
function fakeApi(operatorKey?: () => string | null) {
  return createFakeApi({ ...(operatorKey ? { operatorKey } : {}), now: () => NOW, webOrigin: "https://web.test" });
}

function memoryView(api: PilotApi = fakeApi(), shops: Shop[] = SHOPS, tenant: string | null = "shop_northlight", onForget = () => {}) {
  renderWithApi(<MemoryView shops={shops} tenant={tenant} onForget={onForget} />, api);
  return api;
}

const rowsOf = (name: string) => within(screen.getByRole("list", { name })).getAllByRole("listitem");
const rowWith = (name: string, text: string) => {
  const row = rowsOf(name).find((item) => (item.textContent ?? "").includes(text));
  if (!row) throw new Error(`no row of "${name}" holds "${text}"`);
  return row;
};
const texts = (name: string) => rowsOf(name).map((row) => row.textContent ?? "");

function fact(id: string, text: string, overrides: Partial<Fact> = {}): Fact {
  return { id, text, status: "confirmed", createdAt: NOW - 60_000, updatedAt: NOW - 60_000, source: { kind: "owner" }, ...overrides };
}

describe("the Memory page", () => {
  it("opens from the side menu beside Audit, and shows the board's groups for the chosen workspace, newest first", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    renderWithApi(<OpsConsole />, fakeApi(readOperatorKey));

    // The console opens on the Shops table, which also lists Northlight Studio, so the menu is asked for by its landmark.
    const menu = await screen.findByRole("navigation", { name: "Console" });
    const nav = within(menu).getByRole("button", { name: "Memory" });
    expect(within(menu).getByRole("button", { name: "Audit" })).toBeTruthy();
    await within(menu).findByRole("button", { name: "Northlight Studio" });
    fireEvent.click(nav);
    expect(await screen.findByRole("heading", { level: 1, name: "Memory" })).toBeTruthy();
    expect(nav.getAttribute("aria-current")).toBe("page");

    await screen.findByRole("list", { name: KNOWN });
    // The board's bands: each group's title, and what the column or the group is, said once.
    expect(screen.getByRole("heading", { name: KNOWN })).toBeTruthy();
    expect(screen.getByText("Where it came from")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Waiting for your OK" })).toBeTruthy();
    expect(screen.getByText("Not used until you confirm")).toBeTruthy();
    const known = texts(KNOWN);
    expect(known).toHaveLength(5);
    // Newest first: what the sheet taught the team two days ago, down to what Fon said twelve days ago.
    expect(known.map((text) => ["takes about 12 hours", "most asked for", "Reply warmly", "start at ฿8,000", "Rush work"].findIndex((part) => text.includes(part)))).toEqual([0, 1, 2, 3, 4]);
    // The two things customers said wait, and say only that.
    expect(texts(WAITING)).toEqual([`${WAITING_CUSTOMER}Not confirmed`, `${WAITING_CUSTOMER}Not confirmed`]);
    expect(screen.getByRole("form", { name: TELL })).toBeTruthy();

    // Going back to a shop leaves the Memory page.
    fireEvent.click(within(menu).getByRole("button", { name: "Willow Tutoring" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Willow Tutoring" })).toBeTruthy();
    expect(nav.getAttribute("aria-current")).toBeNull();
  });

  it("says where each fact came from, and puts Correct and Forget on each", async () => {
    memoryView();
    await screen.findByRole("list", { name: KNOWN });

    const source = (words: string) => rowWith(KNOWN, words).textContent ?? "";
    expect(source("Rush work")).toContain("Told to the team by Fon");
    expect(source("start at ฿8,000")).toContain("From your price list, 3 November");
    expect(source("Reply warmly")).toContain("Learned from 12 of your edits");
    expect(source("most asked for")).toContain("From the last 90 days of orders");
    expect(source("takes about 12 hours")).toContain("From your cost sheet in Google Sheets");
    // The band says it once; the rows only say where.
    expect(texts(KNOWN).some((text) => text.includes("Where it came from"))).toBe(false);
    for (const row of rowsOf(KNOWN)) {
      expect(within(row).getByRole("button", { name: "Correct" })).toBeTruthy();
      expect(within(row).getByRole("button", { name: "Forget" })).toBeTruthy();
      expect(within(row).queryByRole("button", { name: "It's true" })).toBeNull();
    }
    expect(screen.getByText(/Correct or forget a fact only when Fon asks you to\./)).toBeTruthy();
  });

  it("draws nothing of what a customer said: no words, no chat, and nothing to do with it, whether it waits or the owner confirmed it", async () => {
    const memory: Memory = {
      tenant: "t1",
      forgottenCount: 0,
      facts: [
        fact("f1", "Waiting words from a customer", { status: "waiting", source: { kind: "customer", chat: "line:Usomchai" } }),
        fact("f2", "Confirmed words from a customer", { source: { kind: "customer", chat: "line:Unok" } }),
        fact("f3", "What the owner said"),
      ],
    };
    memoryView(stubApi({ getMemory: async () => memory }), [{ tenant: "t1", name: "Northlight Studio", ownerName: "Fon", consent: false }], "t1");
    await screen.findByRole("list", { name: KNOWN });

    expect(texts(WAITING)).toEqual([`${WAITING_CUSTOMER}Not confirmed`]);
    expect(texts(KNOWN).filter((text) => text.includes(CONFIRMED_CUSTOMER))).toEqual([CONFIRMED_CUSTOMER]);
    // The owner's own fact is the workspace's knowledge, and keeps its words and its buttons.
    expect(within(rowWith(KNOWN, "What the owner said")).getByRole("button", { name: "Correct" })).toBeTruthy();
    // The customer's rows have no button at all: an operator cannot relay the owner's say over words they cannot read.
    for (const row of [...rowsOf(WAITING), rowWith(KNOWN, CONFIRMED_CUSTOMER)]) expect(within(row).queryAllByRole("button")).toEqual([]);
    for (const hidden of ["Waiting words from a customer", "Confirmed words from a customer", "Usomchai", "Unok", "A customer said it"]) {
      expect(document.body.innerHTML, hidden).not.toContain(hidden);
    }
  });


  it("has nothing waiting, and no waiting group, for a workspace whose team knows nothing yet", async () => {
    memoryView(fakeApi(), SHOPS, "shop_sabaitea");
    expect(await screen.findByText("Nothing yet. Tell Manut something to remember below.")).toBeTruthy();
    expect(screen.queryByRole("list", { name: KNOWN })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Waiting for your OK" })).toBeNull();
    expect(screen.getByRole("form", { name: TELL })).toBeTruthy();
  });
});

describe("telling Manut something to remember", () => {
  it("counts the characters, saves the owner's fact, clears the box and lists it first", async () => {
    const api = memoryView();
    const remember = vi.spyOn(api, "rememberFact");
    await screen.findByRole("list", { name: KNOWN });
    const form = screen.getByRole("form", { name: TELL });
    const box = within(form).getByLabelText(TELL) as HTMLInputElement;
    const save = within(form).getByRole("button", { name: "Remember" }) as HTMLButtonElement;
    expect(box.placeholder).toBe(TELL);
    expect(save.disabled).toBe(true);

    const typed = "We charge 25% more for rush work";
    fireEvent.change(box, { target: { value: `  ${typed}  ` } });
    expect(within(form).getByText(`${[...typed].length} of 280 characters. The team uses it as soon as you save it.`)).toBeTruthy();
    expect(save.disabled).toBe(false);
    fireEvent.click(save);

    expect((await screen.findByRole("status")).textContent).toBe("Remembered.");
    expect(remember).toHaveBeenCalledWith({ tenant: "shop_northlight", text: typed });
    expect(box.value).toBe("");
    await waitFor(() => expect(texts(KNOWN)).toHaveLength(6));
    expect(texts(KNOWN)[0]).toContain(typed);
    expect(texts(KNOWN)[0]).toContain("Told to the team by Fon");
  });

  it("will not save text that is over 280 characters, and keeps what was typed when the team already knows it", async () => {
    const api = memoryView();
    const remember = vi.spyOn(api, "rememberFact");
    await screen.findByRole("list", { name: KNOWN });
    const form = screen.getByRole("form", { name: TELL });
    const box = within(form).getByLabelText(TELL) as HTMLInputElement;
    const save = within(form).getByRole("button", { name: "Remember" }) as HTMLButtonElement;

    fireEvent.change(box, { target: { value: "x".repeat(281) } });
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(within(form).getByText("281 of 280 characters. The team uses it as soon as you save it.")).toBeTruthy();
    expect(save.disabled).toBe(true);
    expect(remember).not.toHaveBeenCalled();

    fireEvent.change(box, { target: { value: "rush work costs  25% MORE." } });
    expect(box.getAttribute("aria-invalid")).toBeNull();
    fireEvent.click(save);
    expect((await within(form).findByRole("alert")).textContent).toBe("The team already knows this: a fact says the same.");
    expect(box.value).toBe("rush work costs  25% MORE.");
    expect(texts(KNOWN)).toHaveLength(5);
  });

  it("confirms a waiting fact when the owner says the same words, instead of listing them twice, and still does not draw them", async () => {
    memoryView();
    await screen.findByRole("list", { name: KNOWN });
    const form = screen.getByRole("form", { name: TELL });
    fireEvent.change(within(form).getByLabelText(TELL), { target: { value: DISCOUNT.toUpperCase() } });
    fireEvent.click(within(form).getByRole("button", { name: "Remember" }));
    await waitFor(() => expect(texts(KNOWN)).toHaveLength(6));
    expect(texts(WAITING)).toHaveLength(1);
    // The fact that was waiting is now the owner's to rely on, and the row says that and nothing a customer said.
    expect(texts(KNOWN).filter((text) => text.includes(CONFIRMED_CUSTOMER))).toEqual([CONFIRMED_CUSTOMER]);
    expect(document.body.textContent?.toLowerCase()).not.toContain(DISCOUNT.toLowerCase());
  });
});

// A waiting fact whose words the console may draw: the page hides only what a customer said. The memory package makes a fact wait only
// when a customer said it, so this is the page's rule for any other fact that waits, which no source makes today.
const WAITING_OWN = (id: string): Fact => fact(id, "Waiting words", { status: "waiting", source: { kind: "document", name: "your price list", date: NOW } });

describe("It's true", () => {
  it("is not offered on what a customer said, whose words are not shown", async () => {
    memoryView();
    await screen.findByRole("list", { name: WAITING });
    expect(within(screen.getByRole("list", { name: WAITING })).queryAllByRole("button")).toEqual([]);
    expect(screen.queryByRole("button", { name: "It's true" })).toBeNull();
  });

  it("moves a waiting fact whose words may be shown into what the team knows, and the group goes when nothing is waiting", async () => {
    let memory: Memory = { tenant: "t1", facts: [WAITING_OWN("f1")], forgottenCount: 0 };
    const confirmFact = vi.fn(async () => {
      memory = { ...memory, facts: [fact("f1", "Waiting words", { source: { kind: "document", name: "your price list", date: NOW } })] };
      return memory.facts[0]!;
    });
    memoryView(stubApi({ getMemory: async () => memory, confirmFact }), [{ tenant: "t1", name: "Northlight Studio", ownerName: "Fon", consent: false }], "t1");
    await screen.findByRole("list", { name: WAITING });

    fireEvent.click(within(rowWith(WAITING, "Waiting words")).getByRole("button", { name: "It's true" }));
    expect((await screen.findByRole("status")).textContent).toBe("Confirmed.");
    expect(confirmFact).toHaveBeenCalledWith({ tenant: "t1", id: "f1" });
    await waitFor(() => expect(screen.queryByRole("list", { name: WAITING })).toBeNull());
    expect(screen.queryByRole("heading", { name: "Waiting for your OK" })).toBeNull();
    expect(rowWith(KNOWN, "Waiting words")).toBeTruthy();
  });

  it("sends one request however often the button is pressed while it waits", async () => {
    const pending = deferred<Fact>();
    const confirmFact = vi.fn(() => pending.promise);
    const memory: Memory = { tenant: "t1", facts: [WAITING_OWN("f1")], forgottenCount: 0 };
    memoryView(stubApi({ getMemory: async () => memory, confirmFact }), [{ tenant: "t1", name: "Northlight Studio", ownerName: "Fon", consent: false }], "t1");
    const button = (await screen.findByRole("button", { name: "It's true" })) as HTMLButtonElement;
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(button.disabled).toBe(true));
    expect(confirmFact).toHaveBeenCalledTimes(1);
    pending.resolve(fact("f1", "Waiting words"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Confirmed."));
  });
});

describe("Correct", () => {
  it("opens the words in place, saves the correction, and marks the fact as corrected, keeping where it came from", async () => {
    const api = memoryView();
    const correct = vi.spyOn(api, "correctFact");
    await screen.findByRole("list", { name: KNOWN });

    fireEvent.click(within(rowWith(KNOWN, JASMINE_SOURCE)).getByRole("button", { name: "Correct" }));
    const box = within(rowWith(KNOWN, JASMINE_SOURCE)).getByLabelText("Corrected words") as HTMLTextAreaElement;
    expect(box.value).toBe(JASMINE);
    fireEvent.change(box, { target: { value: " Brand identity is our most asked for project " } });
    fireEvent.click(within(rowWith(KNOWN, JASMINE_SOURCE)).getByRole("button", { name: "Save correction" }));

    expect((await screen.findByRole("status")).textContent).toBe("Corrected.");
    expect(correct).toHaveBeenCalledWith({ tenant: "shop_northlight", id: "f4", text: "Brand identity is our most asked for project" });
    await waitFor(() => expect(rowWith(KNOWN, "most asked for")).toBeTruthy());
    const row = rowWith(KNOWN, "most asked for");
    expect(row.textContent).toContain("Corrected");
    expect(row.textContent).toContain(JASMINE_SOURCE);
    expect(texts(KNOWN).some((text) => text.includes("the most asked for project"))).toBe(false);
    expect(within(row).queryByLabelText("Corrected words")).toBeNull();
  });

  it("leaves the fact alone when cancelled, and gives a waiting fact no Correct of its own", async () => {
    // A waiting fact has "It's true" or Forget, never Correct: its words are corrected once the team knows it. (The two the sample
    // holds are a customer's, which have no button at all, so this is read of a fact the console may show.)
    const api = memoryView();
    const correct = vi.spyOn(api, "correctFact");
    await screen.findByRole("list", { name: KNOWN });
    fireEvent.click(within(rowWith(KNOWN, WRAPPING_SOURCE)).getByRole("button", { name: "Correct" }));
    fireEvent.change(within(rowWith(KNOWN, WRAPPING_SOURCE)).getByLabelText("Corrected words"), { target: { value: "Something else" } });
    fireEvent.click(within(rowWith(KNOWN, WRAPPING_SOURCE)).getByRole("button", { name: "Cancel" }));
    expect(within(rowWith(KNOWN, WRAPPING_SOURCE)).queryByLabelText("Corrected words")).toBeNull();
    expect(rowWith(KNOWN, WRAPPING_SOURCE).textContent).toContain(WRAPPING);
    expect(correct).not.toHaveBeenCalled();

    for (const row of rowsOf(WAITING)) expect(within(row).queryByRole("button", { name: "Correct" })).toBeNull();
  });

  it("gives a waiting fact whose words may be shown It's true and Forget, and no Correct", async () => {
    const memory: Memory = { tenant: "t1", facts: [WAITING_OWN("f1")], forgottenCount: 0 };
    memoryView(stubApi({ getMemory: async () => memory }), [{ tenant: "t1", name: "Northlight Studio", ownerName: "Fon", consent: false }], "t1");
    await screen.findByRole("list", { name: WAITING });
    const row = rowWith(WAITING, "Waiting words");
    expect(within(row).getByRole("button", { name: "It's true" })).toBeTruthy();
    expect(within(row).getByRole("button", { name: "Forget" })).toBeTruthy();
    expect(within(row).queryByRole("button", { name: "Correct" })).toBeNull();
  });

  it("says why when the new words are another fact's, or not 1 to 280 characters, and keeps them open to fix", async () => {
    memoryView();
    await screen.findByRole("list", { name: KNOWN });
    fireEvent.click(within(rowWith(KNOWN, JASMINE_SOURCE)).getByRole("button", { name: "Correct" }));
    const row = () => rowWith(KNOWN, JASMINE_SOURCE);
    const box = () => within(row()).getByLabelText("Corrected words");
    const save = () => within(row()).getByRole("button", { name: "Save correction" }) as HTMLButtonElement;

    fireEvent.change(box(), { target: { value: "RUSH work costs 25% more." } });
    fireEvent.click(save());
    expect((await within(row()).findByRole("alert")).textContent).toBe("The team already knows this: a fact says the same.");
    expect((box() as HTMLTextAreaElement).value).toBe("RUSH work costs 25% more.");

    fireEvent.change(box(), { target: { value: "   " } });
    expect(save().disabled).toBe(true);
    fireEvent.change(box(), { target: { value: "x".repeat(281) } });
    expect(save().disabled).toBe(true);
    expect(box().getAttribute("aria-invalid")).toBe("true");
  });
});

describe("Forget", () => {
  it("asks once more in the row, and forgets only on yes, without showing the words again", async () => {
    const api = memoryView();
    const forget = vi.spyOn(api, "forgetFact");
    await screen.findByRole("list", { name: KNOWN });

    fireEvent.click(within(rowWith(KNOWN, WRAPPING)).getByRole("button", { name: "Forget" }));
    const ask = "Forget this fact? The team stops using it and will not learn it again unless Fon says it again.";
    expect(within(rowWith(KNOWN, WRAPPING)).getByText(ask)).toBeTruthy();
    fireEvent.click(within(rowWith(KNOWN, WRAPPING)).getByRole("button", { name: "Keep it" }));
    expect(within(rowWith(KNOWN, WRAPPING)).queryByText(ask)).toBeNull();
    expect(forget).not.toHaveBeenCalled();

    fireEvent.click(within(rowWith(KNOWN, WRAPPING)).getByRole("button", { name: "Forget" }));
    fireEvent.click(within(rowWith(KNOWN, WRAPPING)).getByRole("button", { name: "Yes, forget it" }));
    expect((await screen.findByRole("status")).textContent).toBe("Forgotten.");
    expect(forget).toHaveBeenCalledWith({ tenant: "shop_northlight", id: "f1" });
    await waitFor(() => expect(texts(KNOWN)).toHaveLength(4));
    expect(document.body.textContent).not.toContain(WRAPPING);
    expect(screen.getByText("1 text was forgotten. Only a fingerprint of it is kept, so the team does not learn it again.")).toBeTruthy();
  });

  it("forgets a waiting fact whose words may be shown the same way", async () => {
    let memory: Memory = { tenant: "t1", facts: [WAITING_OWN("f1")], forgottenCount: 0 };
    const forgetFact = vi.fn(async () => {
      memory = { ...memory, facts: [], forgottenCount: 1 };
      return { id: "f1" };
    });
    memoryView(stubApi({ getMemory: async () => memory, forgetFact }), [{ tenant: "t1", name: "Northlight Studio", ownerName: "Fon", consent: false }], "t1");
    await screen.findByRole("list", { name: WAITING });
    fireEvent.click(within(rowWith(WAITING, "Waiting words")).getByRole("button", { name: "Forget" }));
    fireEvent.click(within(rowWith(WAITING, "Waiting words")).getByRole("button", { name: "Yes, forget it" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: WAITING })).toBeNull());
    expect(forgetFact).toHaveBeenCalledWith({ tenant: "t1", id: "f1" });
    expect(document.body.textContent).not.toContain("Waiting words");
  });
});

describe("where the focus goes on Forget (item 378's review)", () => {
  const owner = [{ tenant: "t1", name: "Northlight Studio", ownerName: "Fon", consent: false }];
  const focused = () => document.activeElement;

  it("takes the question's Keep it, goes back to the row's Forget on Keep it or Escape, and to the next row once forgotten", async () => {
    memoryView();
    await screen.findByRole("list", { name: KNOWN });
    const forgetOf = () => within(rowWith(KNOWN, WRAPPING)).getByRole("button", { name: "Forget" });
    fireEvent.click(forgetOf());
    await waitFor(() => expect(focused()?.textContent).toBe("Keep it"));
    fireEvent.click(within(rowWith(KNOWN, WRAPPING)).getByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(focused()).toBe(forgetOf()));
    fireEvent.click(forgetOf());
    await waitFor(() => expect(focused()?.textContent).toBe("Keep it"));
    fireEvent.keyDown(focused()!, { key: "Escape" });
    await waitFor(() => expect(focused()).toBe(forgetOf()));
    expect(within(rowWith(KNOWN, WRAPPING)).queryByRole("button", { name: "Keep it" })).toBeNull();
    const rows = rowsOf(KNOWN);
    const at = rows.findIndex((row) => (row.textContent ?? "").includes(WRAPPING));
    const beside = rows[at + 1] ?? rows[at - 1];
    fireEvent.click(forgetOf());
    fireEvent.click(within(rowWith(KNOWN, WRAPPING)).getByRole("button", { name: "Yes, forget it" }));
    expect((await screen.findByRole("status")).textContent).toBe("Forgotten.");
    expect(focused()).toBe(beside);
    await waitFor(() => expect(document.body.textContent).not.toContain(WRAPPING));
    expect(focused()).toBe(beside);
  });

  it("goes to the Remember box when the row forgotten was the only one in its list", async () => {
    let memory: Memory = { tenant: "t1", facts: [WAITING_OWN("f1")], forgottenCount: 0 };
    const forgetFact = vi.fn(async () => {
      memory = { ...memory, facts: [], forgottenCount: 1 };
      return { id: "f1" };
    });
    memoryView(stubApi({ getMemory: async () => memory, forgetFact }), owner, "t1");
    await screen.findByRole("list", { name: WAITING });
    fireEvent.click(within(rowWith(WAITING, "Waiting words")).getByRole("button", { name: "Forget" }));
    fireEvent.click(within(rowWith(WAITING, "Waiting words")).getByRole("button", { name: "Yes, forget it" }));
    await waitFor(() => expect(focused()?.id).toBe("memory-new"));
  });

  it("gives the focus back to Keep it when the Forget is refused, and holds Escape while it is on its way", async () => {
    const answer = deferred<{ id: string }>();
    const forgetFact = vi.fn(() => answer.promise);
    memoryView(stubApi({ getMemory: async () => ({ tenant: "t1", facts: [WAITING_OWN("f1")], forgottenCount: 0 }), forgetFact }), owner, "t1");
    await screen.findByRole("list", { name: WAITING });
    fireEvent.click(within(rowWith(WAITING, "Waiting words")).getByRole("button", { name: "Forget" }));
    const yes = within(rowWith(WAITING, "Waiting words")).getByRole("button", { name: "Yes, forget it" });
    // As a keyboard user presses it: the focus is on Yes, which is disabled while the Forget is on its way.
    yes.focus();
    fireEvent.click(yes);
    fireEvent.keyDown(yes, { key: "Escape" });
    expect(within(rowWith(WAITING, "Waiting words")).getByRole("button", { name: "Keep it" })).toBeTruthy();
    answer.reject(new ApiError(500, "internal"));
    await waitFor(() => expect(focused()?.textContent).toBe("Keep it"));
    expect(within(rowWith(WAITING, "Waiting words")).getByRole("alert")).toBeTruthy();
  });

  // A Forget still on its way when the operator picks another shop answers after its row went with that shop's board, so it
  // must move no focus in the page drawn for the other shop (whose Remember box has the same id).
  it("moves no focus in another shop's page when a Forget answers after the shop was changed", async () => {
    const answer = deferred<{ id: string }>();
    const shops = [...owner, { tenant: "t2", name: "Willow Bakery", ownerName: "Dao", consent: false }];
    const getMemory = vi.fn(async (tenant: string) => ({ tenant, facts: [WAITING_OWN(`${tenant}-f1`)], forgottenCount: 0 }));
    memoryView(stubApi({ getMemory, forgetFact: vi.fn(() => answer.promise) }), shops, "t1");
    await screen.findByRole("list", { name: WAITING });
    fireEvent.click(within(rowWith(WAITING, "Waiting words")).getByRole("button", { name: "Forget" }));
    fireEvent.click(within(rowWith(WAITING, "Waiting words")).getByRole("button", { name: "Yes, forget it" }));
    const picker = document.getElementById("memory-shop") as HTMLSelectElement;
    fireEvent.change(picker, { target: { value: "t2" } });
    await waitFor(() => expect(getMemory).toHaveBeenLastCalledWith("t2"));
    const forgetHere = await within(await screen.findByRole("list", { name: WAITING })).findByRole("button", { name: "Forget" });
    forgetHere.focus();
    // The late answer runs through promises alone, so emptying the microtask queue runs it to its end.
    await act(async () => answer.resolve({ id: "t1-f1" }));
    for (let i = 0; i < 12; i++) await act(async () => { await Promise.resolve(); });
    expect(focused()).toBe(forgetHere);
    expect(focused()?.id).not.toBe("memory-new");
  });
});

describe("what goes wrong", () => {
  const owner = [{ tenant: "t1", name: "Northlight Studio", ownerName: "Fon", consent: false }];

  it("says so, and refreshes, when a fact was already gone", async () => {
    const getMemory = vi.fn(async (): Promise<Memory> => ({ tenant: "t1", facts: [WAITING_OWN("f1")], forgottenCount: 0 }));
    const confirmFact = vi.fn(async () => { throw new ApiError(404, "not_found"); });
    memoryView(stubApi({ getMemory, confirmFact }), owner, "t1");
    fireEvent.click(await screen.findByRole("button", { name: "It's true" }));
    expect((await screen.findByRole("alert")).textContent).toContain("That fact is already gone. The list was refreshed.");
    await waitFor(() => expect(getMemory).toHaveBeenCalledTimes(2));
  });

  it("says why It's true would not let the team use a fact kept before memory refused private words, and leaves it waiting", async () => {
    const getMemory = vi.fn(async (): Promise<Memory> => ({ tenant: "t1", facts: [WAITING_OWN("f1")], forgottenCount: 0 }));
    const confirmFact = vi.fn(async () => { throw new ApiError(400, "looks_like_card_number"); });
    memoryView(stubApi({ getMemory, confirmFact }), owner, "t1");
    fireEvent.click(await screen.findByRole("button", { name: "It's true" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "That fact looks like it holds a card number. The team still keeps it but can't use it, because what it uses can end up in its answers to anyone. Forget it, then tell the team again without the card number if it's needed.");
    expect(screen.getByRole("button", { name: "It's true" })).toBeTruthy();
    expect(getMemory).toHaveBeenCalledTimes(1);
  });

  it("says the team is full when it holds 200 facts, and keeps what was typed", async () => {
    const rememberFact = vi.fn(async () => { throw new ApiError(409, "full"); });
    memoryView(stubApi({ getMemory: async () => ({ tenant: "t1", facts: [], forgottenCount: 0 }), rememberFact }), owner, "t1");
    const box = (await screen.findByRole("textbox", { name: TELL })) as HTMLInputElement;
    fireEvent.change(box, { target: { value: "One more" } });
    fireEvent.click(screen.getByRole("button", { name: "Remember" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The team already holds 200 facts. Forget one to make room.");
    expect(box.value).toBe("One more");
  });

  it("says so when the memory cannot be read, and offers another key when the API refuses this one", async () => {
    let answer: ApiError = new ApiError(503, "memory_unavailable");
    const onForget = vi.fn();
    memoryView(stubApi({ getMemory: async () => { throw answer; } }), owner, "t1", onForget);
    expect((await screen.findByRole("alert")).textContent).toContain("The API could not read what the team knows.");
    answer = new ApiError(403, "forbidden");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(/The API refused the operator key/);
    fireEvent.click(screen.getByRole("button", { name: "Enter another key" }));
    expect(onForget).toHaveBeenCalledTimes(1);
  });

  it("starts again from the newest when refreshed or when another workspace is chosen, and says when there are no workspaces", async () => {
    const api = memoryView();
    await screen.findByRole("list", { name: KNOWN });
    await api.rememberFact({ tenant: "shop_northlight", text: "Added somewhere else" });
    expect(texts(KNOWN)).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(texts(KNOWN)).toHaveLength(6));

    fireEvent.change(screen.getByLabelText("Workspace"), { target: { value: "shop_sabaitea" } });
    expect(await screen.findByText("Nothing yet. Tell Manut something to remember below.")).toBeTruthy();
    expect(screen.queryByRole("list", { name: WAITING })).toBeNull();
  });

  it("says there are no workspaces when there are none to read", async () => {
    memoryView(stubApi({}), [], null);
    expect(await screen.findByText("No workspaces yet.")).toBeTruthy();
  });
});

describe("a fact kept before item 364 whose words look private (item 378)", () => {
  const NOT_USED = "Kept, not used: each one says why";
  const PIN = "Ships in 2 days, door PIN 4821";
  const CARD = "Pay to card 4111 1111 1111 1111";
  const PIN_WHY = "It looks like it holds a password or a PIN. The team still keeps it but doesn't use it, because what it uses can end up in its answers to anyone.";
  const CARD_WHY = "It looks like it holds a card number. The team still keeps it but doesn't use it, because what it uses can end up in its answers to anyone.";
  /// What stands where the words are: an operator never sees words the team keeps back for looking private (item 378).
  const HIDDEN = "A fact the team keeps. Its words are not shown in this console.";
  /// Any part of the staged words, which must be nowhere in the page, drawn or held.
  const WORDS = /4821|4111|door PIN|Pay to card/;

  /// The practice fake, with facts an older API kept for Northlight Studio before memory refused such words, put in its saved world
  /// as they were left: nothing today can write them, since every way in refuses them. Every call reads the saved world first.
  /// Answers the fake and the staged facts' ids, in order.
  async function keptFromBefore(staged: Partial<Fact>[]): Promise<{ api: PilotApi; ids: string[] }> {
    const kept = new Map<string, string>();
    const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    const api = createFakeApi({ now: () => NOW, webOrigin: "https://web.test", storage });
    await api.getMemory("shop_northlight");
    const [key, raw] = [...kept.entries()][0]!;
    const world = JSON.parse(raw) as { memory: Record<string, { facts: Fact[]; nextId: number }> };
    const memory = world.memory.shop_northlight!;
    const ids = staged.map((_, i) => `f${memory.nextId + i}`);
    staged.forEach((one, i) => memory.facts.push(fact(ids[i]!, `Fact ${i}`, { createdAt: NOW - 30_000, updatedAt: NOW - 30_000, ...one })));
    memory.nextId += staged.length;
    storage.setItem(key, JSON.stringify(world));
    return { api, ids };
  }

  it("lists each apart, whatever its state, with no words, where it came from, the reason, Not used and only Forget, never with what the team knows", async () => {
    const { api } = await keptFromBefore([{ text: PIN }, { text: CARD, status: "stale", source: { kind: "document", name: "your notes", date: NOW } }]);
    memoryView(api);
    await screen.findByRole("list", { name: NOT_USED });
    expect(screen.getByRole("heading", { name: "Kept, not used" })).toBeTruthy();
    expect(screen.getByText("Each one says why")).toBeTruthy();
    const pin = rowWith(NOT_USED, PIN_WHY);
    expect(within(pin).getByText(HIDDEN)).toBeTruthy();
    expect(pin.textContent).toContain(WRAPPING_SOURCE);
    expect(within(pin).getByText("Not used")).toBeTruthy();
    expect(within(pin).getAllByRole("button").map((b) => b.textContent)).toEqual(["Forget"]);
    const card = rowWith(NOT_USED, CARD_WHY);
    expect(within(card).getByText(HIDDEN)).toBeTruthy();
    expect(card.textContent).toContain("From your notes");
    // Forget names what stands for the fact and the reason to a screen reader, never the words.
    const described = within(pin).getByRole("button", { name: "Forget" }).getAttribute("aria-describedby")!.split(" ");
    expect(described.map((id) => document.getElementById(id)?.textContent)).toEqual([HIDDEN, PIN_WHY]);
    // The words are nowhere on the page: not drawn, not in an attribute, not in a field.
    expect(document.body.innerHTML).not.toMatch(WORDS);
  });

  it("draws what a customer said with the reason and no words, no chat and nothing to do with it", async () => {
    const { api } = await keptFromBefore([{ text: CARD, status: "waiting", source: { kind: "customer", chat: "line:Ucustomer378" } }]);
    memoryView(api);
    await screen.findByRole("list", { name: NOT_USED });
    const row = rowWith(NOT_USED, "Something a customer said. Its words are not shown in this console.");
    expect(row.textContent).toContain(CARD_WHY);
    expect(row.textContent).toContain("Not used");
    expect(within(row).queryAllByRole("button")).toEqual([]);
    expect(document.body.textContent).not.toContain("4111");
    expect(document.body.textContent).not.toContain("Ucustomer378");
  });

  it("asks Forget in words that say it is not used now, and forgets it on yes by its id alone, nothing else changing", async () => {
    const { api, ids } = await keptFromBefore([{ text: PIN }]);
    const forget = vi.spyOn(api, "forgetFact");
    memoryView(api);
    await screen.findByRole("list", { name: NOT_USED });
    const known = texts(KNOWN);
    fireEvent.click(within(rowWith(NOT_USED, PIN_WHY)).getByRole("button", { name: "Forget" }));
    const ask = "Forget this fact? The team already doesn't use it, and forgetting removes it for good. If the team still needs the rest, Fon can tell it again without the password or number.";
    expect(within(rowWith(NOT_USED, PIN_WHY)).getByText(ask)).toBeTruthy();
    expect(document.body.innerHTML).not.toMatch(WORDS);
    fireEvent.click(within(rowWith(NOT_USED, PIN_WHY)).getByRole("button", { name: "Yes, forget it" }));
    expect((await screen.findByRole("status")).textContent).toBe("Forgotten.");
    // The relay names the shop and the fact, and nothing of the words the console never held.
    expect(forget.mock.calls).toEqual([[{ tenant: "shop_northlight", id: ids[0] }]]);
    await waitFor(() => expect(screen.queryByRole("list", { name: NOT_USED })).toBeNull());
    expect(document.body.innerHTML).not.toMatch(WORDS);
    expect(texts(KNOWN)).toEqual(known);
  });

  it("reads a reason it does not know, or none it can read, as not used, never as used, and holds neither one's words", async () => {
    const facts = [fact("f1", "Odd one", { notUsed: "looks_like_bank_account" }), fact("f2", "Odder one", { notUsed: 7 as unknown as string }), fact("f3", "Plain one")];
    memoryView(stubApi({ getMemory: async () => ({ tenant: "t1", facts, forgottenCount: 0 }) }), [{ tenant: "t1", name: "Northlight Studio", ownerName: "Fon", consent: false }], "t1");
    await screen.findByRole("list", { name: NOT_USED });
    expect(texts(KNOWN)).toEqual([expect.stringContaining("Plain one")]);
    expect(texts(NOT_USED)).toEqual([0, 1].map(() => expect.stringContaining("The team still keeps it but doesn't use it, for a reason this console can't show.")));
    for (const row of texts(NOT_USED)) expect(row).toContain(HIDDEN);
    expect(document.body.innerHTML).not.toMatch(/Odd(er)? one/);
  });

  // Item 378's review: the not-used question's last line names a password or a number, which a reason the console cannot read
  // may not be about, so such a fact's Forget asks without it.
  it("asks Forget of a fact whose reason it cannot read without naming a password or a number that may not be there", async () => {
    const facts = [fact("f1", "Odd one", { notUsed: "looks_like_bank_account" }), fact("f2", "Odder one", { notUsed: 7 as unknown as string })];
    memoryView(stubApi({ getMemory: async () => ({ tenant: "t1", facts, forgottenCount: 0 }) }), [{ tenant: "t1", name: "Northlight Studio", ownerName: "Fon", consent: false }], "t1");
    await screen.findByRole("list", { name: NOT_USED });
    const other = "Forget this fact? The team already doesn't use it, and forgetting removes it for good.";
    for (const row of rowsOf(NOT_USED)) {
      fireEvent.click(within(row).getByRole("button", { name: "Forget" }));
      expect(within(row).getByText(other)).toBeTruthy();
      expect(row.textContent).not.toMatch(/password|number/);
      fireEvent.click(within(row).getByRole("button", { name: "Keep it" }));
    }
  });
});
