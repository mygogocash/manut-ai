// QA round 2, problem 7: the controls the QA pass found under 24px tall (a pointer target's minimum, WCAG 2.2 AA; the redesign's
// design system gives 44px to a press area on a touch screen and nothing smaller for the desktop). Practice mode, in the browser.
// Each page is read for every visible button and link, so a new small control on these pages fails here too.
import { expect, test, type Page } from "@playwright/test";
import { openCode, openMore } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
        ],
      },
    ],
  },
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

/** Every visible button, link and menu-less control inside `scope` shorter than 24px, as "testid or text: height". */
async function small(page: Page, scope: string): Promise<string[]> {
  return page.locator(scope).evaluate((root) => {
    const out: string[] = [];
    const controls = "button, a[href], [role=button], [role=switch], select, input:not([type=hidden])";
    for (const el of [root as HTMLElement, ...root.querySelectorAll<HTMLElement>(controls)].filter((e) => e.matches(controls))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === "hidden") continue;
      if (r.height < 24) out.push(`${el.dataset.testid || el.textContent?.trim().slice(0, 30) || el.tagName}: ${Math.round(r.height * 10) / 10}`);
    }
    return out;
  });
}

test("Home's Practice mode line and See history are 24px tall at least", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  expect(await small(page, '[data-testid="mode-line"]')).toEqual([]);
  expect(await small(page, '[data-testid="page-home"]')).toEqual([]);
});

test("Code's New lane and the New chat or terminal row are 24px tall at least", async ({ page }) => {
  // the first-visit cards done and the Developer view, which is the page with the lanes band and the Terminals row
  await page.addInitScript(() => {
    localStorage.setItem("manut.code.visit", "done");
    localStorage.setItem("manut.code.view", "developer");
  });
  await page.goto("/");
  await openCode(page);
  await expect(page.getByTestId("lane-new")).toBeVisible();
  expect(await small(page, '[data-testid="page-code"]')).toEqual([]);
});

test("Activity's rows are 24px tall at least", async ({ page }) => {
  await page.goto("/");
  await openMore(page, "activity");
  await expect(page.getByTestId("page-activity")).toBeVisible();
  // The rows load after the page shell, and a scan before them finds no control and passes without measuring anything.
  await expect(page.getByTestId("act-row").first()).toBeVisible();
  expect(await small(page, '[data-testid="page-activity"]')).toEqual([]);
});

test("Customize's links (Correct, Forget, Remove) are 24px tall at least", async ({ page }) => {
  await page.goto("/");
  await openMore(page, "customize");
  await expect(page.getByTestId("page-customize")).toBeVisible();
  // Memory and routines load after the shell too, so wait for both panes to stop being busy before the scan.
  await expect(page.getByTestId("memory-pane")).not.toHaveAttribute("aria-busy", "true");
  await expect(page.getByTestId("routines")).not.toHaveAttribute("aria-busy", "true");
  expect(await small(page, '[data-testid="page-customize"]')).toEqual([]);
});
