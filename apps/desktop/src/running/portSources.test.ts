import { expect, it, vi } from "vitest";
import type { PortRow } from "./portTypes";
vi.mock("../code/previewStore", () => ({ chatOfPreview: (n: number) => n === 7 ? "agent:lane" : null }));
vi.mock("../sessions/sessions", () => ({ getSessions: () => ({
  getState: () => ({ list: [{ id: "terminal" }, { id: "lane" }] }),
  ptyOf: (id: string) => id === "terminal" ? 7 : null,
  chatIdOf: (id: string) => id === "lane" ? 7 : null,
  byKey: (key: string) => key === "agent:lane" ? { id: "lane" } : null,
}) }));
import { portSource } from "./portSources";
const row = (kind: PortRow["kind"], session = 7): PortRow => ({ kind, session, folder: "/lane", ports: [3000], config: null, url: null });
it("distinguishes terminal, chat and preview ids and never invents a source", () => {
  expect(portSource(row("pty"))).toBe("terminal");
  expect(portSource(row("chat"))).toBe("lane");
  expect(portSource(row("preview"))).toBe("lane");
  for (const kind of ["pty", "chat", "preview"] as const) expect(portSource(row(kind, 99))).toBeNull();
});
