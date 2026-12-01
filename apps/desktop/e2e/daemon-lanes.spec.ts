// The page's kept-lane contract uses a stand-in host. Rust tests exercise the real pipe and fresh adapters.
import { expect, test, type Page } from "@playwright/test";
import { mock, openApp } from "./term-find-helpers";

async function keptLane(page: Page, missing: boolean) {
  await mock("mock.reset");
  await page.addInitScript((missing) => {
    sessionStorage.setItem("__kept", "1");
    localStorage.setItem("manut.resume", JSON.stringify({ v: 1, at: Date.now(), bot: "kami", view: "chat", session: null,
      panelOpen: false, panelTab: "details", runsFull: false, runId: null, drafts: {}, sessions: [
        { id: "s1", agent: "claude", cwd: "/home/you/code/kept-lane", startedAt: Date.now(), running: true, view: "chat",
          daemonKept: true, agentSession: "11111111-2222-4333-8444-555555555555" },
      ] }));
    const lines = [{ event: "turn.start", turn_id: "kept-turn" }, { event: "approval.request", request_id: "agent-ask-17", title: "Run this command?", command: "ls", choices: ["once", "deny"] }]
      .map((event, index) => ({ ...event, daemon_event: `lane-s1-fixture:${index + 1}` }));
    Object.assign(window, { __manutMockDaemonOn: true, __manutMockKeptChats: { s1: { history_missing: missing, idle: false, events: missing ? [] : [...lines, ...lines] } } });
  }, missing);
  await openApp(page);
  await page.evaluate(async () => {
    const { getStore } = await import("/src/state/store.ts" as string) as typeof import("../src/state/store");
    getStore().actions.openSession("s1");
  });
  await expect(page.getByTestId("session-chat")).toBeVisible();
}

const inputs = (page: Page) => page.evaluate(() => ((window as unknown as { __manutSessionCalls: { op: string; input?: unknown }[] }).__manutSessionCalls ?? []).filter((call) => call.op === "chat.input"));

test("replaying an ask twice shows one card and only the person's press sends an answer", async ({ page }) => {
  await keptLane(page, false);
  await expect(page.getByTestId("card-approval")).toHaveCount(1);
  expect(await inputs(page)).toEqual([]);
  await page.getByTestId("card-approval").getByRole("button", { name: "Allow once", exact: true }).click();
  await expect.poll(() => inputs(page)).toEqual([expect.objectContaining({ op: "chat.input", input: { kind: "approve", request_id: "agent-ask-17", choice: "once" } })]);
});

test("a kept mid-turn lane without history offers explicit Stop and Resume without ending work automatically", async ({ page }) => {
  await keptLane(page, true);
  await expect(page.getByTestId("session-history-missing")).toContainText("Running without history");
  await expect(page.getByTestId("session-kept-resume")).toBeVisible();
  expect(await inputs(page)).toEqual([]);
  expect(await page.evaluate(() => ((window as unknown as { __manutSessionCalls: { op: string }[] }).__manutSessionCalls ?? []).filter((call) => call.op === "chat.close"))).toEqual([]);
  await page.getByTestId("session-kept-stop").click();
  await expect(page.getByTestId("session-ended")).toBeVisible();
  await expect(page.getByTestId("session-history-missing")).toHaveCount(0);
});
