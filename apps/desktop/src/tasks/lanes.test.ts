import { afterEach, expect, test, vi } from "vitest";
import { selectAllIssues, startTaskLane, startTaskLanes, toggleIssue } from "./lanes";
import { DEFAULT_ISSUE_TEMPLATE, firstMessage, issueMessage, issueTemplate, saveIssueTemplate } from "./message";

const item = { number: 12, title: "A receipt", url: "https://github.com/shop/till/issues/12" };
const detail = { item, body: "Show its date." };
afterEach(() => vi.unstubAllGlobals());

test("individual selection toggles and Select all toggles only the visible issues", () => {
  expect(toggleIssue([], 12)).toEqual([12]);
  expect(toggleIssue([12, 13], 12)).toEqual([13]);
  expect(selectAllIssues([99, 12], [{ number: 12 }, { number: 13 }])).toEqual([99, 12, 13]);
  expect(selectAllIssues([99, 12, 13], [{ number: 12 }, { number: 13 }])).toEqual([99]);
  expect(selectAllIssues([99], [])).toEqual([99]);
});

test("the default template is exactly today's Start in thread, including an empty or overlong body", () => {
  for (const body of ["Show its date.", " \r\n", "가".repeat(3000)]) expect(issueMessage({ item, body }, DEFAULT_ISSUE_TEMPLATE)).toBe(firstMessage({ item, body }));
});

test("named slots fill once, with the whole result masked, including the template and link", () => {
  const fake = `ghp_${"X".repeat(36)}`;
  const text = issueMessage({ item: { ...item, title: `Date ${fake}`, url: `${item.url}?token=${fake}` }, body: "Literal {title}." }, `{title} #{number}\n{link}\n{body}\n${fake}`);
  expect(text).toContain("Date •••• #12");
  expect(text).toContain("Literal {title}.");
  expect(text).not.toContain(fake);
  expect(text).not.toContain("{number}");
});

test("templates are per agent, persist masked and reset to the original default", () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => values.get(k), setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) });
  expect(issueTemplate("claude")).toBe(DEFAULT_ISSUE_TEMPLATE);
  saveIssueTemplate("claude", `Fix {title} ghp_${"X".repeat(36)}`);
  expect(issueTemplate("claude")).toBe("Fix {title} ••••");
  expect(issueTemplate("codex")).toBe(DEFAULT_ISSUE_TEMPLATE);
  saveIssueTemplate("claude", DEFAULT_ISSUE_TEMPLATE);
  expect(values.size).toBe(0);
});

test("Start N uses the single-start path N times, making fresh drafts with each issue's text", async () => {
  let seq = 0;
  const sessions = { draftChat: vi.fn(() => `s${++seq}`), rename: vi.fn(), queueTaskLane: vi.fn() };
  await startTaskLanes(sessions, "codex", "/code/till", [12, 13, 14], async (number) => ({ ...detail, item: { ...item, number } }));
  expect(sessions.draftChat.mock.calls).toEqual(Array.from({ length: 3 }, () => ["codex", "/code/till", true]));
  expect(sessions.queueTaskLane.mock.calls).toEqual([12, 13, 14].map((number, i) => [`s${i + 1}`, firstMessage({ ...detail, item: { ...item, number } }), `#${number} A receipt`]));
});

test("a failed description read or closing Tasks starts no partial selection", async () => {
  const sessions = { draftChat: vi.fn(() => "s1"), queueTaskLane: vi.fn() };
  await expect(startTaskLanes(sessions, "claude", "/code/till", [12, 13], async (n) => {
    if (n === 13) throw new Error("Could not read the issue");
    return detail;
  })).rejects.toThrow("Could not read the issue");
  expect(sessions.draftChat).not.toHaveBeenCalled();
  let open = true;
  await startTaskLanes(sessions, "claude", "/code/till", [12, 13], async () => { open = false; return detail; }, () => open);
  expect(sessions.draftChat).not.toHaveBeenCalled();
});

test("an empty rendered template starts no draft", () => {
  const sessions = { draftChat: vi.fn(() => "s1"), queueTaskLane: vi.fn() };
  expect(() => startTaskLane(sessions, "claude", "/code/till", { ...detail, body: "" }, "{body}")).toThrow("empty message");
  expect(sessions.draftChat).not.toHaveBeenCalled();
});

test("single and multi-start use the same saved agent template and mask tokens assembled by its slots", async () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => values.get(k), setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) });
  saveIssueTemplate("codex", "Check #{number} ghp_{title}: {body}");
  let n = 0;
  const sessions = { draftChat: vi.fn(() => `s${++n}`), queueTaskLane: vi.fn() };
  const d = { ...detail, item: { ...item, title: "X".repeat(36) } };
  startTaskLane(sessions, "codex", "/code/till", d);
  await startTaskLanes(sessions, "codex", "/code/till", [12], async () => d);
  expect(sessions.queueTaskLane.mock.calls.map((c: unknown[]) => c[1])).toEqual(["Check #12 ••••: Show its date.", "Check #12 ••••: Show its date."]);
});
