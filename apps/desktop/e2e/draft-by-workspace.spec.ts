// A draft in the box stays with its workspace (item 361, app/draftScope.ts, docs/several-shops.md), against the mock bridge. A member's
// chat has the same key in every workspace that has the member, so a half-typed message to Kami in one workspace was still in Kami's box after
// a switch to another. Now the box of the workspace shown holds that workspace's own words: empty in the other, the first one's again on the
// way back, and still kept for it when the app is closed and opened again.
import { expect, test, type Page } from "@playwright/test";
import { chatOpen, startDone } from "./start";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;

async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "s1") res(msg);
    };
    ws.send(JSON.stringify({ id: "s1", op, ...params }));
  });
  ws.close();
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return reply.result;
}

const OWNED = { id: "pilot:a", name: "Northlight Studio", owner: "Fon", role: "owner" };
const HELPED = { id: "pilot:b", name: "Noi Photography", owner: "Noi", role: "helper" };

// plain words, with nothing a snapshot's JSON would write another way, so a spec can find them in it
const IN_OWNED = "Half typed for Northlight about the price list";
const IN_HELPED = "Half typed for Noi about the booking";

test.beforeEach(async () => {
  await mock("mock.reset");
});
test.afterAll(async () => {
  await mock("mock.reset");
});

/** Choose `shop` in the workspace's switcher, as a person does, and wait until it is the one named there. */
async function switchTo(page: Page, shop: { name: string }): Promise<void> {
  const button = page.getByTestId("shop-switch");
  await button.click();
  await page.getByTestId("shop-menu").getByRole("menuitemradio").filter({ hasText: shop.name }).click();
  await expect(button).toContainText(shop.name);
}

/** The app is open on Kami's chat in the first workspace, and knows which workspace that is: the switcher names it. Words typed before it
 *  does go to it too (app/draftScope.ts), which the unit tests cover, so this waits and the spec reads one thing. */
async function openInOwned(page: Page): Promise<void> {
  await mock("mock.shops", { shops: [OWNED, HELPED] });
  await page.goto("/");
  await chatOpen(page);
  await startDone(page);
  await expect(page.getByTestId("shop-switch")).toContainText(OWNED.name);
}

test("a half-typed message stays in the workspace it was typed in: the same member's box in the other is empty, and the words are back on the way home", async ({ page }) => {
  await openInOwned(page);
  await page.getByTestId("composer").fill(IN_OWNED);
  await expect(page.getByTestId("composer")).toHaveValue(IN_OWNED);

  // the other workspace has Kami too, with the same chat key: its box is its own, so it is empty
  await switchTo(page, HELPED);
  await chatOpen(page);
  await expect(page.getByTestId("composer")).toHaveValue("");

  // what is typed there stays there
  await page.getByTestId("composer").fill(IN_HELPED);
  await expect(page.getByTestId("composer")).toHaveValue(IN_HELPED);

  // and each workspace has its own again, whichever way the person goes
  await switchTo(page, OWNED);
  await chatOpen(page);
  await expect(page.getByTestId("composer")).toHaveValue(IN_OWNED);
  await switchTo(page, HELPED);
  await chatOpen(page);
  await expect(page.getByTestId("composer")).toHaveValue(IN_HELPED);
});

test("the words left in a workspace the app was not showing when it closed are there when it opens again, in the workspace they were typed in", async ({ page }) => {
  await openInOwned(page);
  await page.getByTestId("composer").fill(IN_OWNED);
  await switchTo(page, HELPED);
  await chatOpen(page);
  // the restart snapshot is written a moment after the last change (app/resumeBoot.ts) and holds the first workspace's words beside the shown one's
  await expect.poll(() => page.evaluate(() => localStorage.getItem("manut.resume") ?? "")).toContain(IN_OWNED);

  await page.reload();
  await chatOpen(page);
  await startDone(page);
  // it opens on the workspace it closed on, whose box for Kami has nothing, and the first workspace's words are not shown in it
  await expect(page.getByTestId("shop-switch")).toContainText(HELPED.name);
  await expect(page.getByTestId("composer")).toHaveValue("");

  await switchTo(page, OWNED);
  await chatOpen(page);
  await expect(page.getByTestId("composer")).toHaveValue(IN_OWNED);
});
