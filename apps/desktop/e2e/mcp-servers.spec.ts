// Manut AI's own MCP servers (docs/mcp-servers.md; src/settings/mcp/AppServers.tsx), with the shell stood in for by `window.__manutAppServers` as
// the other pages' are (src/settings/mcp/appServersShell.ts): the list is the stand-in's, every call the page made is in its `calls`, and a spec
// makes the next save, switch or removal refuse by setting `refuse`.
//   1. The section is the top of Settings › MCP and Skills on every computer, above Other programs and the rest, with nothing listed yet, and
//      says when the agents get the servers and which ACP agents do; Settings › Developer has no switch for it (slice b took it away).
//   2. A save goes with the project chosen on the page, so the shell checks a new name against that project's own servers too.
//   3. A program is added with a secret: the value goes to the shell in one save, in a password field, and is on the page nowhere after.
//   4. An address is added with one bearer token, and its row shows the host alone, never the path or query where a key may have been put.
//   5. A refusal says in words which part of the form it is about, marks that field and keeps what was typed; it goes once that part of the
//      form is changed (a change of what the server is takes the refusal of the other kind's field with it), and one of the whole form stays.
//   6. Edit holds a kept value as Kept and leaves it when its field is empty; a typed value replaces it; Cancel changes nothing.
//   7. Each row says which agents get it, and the switch turns a server off for every agent, which its row then says; Remove asks once, and a
//      refusal leaves the server and says why.
//   8. While a command is under way Save, Cancel, Add, Edit, Remove and the switch are held, and freed when it is answered (`hold`).
//   9. It reads in Chinese from its dictionary, and nothing overflows sideways at the 900px minimum width.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { mcp as zh } from "../src/i18n/zh/mcp";
import { chatOpen, openSettings } from "./start";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;
const SHOTS = process.env.MANUT_SHOTS_DIR || "";

// Made-up values in every place a real one could come from, so a leak says where it was.
const SECRET = "sk-SECRET-never-on-the-page";
const REPLACEMENT = "sk-SECRET-the-replacement";
const TOKEN = "tok.en-0003";
const IN_THE_PATH = "PATH-KEY-never-on-a-row";

const SHOP_DB = { name: "shop-db", kind: "program", program: "npx", args: ["-y", "shop-mcp"], address: "", bearer: false, secrets: [{ name: "SHOP_KEY", kept: true }], on: true, added: 1000, changed: 1001 };
const SHOP_API = {
  name: "shop-api",
  kind: "address",
  program: "",
  args: [],
  address: `https://mcp.shop.example:8443/mcp?api_key=${IN_THE_PATH}`,
  bearer: false,
  secrets: [{ name: "X-Api-Key", kept: true }],
  on: true,
  added: 1000,
  changed: 1002,
};
const list = (...servers: unknown[]) => ({ available: true, readable: true, keychain: true, servers });

async function mock(op: string, params: Record<string, unknown> = {}): Promise<void> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  await new Promise<void>((res) => {
    ws.onmessage = () => res();
    ws.send(JSON.stringify({ id: "z1", op, ...params }));
  });
  ws.close();
}

type Call = {
  op: string;
  draft?: { adding: boolean; digest: string; name: string; kind: string; program: string; args: string[]; address: string; bearer: boolean; secrets: { name: string; value: string }[] };
  project?: string;
  name?: string;
  on?: boolean;
};
const calls = (page: Page): Promise<Call[]> => page.evaluate(() => (window as unknown as { __manutAppServers?: { calls: Call[] } }).__manutAppServers?.calls ?? []);
const saves = async (page: Page) => (await calls(page)).filter((c) => c.op === "save").map((c) => c.draft!);
const standInList = (page: Page) => page.evaluate(() => (window as unknown as { __manutAppServers?: { list: unknown } }).__manutAppServers?.list ?? null);
const refuseNext = (page: Page, refusal: { field: string; why: string; with?: string }) =>
  page.evaluate((r) => void ((window as unknown as { __manutAppServers: { refuse?: unknown } }).__manutAppServers.refuse = r), refusal);
/** Hold one command or the next list read until the spec releases it. */
const holdNext = (page: Page, target: "hold" | "holdList" = "hold") =>
  page.evaluate((key) => {
    const w = window as unknown as { __manutAppServers: { hold?: Promise<void>; holdList?: Promise<void> }; __releaseAppServers?: () => void };
    w.__manutAppServers[key] = new Promise<void>((resolve) => (w.__releaseAppServers = resolve));
  }, target);
const release = (page: Page) => page.evaluate(() => (window as unknown as { __releaseAppServers?: () => void }).__releaseAppServers?.());

/** The app as a returning person has it, with the stand-in shell, a list already kept when asked, and when asked a project folder the page's
 *  Choose button picks (the agents' own lists are then an empty answer of the shell's, so the project's row is drawn). */
async function start(page: Page, opts: { servers?: unknown; lang?: string; project?: string } = {}): Promise<void> {
  await mock("mock.reset");
  await page.addInitScript(
    ([servers, lang, project]) => {
      const w = window as unknown as Record<string, unknown>;
      w.__manutAppServersMock = true;
      if (servers) w.__manutAppServers = { list: servers, calls: [] };
      if (lang) localStorage.setItem("manut.lang", lang);
      if (project) {
        w.__manutAgentConfig = [];
        w.__manutPickFolder = project;
      }
    },
    [opts.servers ?? null, opts.lang ?? null, opts.project ?? null] as const,
  );
  await page.goto("/");
  await chatOpen(page);
}

test("is the top of Settings › MCP and Skills on every computer, with nothing listed yet, and Developer has no switch for it", async ({ page }) => {
  // a computer that turned slice a's switch on keeps the word it wrote, which nothing reads any more
  await page.addInitScript(() => localStorage.setItem("manut.appServers", "on"));
  await start(page);
  await openSettings(page, "mcp");
  const section = page.getByTestId("app-servers");
  await expect(section).toBeVisible();
  await expect(section.locator(".st-gh")).toHaveText("Manut AI's servers");
  await expect(page.getByTestId("app-servers-when")).toContainText("gets the servers that are on as it starts, so a change reaches the next one");
  await expect(page.getByTestId("app-servers-acp")).toContainText("Grok, OpenCode and oh-my-pi do not get them yet, and neither does Codex in a terminal.");
  await expect(page.getByTestId("app-servers-none")).toHaveText("No servers yet.");
  await expect(page.getByTestId("app-add")).toBeVisible();
  await expect.poll(async () => (await calls(page)).map((c) => c.op)).toEqual(["list"]);
  // above Other programs and the rest of the page
  const above = await page.evaluate(() => {
    const mine = document.querySelector('[data-testid="app-servers"]')!;
    const other = document.querySelector('[data-testid="tm-settings"]')!;
    return !!(mine.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(above).toBe(true);
  // Developer has no switch for it any more, and says nothing of it
  await openSettings(page, "developer");
  await expect(page.getByTestId("dev-app-servers")).toHaveCount(0);
  await expect(page.getByText("Manut AI's own MCP servers")).toHaveCount(0);
});

test("a save goes with the project chosen on the page, so the shell checks a new name against that project's own servers too", async ({ page }) => {
  await start(page, { project: "/home/you/shop-site" });
  await openSettings(page, "mcp");
  const form = page.getByTestId("app-form");
  // no project chosen yet: the save goes with none
  await page.getByTestId("app-add").click();
  await form.getByTestId("app-f-name").fill("shop-db");
  await form.getByTestId("app-f-program").fill("npx");
  await form.getByTestId("app-f-save").click();
  await expect(form).toHaveCount(0);
  // a project chosen: the next save goes with it, and the shell's refusal names the agent whose file in that project has the name
  await page.getByTestId("mcp-project-choose").click();
  await expect(page.getByTestId("mcp-project")).toHaveText("/home/you/shop-site");
  await page.getByTestId("app-add").click();
  await form.getByTestId("app-f-name").fill("stock");
  await form.getByTestId("app-f-program").fill("npx");
  await refuseNext(page, { field: "name", why: "agent", with: "codex" });
  await form.getByTestId("app-f-save").click();
  await expect(form.getByTestId("app-f-refusal")).toContainText("Codex already has a server with this name, or one that reads the same.");
  expect((await calls(page)).filter((c) => c.op === "save").map((c) => c.project ?? null)).toEqual([null, "/home/you/shop-site"]);
});

test("adds a program with a secret: the value goes to the shell in one save, in a password field, and is on the page nowhere after", async ({ page }) => {
  await start(page);
  await openSettings(page, "mcp");
  await page.getByTestId("app-add").click();
  const form = page.getByTestId("app-form");
  await expect(form).toContainText("A key or password the program needs goes here, as an environment variable, and not in the arguments");
  await form.getByTestId("app-f-name").fill("shop-db");
  await form.getByTestId("app-f-program").fill("npx");
  await form.getByTestId("app-f-args").fill("-y\nshop-mcp");
  await form.getByTestId("app-f-add-secret").click();
  await form.getByTestId("app-secret-name-0").fill("SHOP_KEY");
  await form.getByTestId("app-secret-value-0").fill(SECRET);
  await expect(form.getByTestId("app-secret-value-0")).toHaveAttribute("type", "password");
  await form.getByTestId("app-f-save").click();
  await expect(page.getByTestId("app-form")).toHaveCount(0);
  const row = page.getByTestId("app-server-shop-db");
  await expect(row).toContainText("Program: npx");
  await expect(row).toContainText("Secret values: SHOP_KEY");
  await expect(page.getByTestId("app-switch-shop-db")).toHaveAttribute("aria-checked", "true");
  // the shell got the value once, with the arguments a line each, and nothing it sent back holds it
  expect(await saves(page)).toEqual([{ adding: true, digest: "", name: "shop-db", kind: "program", program: "npx", args: ["-y", "shop-mcp"], address: "", bearer: false, secrets: [{ name: "SHOP_KEY", value: SECRET }] }]);
  expect(JSON.stringify(await standInList(page))).not.toContain(SECRET);
  expect(await page.content()).not.toContain(SECRET);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain(SECRET);
  // a person who adds a second server finds the first still there, and Add offered again
  await expect(page.getByTestId("app-add")).toBeVisible();
});

test("adds an address with one bearer token, and its row shows the host alone, never the path or query", async ({ page }) => {
  await start(page);
  await openSettings(page, "mcp");
  await page.getByTestId("app-add").click();
  const form = page.getByTestId("app-form");
  await form.getByTestId("app-f-name").fill("shop-api");
  await form.getByRole("radio", { name: "An address" }).click();
  await expect(form.getByTestId("app-f-program")).toHaveCount(0);
  await expect(form).toContainText("A key or password the address needs goes here, as a header or one bearer token, and not in the address");
  await form.getByTestId("app-f-address").fill(`https://mcp.shop.example:8443/mcp?api_key=${IN_THE_PATH}`);
  // headers first, as the form starts: a row for a header's name and value
  await form.getByTestId("app-f-add-secret").click();
  await expect(form.getByTestId("app-secret-name-0")).toHaveAttribute("placeholder", "Header name");
  // then one bearer token instead, which is one value with no name of its own
  await form.getByRole("radio", { name: "One bearer token" }).click();
  await expect(form.getByTestId("app-secret-name-0")).toHaveCount(0);
  await form.getByTestId("app-secret-value-0").fill(TOKEN);
  await form.getByTestId("app-f-save").click();
  const row = page.getByTestId("app-server-shop-api");
  await expect(row).toContainText("Address: mcp.shop.example:8443");
  await expect(row).toContainText("Secret values: a bearer token");
  await expect(page.getByTestId("app-servers")).not.toContainText(IN_THE_PATH);
  await expect(page.getByTestId("app-servers")).not.toContainText("api_key");
  expect(await saves(page)).toEqual([
    { adding: true, digest: "", name: "shop-api", kind: "address", program: "", args: [], address: `https://mcp.shop.example:8443/mcp?api_key=${IN_THE_PATH}`, bearer: true, secrets: [{ name: "bearer", value: TOKEN }] },
  ]);
  expect(await page.content()).not.toContain(TOKEN);
});

test("a refusal says in words which part of the form it is about, marks that field, and keeps what was typed", async ({ page }) => {
  await start(page, { servers: list(SHOP_DB) });
  await openSettings(page, "mcp");
  await page.getByTestId("app-add").click();
  const form = page.getByTestId("app-form");
  const refusal = form.getByTestId("app-f-refusal");
  // a name this list already has
  await form.getByTestId("app-f-name").fill("shop-db");
  await form.getByTestId("app-f-program").fill("npx");
  await form.getByTestId("app-f-save").click();
  await expect(refusal).toHaveText("This list already has a server with this name, or one that reads the same.");
  await expect(refusal).toHaveAttribute("data-field", "name");
  await expect(form.getByTestId("app-f-name")).toHaveAttribute("aria-invalid", "true");
  await expect(form.getByTestId("app-f-program")).toHaveValue("npx");
  // a change to another field leaves it standing, and a change to the name it is about takes it, and its mark, away
  await form.getByTestId("app-f-args").fill("-y");
  await expect(refusal).toHaveAttribute("data-field", "name");
  await form.getByTestId("app-f-name").fill("shop-crm");
  await expect(refusal).toHaveCount(0);
  await expect(form.getByTestId("app-f-name")).not.toHaveAttribute("aria-invalid", "true");
  // a name an agent already has, which the shell names (here, Claude Code)
  await refuseNext(page, { field: "name", why: "agent", with: "claude" });
  await form.getByTestId("app-f-save").click();
  await expect(refusal).toContainText("Claude Code already has a server with this name, or one that reads the same.");
  // a secret with no value, which names its row, and only that row
  await form.getByTestId("app-f-add-secret").click();
  await form.getByTestId("app-f-add-secret").click();
  await form.getByTestId("app-secret-name-0").fill("A_KEY");
  await form.getByTestId("app-secret-value-0").fill(SECRET);
  await form.getByTestId("app-secret-name-1").fill("B_KEY");
  await form.getByTestId("app-f-save").click();
  await expect(refusal).toHaveText("Row 2: type a value. None is kept for it yet.");
  await expect(form.getByTestId("app-secret-value-1")).toHaveAttribute("aria-invalid", "true");
  await expect(form.getByTestId("app-secret-value-0")).not.toHaveAttribute("aria-invalid", "true");
  // what was typed is still there, and the list was not changed by any of it
  await expect(form.getByTestId("app-secret-value-0")).toHaveValue(SECRET);
  expect((await standInList(page) as { servers: unknown[] }).servers).toHaveLength(1);
  // a row dropped, the form is right, and the refusal is gone with the save
  await form.getByTestId("app-secret-drop-1").click();
  await form.getByTestId("app-f-save").click();
  await expect(page.getByTestId("app-form")).toHaveCount(0);
  await expect(page.getByTestId("app-server-shop-crm")).toContainText("Secret values: A_KEY");
  await expect(page.getByTestId("app-servers")).not.toContainText("type a value");
});

test("a refusal goes when what the server is changes, since its field is no longer there; one of the whole form stays until the next try", async ({ page }) => {
  await start(page);
  await openSettings(page, "mcp");
  await page.getByTestId("app-add").click();
  const form = page.getByTestId("app-form");
  const refusal = form.getByTestId("app-f-refusal");
  // a program the shell cannot find; another field changed leaves that refusal standing
  await form.getByTestId("app-f-name").fill("shop-crm");
  await form.getByTestId("app-f-program").fill("no-such-program");
  await refuseNext(page, { field: "program", why: "not_found" });
  await form.getByTestId("app-f-save").click();
  await expect(refusal).toHaveAttribute("data-field", "program");
  await expect(form.getByTestId("app-f-program")).toHaveAttribute("aria-invalid", "true");
  await form.getByTestId("app-f-name").fill("shop-crm2");
  await expect(refusal).toHaveAttribute("data-field", "program");
  // the person says it is an address instead: there is no program left to be wrong, so the refusal goes
  await form.getByRole("radio", { name: "An address" }).click();
  await expect(refusal).toHaveCount(0);
  // a refusal of the form as a whole (here, the keychain did not answer) stays through edits and goes with the next try
  await form.getByTestId("app-f-address").fill("https://mcp.shop.example/mcp");
  await refuseNext(page, { field: "form", why: "keychain" });
  await form.getByTestId("app-f-save").click();
  await expect(refusal).toHaveAttribute("data-field", "form");
  await form.getByTestId("app-f-address").fill("https://mcp.shop.example/v2");
  await expect(refusal).toHaveAttribute("data-field", "form");
  await form.getByTestId("app-f-save").click();
  await expect(page.getByTestId("app-form")).toHaveCount(0);
  await expect(page.getByTestId("app-server-shop-crm2")).toContainText("Address: mcp.shop.example");
});

test("Edit holds a kept value as Kept and leaves it when its field is empty, a typed value replaces it, and Cancel changes nothing", async ({ page }) => {
  await start(page, { servers: list(SHOP_DB) });
  await openSettings(page, "mcp");
  await page.getByTestId("app-edit-shop-db").click();
  const form = page.getByTestId("app-form");
  await expect(form).toContainText("Change shop-db");
  // the name and what it is cannot change, and say so
  await expect(form.getByTestId("app-f-name")).toBeDisabled();
  await expect(form.getByTestId("app-f-name")).toHaveValue("shop-db");
  await expect(form.getByRole("radio", { name: "A program on this Mac" })).toBeDisabled();
  await expect(form.getByTestId("app-f-program")).toHaveValue("npx");
  await expect(form.getByTestId("app-f-args")).toHaveValue("-y\nshop-mcp");
  // the secret's name is back and its value is not: the field is empty and says one is kept
  await expect(form.getByTestId("app-secret-name-0")).toHaveValue("SHOP_KEY");
  await expect(form.getByTestId("app-secret-kept-0")).toHaveText("Kept");
  await expect(form.getByTestId("app-secret-value-0")).toHaveValue("");
  await expect(form.getByTestId("app-secret-value-0")).toHaveAttribute("placeholder", "Kept. Type to replace it.");
  // Cancel leaves the list as it was
  await form.getByTestId("app-f-args").fill("-y\nsomething-else");
  await form.getByTestId("app-f-cancel").click();
  await expect(page.getByTestId("app-form")).toHaveCount(0);
  expect(await saves(page)).toEqual([]);
  // a change saved without touching the secret keeps it: an empty value in the save
  await page.getByTestId("app-edit-shop-db").click();
  await form.getByTestId("app-f-args").fill("-y\nshop-mcp\n--read-only");
  await form.getByTestId("app-f-save").click();
  await expect(page.getByTestId("app-form")).toHaveCount(0);
  // the server came with no digest from the stand-in, so the form sends back the empty one it was loaded with
  expect(await saves(page)).toEqual([{ adding: false, digest: "", name: "shop-db", kind: "program", program: "npx", args: ["-y", "shop-mcp", "--read-only"], address: "", bearer: false, secrets: [{ name: "SHOP_KEY", value: "" }] }]);
  // the save gave it a digest, which the next form sends back
  const saved = (await standInList(page)) as { servers: { digest: string }[] };
  expect(saved.servers[0]!.digest).toMatch(/^[0-9a-f]{64}$/);
  // still kept, and a typed value replaces it: the tag goes while one is typed
  await page.getByTestId("app-edit-shop-db").click();
  await expect(form.getByTestId("app-secret-kept-0")).toBeVisible();
  await form.getByTestId("app-secret-value-0").fill(REPLACEMENT);
  await expect(form.getByTestId("app-secret-kept-0")).toHaveCount(0);
  await form.getByTestId("app-f-save").click();
  await expect(page.getByTestId("app-form")).toHaveCount(0);
  expect((await saves(page))[1]!.secrets).toEqual([{ name: "SHOP_KEY", value: REPLACEMENT }]);
  expect((await saves(page))[1]!.digest).toBe(saved.servers[0]!.digest);
  expect(JSON.stringify(await standInList(page))).not.toContain(REPLACEMENT);
  expect(await page.content()).not.toContain(REPLACEMENT);
  // a server that has no value kept for a secret says so on its row, and the form asks for one
  await page.getByTestId("app-edit-shop-db").click();
  await form.getByTestId("app-f-add-secret").click();
  await form.getByTestId("app-secret-name-1").fill("NEW_KEY");
  await expect(form.getByTestId("app-secret-kept-1")).toHaveCount(0);
});

// The lead's call on CodeRabbit's second review of #321: a form loaded before another window of the app saved the same server would seal the
// value that window saved for its new address to the address the form still shows. The shell refuses that save; the page closes the form, says
// why above the list, and reads the list again, so the next Edit opens the server as it is now and saves.
test("a save from a form loaded before another window saved the server is refused, and the page shows the list as it is now", async ({ page }) => {
  await start(page, { servers: list(SHOP_API) });
  await openSettings(page, "mcp");
  await page.getByTestId("app-edit-shop-api").click();
  const form = page.getByTestId("app-form");
  await form.getByTestId("app-f-address").fill("https://mcp.shop.example/v2");
  // meanwhile another window moves the server and saves it, which gives it a new digest
  await page.evaluate(() => {
    const s = (window as unknown as { __manutAppServers: { list: { servers: { address: string; digest: string }[] } } }).__manutAppServers.list.servers[0]!;
    s.address = "https://mcp.elsewhere.example/mcp";
    s.digest = "e".repeat(64);
  });
  await form.getByTestId("app-f-save").click();
  await expect(page.getByTestId("app-form")).toHaveCount(0);
  await expect(page.getByTestId("app-servers-line")).toHaveText(
    "This server was changed in another window of the app after you opened it, so nothing was saved. The list now shows it as it is: choose Edit to make your change again.",
  );
  await expect(page.getByTestId("app-server-shop-api")).toContainText("mcp.elsewhere.example");
  expect((await calls(page)).map((c) => c.op)).toEqual(["list", "save", "list"]);
  // opened again, the form holds the server as it is now, and its save goes through
  await page.getByTestId("app-edit-shop-api").click();
  await expect(form.getByTestId("app-f-address")).toHaveValue("https://mcp.elsewhere.example/mcp");
  await form.getByTestId("app-f-save").click();
  await expect(page.getByTestId("app-form")).toHaveCount(0);
  expect((await saves(page)).map((d) => d.digest)).toEqual(["", "e".repeat(64)]);
  await expect(page.getByTestId("app-servers-line")).toHaveCount(0);
});

test("each row says which agents get it, the switch turns a server off for every agent, and Remove asks once; a refusal leaves the server and says why", async ({ page }) => {
  await start(page, { servers: list(SHOP_DB, SHOP_API) });
  await openSettings(page, "mcp");
  // a program goes to every agent that gets the list, an address only to the ACP agents that take one besides Claude Code and Codex
  await expect(page.getByTestId("app-server-shop-db")).toContainText("For Claude Code, Codex and the ACP agents");
  await expect(page.getByTestId("app-server-shop-db")).not.toContainText("that take an address");
  await expect(page.getByTestId("app-server-shop-api")).toContainText("For Claude Code, Codex and the ACP agents that take an address");
  const sw = page.getByTestId("app-switch-shop-db");
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  await expect(page.getByTestId("app-server-shop-db")).toHaveAttribute("data-on", "false");
  await expect(page.getByTestId("app-server-shop-db")).toContainText("Off: no agent gets it");
  expect((await calls(page)).filter((c) => c.op === "switch")).toEqual([{ op: "switch", name: "shop-db", on: false }]);
  // a switch the shell refuses stays as it was, and says why above the list
  await refuseNext(page, { field: "form", why: "keychain" });
  await sw.click();
  await expect(page.getByTestId("app-servers-line")).toHaveText("The keychain did not answer. The list was not changed, but some secret values may have been. Try again.");
  await expect(sw).toHaveAttribute("aria-checked", "false");
  // Remove asks once, under its row; Cancel leaves the server, and nothing was sent
  await page.getByTestId("app-remove-shop-db").click();
  const ask = page.getByTestId("app-remove-confirm");
  await expect(ask).toHaveCount(1);
  await expect(ask).toContainText("Remove shop-db? Agents stop getting it from their next chat.");
  await ask.getByTestId("app-remove-no").click();
  await expect(ask).toHaveCount(0);
  expect((await calls(page)).filter((c) => c.op === "remove")).toEqual([]);
  await page.getByTestId("app-remove-shop-db").click();
  await page.getByTestId("app-remove-yes").click();
  await expect(page.getByTestId("app-server-shop-db")).toHaveCount(0);
  await expect(page.getByTestId("app-server-shop-api")).toBeVisible();
  expect((await calls(page)).filter((c) => c.op === "remove")).toEqual([{ op: "remove", name: "shop-db" }]);
  // a removal the shell refuses leaves the server and says why
  await refuseNext(page, { field: "form", why: "keychain" });
  await page.getByTestId("app-remove-shop-api").click();
  await page.getByTestId("app-remove-yes").click();
  await expect(page.getByTestId("app-servers-line")).toContainText("The keychain did not answer");
  await expect(page.getByTestId("app-server-shop-api")).toBeVisible();
  await expect(page.getByTestId("app-remove-confirm")).toHaveCount(0);
  // the last one removed, the list says there are none
  await page.getByTestId("app-remove-shop-api").click();
  await page.getByTestId("app-remove-yes").click();
  await expect(page.getByTestId("app-servers-none")).toBeVisible();
});

test("holds Save, Cancel, Add, Edit, Remove and the switch while a command is under way, and frees them when it is answered", async ({ page }) => {
  await start(page, { servers: list(SHOP_DB) });
  await openSettings(page, "mcp");
  // a save the stand-in has not answered: nothing that would change what the page is showing can be pressed
  await page.getByTestId("app-edit-shop-db").click();
  const form = page.getByTestId("app-form");
  await holdNext(page);
  await form.getByTestId("app-f-save").click();
  await expect(form.getByTestId("app-f-save")).toBeDisabled();
  await expect(form.getByTestId("app-f-save")).toHaveAttribute("aria-busy", "true");
  await expect(form.getByTestId("app-f-cancel")).toBeDisabled();
  await expect(page.getByTestId("app-edit-shop-db")).toBeDisabled();
  await expect(page.getByTestId("app-remove-shop-db")).toBeDisabled();
  await expect(page.getByTestId("app-switch-shop-db")).toBeDisabled();
  await release(page);
  await expect(page.getByTestId("app-form")).toHaveCount(0);
  await expect(page.getByTestId("app-edit-shop-db")).toBeEnabled();
  // a removal not answered yet: Add would open a form that the answer then finds
  await page.getByTestId("app-remove-shop-db").click();
  await holdNext(page);
  await page.getByTestId("app-remove-yes").click();
  await expect(page.getByTestId("app-add")).toBeDisabled();
  await release(page);
  await expect(page.getByTestId("app-servers-none")).toBeVisible();
  await expect(page.getByTestId("app-add")).toBeEnabled();
});

test("says what the shell says of a list it cannot keep or read, and offers nothing to add", async ({ page }) => {
  await start(page, { servers: { available: true, readable: false, keychain: true, servers: [] } });
  await openSettings(page, "mcp");
  await expect(page.getByTestId("app-servers-unreadable")).toContainText("could not be read, so nothing here can be changed");
  await expect(page.getByTestId("app-add")).toHaveCount(0);
});

test("reads in Chinese from its dictionary, and nothing overflows sideways at the 900px minimum width", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 820 });
  await start(page, { lang: "zh", servers: list(SHOP_DB, SHOP_API) });
  await openSettings(page, "mcp");
  const section = page.getByTestId("app-servers");
  await expect(section.locator(".st-gh")).toHaveText(zh["mcp.app.title"]);
  await expect(page.getByTestId("app-servers-when")).toHaveText(zh["mcp.app.when"]);
  await expect(page.getByTestId("app-servers-acp")).toHaveText(zh["mcp.app.acp"]);
  await expect(page.getByTestId("app-server-shop-db")).toContainText(zh["mcp.app.what.program"].replace("{program}", "npx"));
  await expect(page.getByTestId("app-server-shop-db")).toContainText(zh["mcp.app.agents.program"]);
  await expect(page.getByTestId("app-edit-shop-db")).toHaveText(zh["mcp.app.edit"]);
  await page.getByTestId("app-remove-shop-db").click();
  await expect(page.getByTestId("app-remove-confirm")).toContainText(zh["mcp.app.removeConfirm"].replace("{name}", "shop-db"));
  await page.getByTestId("app-remove-no").click();
  await page.getByTestId("app-add").click();
  const form = page.getByTestId("app-form");
  await expect(form).toContainText(zh["mcp.app.f.keyHere.program"]);
  await expect(form).toContainText(zh["mcp.app.f.programHint"]);
  await expect(form.getByTestId("app-f-check-note")).toHaveText(zh["mcp.app.check.note"]);
  await expect(form.getByTestId("app-f-check")).toHaveAccessibleName(zh["mcp.app.check"]);
  await form.getByTestId("app-f-name").fill("shop-db");
  await form.getByTestId("app-f-program").fill("npx");
  await form.getByTestId("app-f-save").click();
  await expect(form.getByTestId("app-f-refusal")).toHaveText(zh["mcp.app.why.name.listed"]);
  // no English sentence of the page is left
  await expect(section).not.toContainText("gets the servers that are on");
  await expect(section).not.toContainText("For Claude Code");
  await expect(section).not.toContainText("This list already has");
  await expect(section).not.toContainText("A key or password");
  await expect(section).not.toContainText("Manut AI checks the fields");
  const over = await page.evaluate(() => {
    const out: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth) out.push(`page ${document.documentElement.scrollWidth}`);
    for (const el of document.querySelectorAll<HTMLElement>(".st-body, .as-form")) if (el.scrollWidth > el.clientWidth + 1) out.push(`${el.className} ${el.scrollWidth} > ${el.clientWidth}`);
    return out;
  });
  expect(over).toEqual([]);
});

for (const action of ["save", "check"] as const) {
  test(`${action} holds the controls through a stale edit refresh`, async ({ page }) => {
    await start(page, { servers: list(SHOP_DB) });
    await openSettings(page, "mcp");
    await page.getByTestId("app-edit-shop-db").click();
    await refuseNext(page, { field: "form", why: "list_changed" });
    await holdNext(page, "holdList");
    await page.getByTestId(`app-f-${action}`).click();
    await expect(page.getByTestId("app-form")).toHaveCount(0);
    await expect(page.getByTestId("app-servers-line")).toHaveAttribute("data-why", "list_changed");
    expect((await calls(page)).map((c) => c.op)).toEqual(["list", action, "list"]);
    const add = page.getByTestId("app-add");
    const toggle = page.getByTestId("app-switch-shop-db");
    await expect(add).toBeDisabled();
    await expect(toggle).toBeDisabled();
    await release(page);
    await expect(add).toBeEnabled();
    await expect(toggle).toBeEnabled();
    await page.getByTestId("app-edit-shop-db").click();
    await expect(page.getByTestId("app-f-check-status")).toHaveAttribute("data-state", "idle");
  });
}

test("a failed secret lookup during Check leaves the draft open without a Save warning", async ({ page }) => {
  await start(page, { servers: list(SHOP_DB) });
  await openSettings(page, "mcp");
  await page.getByTestId("app-edit-shop-db").click();
  await refuseNext(page, { field: "form", why: "keychain" });
  await page.getByTestId("app-f-check").click();
  const status = page.getByTestId("app-f-check-status");
  await expect(status).toHaveAttribute("data-state", "failed");
  await expect(status).toHaveText("Could not check. Nothing was saved.");
  await expect(page.getByTestId("app-f-refusal")).toHaveCount(0);
  expect((await calls(page)).map((c) => c.op)).toEqual(["list", "check"]);
});

for (const change of ["Cancel", "Edit another server", "Switch project"] as const) {
  test(`${change} invalidates a pending check and ignores its late stale-list refusal`, async ({ page }) => {
    await start(page, { servers: list(SHOP_DB, SHOP_API), project: "/home/you/first" });
    await openSettings(page, "mcp");
    if (change === "Switch project") {
      await page.getByTestId("mcp-project-choose").click();
      await expect(page.getByTestId("mcp-project")).toHaveText("/home/you/first");
    }
    await page.getByTestId("app-edit-shop-db").click();
    const status = page.getByTestId("app-f-check-status");
    await holdNext(page);
    await refuseNext(page, { field: "form", why: "list_changed" });
    await page.getByTestId("app-f-check").click();
    await expect(status).toHaveAttribute("data-state", "checking");
    if (change === "Cancel") {
      await page.getByTestId("app-f-cancel").click();
      await expect(page.getByTestId("app-form")).toHaveCount(0);
      await page.getByTestId("app-edit-shop-db").click();
    } else if (change === "Edit another server") {
      await page.getByTestId("app-edit-shop-api").click();
      await expect(page.getByTestId("app-f-address")).toHaveValue(SHOP_API.address);
    } else {
      await page.evaluate(() => { (window as unknown as { __manutPickFolder: string }).__manutPickFolder = "/home/you/second"; });
      await page.getByTestId("mcp-project-choose").click();
      await expect(page.getByTestId("mcp-project")).toHaveText("/home/you/second");
    }
    await expect(status).toHaveAttribute("data-state", "idle");
    await release(page);
    await expect(status).toHaveAttribute("data-state", "idle");
    await expect(page.getByTestId("app-servers-line")).toHaveCount(0);
    expect((await calls(page)).map((c) => c.op)).toEqual(["list", "check"]);
  });
}

test("checks format before saving (refused, pass, stale edit drop, keyboard use) without changing the server list", async ({ page }) => {
  await start(page, { servers: list(SHOP_DB) });
  await openSettings(page, "mcp");
  const listBefore = await standInList(page);
  await page.getByTestId("app-add").click();
  const form = page.getByTestId("app-form");
  const checkBtn = form.getByTestId("app-f-check");
  const status = form.getByTestId("app-f-check-status");

  // Standing note explains upfront that format check does not start programs or contact addresses.
  const note = "Manut AI checks the fields, compares the name with saved server lists and looks for the program on this Mac. It checks whether saved secrets are in the keychain without reading their values. It does not start the program or contact the address.";
  await expect(form.getByTestId("app-f-check-note")).toHaveText(note);
  await expect(checkBtn).toHaveAccessibleDescription(note);
  await expect(checkBtn).toHaveAttribute("type", "button");
  await expect(status).toHaveAttribute("role", "status");
  await expect(status).toHaveAttribute("data-state", "idle");

  // Refused check (duplicate name): marks the field, uses the polite status region only, leaks no secret, leaves list untouched.
  await form.getByTestId("app-f-name").fill("shop-db");
  await form.getByTestId("app-f-program").fill("npx");
  await form.getByTestId("app-f-add-secret").click();
  await form.getByTestId("app-secret-name-0").fill("SHOP_KEY");
  await form.getByTestId("app-secret-value-0").fill(SECRET);
  await checkBtn.click();
  await expect(status).toHaveAttribute("data-state", "refused");
  await expect(status).toHaveText("This list already has a server with this name, or one that reads the same.");
  await expect(form.getByTestId("app-f-name")).toHaveAttribute("aria-invalid", "true");
  await expect(form.getByTestId("app-f-refusal")).toHaveCount(0);
  expect(await standInList(page)).toEqual(listBefore);
  expect((await calls(page)).filter((c) => c.op === "save" || c.op === "switch")).toEqual([]);
  await expect(status).not.toContainText(SECRET);

  // Editing clears the refused check state immediately; an unsupported transport is refused honestly.
  await form.getByTestId("app-f-name").fill("shop-crm");
  await expect(status).toHaveAttribute("data-state", "idle");
  await expect(form.getByTestId("app-f-name")).not.toHaveAttribute("aria-invalid", "true");
  await form.getByRole("radio", { name: "An address" }).click();
  await form.getByTestId("app-f-address").fill("ftp://mcp.shop.example/mcp");
  await checkBtn.click();
  await expect(status).toHaveAttribute("data-state", "refused");
  await expect(status).toHaveText("The address must start with https://.");
  expect(await standInList(page)).toEqual(listBefore);

  // Keyboard activation on Check format passes without saving, and editing returns to idle.
  await form.getByTestId("app-f-address").fill("https://mcp.shop.example/mcp");
  await checkBtn.focus();
  await page.keyboard.press("Enter");
  await expect(status).toHaveAttribute("data-state", "passed");
  await expect(status).toHaveText("Format looks valid. Nothing was saved.");
  expect(await standInList(page)).toEqual(listBefore);
  expect((await calls(page)).filter((c) => c.op === "save" || c.op === "switch")).toEqual([]);

  // Edit mid-check drops the late answer so a stale pass can never validate the edited server.
  await holdNext(page);
  await checkBtn.click();
  await expect(status).toHaveAttribute("data-state", "checking");
  await expect(checkBtn).toHaveAttribute("aria-busy", "true");
  await form.getByTestId("app-f-address").fill("https://mcp.shop.example/v2");
  await expect(status).toHaveAttribute("data-state", "idle");
  await release(page);
  await expect(status).toHaveAttribute("data-state", "idle");
  expect(await standInList(page)).toEqual(listBefore);

  // Pressing Enter in a field still submits Save, not Check format.
  await form.getByTestId("app-f-address").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("app-form")).toHaveCount(0);
  await expect(page.getByTestId("app-server-shop-crm")).toBeVisible();
  expect(await saves(page)).toHaveLength(1);
});

test("times out an unanswered format check at 10,000 ms without changing the server list", async ({ page }) => {
  const startTime = Date.UTC(2026, 0, 1);
  await page.clock.install({ time: startTime });
  await start(page, { servers: list(SHOP_DB) });
  await openSettings(page, "mcp");
  const listBefore = await standInList(page);
  await page.getByTestId("app-add").click();
  const form = page.getByTestId("app-form");
  const status = form.getByTestId("app-f-check-status");
  await form.getByTestId("app-f-name").fill("shop-crm");
  await form.getByTestId("app-f-program").fill("npx");

  await holdNext(page);
  await page.clock.pauseAt(startTime + 60_000);
  await form.getByTestId("app-f-check").click();
  await expect(status).toHaveAttribute("data-state", "checking");
  await page.clock.runFor(9_999);
  await expect(status).toHaveAttribute("data-state", "checking");
  await page.clock.runFor(1);
  await expect(status).toHaveAttribute("data-state", "failed");
  await expect(status).toHaveText("Could not check. Nothing was saved.");
  await expect(form.getByTestId("app-f-check")).not.toHaveAttribute("aria-busy", "true");
  expect(await standInList(page)).toEqual(listBefore);
  expect((await calls(page)).filter((c) => c.op === "save" || c.op === "switch")).toEqual([]);
  await release(page);
  await expect(status).toHaveAttribute("data-state", "failed");
});

// Shots of what a person sees, for the pull request: MANUT_SHOTS_DIR=<dir> (skipped without it).
test.describe("shots", () => {
  // tall enough for the whole section: an element shot of a scroll box keeps only what the box shows, so a shorter window clips the form
  test.use({ deviceScaleFactor: 2, viewport: { width: 1280, height: 1900 } });
  for (const theme of ["dark", "light"] as const) {
    test(`shot app-servers-${theme}`, async ({ page }) => {
      test.skip(!SHOTS, "set MANUT_SHOTS_DIR to take the shots");
      mkdirSync(SHOTS, { recursive: true });
      await page.emulateMedia({ colorScheme: theme });
      await start(page, { servers: list(SHOP_DB, SHOP_API, { ...SHOP_DB, name: "shop-crm", secrets: [{ name: "CRM_KEY", kept: false }], on: false }) });
      await openSettings(page, "mcp");
      const section = page.getByTestId("app-servers");
      await expect(section).toBeVisible();
      await section.screenshot({ path: join(SHOTS, `app-servers-list-${theme}.png`), animations: "disabled" });
      await page.getByTestId("app-remove-shop-api").click();
      await section.screenshot({ path: join(SHOTS, `app-servers-remove-${theme}.png`), animations: "disabled" });
      await page.getByTestId("app-remove-no").click();
      await page.getByTestId("app-add").click();
      const form = page.getByTestId("app-form");
      await form.getByTestId("app-f-name").fill("shop-db");
      await form.getByTestId("app-f-program").fill("npx");
      await form.getByTestId("app-f-args").fill("-y\nshop-mcp");
      await form.getByTestId("app-f-add-secret").click();
      await form.getByTestId("app-secret-name-0").fill("SHOP_KEY");
      await form.getByTestId("app-secret-value-0").fill(SECRET);
      await form.getByTestId("app-f-save").click();
      await expect(form.getByTestId("app-f-refusal")).toBeVisible();
      await section.screenshot({ path: join(SHOTS, `app-servers-add-refused-${theme}.png`), animations: "disabled" });
      // format check states: refused, passed, and failed
      await form.getByTestId("app-f-check").click();
      await expect(form.getByTestId("app-f-check-status")).toHaveAttribute("data-state", "refused");
      await section.screenshot({ path: join(SHOTS, `app-servers-check-refused-${theme}.png`), animations: "disabled" });
      // another name takes the refusal away, and format check passes without saving
      await form.getByTestId("app-f-name").fill("shop-web");
      await expect(form.getByTestId("app-f-refusal")).toHaveCount(0);
      await form.getByTestId("app-f-check").click();
      await expect(form.getByTestId("app-f-check-status")).toHaveAttribute("data-state", "passed");
      await section.screenshot({ path: join(SHOTS, `app-servers-check-passed-${theme}.png`), animations: "disabled" });
      await form.getByRole("radio", { name: "An address" }).click();
      await form.getByRole("radio", { name: "One bearer token" }).click();
      await section.screenshot({ path: join(SHOTS, `app-servers-add-address-${theme}.png`), animations: "disabled" });
      await form.getByTestId("app-f-cancel").click();
      // the server whose secret has a value kept, so the shot shows how a kept value is drawn
      await page.getByTestId("app-edit-shop-db").click();
      await section.screenshot({ path: join(SHOTS, `app-servers-edit-${theme}.png`), animations: "disabled" });
    });
  }
});
