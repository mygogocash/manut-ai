// Item 110: the Code page's phone simulators band (docs/phone-simulators.md), in a browser against a stand-in shell
// (`window.__manutSimulators`, src/simulators/shell.ts): closed until opened, the list, Start and Shut down, a device's
// screen as a picture from memory, an Android tap and typing, text the keyboard cannot type (or with more `%s` than one
// typing takes, item 110a) refused before anything is sent, and Erase behind its own confirm. No simulator, Simulator.app or tool runs; the stand-in only records each call.
import { expect, test, type Page } from "@playwright/test";
import { codeTab, openCode } from "./start";

const IPHONE = "ios:0A1B2C3D-4E5F-4061-8293-A4B5C6D7E8F9";
const PIXEL = "android:Pixel_9_API_36";

async function standIn(page: Page, found = { ios: true, android: true }) {
  await page.addInitScript(({ found, IPHONE, PIXEL }) => {
    const devices = [
      { id: IPHONE, name: "iPhone 18 Pro", platform: "ios", system: "iOS 27.2", state: "off" },
      { id: PIXEL, name: "Pixel_9_API_36", platform: "android", system: "Android", state: "on" },
    ];
    const calls: unknown[] = [];
    (window as unknown as { __simCalls: unknown[] }).__simCalls = calls;
    const lists = { count: 0 };
    (window as unknown as { __simLists: { count: number } }).__simLists = lists;
    const device = (id: string) => devices.find((d) => d.id === id)!;
    // A phone-shaped picture drawn on a canvas, sent as the shell sends one: a PNG in base64url without padding.
    const picture = (id: string) => {
      const canvas = document.createElement("canvas");
      canvas.width = 195; canvas.height = 422;
      const g = canvas.getContext("2d")!;
      g.fillStyle = id.startsWith("ios:") ? "#1f3b2d" : "#20304a"; g.fillRect(0, 0, 195, 422);
      g.fillStyle = "#f6f1e7"; for (let i = 0; i < 4; i++) g.fillRect(24 + i * 40, 90, 28, 28);
      g.fillStyle = "#c2410c"; g.fillRect(24, 360, 147, 30);
      const b64 = canvas.toDataURL("image/png").split(",")[1]!;
      return { mime: "image/png", data: b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""), width: 195, height: 422 };
    };
    (window as unknown as { __manutSimulators: unknown }).__manutSimulators = {
      found: async () => found,
      list: async () => (lists.count++, { ios: found.ios ? "ready" : "missing", android: found.android ? "ready" : "missing", devices: devices.filter((d) => (d.platform === "ios" ? found.ios : found.android)).map((d) => ({ ...d })) }),
      start: async (id: string) => { calls.push(["start", id]); device(id).state = "on"; },
      stop: async (id: string) => { calls.push(["stop", id]); device(id).state = "off"; },
      erase: async (id: string) => { calls.push(["erase", id]); },
      picture: async (id: string) => picture(id),
      // a typing takes a moment, as adb's does, so a second press can come while the first is on its way
      input: async (id: string, input: unknown) => {
        calls.push(["input", id, input]); await new Promise((r) => setTimeout(r, 300));
        // as the shell says when typing reached the device and did not finish
        if ((input as { text?: string }).text === "half typed") throw "uncertain";
        // as the shell says when the device is still doing another press (item 110a)
        if ((input as { text?: string }).text === "too soon") throw "busy";
      },
    };
  }, { found, IPHONE, PIXEL });
}
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __simCalls: unknown[] }).__simCalls);

test("with neither tool on the Mac the band says so plainly and offers nothing", async ({ page }) => {
  await standIn(page, { ios: false, android: false });
  await page.goto("/");
  await openCode(page);
  await codeTab(page, "phones");
  const band = page.getByTestId("sims");
  await expect(band.getByTestId("sims-none")).toContainText("Neither is installed");
  await expect(band.getByTestId("sims-open")).toHaveCount(0);
});

test("the band lists, starts, shows a screen, taps and types on Android, and erases only behind its confirm", async ({ page }, info) => {
  await standIn(page);
  await page.goto("/");
  await openCode(page);
  await codeTab(page, "phones");
  const band = page.getByTestId("sims");
  await expect(band).toContainText("Nothing runs until you open this.");
  await expect(band.getByTestId("sims-row-ios")).toHaveCount(0);
  await band.screenshot({ path: info.outputPath("sims-closed.png") });

  await band.getByTestId("sims-open").click();
  const iphone = band.getByTestId("sims-row-ios"), pixel = band.getByTestId("sims-row-android");
  await expect(iphone).toContainText("iPhone 18 Pro");
  // Listed once on opening and then every five seconds, never again for each time the page draws itself.
  await page.waitForTimeout(6000);
  const listed = await page.evaluate(() => (window as unknown as { __simLists: { count: number } }).__simLists.count);
  expect(listed).toBeGreaterThanOrEqual(2);
  expect(listed).toBeLessThanOrEqual(3);
  await expect(iphone.getByTestId("sims-state")).toHaveText("Off");
  await expect(pixel.getByTestId("sims-state")).toHaveText("On");
  await band.screenshot({ path: info.outputPath("sims-list.png") });

  await iphone.getByRole("button", { name: "Start", exact: true }).click();
  await expect(iphone.getByTestId("sims-state")).toHaveText("On");

  await pixel.getByRole("button", { name: "Show", exact: true }).click();
  const image = pixel.getByRole("img", { name: "The screen of Pixel_9_API_36" });
  await expect(image).toHaveAttribute("src", /^blob:/);
  // The picture decodes as an image of the shell's size: a raster from memory, never markup or an address.
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBe(195);
  await image.click({ position: { x: 10, y: 10 } });
  await pixel.getByLabel("Type into it").fill("hello world 100%sure");
  // a second press while the first is on its way types nothing twice, and words typed meanwhile stay in the box
  await pixel.getByRole("button", { name: "Send", exact: true }).click();
  await pixel.getByLabel("Type into it").press("Enter");
  await pixel.getByLabel("Type into it").fill("next words");
  await expect.poll(async () => JSON.stringify(await calls(page))).toContain('"text":"hello world 100%sure"');
  await expect(pixel.getByRole("button", { name: "Send", exact: true })).toBeEnabled();
  expect(JSON.stringify(await calls(page)).split('"text":"hello world 100%sure"').length - 1).toBe(1);
  await expect(pixel.getByLabel("Type into it")).toHaveValue("next words");
  const sent = (await calls(page)) as [string, string, { kind: string; x?: number; y?: number }][];
  const tap = sent.find(([what, , input]) => what === "input" && input.kind === "click")!;
  expect(tap[1]).toBe(PIXEL);
  expect(tap[2].x).toBeGreaterThan(0); expect(tap[2].x).toBeLessThan(0.2);
  // typing that may have arrived in part says so, and the words stay for the person to look before sending again
  await pixel.getByLabel("Type into it").fill("half typed");
  await pixel.getByRole("button", { name: "Send", exact: true }).click();
  await expect(pixel).toContainText("It may have typed part of that.");
  await expect(pixel.getByLabel("Type into it")).toHaveValue("half typed");
  await pixel.getByLabel("Type into it").fill("สวัสดี");
  await pixel.getByRole("button", { name: "Send", exact: true }).click();
  await expect(pixel).toContainText("Only English letters, digits and punctuation");
  expect(JSON.stringify(await calls(page))).not.toContain("สวัสดี");
  // more than seven %s is more than one typing takes (item 110a): said by its own words, and nothing is sent
  await pixel.getByLabel("Type into it").fill("%s ".repeat(8));
  await pixel.getByRole("button", { name: "Send", exact: true }).click();
  await expect(pixel).toContainText("Up to seven %s can be typed");
  await expect(pixel).not.toContainText("Only English letters");
  expect(JSON.stringify(await calls(page))).not.toContain("%s %s %s %s %s %s %s %s");
  // a device still busy with its last press says so, and the words stay to be sent again
  await pixel.getByLabel("Type into it").fill("too soon");
  await pixel.getByRole("button", { name: "Send", exact: true }).click();
  await expect(pixel).toContainText("It is still busy with the last press.");
  await expect(pixel.getByLabel("Type into it")).toHaveValue("too soon");
  await band.screenshot({ path: info.outputPath("sims-android-screen.png") });

  // An iPhone simulator's screen offers no tapping or typing.
  await iphone.getByRole("button", { name: "Show", exact: true }).click();
  await expect(iphone.getByRole("img", { name: "The screen of iPhone 18 Pro" })).toBeVisible();
  await expect(iphone.getByLabel("Type into it")).toHaveCount(0);
  await expect(iphone).toContainText("Tapping and typing are not available for it.");

  // Erase is offered only while off, and only goes through its own confirm.
  await expect(iphone.getByRole("button", { name: "Erase", exact: true })).toHaveCount(0);
  await iphone.getByRole("button", { name: "Shut down", exact: true }).click();
  await expect(iphone.getByTestId("sims-state")).toHaveText("Off");
  await iphone.getByRole("button", { name: "Erase", exact: true }).click();
  await expect(iphone).toContainText("Erase iPhone 18 Pro? Its apps and their data go");
  await band.screenshot({ path: info.outputPath("sims-erase-ask.png") });
  expect(JSON.stringify(await calls(page))).not.toContain('"erase"');
  await iphone.getByTestId("sims-erase-yes").click();
  await expect.poll(async () => JSON.stringify(await calls(page))).toContain(`["erase","${IPHONE}"]`);
  await expect(band).not.toContainText(/install|testflight|publish/i);
});
