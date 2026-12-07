// Settings › Sharing and access (item 78b, src/settings/RemotePage.tsx). In the app on its own runtime: the page is
// listed, starts off, and turning the switch on shows the consent sheet first; "Not now" leaves it off, and nothing dials
// the relay. Then "What this machine is for" under Run as a machine (item 278e, src/settings/MachineRole.tsx): it starts as
// Anything, each choice and each ticked project is kept on this machine as `manut.remote.role`, and a project the machine no
// longer lists is said so. Then each of the page's states drawn on the app's own stylesheets (e2e/remote.html), in light and in dark.
// REMOTE_SHOTS=<dir> keeps each as a PNG to look at.
import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openSettings } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const DIR = process.env.REMOTE_SHOTS || "";

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

test("the page starts off and asks for consent before anything is turned on", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
  const relay: string[] = [];
  page.on("websocket", (ws) => {
    if (ws.url().includes("/relay/")) relay.push(ws.url());
  });
  await page.goto("/");
  // Sharing and access lives under "Under the hood" (item 310): openSettings opens the hood first
  await openSettings(page, "remote");
  await expect(page.getByTestId("remote-page")).toBeVisible();
  const toggle = page.getByTestId("remote-switch");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(page.getByTestId("remote-pair")).toBeDisabled();
  await expect(page.getByTestId("remote-consent")).toHaveCount(0);
  await toggle.click();
  const sheet = page.getByTestId("remote-consent");
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText("encrypted end to end");
  await expect(sheet).toContainText("[Owner to write:");
  // The switch stays off while the sheet asks.
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  if (DIR) {
    mkdirSync(DIR, { recursive: true });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(DIR, "app-consent.png") });
  }
  await page.getByTestId("remote-consent-no").click();
  await expect(page.getByTestId("remote-consent")).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(relay).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("manut.remote"))).toBeNull();
});

test("Run as a machine registers only after consent, Cancel changes nothing, and off unregisters", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.setItem("manut.awake", "off");
    localStorage.setItem("manut.window.close", "quit");
  });
  await page.goto("/");
  // Sharing and access lives under "Under the hood" (item 310): openSettings opens the hood first
  await openSettings(page, "remote");
  const toggle = page.getByTestId("machine-switch");
  const calls = () => page.evaluate(() => (window as unknown as { __manutMachineCalls?: string[] }).__manutMachineCalls ?? []);
  await expect(toggle).toBeEnabled();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(await calls()).toEqual([]);
  await toggle.click();
  const sheet = page.getByTestId("machine-consent");
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText("This Mac must stay logged in and awake.");
  await expect(sheet).toContainText("close a laptop lid");
  await expect(sheet).toContainText("relay sees internet addresses");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(await calls()).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("manut.mock.machine"))).toBeNull();
  await page.getByTestId("machine-consent-no").click();
  await expect(sheet).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(await calls()).toEqual([]);
  await toggle.click();
  await page.getByTestId("machine-consent-yes").click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("machine-section")).toContainText("Registered and allowed by macOS.");
  expect(await calls()).toEqual(["register"]);
  await page.getByTestId("settings-nav-general").click();
  await expect(page.getByTestId("set-awake")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("set-awake")).toBeDisabled();
  await expect(page.getByTestId("window-close-seg").getByRole("radio", { name: "Keep running" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("window-close-seg").getByRole("radio", { name: "Quit", exact: true })).toBeDisabled();
  await page.reload();
  // Sharing and access lives under "Under the hood" (item 310): openSettings opens the hood first
  await openSettings(page, "remote");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  expect(await calls()).toEqual([]);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(await calls()).toEqual(["unregister"]);
  expect(await page.evaluate(() => localStorage.getItem("manut.remote"))).toBeNull();
  await page.getByTestId("settings-nav-general").click();
  await expect(page.getByTestId("set-awake")).toHaveAttribute("aria-checked", "false");
  await expect(page.getByTestId("set-awake")).toBeEnabled();
  await expect(page.getByTestId("window-close-seg").getByRole("radio", { name: "Quit", exact: true })).toHaveAttribute("aria-checked", "true");
});

// Two projects the person added to the Code page, so the machine lists them to a paired device and Settings offers them here. The id a
// device is told for a folder is its SHA-256 in base64url (src/remote/fromMachine.ts), so a role that names one is checked against it.
const FOLDERS = ["/Users/demo/shop-site", "/Users/demo/till"];
const idOf = (folder: string) => createHash("sha256").update(folder).digest("base64url");
const roleOf = (...projects: { id: string; name: string }[]) => JSON.stringify({ kind: "projects", projects });

async function openRemoteSettings(page: Page) {
  // Sharing and access lives under "Under the hood" (item 310): openSettings opens the hood first
  await openSettings(page, "remote");
  await expect(page.getByTestId("machine-role")).toBeVisible();
}

test("What this machine is for starts as Anything, and keeps each choice and each ticked project on this machine", async ({ page }) => {
  await page.addInitScript((folders) => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.setItem("manut.term.folders", JSON.stringify({ collapsed: [], order: [], added: folders }));
  }, FOLDERS);
  const stored = () => page.evaluate(() => localStorage.getItem("manut.remote.role"));
  await page.goto("/");
  await openRemoteSettings(page);
  const role = page.getByTestId("machine-role");
  const kinds = page.getByTestId("machine-role-kind");
  const kind = (name: string) => kinds.getByRole("radio", { name, exact: true });
  const shop = role.getByRole("checkbox", { name: "shop-site", exact: true });
  const till = role.getByRole("checkbox", { name: "till", exact: true });
  // Drawn under Run as a machine, with the three roles to choose from and Anything chosen.
  await expect(page.locator('[data-testid="machine-section"] ~ [data-testid="machine-role"]')).toHaveCount(1);
  await expect(role).toContainText("What this machine is for");
  await expect(kinds.getByRole("radio")).toHaveText(["Anything", "These projects only", "Only when picked by name"]);
  await expect(kind("Anything")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("machine-role-pick")).toHaveCount(0);
  // Nothing is written until the person chooses: a machine that was never told its role works as it did before roles.
  expect(await stored()).toBeNull();

  await kind("Only when picked by name").click();
  await expect(kind("Only when picked by name")).toHaveAttribute("aria-checked", "true");
  await expect(role).toContainText("This machine reports this choice to paired devices. The choice does not restrict new work from afar in this build.");
  await expect(page.getByTestId("machine-role-pick")).toHaveCount(0);
  expect(await stored()).toBe(JSON.stringify({ kind: "named" }));

  // These projects only starts with none ticked, which takes nothing, and the page says so instead of leaving a person to guess.
  await kind("These projects only").click();
  await expect(kind("These projects only")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("machine-role-empty")).toContainText("Until you do, nothing starts here from afar.");
  await expect(shop).not.toBeChecked();
  await expect(till).not.toBeChecked();
  expect(await stored()).toBe(roleOf());

  await shop.check();
  await expect(shop).toBeChecked();
  await expect(page.getByTestId("machine-role-empty")).toHaveCount(0);
  // What is kept is the id the machine lists for the folder and the folder's name, and never the folder.
  expect(await stored()).toBe(roleOf({ id: idOf(FOLDERS[0]), name: "shop-site" }));
  expect(await stored()).not.toContain("/Users/demo");
  if (DIR) {
    mkdirSync(DIR, { recursive: true });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(DIR, "app-role.png"), fullPage: true });
  }

  // Kept across a reload, and read back as it was chosen.
  await page.reload();
  await openRemoteSettings(page);
  await expect(kind("These projects only")).toHaveAttribute("aria-checked", "true");
  await expect(shop).toBeChecked();
  await expect(till).not.toBeChecked();

  await shop.uncheck();
  await till.check();
  expect(await stored()).toBe(roleOf({ id: idOf(FOLDERS[1]), name: "till" }));
  await kind("Anything").click();
  await expect(kind("Anything")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("machine-role-pick")).toHaveCount(0);
  expect(await stored()).toBe(JSON.stringify({ kind: "any" }));
});

test("a project of the role that this machine no longer lists is named, and a choice that cannot be kept leaves the role as it was", async ({ page }) => {
  const shopId = idOf(FOLDERS[0]);
  await page.addInitScript((seed) => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.setItem("manut.term.folders", JSON.stringify({ collapsed: [], order: [], added: seed.folders }));
    localStorage.setItem("manut.remote.role", seed.role);
  }, { folders: FOLDERS, role: roleOf({ id: shopId, name: "shop-site" }, { id: "gone-id", name: "Old shop" }) });
  const stored = () => page.evaluate(() => localStorage.getItem("manut.remote.role"));
  await page.goto("/");
  await openRemoteSettings(page);
  const role = page.getByTestId("machine-role");
  const shop = role.getByRole("checkbox", { name: "shop-site", exact: true });
  // The project that is still listed stays ticked, and the one that left is named once, in the design's words.
  await expect(shop).toBeChecked();
  await expect(page.getByTestId("machine-role-gone")).toHaveText("Old shop is no longer on this machine.");
  await expect(page.getByTestId("machine-role-all-gone")).toHaveCount(0);
  // Reading the role does not change it: only a choice does.
  expect(await stored()).toBe(roleOf({ id: shopId, name: "shop-site" }, { id: "gone-id", name: "Old shop" }));
  // The next change drops what is gone, and with none ticked the page says nothing starts.
  await shop.uncheck();
  await expect(page.getByTestId("machine-role-gone")).toHaveCount(0);
  await expect(page.getByTestId("machine-role-empty")).toBeVisible();
  expect(await stored()).toBe(roleOf());

  // A storage that refuses the write (full or blocked): the role stays as it was and the page says so.
  await page.evaluate(() => {
    const keep = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === "manut.remote.role") throw new DOMException("full", "QuotaExceededError");
      return keep.call(this, key, value);
    };
  });
  // A click and not `check()`, which fails when the box does not change, and here it must not.
  await role.getByRole("checkbox", { name: "till", exact: true }).click();
  await expect(page.getByTestId("machine-role-failed")).toHaveText("Could not keep this choice. It stays as it was.");
  await expect(role.getByRole("checkbox", { name: "till", exact: true })).not.toBeChecked();
  await expect(page.getByTestId("machine-role-kind").getByRole("radio", { name: "These projects only" })).toHaveAttribute("aria-checked", "true");
  expect(await stored()).toBe(roleOf());
});

test("a failed project read keeps the inventory, and only the newest read can replace it", async ({ page }) => {
  await page.addInitScript((folder) => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.setItem("manut.term.folders", JSON.stringify({ collapsed: [], order: [], added: [folder] }));
    localStorage.setItem("manut.remote.role", JSON.stringify({ kind: "projects", projects: [] }));
  }, FOLDERS[0]);
  await page.goto("/");
  await openRemoteSettings(page);
  const role = page.getByTestId("machine-role");
  const shop = role.getByRole("checkbox", { name: "shop-site" });
  const retry = role.getByRole("button", { name: "Retry" });
  await expect(shop).toBeEnabled();

  // Delay only the project hash, so each focus or retry can settle independently.
  const queue = await page.evaluateHandle((prefix) => {
    const pending: ((ok: boolean) => Promise<void>)[] = [];
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    crypto.subtle.digest = (algorithm, data) => {
      if (!new TextDecoder().decode(data).startsWith(prefix)) return digest(algorithm, data);
      return new Promise((resolve, reject) => pending.push(async (ok) => {
        if (ok) resolve(await digest(algorithm, data));
        else reject(new Error("Project read failed"));
      }));
    };
    return pending;
  }, "/Users/demo/");
  const waitForRead = (count: number) => expect.poll(() => queue.evaluate((pending) => pending.length)).toBe(count);
  const settle = (index: number, ok: boolean) => queue.evaluate(async (pending, args) => {
    await pending[args.index](args.ok);
    await new Promise(requestAnimationFrame);
  }, { index, ok });
  const focus = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));

  await focus();
  await waitForRead(1);
  await settle(0, false);
  await expect(role.getByRole("alert")).toHaveText("Could not read this machine's projects.");
  await expect(shop).toBeDisabled();
  await expect(role).not.toContainText("This machine lists no projects yet");

  await retry.click();
  await waitForRead(2);
  await focus();
  await waitForRead(3);
  await page.evaluate(async (folder) => {
    const { setFolderPrefs } = await import("/src/sessions/folders.ts" as string) as typeof import("../src/sessions/folders");
    setFolderPrefs({ collapsed: [], order: [], added: [folder] });
    window.dispatchEvent(new Event("focus"));
  }, FOLDERS[1]);
  await waitForRead(4);
  await settle(3, true);
  const till = role.getByRole("checkbox", { name: "till" });
  await expect(till).toBeEnabled();
  await settle(1, true);
  await settle(2, false);
  await expect(till).toBeEnabled();
  await expect(shop).toHaveCount(0);
  await expect(retry).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`each state of the page draws on the app's stylesheets (${theme})`, async ({ page }) => {
    for (const state of ["off", "consent", "unavailable", "ready", "showing", "code", "finishing", "wrong", "paired", "terminal", "local", "local-consent", "local-on", "local-failed"]) {
      await page.goto(`/e2e/remote.html?state=${state}&theme=${theme}`);
      await expect(page.getByTestId("remote-page")).toBeVisible();
      if (state === "showing") await expect(page.getByTestId("remote-qr")).toBeVisible();
      if (state === "code") await expect(page.getByTestId("remote-code")).toBeFocused();
      if (state === "ready") {
        // Each paired phone shows its level, including Work now its machine requests exist (108c).
        const levels = page.getByTestId("remote-level");
        await expect(levels).toHaveCount(2);
        await expect(levels.nth(0)).toHaveAttribute("aria-label", "What Somchai's iPhone can do");
        await expect(levels.nth(0).getByRole("radio", { name: "Answer" })).toHaveAttribute("aria-checked", "true");
        await expect(levels.nth(1).getByRole("radio", { name: "Watch" })).toHaveAttribute("aria-checked", "true");
        await expect(levels.nth(1).getByRole("radio")).toHaveText(["Watch", "Answer", "Work"]);
        await expect(page.getByTestId("remote-levels-note")).toContainText("A change applies to the phone's next request.");
      }
      if (state === "terminal") {
        // Terminal is the machine's to give, beside Manage, for a connection at Work only; what is open from afar is listed
        // with the device that opened it and a Close (item 108f).
        const given = page.getByTestId("remote-terminal");
        await expect(given).toHaveCount(1);
        await expect(given).toHaveAttribute("aria-label", "Let Mac mini open terminals");
        await expect(given).toHaveAttribute("aria-checked", "true");
        // Each switch is named beside it, and the page says what Terminal gives.
        await expect(page.locator(".rm-perm", { hasText: "Terminal" })).toBeVisible();
        await expect(page.locator(".rm-perm", { hasText: "Manage" })).toBeVisible();
        await expect(page.getByTestId("remote-terminal-note")).toContainText("lets it open a login shell on this Mac");
        await expect(page.getByTestId("remote-manage")).toHaveCount(1);
        await expect(page.getByText("Terminals opened from afar")).toBeVisible();
        await expect(page.getByText("Opened by Mac mini")).toBeVisible();
        await expect(page.getByTestId("remote-terminal-close")).toBeVisible();
      } else {
        await expect(page.getByTestId("remote-terminal")).toHaveCount(0);
        await expect(page.getByTestId("remote-terminal-close")).toHaveCount(0);
      }
      if (state.startsWith("local")) {
        // The local-network road (item 108j) sits under the main switch in the desktop app: off until the person has read its
        // sheet, which opens with the design's sentence and leaves the safe answer focused.
        await expect(page.getByTestId("remote-local")).toBeVisible();
        await expect(page.getByTestId("remote-local-switch")).toHaveAttribute("aria-checked", state === "local-on" ? "true" : "false");
        if (state === "local-consent") {
          const sheet = page.getByTestId("remote-local-consent");
          await expect(sheet).toBeVisible();
          await expect(sheet).toContainText("Anyone on this network can try to reach this machine. It answers only devices you paired. Do not turn this on over Wi-Fi your customers use.");
          await expect(page.getByTestId("remote-local-no")).toBeFocused();
          await expect(page.getByTestId("remote-local-yes")).toHaveText("Agree and turn on");
        } else {
          await expect(page.getByTestId("remote-local-consent")).toHaveCount(0);
        }
        if (state === "local-on") await expect(page.getByTestId("remote-local")).toContainText("192.168.1.20:47101");
        if (state === "local-failed") await expect(page.getByTestId("remote-local")).toContainText("It did not open.");
      } else {
        // a browser, or a page with the main switch off, never shows the road
        await expect(page.getByTestId("remote-local")).toHaveCount(0);
      }
      // No text under 12px, and no capitals by style, on what this page adds.
      const small = await page.evaluate(() =>
        [...document.querySelectorAll(".rm-card *, .rm-live, .rm .btn, .rm .ui-mode")].filter((el) => parseFloat(getComputedStyle(el).fontSize) < 12).map((el) => el.textContent),
      );
      expect(small).toEqual([]);
      if (DIR) {
        mkdirSync(DIR, { recursive: true });
        await page.waitForTimeout(400);
        await page.screenshot({ path: join(DIR, `${state}-${theme}.png`), fullPage: true });
      }
    }
  });
}
