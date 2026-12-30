// The chat box (item 80, the owner's "please make chat feature support model, effort, approval, add context"): the same
// four in Kit's chat and in Buddy's. The model with its effort beside it, from what the person's own agent listed (in Buddy's chat the
// button beside Send names them once the person has picked, and says "Any AI" until then: item 382d, e2e/quiet-box.spec.ts); the
// approval level, offering only the agent's own presets (and, in a coding chat, Kit's dial for the project); and a + that
// opens Add context with Files, Folder, Mention (Buddy's chat only) and Actions. Kit's chat runs on the stand-in coding
// agent of src/sessions/host.ts, as kit-lanes.spec.ts's do; Buddy's on Practice, the app's own runtime, whose Buddy
// answers through the same stand-in Claude Code on a list of its own (src/runtime/mock/buddy.ts).
import { expect, test, type Page } from "@playwright/test";
import { openChat } from "./start";

const ROOT = "/home/you/code/northlight-portal";
type Call = { op: string; id?: number; input?: { kind: string; text?: string; model?: string; effort?: string; mode?: string }; name?: string; path?: string };
const calls = (page: Page) => page.evaluate(() => ((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []));

test.describe("Kit's chat", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript((root) => {
      localStorage.removeItem("manut.kit.projects");
      (window as any).__manutBranches = { [root]: "main" };
    }, ROOT);
    await page.goto("/");
  });

  /** A Claude Code lane in the project, started through the sessions store as the + menu's Chat with Kit does, then
   *  open in the main column. */
  async function lane(page: Page): Promise<string> {
    const id = await page.evaluate(async (root) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft("claude");
      s.setDraft(id, { cwd: root });
      await s.start(id, "/status");
      return id as string;
    }, ROOT);
    await page.evaluate(async (i) => {
      const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { openSession(id: string): void } } };
      store.getStore().actions.openSession(i);
    }, id);
    await expect(page.getByTestId("session-status")).toHaveText("Ready");
    return id;
  }

  test("the model and its effort are in the box, not the header, and a pick goes to the agent", async ({ page }) => {
    await lane(page);
    const box = page.getByTestId("composer-box");
    await expect(box.getByTestId("model-label")).toHaveText("Opus 5.5");
    await expect(box.getByTestId("reasoning-label")).toHaveText("High effort");
    await expect(page.getByTestId("head-right").getByTestId("model-pill")).toHaveCount(0);
    // the chip opens the effort card (item 132); its title opens the model list, and a pick comes back to the card
    await box.getByTestId("model-pill").click();
    await page.getByTestId("effort-title").click();
    await expect(page.getByTestId("model-opt")).toHaveText(["Opus 5.5", "Sonnet 5.5", "Haiku 5.5"]);
    await page.getByTestId("model-opt").filter({ hasText: "Haiku 5.5" }).click();
    await expect(page.getByTestId("effort-model")).toHaveText("Haiku 5.5");
    await page.getByTestId("effort-slider").press("Home");
    await expect(page.getByTestId("effort-level")).toHaveText("Low effort");
    await page.keyboard.press("Escape");
    await expect(box.getByTestId("reasoning-label")).toHaveText("Low effort");
    const sent = (await calls(page)).filter((c) => c.op === "chat.input").map((c) => c.input);
    expect(sent).toContainEqual({ kind: "model", model: "haiku" });
    expect(sent).toContainEqual({ kind: "effort", effort: "low" });
  });

  test("approval: the agent's own presets, then Kit's dial for the project, which the Code page's dial shares", async ({ page }) => {
    await lane(page);
    const mode = page.getByTestId("session-mode");
    await expect(mode).toHaveText("Ask");
    await mode.click();
    const menu = page.getByTestId("session-mode-menu");
    // item 355: Claude Code's Auto and Bypass follow its three; Bypass opens a card first (e2e/lane-skip-modes.spec.ts)
    await expect(page.getByTestId("session-mode-opt")).toHaveText([/^Ask/, /^Plan/, /^Accept edits/, /^Auto/, /^Bypass/]);
    await expect(menu).not.toContainText(/danger|dontAsk/i);
    await expect(menu.getByTestId("kit-box-level")).toContainText("How much Kit does alone · northlight-portal");
    await expect(page.getByTestId("kit-box-level-asks_every_time")).toHaveAttribute("aria-pressed", "true");
    await expect(menu).toContainText("Going live always asks, at every level.");
    await page.getByTestId("kit-box-level-edits_alone").click();
    await expect(page.getByTestId("kit-box-level-edits_alone")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("kit-box-level-line")).toHaveText("Kit edits files alone. Running the tests, and every command that changes the project, ask first.");
    // the same setting the Code page's dial writes
    const saved = await page.evaluate((root) => JSON.parse(localStorage.getItem("manut.kit.projects") ?? "{}")[root]?.level, ROOT);
    expect(saved).toBe("edits_alone");
    // the agent's own mode is still picked here, and sent as its own switch
    await page.getByTestId("session-mode-opt").filter({ hasText: "Plan" }).click();
    await expect(mode).toHaveText("Plan");
    expect((await calls(page)).filter((c) => c.op === "chat.input" && c.input?.kind === "mode").map((c) => c.input)).toEqual([{ kind: "mode", mode: "plan" }]);
  });

  test("Add context: files, a folder named by its path, and the agent's actions; no teammate to mention", async ({ page }) => {
    await lane(page);
    await page.getByTestId("attach").click();
    const menu = page.getByTestId("attach-menu");
    // the flow's words and keys (item 324); a lane's session box has no `$` list, so no Skills row
    await expect(menu.getByRole("menuitem")).toHaveText([/^FilesF$/, /^FolderO$/, /^Actions\/$/, /^Bring context from…$/]);
    await expect(page.getByTestId("attach-mention")).toHaveCount(0);
    // Folder: the native picker (the mock's stand-in), a chip, then a line of its own under the text
    await page.evaluate((root) => ((window as any).__manutPickFolder = `${root}/src`), ROOT);
    await page.getByTestId("attach-folder").click();
    await expect(page.getByTestId("folder-chip")).toHaveAttribute("data-path", `${ROOT}/src`);
    await page.getByTestId("composer").fill("what is in here?");
    await page.getByTestId("composer").press("Enter");
    await expect(page.getByTestId("folder-chips")).toHaveCount(0);
    const send = (await calls(page)).filter((c) => c.op === "chat.input" && c.input?.kind === "send").pop();
    expect(send?.input?.text).toBe(`what is in here?\n\nFolder: ${ROOT}/src`);
    // Actions over text already typed: the agent's / menu opens, and the action goes in front
    await page.getByTestId("composer").fill("the checkout");
    await page.getByTestId("attach").click();
    await page.getByTestId("attach-actions").click();
    await expect(page.getByTestId("command-picker")).toBeVisible();
    await page.getByTestId("command-option").filter({ hasText: "/review" }).click();
    await expect(page.getByTestId("composer")).toHaveValue("/review the checkout");
  });
});

test.describe("Manut's chat in Practice", () => {
  test.use({
    storageState: {
      cookies: [],
      origins: [
        {
          origin: `http://127.0.0.1:${Number(process.env.MANUT_PORT || 5307)}`,
          localStorage: [
            { name: "manut.onboarded", value: "1" },
            { name: "manut.lang", value: "en" },
            { name: "manut.notify.quiet", value: "00:00-00:00" },
          ],
        },
      ],
    },
  });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
      (window as any).__manutPickFolder = "/home/you/Shop";
    });
    await page.goto("/");
    await openChat(page, "buddy", "Manut");
  });

  const box = (page: Page) => page.getByTestId("composer-box");

  test("starts careful, with no model of ours: the agent's own list once it has started, and each choice goes to it", async ({ page }) => {
    await expect(page.getByTestId("head-right").getByTestId("model-pill")).toHaveCount(0);
    await expect(box(page).getByTestId("model-label")).toHaveText("Any AI");
    await expect(page.getByTestId("box-approval")).toHaveText("Ask");
    // the chip is a button that reads its value (the flow's keyboard line: "Approval level: asks first"), and says it opens a dialog
    await expect(page.getByTestId("box-approval")).toHaveAttribute("aria-label", "Approval level: Ask");
    await expect(page.getByRole("button", { name: "Approval level: Ask" })).toHaveAttribute("aria-haspopup", "dialog");
    await box(page).getByTestId("model-pill").click();
    // nothing listed yet: the card names who answers and says why in the slider's place, and so does the list behind its title
    await expect(page.getByTestId("effort-model")).toHaveText("Claude Code");
    await expect(page.getByTestId("effort-none")).toHaveText("Claude Code lists its models once it has started. Send a message, then pick one here.");
    await page.getByTestId("effort-title").click();
    await expect(page.getByTestId("model-empty")).toHaveText("Claude Code lists its models once it has started. Send a message, then pick one here.");
    await page.keyboard.press("Escape");
    // the first message starts the person's agent, which lists its models and says what it runs
    await page.getByTestId("composer").fill("hi");
    await page.getByTestId("composer").press("Enter");
    await expect(page.getByTestId("bubble-bot").last()).toContainText("You said: hi");
    // what it runs of its own accord is on the card; the button stays as it is, since the person has picked nothing
    await box(page).getByTestId("model-pill").click();
    await expect(page.getByTestId("effort-model")).toHaveText("Opus 5.5");
    await expect(page.getByTestId("effort-level")).toHaveText("High effort");
    await expect(box(page).getByTestId("model-label")).toHaveText("Any AI");
    await expect(box(page).getByTestId("reasoning-label")).toHaveCount(0);
    await page.getByTestId("effort-title").click();
    await expect(page.getByTestId("model-opt")).toHaveText(["Opus 5.5", "Sonnet 5.5", "Haiku 5.5"]);
    await page.getByTestId("model-opt").filter({ hasText: "Haiku 5.5" }).click();
    await expect(page.getByTestId("effort-model")).toHaveText("Haiku 5.5");
    // Buddy answers through Claude Code: the card offers its Ultrathink row too
    await expect(page.getByTestId("ultrathink-row")).toBeVisible();
    await page.getByTestId("effort-slider").press("Home");
    await expect(page.getByTestId("effort-level")).toHaveText("Low effort");
    await page.keyboard.press("Escape");
    await expect(box(page).getByTestId("model-label")).toHaveText("Haiku 5.5");
    await expect(box(page).getByTestId("reasoning-label")).toHaveText("Low effort");
    // approval: Ask, Plan, Auto and Bypass (item 356), in plain words; never Accept edits or Claude Code's own flags
    await page.getByTestId("box-approval").click();
    const menu = page.getByTestId("box-approval-menu");
    await expect(page.getByTestId("box-approval-opt")).toHaveText([
      /^AskAsks you before it changes, sends or runs anything/,
      /^PlanSays what it would do, and changes nothing until you say yes/,
      /^AutoDoes what it thinks is safe without asking. Asks you about the rest/,
      /^BypassAsks nothing: commands, files, the internet and connected services all run/,
    ]);
    await expect(menu).not.toContainText(/Accept edits|skip-permissions|danger|dontAsk/i);
    await page.getByTestId("box-approval-opt").filter({ hasText: "Plan" }).click();
    await expect(page.getByTestId("box-approval")).toHaveText("Plan");
    await expect(page.getByTestId("box-approval")).toHaveAttribute("aria-label", "Approval level: Plan");
    const sent = (await calls(page)).filter((c) => c.op === "buddy.input").map((c) => c.input);
    expect(sent).toContainEqual({ kind: "model", model: "haiku" });
    expect(sent).toContainEqual({ kind: "effort", effort: "low" });
    expect(sent).toContainEqual({ kind: "mode", mode: "plan" });
  });

  test("the choices stay past a restart: the model, the effort and the approval come back, and the new agent is set to them before the first message (item 248)", async ({ page }) => {
    await page.getByTestId("composer").fill("hi");
    await page.getByTestId("composer").press("Enter");
    await expect(page.getByTestId("bubble-bot").last()).toContainText("You said: hi");
    await box(page).getByTestId("model-pill").click();
    await page.getByTestId("effort-title").click();
    await page.getByTestId("model-opt").filter({ hasText: "Haiku 5.5" }).click();
    await page.getByTestId("effort-slider").press("Home");
    await page.keyboard.press("Escape");
    await page.getByTestId("box-approval").click();
    await page.getByTestId("box-approval-opt").filter({ hasText: "Plan" }).click();
    await expect(page.getByTestId("box-approval")).toHaveText("Plan");
    await expect(box(page).getByTestId("model-label")).toHaveText("Haiku 5.5");
    // the app starts anew: the page loads again over the same storage, with an agent that has not started, and Buddy's chat opens
    await page.reload();
    await openChat(page, "buddy", "Manut");
    expect((await calls(page)).filter((c) => c.op === "buddy.input")).toEqual([]);
    await expect(page.getByTestId("box-approval")).toHaveText("Plan");
    // the first message starts the agent, which is set to the choices before it goes
    await page.getByTestId("composer").fill("again");
    await page.getByTestId("composer").press("Enter");
    await expect(page.getByTestId("bubble-bot").last()).toContainText("You said: again");
    await expect(box(page).getByTestId("model-label")).toHaveText("Haiku 5.5");
    await expect(box(page).getByTestId("reasoning-label")).toHaveText("Low effort");
    await expect(page.getByTestId("box-approval")).toHaveText("Plan");
    const sent = (await calls(page)).filter((c) => c.op === "buddy.input").map((c) => c.input);
    expect(sent.at(-1)).toMatchObject({ kind: "send", text: expect.stringContaining("again") });
    expect(sent.slice(0, -1)).toEqual(expect.arrayContaining([{ kind: "mode", mode: "plan" }, { kind: "effort", effort: "low" }, { kind: "model", model: "haiku" }]));
  });

  test("Add context: a file's copy and a folder are named in the message, a teammate by @, and the demo's and agent's actions", async ({ page }) => {
    await page.getByTestId("attach").click();
    // the flow's rows in its order, each with its key (item 324)
    await expect(page.getByTestId("attach-menu").getByRole("menuitem")).toHaveText([/^FilesF$/, /^FolderO$/, /^Team member@$/, /^Skills\$$/, /^Actions\/$/, /^Bring context from…$/]);
    // a file: the shell keeps a copy outside Buddy's folder, and the message names it, so the agent asks before reading
    const chooser = page.waitForEvent("filechooser");
    await page.getByTestId("attach-files").click();
    await (await chooser).setFiles([{ name: "receipt.txt", mimeType: "text/plain", buffer: Buffer.from("total 120") }]);
    await page.getByTestId("attach").click();
    await page.getByTestId("attach-folder").click();
    await expect(page.getByTestId("folder-chip")).toHaveAttribute("data-path", "/home/you/Shop");
    await page.getByTestId("composer").fill("what is the total?");
    await page.getByTestId("composer").press("Enter");
    await expect(page.getByTestId("bubble-bot").last()).toContainText("You said:");
    const c = await calls(page);
    expect(c.filter((x) => x.op === "buddy.file").map((x) => x.path)).toEqual(["/home/you/.manut/buddy/files/1-receipt.txt"]);
    const text = c.filter((x) => x.op === "buddy.input" && x.input?.kind === "send").pop()?.input?.text;
    expect(text).toBe("Attached file (a copy Manut AI saved; open it with your tools): /home/you/.manut/buddy/files/1-receipt.txt\n\nwhat is the total?\n\nFolder: /home/you/Shop");
    // a teammate: typing @ opens the menu, Enter puts the name a mention is written with
    await page.getByTestId("composer").fill("ask @");
    await expect(page.getByTestId("mention-option")).toHaveCount(4);
    await page.getByTestId("composer").press("Enter");
    await expect(page.getByTestId("composer")).toHaveValue("ask @nam ");
    // actions from an empty box: the / menu, the demo's commands first
    await page.getByTestId("composer").fill("");
    await page.getByTestId("attach").click();
    await page.getByTestId("attach-actions").click();
    await expect(page.getByTestId("composer")).toHaveValue("/");
    await expect(page.getByTestId("command-option").first()).toContainText("/approve");
  });

  test("near the limit a counter, at it no more words, past it (a paste) Send waits and the words go as a file (item 324)", async ({ page }) => {
    const field = page.getByTestId("composer");
    const length = () => field.evaluate((e) => (e as HTMLTextAreaElement).value.length);
    await field.fill("ก".repeat(18_000));
    await expect(page.getByTestId("composer-count")).toHaveText("18,000 / 20,000");
    await expect(field).toHaveAttribute("aria-describedby", /.+/);
    // at the limit a key adds nothing, and what is there stays
    await field.fill("a".repeat(20_000));
    await field.press("End");
    await page.keyboard.type("b");
    expect(await length()).toBe(20_000);
    await expect(page.getByTestId("send")).toBeEnabled();
    // a paste past it is kept whole; Send waits, and the line offers the words as a file
    await field.fill("a".repeat(20_001));
    expect(await length()).toBe(20_001);
    await expect(page.getByTestId("composer-count")).toHaveClass(/over/);
    await expect(page.getByTestId("send")).toBeDisabled();
    await expect(page.getByTestId("composer-too-long")).toContainText("Longer than a message can be (20,000 characters). Attach it as a file instead.");
    await page.getByTestId("composer-as-file").click();
    await expect(field).toHaveValue("");
    await expect(page.getByTestId("attach-chip")).toContainText("message.txt");
    await expect(page.getByTestId("composer-too-long")).toHaveCount(0);
    await field.fill("read the file");
    await field.press("Enter");
    await expect(page.getByTestId("bubble-bot").last()).toContainText("You said:");
    const c = await calls(page);
    expect(c.filter((x) => x.op === "buddy.file").map((x) => x.path)).toEqual([expect.stringMatching(/message\.txt$/)]);
  });

  test("a real paste into a box already at the limit stays inline when short and auto-collapses when long, while a key still adds nothing (item 324)", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const field = page.getByTestId("composer");
    const length = () => field.evaluate((e) => (e as HTMLTextAreaElement).value.length);
    await field.fill("a".repeat(20_000));
    await page.evaluate(() => navigator.clipboard.writeText("b".repeat(20)));
    await field.press("End");
    await page.keyboard.type("c");
    expect(await length()).toBe(20_000);
    // a short paste past the limit stays inline with every word kept, Send waiting, and Attach as file moving it to message.txt
    await page.keyboard.press("ControlOrMeta+V");
    await expect.poll(length).toBe(20_020);
    await expect(page.getByTestId("composer-count")).toHaveClass(/over/);
    await expect(page.getByTestId("send")).toBeDisabled();
    await expect(page.getByTestId("composer-too-long")).toBeVisible();
    await page.getByTestId("composer-as-file").click();
    await expect(field).toHaveValue("");
    await expect(page.getByTestId("attach-chip")).toContainText("message.txt");
    // a longer paste overflowing the limit auto-collapses into a numbered file chip while keeping existing box text
    await page.getByTestId("attach-chip").getByRole("button", { name: /remove/i }).click();
    await field.fill("a".repeat(20_000));
    await page.evaluate(() => navigator.clipboard.writeText("b".repeat(500)));
    await field.press("End");
    await page.keyboard.press("ControlOrMeta+V");
    await expect(page.getByTestId("attach-chip")).toContainText("pasted text");
    expect(await length()).toBe(20_000);
  });

  test("the field is fitted again when the window is made shorter or taller, with the words as they were (item 324)", async ({ page }) => {
    const field = page.getByTestId("composer");
    const drawn = () => field.evaluate((e) => ({ height: (e as HTMLTextAreaElement).style.height, overflow: (e as HTMLTextAreaElement).style.overflowY }));
    await page.setViewportSize({ width: 1280, height: 1000 });
    // more lines than any cap holds: the field is as tall as the cap, 40% of the window, and scrolls inside it
    await field.fill(Array.from({ length: 80 }, (_, i) => `line ${i + 1}`).join("\n"));
    await expect.poll(drawn).toEqual({ height: "400px", overflow: "auto" });
    // the window made shorter changes the cap and not the words: the field comes down to it
    await page.setViewportSize({ width: 1280, height: 600 });
    await expect.poll(drawn).toEqual({ height: "240px", overflow: "auto" });
    // and taller: it goes up to the new cap, since the words are still more than it holds
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect.poll(drawn).toEqual({ height: "360px", overflow: "auto" });
    // a window so tall that the words fit under the cap: the field is as tall as they are, with nothing to scroll
    await field.fill("one line");
    await page.setViewportSize({ width: 1280, height: 1000 });
    await expect.poll(async () => (await drawn()).overflow).toBe("hidden");
    expect(parseInt((await drawn()).height)).toBeLessThan(100);
  });

  /** A paste past the limit, made a file by Attach as file: the box is empty again and the file is a chip above it. */
  async function pasteAsFile(page: Page, letter: string) {
    const field = page.getByTestId("composer");
    await field.fill(letter.repeat(20_001));
    await page.getByTestId("composer-as-file").click();
    await expect(field).toHaveValue("");
  }
  /** Leaves the chat for the team page and comes back to it, as a person does between two chats. */
  async function leaveAndReturn(page: Page) {
    await page.getByTestId("menu-team").click();
    await expect(page.getByTestId("composer")).toHaveCount(0);
    await openChat(page, "buddy", "Manut");
  }

  /** The line the box says when it opens with a draft that came back short of some of a file's words. */
  const LEFT_OUT = "Your text was too long to keep as a draft, so the end of it was left out.";

  test("the words of a file made by Attach as file come back as the chat's draft when the person leaves before sending, and the box says some did not fit (item 324)", async ({ page }) => {
    await pasteAsFile(page, "a");
    await expect(page.getByTestId("attach-chip")).toHaveCount(1);
    await expect(page.getByTestId("composer-left-out")).toHaveCount(0);
    await leaveAndReturn(page);
    // the file is not kept with the box, so its words are (a draft holds 20,000 characters, the most a message does)
    await expect(page.getByTestId("composer")).toHaveValue("a".repeat(20_000));
    await expect(page.getByTestId("attach-chip")).toHaveCount(0);
    // the file was one character past that, so the box says the end of it was left out, as it opens
    await expect(page.getByTestId("composer-left-out")).toHaveText(LEFT_OUT);
  });

  test("a reload with a file made by Attach as file unsent brings its words back as the draft, and the line that some were left out with them", async ({ page }) => {
    await pasteAsFile(page, "a");
    const typed = "then summarise it";
    await page.getByTestId("composer").fill(typed);
    // the app goes with the file still in the box, as a quit or an update restart takes it
    await page.reload();
    await openChat(page, "buddy", "Manut");
    // the file went with the page; its words come back as leaving the chat puts them, in front of what was typed, which keeps its room
    await expect(page.getByTestId("composer")).toHaveValue("a".repeat(20_000 - typed.length - 2) + "\n\n" + typed);
    await expect(page.getByTestId("attach-chip")).toHaveCount(0);
    await expect(page.getByTestId("composer-left-out")).toHaveText(LEFT_OUT);
  });

  test("while Send checks the files, the file's words are still kept for a restart: nothing has taken them yet", async ({ page }) => {
    await pasteAsFile(page, "a");
    const unsent = () =>
      page.evaluate(async () => ((await import(/* @vite-ignore */ "/src/app/drafts.ts" as string)) as { allUnsentWords(): Record<string, string> }).allUnsentWords());
    await expect.poll(async () => Object.keys(await unsent())).toEqual(["buddy"]);
    // a slow disk: each file's first byte is held until the spec lets it go
    await page.evaluate(() => {
      const read = Blob.prototype.arrayBuffer;
      let open!: () => void;
      const gate = new Promise<void>((r) => (open = r));
      (window as unknown as { __letBytesGo: () => void }).__letBytesGo = open;
      Blob.prototype.arrayBuffer = async function (this: Blob) {
        await gate;
        return read.call(this);
      };
    });
    await page.getByTestId("composer").fill("then summarise it");
    await page.getByTestId("composer").press("Enter");
    await expect(page.getByTestId("send")).toBeDisabled();
    // the files are still being checked: a quit now must not lose the words
    await page.waitForTimeout(200);
    expect(Object.keys(await unsent())).toEqual(["buddy"]);
    // once the send has the file and it goes, there is nothing left to keep
    await page.evaluate(() => (window as unknown as { __letBytesGo: () => void }).__letBytesGo());
    await expect(page.getByTestId("bubble-user").last()).toContainText("then summarise it");
    await expect.poll(unsent).toEqual({});
  });

  test("left while Send checks the files, the box keeps their words for a restart, and the box opened again keeps its own when the send goes", async ({ page }) => {
    await pasteAsFile(page, "a");
    const unsent = () =>
      page.evaluate(async () => ((await import(/* @vite-ignore */ "/src/app/drafts.ts" as string)) as { allUnsentWords(): Record<string, string> }).allUnsentWords());
    await page.evaluate(() => {
      const read = Blob.prototype.arrayBuffer;
      let open!: () => void;
      const gate = new Promise<void>((r) => (open = r));
      (window as unknown as { __letBytesGo: () => void }).__letBytesGo = open;
      Blob.prototype.arrayBuffer = async function (this: Blob) {
        await gate;
        return read.call(this);
      };
    });
    await page.getByTestId("composer").press("Enter");
    await expect(page.getByTestId("send")).toBeDisabled();
    // away and back while the first byte is still being read: nothing has taken the words yet, so they are still kept for a restart
    await leaveAndReturn(page);
    expect((await unsent()).buddy).toMatch(/^a+\.?$/);
    // the box opened again makes a file of its own
    await page.evaluate(() => {
      Blob.prototype.arrayBuffer = function (this: Blob) {
        return new Response(this).arrayBuffer();
      };
    });
    await pasteAsFile(page, "b");
    await expect(page.getByTestId("attach-chip")).toHaveCount(1);
    // the first send is given its file and goes: its words leave, and the new box's stay
    await page.evaluate(() => (window as unknown as { __letBytesGo: () => void }).__letBytesGo());
    await expect.poll(async () => (await unsent()).buddy ?? "").toMatch(/^b+\.?$/);
  });

  test("a folder named goes with the words, so it counts against the limit: words at the limit with a folder wait, and go without it", async ({ page }) => {
    const field = page.getByTestId("composer");
    await field.fill("a".repeat(20_000));
    await expect(page.getByTestId("composer-too-long")).toHaveCount(0);
    await expect(page.getByTestId("send")).toBeEnabled();
    await page.getByTestId("attach").click();
    await page.getByTestId("attach-folder").click();
    await expect(page.getByTestId("folder-chip")).toHaveAttribute("data-path", "/home/you/Shop");
    // the message is now the words and the folder's line: past the limit, so the box says so and Send waits
    await expect(page.getByTestId("composer-too-long")).toBeVisible();
    await expect(page.getByTestId("send")).toBeDisabled();
    // the folder taken out, the words alone fit again
    await page.getByTestId("folder-chip").getByRole("button").click();
    await expect(page.getByTestId("composer-too-long")).toHaveCount(0);
    await expect(page.getByTestId("send")).toBeEnabled();
  });

  test("a walk through earlier prompts over a draft that came back short leaves the draft and its line as they were", async ({ page }) => {
    await page.getByTestId("composer").fill("hello there");
    await page.getByTestId("composer").press("Enter");
    await expect(page.getByTestId("bubble-user").last()).toContainText("hello there");
    await pasteAsFile(page, "a");
    await leaveAndReturn(page);
    await expect(page.getByTestId("composer-left-out")).toHaveText(LEFT_OUT);
    // up shows the prompt sent before; nothing is typed, so the draft is still the one that came back short
    await page.getByTestId("composer").press("Home");
    await page.getByTestId("composer").press("ArrowUp");
    await expect(page.getByTestId("composer")).toHaveValue("hello there");
    await leaveAndReturn(page);
    await expect(page.getByTestId("composer")).toHaveValue("a".repeat(20_000));
    await expect(page.getByTestId("composer-left-out")).toHaveText(LEFT_OUT);
  });

  test("a draft put back short keeps its line through a reload, until the person changes it", async ({ page }) => {
    await pasteAsFile(page, "a");
    await leaveAndReturn(page);
    await expect(page.getByTestId("composer-left-out")).toHaveText(LEFT_OUT);
    await page.reload();
    await openChat(page, "buddy", "Manut");
    await expect(page.getByTestId("composer")).toHaveValue("a".repeat(20_000));
    await expect(page.getByTestId("composer-left-out")).toHaveText(LEFT_OUT);
    await page.getByTestId("composer").fill("a".repeat(100));
    await expect(page.getByTestId("composer-left-out")).toHaveCount(0);
    await page.reload();
    await openChat(page, "buddy", "Manut");
    await expect(page.getByTestId("composer")).toHaveValue("a".repeat(100));
    await expect(page.getByTestId("composer-left-out")).toHaveCount(0);
  });

  test("the line stays through another leave and return, and goes when the person changes the draft", async ({ page }) => {
    await pasteAsFile(page, "a");
    await leaveAndReturn(page);
    await expect(page.getByTestId("composer-left-out")).toHaveText(LEFT_OUT);
    // leaving again with nothing changed: the draft is still the one that came back short
    await leaveAndReturn(page);
    await expect(page.getByTestId("composer")).toHaveValue("a".repeat(20_000));
    await expect(page.getByTestId("composer-left-out")).toHaveText(LEFT_OUT);
    // a change is the person's own draft from then on, so the line goes, and stays gone
    await page.getByTestId("composer").fill("a".repeat(100));
    await expect(page.getByTestId("composer-left-out")).toHaveCount(0);
    await leaveAndReturn(page);
    await expect(page.getByTestId("composer")).toHaveValue("a".repeat(100));
    await expect(page.getByTestId("composer-left-out")).toHaveCount(0);
  });

  test("a draft that is only typed words comes back whole and says nothing", async ({ page }) => {
    await page.getByTestId("composer").fill("then summarise it");
    await leaveAndReturn(page);
    await expect(page.getByTestId("composer")).toHaveValue("then summarise it");
    await expect(page.getByTestId("composer-left-out")).toHaveCount(0);
  });

  test("of two files made that way, the one taken out on purpose does not come back and the one still in the box does", async ({ page }) => {
    await pasteAsFile(page, "a");
    await pasteAsFile(page, "b");
    await expect(page.getByTestId("attach-chip")).toHaveCount(2);
    // the first is taken out: had it come back it would fill the whole draft, so the draft being the second's shows it did not
    await page.getByTestId("attach-chip").nth(0).getByTestId("attach-remove").click();
    await expect(page.getByTestId("attach-chip")).toHaveCount(1);
    await leaveAndReturn(page);
    await expect(page.getByTestId("composer")).toHaveValue("b".repeat(20_000));
    await expect(page.getByTestId("composer-left-out")).toHaveText(LEFT_OUT);
  });

  test("of two files made that way and both still unsent, the words come back in the order they were made, as much as a draft holds, and the box says the rest did not fit", async ({ page }) => {
    await pasteAsFile(page, "a");
    await pasteAsFile(page, "b");
    await leaveAndReturn(page);
    // each file is past the draft's size, so the first fills it: the second's words go with its chip, which no draft can keep
    await expect(page.getByTestId("composer")).toHaveValue("a".repeat(20_000));
    await expect(page.getByTestId("composer-left-out")).toHaveText(LEFT_OUT);
  });

  test("what the person typed after a file made by Attach as file is kept whole when they leave: the file's words give way, not theirs", async ({ page }) => {
    await pasteAsFile(page, "a");
    const typed = "then summarise it";
    await page.getByTestId("composer").fill(typed);
    await leaveAndReturn(page);
    // the file's words come first and as much of them as is left of the draft's 20,000 characters, then the person's own, all of them
    await expect(page.getByTestId("composer")).toHaveValue("a".repeat(20_000 - typed.length - 2) + "\n\n" + typed);
    await expect(page.getByTestId("composer-left-out")).toHaveText(LEFT_OUT);
  });

  test("a short typed follow-up survives a converted file far over the limit, and so do its Thai words and its lines", async ({ page }) => {
    const field = page.getByTestId("composer");
    // 30,000 characters pasted past the limit and made a file: ten thousand more than a draft could ever hold
    await field.fill("ก".repeat(30_000));
    await page.getByTestId("composer-as-file").click();
    await expect(field).toHaveValue("");
    const typed = "สรุปให้หน่อย\nแล้วแปลเป็นอังกฤษ";
    await field.fill(typed);
    await leaveAndReturn(page);
    const back = await field.inputValue();
    expect(back.endsWith(`\n\n${typed}`)).toBe(true);
    expect([...back]).toHaveLength(20_000);
    await expect(page.getByTestId("composer-left-out")).toHaveText(LEFT_OUT);
  });

  test("leaving in the middle of a walk through earlier prompts keeps the file's words and the text typed before the walk, not the prompt on show", async ({ page }) => {
    const box = page.getByTestId("composer");
    await box.fill("an earlier prompt");
    await box.press("Enter");
    await expect(page.getByTestId("bubble-bot").last()).toContainText("You said:");
    await pasteAsFile(page, "a");
    const typed = "then summarise it";
    await box.fill(typed);
    // ArrowUp with no line above recalls what was sent before, and the walk is on
    await box.press("ArrowUp");
    await expect(box).toHaveValue("an earlier prompt");
    await leaveAndReturn(page);
    // one write: the file's words, then the text from before the walk, and nothing of the prompt that was on show
    await expect(box).toHaveValue("a".repeat(20_000 - typed.length - 2) + "\n\n" + typed);
    await expect(page.getByTestId("composer-left-out")).toHaveText(LEFT_OUT);
  });

  test("the + menu by keyboard: Enter opens it on Files, the arrows walk it, a row's key picks it, Esc goes back to the + (item 324)", async ({ page }) => {
    const plus = page.getByTestId("attach");
    await plus.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("attach-files")).toBeFocused();
    await expect(page.getByTestId("attach-files")).toHaveAttribute("aria-keyshortcuts", /^F (Meta|Control)\+O$/);
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("attach-folder")).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.getByTestId("attach-bring")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("attach-files")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("attach-menu")).toHaveCount(0);
    await expect(plus).toBeFocused();
    // a row's key: @ puts the sign in the box and its menu opens, as typing it does
    await plus.press("Enter");
    await page.keyboard.press("@");
    await expect(page.getByTestId("attach-menu")).toHaveCount(0);
    await expect(page.getByTestId("composer")).toHaveValue("@");
    await expect(page.getByTestId("composer")).toBeFocused();
    await expect(page.getByTestId("mention-option")).toHaveCount(4);
    // O picks a folder; typed in the box, the same letter is only a letter
    await page.getByTestId("composer").fill("");
    await plus.click();
    await page.keyboard.press("o");
    await expect(page.getByTestId("folder-chip")).toHaveAttribute("data-path", "/home/you/Shop");
    await page.getByTestId("composer").pressSequentially("so");
    await expect(page.getByTestId("composer")).toHaveValue("so");
    await expect(page.getByTestId("folder-chip")).toHaveCount(1);
  });
});
