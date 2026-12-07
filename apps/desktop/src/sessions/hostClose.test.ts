// Item crfj (CodeRabbit on #615): a terminal's close answers whether its program exited, and every way the page reaches the shell
// carries that answer as the shell gives it. The Tauri host reads only the shell's exact true as an exit; the mock answers as the shell
// does: confirmed for a program it holds, not for an id it does not, nor for one the helper keeps, whose end never reaches the app.
import { describe, expect, it } from "vitest";
import { MockHost, TauriHost, type MockDaemon } from "./host";

class Host extends TauriHost {
  asked: [string, unknown][] = [];
  constructor(private readonly answer: () => Promise<unknown>) {
    super();
  }
  protected override async core() {
    const invoke = async (cmd: string, args: unknown) => {
      this.asked.push([cmd, args]);
      return this.answer();
    };
    return { invoke, Channel: class {} } as unknown as Awaited<ReturnType<TauriHost["core"]>>;
  }
}

describe("TauriHost.close", () => {
  it("is true only when the shell answers true", async () => {
    const h = new Host(async () => true);
    expect(await h.close(7)).toBe(true);
    expect(h.asked).toEqual([["session_close", { id: 7 }]]);
    for (const answer of [false, null, undefined, 1, "true", {}]) {
      expect(await new Host(async () => answer).close(7)).toBe(false);
    }
  });

  it("passes a refusal on, so the page can tell it from an unconfirmed exit", async () => {
    const h = new Host(async () => { throw new Error("refused"); });
    await expect(h.close(7)).rejects.toThrow("refused");
  });
});

describe("MockHost.close", () => {
  const start = (host: MockHost) => host.start("claude", "/w", 80, 24, () => undefined, () => undefined);

  it("confirms the exit of a program it holds, once, and not of an id it does not hold", async () => {
    const host = new MockHost({});
    const id = await start(host);
    expect(await host.close(id)).toBe(true);
    expect(await host.close(id)).toBe(false);
    expect(await host.close(9999)).toBe(false);
  });

  it("never confirms the exit of a program the helper keeps", async () => {
    const daemon: MockDaemon = { on: true, held: [] };
    const g: Record<string, unknown> = { __manutMockDaemon: daemon };
    const host = new MockHost(g);
    const id = await start(host);
    expect((g.__manutMockDaemon as MockDaemon).held).toHaveLength(1);
    expect(await host.close(id)).toBe(false);
    expect((g.__manutMockDaemon as MockDaemon).held).toHaveLength(0);
  });
});
