import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/api";
import { createFakeApi } from "../src/api/fake";
import { OpsConsole } from "../src/ops/OpsConsole";
import { readOperatorKey } from "../src/ops/operatorKey";
import { renderWithApi } from "./helpers";

// The console's new-shop form and a shop's first week, against the practice fake: the form offers the three shop
// templates and says what each sets up, a shop made from one opens on its first-week questions, and the operator relays
// the owner's answer, which becomes a fact the owner said.

const NOW = Date.parse("2026-11-23T03:00:00Z");

function fakeApi() {
  return createFakeApi({ operatorKey: readOperatorKey, now: () => NOW, webOrigin: "https://web.test" });
}

async function newShopForm() {
  fireEvent.click(await screen.findByRole("button", { name: "New workspace" }));
  return screen.findByRole("form", { name: "New workspace" });
}

describe("making a workspace from a template", () => {
  it("offers the three templates, says what each sets up, and opens the new workspace on its first week", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    const api = fakeApi();
    const create = vi.spyOn(api, "createShop");
    renderWithApi(<OpsConsole />, api);

    const form = await newShopForm();
    const select = within(form).getByLabelText("Start from a template") as HTMLSelectElement;
    await waitFor(() => expect(select.options).toHaveLength(4));
    expect([...select.options].map((option) => option.text)).toEqual(["No template", "Handmade and gifts",
      "Clothes and accessories", "Packaged food and drinks"]);
    expect(within(form).getByText(/Every team member on, no routines/)).toBeTruthy();

    fireEvent.change(within(form).getByLabelText("Workspace's name"), { target: { value: "  Willow Bakery " } });
    fireEvent.change(within(form).getByLabelText("Owner's name"), { target: { value: "Dao" } });
    fireEvent.change(select, { target: { value: "food" } });
    const summary = within(form).getByRole("region", { name: "What Packaged food and drinks sets up" });
    expect(within(summary).getByText("Workspaces selling packaged food and drinks that keep for a limited time.")).toBeTruthy();
    expect(within(summary).getByText("Turns on Nam and Ton. Manut is always on.")).toBeTruthy();
    expect(within(summary).getByText("On the last day of the month at 18:00: Send the books to FlowAccount. Asks first."))
      .toBeTruthy();
    expect(within(summary).getByText(/Each starts paused/)).toBeTruthy();
    expect(within(summary).getByText("4 questions for Manut to ask Dao in the first week.")).toBeTruthy();

    fireEvent.click(within(form).getByRole("button", { name: "Create workspace" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith({ name: "Willow Bakery", ownerName: "Dao", template: "food" }));

    // The new shop is chosen, on its first week, and the form is gone.
    const shopButton = await screen.findByRole("button", { name: "Willow Bakery" });
    await waitFor(() => expect(shopButton.getAttribute("aria-current")).toBe("page"));
    expect(screen.queryByRole("form", { name: "New workspace" })).toBeNull();
    expect(screen.getByRole("tab", { name: "First week" }).getAttribute("aria-selected")).toBe("true");
    const list = await screen.findByRole("list", { name: "First-week questions" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(4);
    expect(within(list).getByText("How long does each product keep?")).toBeTruthy();
    expect(screen.getByText(/Made from the Packaged food and drinks template/)).toBeTruthy();
  });

  it("makes a workspace with no template, which has no first week, and can be put away", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    const api = fakeApi();
    renderWithApi(<OpsConsole />, api);

    let form = await newShopForm();
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "New workspace" })).toBeNull();

    form = await newShopForm();
    const create = within(form).getByRole("button", { name: "Create workspace" }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.change(within(form).getByLabelText("Workspace's name"), { target: { value: "Plain Workspace" } });
    fireEvent.change(within(form).getByLabelText("Owner's name"), { target: { value: "Fon" } });
    fireEvent.click(create);
    const shopButton = await screen.findByRole("button", { name: "Plain Workspace" });
    await waitFor(() => expect(shopButton.getAttribute("aria-current")).toBe("page"));
    // With no first week, a new shop opens on its LINE account, which is where it is set up.
    expect(screen.getByRole("tab", { name: "LINE account" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("tab", { name: "First week" })).toBeNull();
    // Northlight Studio, from before templates, has none either.
    fireEvent.click(within(screen.getByRole("navigation", { name: "Console" })).getByRole("button", { name: "Northlight Studio" }));
    expect(screen.queryByRole("tab", { name: "First week" })).toBeNull();
  });

  it("says why a workspace was not made, and makes none", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    const api = fakeApi();
    vi.spyOn(api, "createShop").mockRejectedValueOnce(new ApiError(400, "unknown_template"));
    renderWithApi(<OpsConsole />, api);
    const form = await newShopForm();
    fireEvent.change(within(form).getByLabelText("Workspace's name"), { target: { value: "Willow Bakery" } });
    fireEvent.change(within(form).getByLabelText("Owner's name"), { target: { value: "Dao" } });
    fireEvent.click(within(form).getByRole("button", { name: "Create workspace" }));
    expect((await within(form).findByRole("alert")).textContent).toMatch(/does not know that template/);
    expect(screen.queryByRole("button", { name: "Willow Bakery" })).toBeNull();
  });
});

describe("a workspace's first week", () => {
  it("relays the owner's answer, which becomes a fact the owner said", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    const api = fakeApi();
    const { tenant } = await api.createShop({ name: "Northlight Studio Two", ownerName: "Fon", template: "handmade" });
    const answer = vi.spyOn(api, "answerQuestion");
    renderWithApi(<OpsConsole />, api);

    // The console opens on the Shops table, so the shop's own page is opened from the side menu.
    const nav = await screen.findByRole("navigation", { name: "Console" });
    fireEvent.click(await within(nav).findByRole("button", { name: "Northlight Studio Two" }));
    fireEvent.click(await screen.findByRole("tab", { name: "First week" }));
    const list = await screen.findByRole("list", { name: "First-week questions" });
    const first = within(list).getAllByRole("listitem")[0]!;
    expect(within(first).getByText("What is your price list?")).toBeTruthy();
    const box = within(first).getByLabelText("Fon's answer");
    const save = within(first).getByRole("button", { name: "Save answer" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(box, { target: { value: "  A logo project is ฿8,900 and a photo day ฿4,500.  " } });
    expect(within(first).getByText(/48 of 280 characters/)).toBeTruthy();
    fireEvent.click(save);

    await within(list).findByText("A logo project is ฿8,900 and a photo day ฿4,500.");
    expect(answer).toHaveBeenCalledWith({ tenant, questionId: "q1", text: "A logo project is ฿8,900 and a photo day ฿4,500." });
    // In what the team knows, as the owner's own.
    expect((await api.getMemory(tenant)).facts).toEqual([expect.objectContaining({
      text: "A logo project is ฿8,900 and a photo day ฿4,500.", status: "confirmed", source: { kind: "owner" } })]);

    // The same words for another question: the team already knows them, and says so in that question's row.
    const second = within(list).getAllByRole("listitem")[1]!;
    fireEvent.change(within(second).getByLabelText("Fon's answer"), { target: { value: "A logo project is ฿8,900 and a photo day ฿4,500." } });
    fireEvent.click(within(second).getByRole("button", { name: "Save answer" }));
    expect((await within(second).findByRole("alert")).textContent).toMatch(/already knows exactly this/);
  });

  // Item 378: an answer whose fact the team keeps but does not use, because its words, kept before item 364, look like they
  // hold a password (a made-up door code), as the API answers it. The console says it is answered and kept, not used, with the
  // reason, never shows it as what the team knows, and never holds its words.
  it("says an answer the team keeps but does not use is answered and kept, not used, with the reason, and shows none of its words", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    const api = fakeApi();
    await api.createShop({ name: "Northlight Studio Two", ownerName: "Fon", template: "handmade" });
    const read = api.getQuestions.bind(api);
    vi.spyOn(api, "getQuestions").mockImplementation(async (tenant) => {
      const questions = await read(tenant);
      return { ...questions, questions: questions.questions.map((question, index) => (index > 0 ? question : { ...question,
        answer: { factId: "f9", text: "The back door code is 4821", answeredAt: "2026-11-01T03:00:00.000Z", notUsed: "looks_like_password" } })) };
    });
    renderWithApi(<OpsConsole />, api);

    const nav = await screen.findByRole("navigation", { name: "Console" });
    fireEvent.click(await within(nav).findByRole("button", { name: "Northlight Studio Two" }));
    fireEvent.click(await screen.findByRole("tab", { name: "First week" }));
    const list = await screen.findByRole("list", { name: "First-week questions" });
    const [first, second] = within(list).getAllByRole("listitem");
    expect(within(first!).getByText("What is your price list?")).toBeTruthy();
    expect(within(first!).getByText("Answered")).toBeTruthy();
    expect(within(first!).getByText("Kept, not used. Its words are not shown in this console.")).toBeTruthy();
    expect(within(first!).getByText("It looks like it holds a password or a PIN. The team still keeps it but doesn't use it, because what it uses can end up in its answers to anyone.")).toBeTruthy();
    // It is answered, so there is no box to answer it again; the next question is still open.
    expect(within(first!).queryByRole("textbox")).toBeNull();
    expect(within(second!).getByLabelText("Fon's answer")).toBeTruthy();
    // The words are nowhere on the page: not drawn, not in an attribute.
    expect(document.body.innerHTML).not.toMatch(/4821|door code/);
  });

  // Item 378's review: a reason this console does not know (a newer API's), or one that is not words at all, still means the
  // team keeps the answer but does not use it. The row says so with the reason it can give, never shows the answer as used, and
  // holds none of its words.
  it("says an answer whose reason it cannot read is kept, not used, for a reason it can't show, and shows none of its words", async () => {
    sessionStorage.setItem("manut.pilot.operatorKey", "op-key-123");
    const api = fakeApi();
    await api.createShop({ name: "Northlight Studio Three", ownerName: "Fon", template: "handmade" });
    const read = api.getQuestions.bind(api);
    const odd = ["looks_like_bank_account", 7 as unknown as string];
    const words = ["The back door code is 4821", "Card 4111 1111 1111 1111 for deposits"];
    vi.spyOn(api, "getQuestions").mockImplementation(async (tenant) => {
      const questions = await read(tenant);
      return { ...questions, questions: questions.questions.map((question, index) => (index > 1 ? question : { ...question,
        answer: { factId: `f${index + 8}`, text: words[index]!, answeredAt: "2026-11-01T03:00:00.000Z", notUsed: odd[index]! } })) };
    });
    renderWithApi(<OpsConsole />, api);

    const nav = await screen.findByRole("navigation", { name: "Console" });
    fireEvent.click(await within(nav).findByRole("button", { name: "Northlight Studio Three" }));
    fireEvent.click(await screen.findByRole("tab", { name: "First week" }));
    const list = await screen.findByRole("list", { name: "First-week questions" });
    const [first, second, third] = within(list).getAllByRole("listitem");
    for (const row of [first!, second!]) {
      expect(within(row).getByText("Answered")).toBeTruthy();
      expect(within(row).getByText("Kept, not used. Its words are not shown in this console.")).toBeTruthy();
      expect(within(row).getByText("The team still keeps it but doesn't use it, for a reason this console can't show.")).toBeTruthy();
      expect(within(row).queryByRole("textbox")).toBeNull();
    }
    expect(within(third!).getByLabelText("Fon's answer")).toBeTruthy();
    expect(document.body.innerHTML).not.toMatch(/4821|4111|door code|deposits/);
  });
});
