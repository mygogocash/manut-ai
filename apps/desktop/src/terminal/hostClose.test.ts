// Item crfj: a Shell terminal's close goes through the same `session_close` as an agent's, and carries its answer the same way: true
// only for the shell's exact true. The mock confirms the exit of a shell it holds and of nothing else.
import { afterEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ answer: true as unknown, invoke: vi.fn() }));
h.invoke.mockImplementation(async (name: string): Promise<unknown> => (name === "session_close" ? h.answer : undefined));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke, Channel: class { onmessage?: (data: unknown) => void } }));
import { getShellHost, MockShellHost } from "./host";
afterEach(() => vi.unstubAllGlobals());

it("the Tauri shell host's close is true only when the shell answers true", async () => {
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  const host = getShellHost();
  expect(host.kind).toBe("tauri");
  h.answer = true;
  expect(await host.close(5)).toBe(true);
  expect(h.invoke).toHaveBeenCalledWith("session_close", { id: 5 });
  for (const answer of [false, null, undefined, 1, "true"]) {
    h.answer = answer;
    expect(await host.close(5)).toBe(false);
  }
});

it("the mock shell host confirms the exit of a shell it holds, once", async () => {
  const host = new MockShellHost({});
  const { id } = await host.start("/w", 80, 24, () => undefined, () => undefined);
  expect(await host.close(id)).toBe(true);
  expect(await host.close(id)).toBe(false);
});
