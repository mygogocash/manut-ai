import type { Page } from "@playwright/test";

/** The coding chat stand-in records the same start and first-message path as the + menu. */
export const taskLaneCalls = (page: Page) => page.evaluate(() => ((window as any).__manutSessionCalls ?? []) as { op: string; id?: number; agent?: string; mode?: string; session?: string; input?: { kind: string; text?: string } }[]);
export async function taskSends(page: Page) {
  const calls = await taskLaneCalls(page);
  return calls.flatMap((c) => c.op === "chat.input" && c.input?.kind === "send" ? [{ text: c.input.text ?? "", session: calls.find((s) => s.op === "chat.start" && s.id === c.id)?.session }] : []);
}
export const taskLaneTitles = (page: Page) => page.evaluate(() => (window as any).__manutSessions.getState().list.map((r: { title?: string }) => r.title) as (string | undefined)[]);
