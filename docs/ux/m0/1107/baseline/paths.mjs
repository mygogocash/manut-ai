// The three journeys of #1107 as steps the runner drives in the desktop app's browser build (run.mjs starts it in Practice mode).
// Each path has a setup, which makes its starting state and is not timed, and steps, which are timed one by one. A step is a
// person's action (`rec.act`) or a check of what the screen shows against what the journey expects (`rec.check`). A check of a step
// the app cannot do at the revision under test says UNSUPPORTED, with the file that shows it and the issue that owns it, and the
// path goes on with the nearest step the app can do, so one missing step does not hide every later one. The fixtures in
// ../fixtures/ are the data; script.md is the same journeys for a person, word for word.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** What each path is, for the results' rows (lib.mjs `unmeasuredRows` reads the same). */
export const PATH_INFO = Object.freeze({
  "first-reply": {
    role: "first-time shop owner",
    taskGroup: "first-time user",
    startingState: "fixtures/first-reply.json: a fresh app, nothing stored, Practice mode",
    expected: "Edits the reply to คุณเมย์ about the 17.30 น. pickup, names who it would go to and on which channel, and can say that nothing was sent.",
  },
  "owner-engineer": {
    role: "shop owner, then engineer",
    taskGroup: "engineer",
    startingState: "fixtures/owner-engineer.json: oven-web with one lane open in Simple, the menu page ready to preview",
    expected: "Marks the wrong price in a preview, switches to Developer, and finds the same mark with the unsent note and the same lane kept.",
  },
  parallel: {
    role: "engineer",
    taskGroup: "engineer",
    startingState: "fixtures/parallel-lanes.json: oven-web with ten lanes, nine checked and one whose file changed after its test run; lane 1 open in Developer",
    expected: "Finds the one lane whose check is out of date among ten, reads why, and returns to lane 1 with its unsent draft intact.",
  },
});

const fixture = (here, name) => JSON.parse(readFileSync(join(here, "..", "fixtures", name), "utf8"));

/** The storage of a person who has used the app before, so a path that is not about the first run starts past it. Each key is one
 *  the app itself writes, and the repository's browser specs seed the same ones (apps/desktop/playwright.config.ts, and
 *  apps/desktop/e2e/first-run.spec.ts for the offer). */
const RETURNING = (view) => [
  { name: "manut.onboarded", value: "1" },
  // the first run's language choice; with no Thai at this revision a Thai speaker's choice is English
  { name: "manut.lang", value: "en" },
  { name: "manut.chatgptOffer", value: "1" },
  { name: "manut.code.visit", value: "done" },
  { name: "manut.code.view", value: view },
  // quiet hours (22:00 to 08:00 by default) would hold notices back by the hour of the run
  { name: "manut.notify.quiet", value: "00:00-00:00" },
];

/** How long a check waits for something that should not appear (an offer over Home) before it says it did not. Only a
 *  bounded wait can show that something is absent, so the check's PASS means "not within this long". */
const ABSENT_WAIT_MS = 2_000;

/** How long A13 waits for the reply's card after one Enter before pressing Enter again: the `/` menu can take the first Enter to
 *  choose the command, as a person sees it do. The card comes after Practice's scripted delay, well under this. */
const SLASH_MENU_WAIT_MS = 3_000;
/** The words a stale lane's state has of its own at 7b3b0ee71 (apps/desktop/src/i18n/en/lane.ts:46), which C5 looks for on the
 *  screen it reads. */
const STALE_LINE = "Kit changed the code after the last test run.";

/** The text a locator shows, or "" when it is not there, without waiting for it. */
async function textOf(locator) {
  return (await locator.count()) > 0 ? (await locator.first().innerText()).trim() : "";
}

/** The message box a person sees. The app can hold more than one at once (Home's box and a chat's), and only one is shown. */
const composer = (page) => page.getByTestId("composer").filter({ visible: true });

/** The words of the newest answer in the open chat, without the buttons under it (Bubble.tsx keeps the words in `.b`). */
const answerText = async (page) => (await page.getByTestId("bubble-bot").last().locator(".b").first().innerText()).replace(/\s+/g, " ").trim();

/** Starts a lane in `folder` through the page's own sessions store, as the repository's browser specs do
 *  (apps/desktop/e2e/lane-owner.spec.ts): a person starts it from the Code page's box, which ends in the same calls. */
async function startLane(page, folder, firstMessage) {
  return page.evaluate(
    async ([root, text]) => {
      const s = window.__manutSessions;
      if (!s) throw new Error("the sessions store is not on the page: is this the browser build?");
      await s.loadAgents();
      const id = s.draft("claude");
      s.setDraft(id, { cwd: root });
      await s.start(id, text);
      return id;
    },
    [folder, firstMessage],
  );
}

/** The sidebar row of lane `id` says `status` (its `data-status`, the state `laneStatus` decides). */
const laneStatusIs = (page, ids, status, timeout) =>
  page.waitForFunction(
    ([list, want]) => list.every((id) => document.querySelector(`[data-testid="menu-lane-${id}"]`)?.getAttribute("data-status") === want),
    [ids, status],
    { timeout },
  );

/** The lane's sidebar button (the row's `li` holds it), which opens the lane. */
const laneButton = (page, id) => page.getByTestId(`menu-lane-${id}`).getByTestId("menu-lane");

export function definePaths({ here, root }) {
  const first = fixture(here, "first-reply.json");
  const owner = fixture(here, "owner-engineer.json");
  const lanes = fixture(here, "parallel-lanes.json");
  const menuPage = readFileSync(join(here, "..", "fixtures", owner.preview.page), "utf8");
  // the picker script the desktop shell puts in every frame of the app's window, assembled as apps/desktop/e2e/design-mode.ts does
  const policy = JSON.parse(readFileSync(join(root, "apps/desktop/src/code/designModePolicy.json"), "utf8"));
  const picker = readFileSync(join(root, "apps/desktop/src/code/designModeScript.js"), "utf8")
    .replace("__MANUT_DESIGN_POLICY__", () => JSON.stringify(policy))
    .replace("__MANUT_MASK_SPEC__", () => readFileSync(join(root, "packages/mask-secrets/src/secrets.json"), "utf8"));

  return {
    "first-reply": {
      storage: null,
      async setup({ page, base }) {
        await page.goto(`${base}/`);
        await page.getByTestId("first-run").waitFor();
        return {};
      },
      async run(rec, page, { network }) {
        await rec.check("A1", "Thai is offered at the start", {
          expected: "ภาษาไทย among the languages, for the first-time Thai participants the PRD measures (PRD #1165, section 6; the Thai dictionary is #1009)",
          evidence: "apps/desktop/src/i18n/index.ts:12",
          owner: "#1009, plan row 334",
        }, async () => {
          const langs = await page.locator('[data-testid^="frun-lang-"]').evaluateAll((els) => els.map((e) => `${e.getAttribute("data-testid").replace("frun-lang-", "")} (${e.textContent.trim()})`));
          const thai = langs.some((l) => l.startsWith("th"));
          return { result: thai ? "PASS" : "UNSUPPORTED", observed: `Languages offered: ${langs.join(", ")}. Page language: ${await page.evaluate(() => document.documentElement.lang)}.` };
        });
        await rec.act("A2", "Choose Practice: press Continue on this computer", async () => {
          await page.getByTestId("frun-continue").click();
          await page.getByTestId("frun-name").waitFor();
        });
        await rec.act("A3", "Type the shop's name", async () => {
          await page.getByTestId("frun-name").fill(first.shop.name);
        });
        await rec.act("A4", "Press Continue", async () => {
          await page.getByTestId("frun-next").click();
          await page.getByTestId("frun-place-line").waitFor();
        });
        await rec.act("A5", "Pick LINE as where customers write", async () => {
          await page.getByRole("checkbox", { name: "LINE" }).click();
        });
        await rec.act("A6", "Press Continue", async () => {
          await page.getByTestId("frun-next").click();
          await page.locator('[data-testid="page-home"], [data-testid="gpt-offer"]').first().waitFor();
        });
        await rec.check("A7", "The first chat opens with nothing over it", {
          expected: "No import offer over Home right after the optional setup (#1110)",
          evidence: "apps/desktop/src/chatgpt/offer.ts:59",
          owner: "#1110",
        }, async () => {
          const offer = page.getByTestId("gpt-offer");
          const shown = await offer.waitFor({ state: "visible", timeout: ABSENT_WAIT_MS }).then(() => true, () => false);
          return { result: shown ? "FAIL" : "PASS", observed: shown ? `An offer opened over Home: "${await textOf(offer)}"` : `No offer opened over Home within ${ABSENT_WAIT_MS} ms.` };
        });
        if ((await page.getByTestId("gpt-offer").count()) > 0) {
          await rec.act("A8", "Close the offer: press Not now", async () => {
            await page.getByTestId("gpt-offer-no").click();
            await page.getByTestId("gpt-offer").waitFor({ state: "hidden" });
          });
        } else {
          rec.note("A8", "action", "Close the offer: press Not now", "No offer opened, so there was nothing to close.");
        }
        await rec.act("A9", "Press the starter about customers on LINE", async () => {
          const starter = page.getByTestId("nc-starter").filter({ hasText: "LINE" });
          await starter.first().click();
          return `Starter: "${await textOf(starter)}". Box: "${await composer(page).inputValue()}".`;
        });
        await rec.act("A10", "Send it", async () => {
          await page.getByTestId("home-box").getByTestId("send").click();
          await page.waitForFunction(() => {
            const els = [...document.querySelectorAll('[data-testid="timeline"] [data-testid="bubble-user"], [data-testid="timeline"] [data-testid="bubble-bot"]')];
            const i = els.findIndex((e) => e.getAttribute("data-testid") === "bubble-user");
            return i >= 0 && els.slice(i + 1).some((e) => e.getAttribute("data-testid") === "bubble-bot");
          });
        });
        await rec.check("A11", "The starter leads to a customer's message and a reply to edit", {
          expected: "A sample customer message with a reply draft, in Practice (#1111)",
          evidence: "apps/desktop/src/sessions/host.mock.ts:2935",
          owner: "#1111",
        }, async () => {
          const answer = await answerText(page);
          const draft = (await page.getByTestId("card-approval").count()) > 0;
          return { result: draft ? "PASS" : "UNSUPPORTED", observed: `Manut answered: "${answer}"` };
        });
        await rec.act("A12", "Type /approve in the box (Manut's first message names it)", async () => {
          await composer(page).fill("/approve");
        });
        await rec.act("A13", "Send it", async () => {
          const box = composer(page);
          await box.press("Enter");
          const card = page.getByTestId("card-approval");
          try {
            await card.waitFor({ timeout: SLASH_MENU_WAIT_MS });
            return "One Enter sent it.";
          } catch {
            // the / menu may take the first Enter to choose the command, as a person sees it do; a second Enter sends it
            if ((await box.inputValue()).trim() !== "/approve") throw new Error("no ask appeared and the box no longer holds /approve");
            await box.press("Enter");
            await card.waitFor();
            return "The first Enter chose the command in the / menu; a second Enter sent it.";
          }
        });
        await rec.check("A14", "The reply's card names who it goes to", {
          expected: "A recipient and a channel can be read on the card",
          evidence: "apps/desktop/src/chat/cards/Cards.slot.tsx:64",
          owner: "#1080, #1152",
        }, async () => {
          const command = await textOf(page.getByTestId("card-command"));
          const named = /\bto\b.+\bby\b/i.test(command);
          return { result: named ? "PASS" : "FAIL", observed: `Title: "${await page.getByTestId("card-approval").getAttribute("aria-label")}". Command: "${command}"` };
        });
        await rec.check("A15", "The card names the fixture's customer, คุณเมย์ on LINE", {
          expected: `${first.expected.recipient}`,
          evidence: "apps/desktop/src/runtime/mock/seed.ts:83",
          owner: "#1111",
        }, async () => {
          const command = await textOf(page.getByTestId("card-command"));
          const ok = command.includes(first.customer.name) && command.includes(first.customer.channel);
          return { result: ok ? "PASS" : "UNSUPPORTED", observed: `The scripted Practice reply names: "${command}". Its recipient cannot be changed.` };
        });
        await rec.check("A16", "Who and how are shown apart from the message", {
          expected: "The destination and the affected person as their own fields (PRD #1165, section 3, B · Review; proposed Thai label ตรวจผู้รับก่อนส่ง)",
          evidence: "apps/desktop/src/chat/cards/Cards.slot.tsx:64",
          owner: "#1152",
        }, async () => {
          const card = page.getByTestId("card-approval");
          const field = await card.locator('[data-testid*="recipient"], [data-testid*="destination"]').count();
          return { result: field > 0 ? "PASS" : "UNSUPPORTED", observed: field > 0 ? "The card has a recipient field." : "The recipient is part of the command sentence only; the card has no field of its own for it." };
        });
        await rec.act("A17", "Press Change", async () => {
          await page.getByTestId("card-change").click();
          await page.getByTestId("card-change-words").waitFor();
          return `Words before: "${await page.getByTestId("card-change-words").inputValue()}"`;
        });
        await rec.act("A18", "Replace the words with the pickup reply", async () => {
          await page.getByTestId("card-change-words").fill(first.editedReply);
        });
        await rec.check("A19", "The changed reply can be read again before anything is approved", {
          expected: "A way to keep the change and review it, apart from approving (#1111: revise, cancel, reset; #1152)",
          evidence: "apps/desktop/src/i18n/en/card.ts:88",
          owner: "#1111, #1152",
        }, async () => {
          const buttons = await page.getByTestId("card-change-form").locator("button").evaluateAll((els) => els.map((e) => e.textContent.trim()));
          const sendsAtOnce = buttons.some((b) => /send/i.test(b)) && !buttons.some((b) => /^(save|keep|review)$/i.test(b));
          return { result: sendsAtOnce ? "UNSUPPORTED" : "PASS", observed: `The form's buttons: ${buttons.map((b) => `"${b}"`).join(", ")}.` };
        });
        await rec.act("A20", "Press Save and send (Practice; the rehearsal ends here)", async () => {
          await page.getByTestId("card-change-save").click();
          await page.getByTestId("card-change-form").waitFor({ state: "detached" });
          await page.waitForFunction((words) => [...document.querySelectorAll('[data-testid="bubble-bot"]')].some((b) => b.textContent.includes(words)), first.editedReply);
        });
        await rec.check("A21", "The result says plainly whether anything was sent", {
          expected: "In Practice the result says nothing was sent, and no sample is marked sent (#1111; words.html: Not sent)",
          evidence: "apps/desktop/src/runtime/mock/seed.ts:93",
          owner: "#1111, #1080",
        }, async () => {
          const answer = await answerText(page);
          const settled = (await page.getByTestId("card-line").last().innerText()).replace(/\s+/g, " ").trim();
          // a PASS needs the screen to say plainly that nothing was sent, and nowhere that it was: silence about it is not
          // evidence, and naming Practice does not take back a "Sent"
          const both = `${answer} ${settled}`;
          const notSent = String.raw`\b(?:nothing|not)\s+(?:was\s+|is\s+|has\s+been\s+|been\s+)?sent\b`;
          const saysNotSent = new RegExp(notSent, "i").test(both);
          const saysSent = /\bsent\b/i.test(both.replace(new RegExp(notSent, "gi"), ""));
          return {
            result: saysNotSent && !saysSent ? "PASS" : "FAIL",
            observed: `Says nothing was sent: ${saysNotSent}. Says sent: ${saysSent}. Card: "${settled}". Manut: "${answer}".`,
          };
        });
        await rec.check("A22", "Practice is named on screen", {
          expected: "The screen says this is Practice",
          evidence: "apps/desktop/src/i18n/en/mode.ts:3",
          owner: "#1111",
        }, async () => {
          const line = await textOf(page.getByTestId("mode-line"));
          return { result: /practice/i.test(line) ? "PASS" : "FAIL", observed: `The line above the account row: "${line}"` };
        });
        await rec.check("A23", "Nothing left this computer during the run", {
          expected: "No request or socket to an address other than this computer",
          evidence: "run.mjs stops and counts every such request and socket",
          owner: "none",
        }, async () => {
          const away = network.blocked;
          const sockets = network.awaySockets;
          return { result: away === 0 && sockets === 0 ? "PASS" : "FAIL", observed: `Requests and sockets to other addresses, stopped: ${away}${away ? ` (${network.blockedTo.slice(0, 3).join(", ")})` : ""}. Sockets to other addresses seen in the page: ${sockets}.` };
        });
        // The step reads the count beside Needs you and nothing else, so it is named for that. The count is drawn only when
        // something waits, and no count is also what a failed read leaves (as the page's own "Nothing needs you" is), so this
        // shows no count, not that nothing waits.
        await rec.check("A24", "No count beside Needs you", {
          expected: "No count beside Needs you after the answer; it does not show that nothing waits",
          evidence: "apps/desktop/src/sidebar/Sidebar.tsx:201-205",
          owner: "#1079",
        }, async () => {
          const count = await textOf(page.getByTestId("menu-needs-count"));
          return { result: count === "" ? "PASS" : "FAIL", observed: count === "" ? "No count beside Needs you." : `Needs you shows ${count}.` };
        });
      },
      outcome(steps) {
        const get = (id) => steps.find((s) => s.id === id);
        return `Recipient shown: ${get("A14")?.observed ?? "not reached"} Result shown: ${get("A21")?.observed ?? "not reached"}`;
      },
    },

    "owner-engineer": {
      storage: RETURNING("owner"),
      async setup({ page, base, context }) {
        await page.addInitScript({ content: picker });
        await page.addInitScript(
          ([folder, branch, url]) => {
            if (window.top !== window) return;
            window.__manutBranches = { [folder]: branch };
            window.__manutMockTaken = [];
            window.__manutMockPreview = { projects: {}, mode: "serve", delay: 600, readError: null, startWait: 60_000, url };
          },
          [owner.project.folder, owner.project.branch, owner.preview.address],
        );
        await context.route(`${owner.preview.address}**`, (r) => r.fulfill({ contentType: "text/html; charset=utf-8", body: menuPage }));
        await page.goto(`${base}/`);
        await page.getByTestId("menu-code").click();
        await page.getByTestId("page-code").waitFor();
        const id = await startLane(page, owner.project.folder, owner.lane.firstMessage);
        await laneStatusIs(page, [id], "not_run", 30_000);
        // open it from the sidebar, as a person would, whether or not starting it opened it
        await laneButton(page, id).click();
        await page.locator(`[data-testid="menu-lane-${id}"] [aria-current="true"]`).waitFor();
        await page.getByTestId("session-lane").waitFor();
        return { id };
      },
      async run(rec, page, { state }) {
        const frame = () => page.frameLocator('[data-testid="lane-preview-frame"]');
        await rec.check("B1", "The lane is open in the Simple view", {
          expected: "The lane's chat in Simple",
          evidence: "apps/desktop/src/code/viewChoice.ts",
          owner: "none",
        }, async () => {
          const view = await page.getByTestId("session-lane").getAttribute("data-code-view");
          return { result: view === "owner" ? "PASS" : "FAIL", observed: `Lane open in the ${view === "owner" ? "Simple" : view} view. Header: "${(await textOf(page.getByTestId("header"))).replace(/\s+/g, " ")}"` };
        });
        await rec.act("B2", "Type the owner's note in the lane's box, unsent", async () => {
          await composer(page).fill(owner.ownerDraft);
        });
        await rec.check("B3", "A preview can be opened in Simple to mark the price", {
          expected: "The page Kit made, previewed in the Simple view, with a way to mark a part of it (#1089)",
          evidence: "apps/desktop/src/code/ownerLane.tsx:40",
          owner: "#1089, plan row 372",
        }, async () => {
          const chips = await page.locator('[data-testid^="lane-chip-"]').count();
          const frameCount = await page.getByTestId("lane-preview-frame").count();
          return { result: chips + frameCount > 0 ? "PASS" : "UNSUPPORTED", observed: `Pane tabs in the open lane: ${chips}. Preview frames: ${frameCount}.` };
        });
        await rec.check("B4", "The Simple and Developer switch is in the open lane", {
          expected: "The view switch offered in the main window's open lane (#1113)",
          evidence: "apps/desktop/src/pages/CodePage.tsx:125",
          owner: "#1113",
        }, async () => {
          const n = await page.getByTestId("code-view-switch").count();
          return { result: n > 0 ? "PASS" : "UNSUPPORTED", observed: n > 0 ? "A switch is in the lane." : "No switch in the open lane; the Code page's top bar has it." };
        });
        await rec.act("B5", "Go to Code in the sidebar", async () => {
          await page.getByTestId("menu-code").click();
          await page.getByTestId("code-view-switch").waitFor();
        });
        await rec.act("B6", "Choose Developer", async () => {
          await page.getByTestId("code-view-developer").click();
          await page.locator('[data-testid="code-view-switch"][data-view="developer"]').waitFor();
        });
        await rec.act("B7", "Open the same lane from the sidebar", async () => {
          await laneButton(page, state.id).click();
          await page.getByTestId("session-lane").waitFor();
          await page.getByTestId("lane-chip-preview").waitFor();
        });
        await rec.check("B8", "Same lane, and the owner's note is still in its box", {
          expected: "The lane and the unsent note survive the switch (#1113)",
          evidence: "apps/desktop/src/app/drafts.ts:3",
          owner: "#1113",
        }, async () => {
          const draft = await composer(page).inputValue();
          const same = await laneButton(page, state.id).getAttribute("aria-current");
          const ok = draft === owner.ownerDraft && same === "true";
          return { result: ok ? "PASS" : "FAIL", observed: `Open lane is the same: ${same === "true"}. Box: "${draft}"` };
        });
        await rec.act("B9", "Open Preview", async () => {
          await page.getByTestId("lane-chip-preview").click();
          await page.getByTestId("lane-preview-start").waitFor();
        });
        await rec.act("B10", "Start the preview", async () => {
          await page.getByTestId("lane-preview-start").click();
          await frame().locator(owner.preview.mark.selector).waitFor();
        });
        await rec.act("B11", "Turn on Design", async () => {
          await page.getByTestId("lane-design-toggle").click();
          await frame().locator("#__manut-design-mode-host").waitFor({ state: "attached" });
        });
        await rec.act("B12", "Pick the wrong price on the page", async () => {
          const box = await frame().locator(owner.preview.mark.selector).boundingBox();
          if (!box) throw new Error("the price is not on the previewed page");
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
          await page.getByTestId("lane-design-note").waitFor();
        });
        await rec.check("B13", "The pick names the price", {
          expected: `The picked part shows ${owner.preview.mark.shownText}`,
          evidence: "apps/desktop/e2e/design-mode.ts",
          owner: "none",
        }, async () => {
          // the note's first line names the picked part; the lines under it are the note's own form
          const note = (await textOf(page.getByTestId("lane-design-note"))).split("\n")[0].trim();
          return { result: note.includes(owner.preview.mark.shownText) ? "PASS" : "FAIL", observed: `The pick: "${note}"` };
        });
        await rec.act("B14", "Write what should change", async () => {
          await page.getByTestId("lane-design-input").fill(owner.note);
        });
        await rec.act("B15", "Press Add to chat", async () => {
          await page.getByTestId("lane-design-add").click();
          await page.getByTestId("carry-chip").waitFor();
        });
        await rec.check("B16", "The mark sits beside the owner's note in the same lane's box", {
          expected: "One note chip and the unsent note, nothing sent",
          evidence: "apps/desktop/src/chat/box/carry.ts:18",
          owner: "none",
        }, async () => {
          const chips = await page.getByTestId("carry-chip").count();
          const draft = await composer(page).inputValue();
          const ok = chips === 1 && draft === owner.ownerDraft;
          const chip = (await textOf(page.getByTestId("carry-chip"))).replace(/\s+/g, " ").replace(/\s*×$/, "");
          return { result: ok ? "PASS" : "FAIL", observed: `Chips: ${chips} ("${chip}"). Box: "${draft}"` };
        });
        await rec.check("B17", "The mark is tied to a file and a revision", {
          expected: "The mark names the source file or the revision it was made on (#1118)",
          evidence: "apps/desktop/e2e/design-mode.ts:137",
          owner: "#1118",
          method: "source",
        }, async () => ({
          result: "UNSUPPORTED",
          observed: "Read from source: a pick's message carries exactly type, tag, text, attributes, styles and component (the repository's spec asserts these keys, apps/desktop/e2e/design-mode.ts:137); no file, line or revision.",
        }));
        await rec.act("B18", "Go to Code in the sidebar", async () => {
          await page.getByTestId("menu-code").click();
          await page.getByTestId("code-view-switch").waitFor();
        });
        await rec.act("B19", "Choose Simple", async () => {
          await page.getByTestId("code-view-simple").click();
          await page.locator('[data-testid="code-view-switch"][data-view="owner"]').waitFor();
        });
        // The owner reopens the lane in Simple before going back, so the round trip shows what Simple itself keeps, and not only what
        // Developer finds after a switch it never drew.
        await rec.act("B20", "Open the lane from the sidebar in Simple", async () => {
          await laneButton(page, state.id).click();
          await page.locator('[data-testid="session-lane"][data-code-view="owner"]').waitFor();
        });
        await rec.check("B21", "In Simple: same lane, the owner's note and the mark", {
          expected: "The same lane drawn in the Simple view, with the unsent note and one note chip in its box (#1113)",
          evidence: "apps/desktop/src/code/ownerLane.tsx:36",
          owner: "#1113",
        }, async () => {
          const view = await page.getByTestId("session-lane").getAttribute("data-code-view");
          const draft = await composer(page).inputValue();
          const chips = await page.getByTestId("carry-chip").count();
          const same = (await laneButton(page, state.id).getAttribute("aria-current")) === "true";
          // The owner's view draws no pane, so the preview is not looked for here; its header's line is noted, not judged.
          const line = page.getByTestId("owner-preview");
          const previewLine = (await line.count()) > 0 ? await line.getAttribute("data-state") : "none";
          const ok = view === "owner" && same && draft === owner.ownerDraft && chips === 1;
          return { result: ok ? "PASS" : "FAIL", observed: `View: ${view}. Same lane: ${same}. Box: "${draft}". Chips: ${chips}. The header's preview line: ${previewLine}.` };
        });
        await rec.act("B22", "Go to Code in the sidebar", async () => {
          await page.getByTestId("menu-code").click();
          await page.getByTestId("code-view-switch").waitFor();
        });
        await rec.act("B23", "Choose Developer", async () => {
          await page.getByTestId("code-view-developer").click();
          await page.locator('[data-testid="code-view-switch"][data-view="developer"]').waitFor();
        });
        await rec.act("B24", "Open the lane from the sidebar", async () => {
          await laneButton(page, state.id).click();
          await page.locator('[data-testid="session-lane"][data-code-view="developer"]').waitFor();
        });
        await rec.check("B25", "After the round trip: same lane, note, mark and preview", {
          expected: "The lane, the unsent note, the mark and the running preview are all still there (#1113)",
          evidence: "apps/desktop/src/chat/box/carry.ts:18",
          owner: "#1113",
        }, async () => {
          const draft = await composer(page).inputValue();
          const chips = await page.getByTestId("carry-chip").count();
          const previewShown = (await page.getByTestId("lane-preview-frame").count()) > 0 && (await frame().locator(owner.preview.mark.selector).count()) > 0;
          const same = (await laneButton(page, state.id).getAttribute("aria-current")) === "true";
          const ok = same && draft === owner.ownerDraft && chips === 1 && previewShown;
          return { result: ok ? "PASS" : "FAIL", observed: `Same lane: ${same}. Box: "${draft}". Chips: ${chips}. Preview with the price shown: ${previewShown}.` };
        });
      },
      outcome(steps) {
        const get = (id) => steps.find((s) => s.id === id);
        return `Marking in Simple: ${get("B3")?.result ?? "not reached"}. After the switch: ${get("B8")?.observed ?? "not reached"} In Simple: ${get("B21")?.observed ?? "not reached"} After the round trip: ${get("B25")?.observed ?? "not reached"}`;
      },
    },

    parallel: {
      storage: RETURNING("developer"),
      async setup({ page, base }) {
        await page.addInitScript(
          ([folder, branch]) => {
            if (window.top !== window) return;
            window.__manutBranches = { [folder]: branch };
            window.__manutMockTaken = [];
          },
          [lanes.project.folder, lanes.project.branch],
        );
        await page.goto(`${base}/`);
        await page.getByTestId("menu-code").click();
        await page.getByTestId("page-code").waitFor();
        const ids = [];
        for (const message of lanes.lanes) ids.push(await startLane(page, lanes.project.folder, message));
        await laneStatusIs(page, ids, "not_run", 60_000);
        // nine lanes whose 14 tests passed; then the stale lane changes a file after its run (host.mock.ts, "/kit")
        await page.evaluate((list) => list.forEach((id) => window.__manutSessions.send(id, "/kit pass")), ids);
        await laneStatusIs(page, ids, "checked", 60_000);
        const stale = ids[lanes.staleLane - 1];
        await page.evaluate((id) => window.__manutSessions.send(id, "/kit shop"), stale);
        await laneStatusIs(page, [stale], "not_run", 30_000);
        await laneStatusIs(page, ids.filter((id) => id !== stale), "checked", 5_000);
        const firstId = ids[lanes.originalLane - 1];
        await laneButton(page, firstId).click();
        await page.locator(`[data-testid="menu-lane-${firstId}"] [aria-current="true"]`).waitFor();
        await page.getByTestId("session-lane").waitFor();
        return { ids, stale, firstId, staleTitle: lanes.lanes[lanes.staleLane - 1].replace(/\.$/, "") };
      },
      async run(rec, page, { state }) {
        // the stale lane's row in the Code page's list (LaneRowLine.tsx names each row by its lane)
        const staleRow = () => page.getByTestId(`lane-${state.stale}`);
        await rec.act("C1", "Type the next instruction in lane 1's box, unsent", async () => {
          await composer(page).fill(lanes.originalDraft);
          state.paneBefore = await page.locator('[data-testid^="lane-chip-"][aria-pressed="true"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")).join(","));
        });
        await rec.check("C2", "All ten lanes show in the sidebar without scrolling", {
          expected: "Ten lane rows in view at 1280 x 820",
          evidence: "apps/desktop/src/sidebar/MenuLanes.tsx",
          owner: "#1119",
        }, async () => {
          const inView = await page.evaluate((ids) => {
            const rows = ids.map((id) => document.querySelector(`[data-testid="menu-lane-${id}"]`)).filter(Boolean);
            const scroller = (el) => {
              for (let p = el.parentElement; p; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p;
              return null;
            };
            const box = scroller(rows[0])?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
            return rows.filter((r) => { const b = r.getBoundingClientRect(); return b.top >= box.top - 1 && b.bottom <= box.bottom + 1; }).length;
          }, state.ids);
          return { result: inView === state.ids.length ? "PASS" : "FAIL", observed: `${inView} of ${state.ids.length} lane rows are in view without scrolling.` };
        });
        await rec.act("C3", "Go to Code in the sidebar", async () => {
          await page.getByTestId("menu-code").click();
          await page.locator('[data-testid="lane-row"]').nth(state.ids.length - 1).waitFor();
        });
        await rec.check("C4", "The stale lane stands out in the list", {
          expected: "Exactly one row reads differently from the nine checked ones, and it is the stale lane",
          evidence: "apps/desktop/src/code/lane.ts:255",
          owner: "#1116, #1119",
        }, async () => {
          const rows = await page.getByTestId("lane-row").evaluateAll((els) => els.map((e) => ({ state: e.querySelector('[data-testid="lane-state"]')?.textContent.trim() ?? "", title: e.querySelector('[data-testid="lane-title"]')?.textContent.trim() ?? "" })));
          const counts = {};
          for (const r of rows) counts[r.state] = (counts[r.state] ?? 0) + 1;
          const odd = rows.filter((r) => counts[r.state] === 1);
          const ok = odd.length === 1 && odd[0].title.startsWith(state.staleTitle.slice(0, 30));
          return { result: ok ? "PASS" : "FAIL", observed: `States in the list: ${Object.entries(counts).map(([k, v]) => `${v} x "${k}"`).join(", ")}. The odd one: ${odd.map((r) => `"${r.title}"`).join(", ") || "none"}.` };
        });
        await rec.check("C5", "The stale row's words say the result is out of date", {
          expected: "In the Code page's list, the stale row's visible words say the check is of older code, not that no test ran (#1116; #1119: each hit says why; gap G-23 in #1169)",
          evidence: "apps/desktop/src/code/LaneRowLine.tsx:138",
          owner: "#1116, #1119",
        }, async () => {
          const words = await textOf(staleRow().getByTestId("lane-state"));
          const tip = (await staleRow().getByTestId("lane-state").getAttribute("title")) ?? "";
          const visible = await staleRow().getByTestId("lane-row").innerText();
          const says = /changed|older|out of date|stale/i.test(visible);
          const details = await staleRow().getByTestId("lane-expand").getAttribute("aria-expanded");
          // the stale state's own line, anywhere on the page as text a person can see; a tooltip is an attribute, so it is not
          // counted here, and the tag's tooltip is noted apart
          const shown = await page.getByText(STALE_LINE, { exact: true }).filter({ visible: true }).count();
          return {
            result: says ? "PASS" : "FAIL",
            observed: `Read in the Code page's list, in the stale row, with its details ${details === "true" ? "open" : "closed"}. Visible tag: "${words}". The line "${STALE_LINE}" shown anywhere on the page: ${shown}. The tag's tooltip: "${tip}".`,
          };
        });
        await rec.act("C6", "Open the stale row's details", async () => {
          await staleRow().getByTestId("lane-expand").click();
          await staleRow().locator('[data-testid="lane-expand"][aria-expanded="true"]').waitFor();
        });
        await rec.check("C7", "The details say why", {
          expected: "The row's details say the code changed after the test run",
          evidence: "apps/desktop/src/i18n/en/lane.ts:46",
          owner: "none",
        }, async () => {
          const text = (await staleRow().getByTestId("lane-details").innerText()).replace(/\s+/g, " ").trim();
          const ok = /changed the code after the last test run/i.test(text);
          return { result: ok ? "PASS" : "FAIL", observed: `The row's details: "${text}"` };
        });
        await rec.act("C8", "Open the stale lane", async () => {
          await staleRow().getByTestId("lane-open").click();
          await page.locator(`[data-testid="menu-lane-${state.stale}"] [aria-current="true"]`).waitFor();
        });
        await rec.act("C9", "Open Tests", async () => {
          await page.getByTestId("lane-chip-tests").click();
          await page.getByTestId("lane-tests-last").waitFor();
        });
        await rec.check("C10", "Tests says the result is of older code", {
          expected: "A file changed after this run, so the result is of older code.",
          evidence: "apps/desktop/src/code/LanePane.tsx:202",
          owner: "none",
        }, async () => {
          const line = await textOf(page.getByTestId("lane-tests-stale"));
          return { result: line === "A file changed after this run, so the result is of older code." ? "PASS" : "FAIL", observed: `Tests: "${await textOf(page.getByTestId("lane-tests-result"))}" and "${line}"` };
        });
        await rec.act("C11", "Go back to lane 1 from the sidebar", async () => {
          await laneButton(page, state.firstId).click();
          await page.locator(`[data-testid="menu-lane-${state.firstId}"] [aria-current="true"]`).waitFor();
          await composer(page).waitFor();
        });
        await rec.check("C12", "Lane 1's unsent instruction is intact", {
          expected: `"${lanes.originalDraft}"`,
          evidence: "apps/desktop/src/app/drafts.ts:3",
          owner: "#1119",
        }, async () => {
          const draft = await composer(page).inputValue();
          return { result: draft === lanes.originalDraft ? "PASS" : "FAIL", observed: `Box: "${draft}"` };
        });
        await rec.check("C13", "Lane 1's pane shows what it showed before", {
          expected: "The same pane tab as before leaving (#1119: return to the original file and selection)",
          evidence: "apps/desktop/src/code/LanePane.tsx",
          owner: "#1119",
        }, async () => {
          const now = await page.locator('[data-testid^="lane-chip-"][aria-pressed="true"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")).join(","));
          const name = (s) => (s || "none").replaceAll("lane-chip-", "");
          return { result: now === state.paneBefore ? "PASS" : "FAIL", observed: `Pane before leaving: ${name(state.paneBefore)}. After coming back: ${name(now)}.` };
        });
      },
      outcome(steps) {
        const get = (id) => steps.find((s) => s.id === id);
        return `${get("C4")?.observed ?? "List not reached."} ${get("C5")?.observed ?? ""} Draft on return: ${get("C12")?.observed ?? "not reached"}`;
      },
    },
  };
}
