// What the page keeps of the terminal helper (item 153f): one shared look per host, a switch known to be off asks no more, and
// Stop everything's two steps: the press only asks (rule S9), and only the card's Stop stops, with the number the card named.
import { describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import type { SessionHost } from "../host";
import { createDaemonFeed, daemonFeedOf } from "./daemonFeed";
import { countsWords, keptLine, minutesWords, programsWords } from "./daemonWords";
import type { DaemonHeld, DaemonStatus, DaemonStopAnswer } from "./daemon";
import { askToStop, confirmStop } from "./stopFlow";

const held = (over: Partial<DaemonHeld> = {}): DaemonHeld => ({ id: "s1-0123456789abcdef", label: "shell", folder: "/w", startedAtMs: 1, cols: 80, rows: 24, running: true, exitCode: null, attached: false, local: null, ...over });
const status = (over: Partial<DaemonStatus> = {}): DaemonStatus => ({ enabled: true, state: "running", version: "0.1.1", sessions: 2, quit: "ask", held: [held(), held({ id: "s2-0123456789abcdef" })], ...over });

function host(over: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const h = {
    daemonStatus: vi.fn(async () => (calls.push("status"), status())),
    daemonSet: vi.fn(async (p: unknown) => (calls.push(`set:${JSON.stringify(p)}`), { enabled: true, quit: "ask" })),
    daemonStopAll: vi.fn(async (n: number): Promise<DaemonStopAnswer> => (calls.push(`stop:${n}`), { result: "stopped", ended: n })),
    ...over,
  };
  return { h: h as unknown as SessionHost, calls, raw: h };
}

describe("the feed", () => {
  it("is shared by one host, shares a look that is under way, and keeps the answer", async () => {
    const { h, raw } = host();
    expect(daemonFeedOf(h)).toBe(daemonFeedOf(h));
    const feed = createDaemonFeed(h);
    expect(feed.getState()).toEqual({ status: null, loaded: false });
    const [a, b] = await Promise.all([feed.refresh(), feed.refresh()]);
    expect(a).toBe(b);
    expect(raw.daemonStatus).toHaveBeenCalledTimes(1);
    expect(feed.getState()).toMatchObject({ loaded: true, status: { sessions: 2 } });
  });

  it("tells its listeners when the answer changes", async () => {
    const feed = createDaemonFeed(host().h);
    const heard = vi.fn();
    const off = feed.subscribe(heard);
    await feed.refresh();
    expect(heard).toHaveBeenCalled();
    heard.mockClear();
    off();
    await feed.refresh();
    expect(heard).not.toHaveBeenCalled();
  });

  it("asks once whether the helper is on, and a helper that is off is not asked about again", async () => {
    const off = host({ daemonStatus: vi.fn(async () => status({ enabled: false, state: "off", sessions: 0, held: [] })) });
    const feed = createDaemonFeed(off.h);
    expect(await feed.on()).toBe(false);
    expect(await feed.on()).toBe(false);
    expect(off.raw.daemonStatus).toHaveBeenCalledTimes(1);
    const on = createDaemonFeed(host().h);
    expect(await on.on()).toBe(true);
  });

  it("says nothing of a helper on a shell that has none, and a failed look is nothing too", async () => {
    const bare = createDaemonFeed({} as SessionHost);
    expect(await bare.refresh()).toBeNull();
    expect(await bare.on()).toBe(false);
    const failing = createDaemonFeed(host({ daemonStatus: vi.fn(async () => Promise.reject(new Error("no"))) }).h);
    expect(await failing.refresh()).toBeNull();
    expect(failing.getState().loaded).toBe(true);
  });

  it("saves the switch and the quit answer, then looks again", async () => {
    const { h, calls } = host();
    const feed = createDaemonFeed(h);
    await feed.set({ on: true });
    await feed.set({ quit: "keep" });
    expect(calls).toEqual(['set:{"on":true}', "status", 'set:{"quit":"keep"}', "status"]);
  });
});

describe("Stop everything asks first (rule S9)", () => {
  it("the press only reads how many run: it never stops anything, and names the number for the card", async () => {
    const { h, raw } = host();
    const feed = createDaemonFeed(h);
    expect(await askToStop(feed)).toEqual({ card: 2, said: null });
    expect(raw.daemonStopAll).not.toHaveBeenCalled();
  });

  it("says so when nothing runs, with no card", async () => {
    const { h, raw } = host({ daemonStatus: vi.fn(async () => status({ sessions: 0, held: [] })) });
    expect(await askToStop(createDaemonFeed(h))).toEqual({ card: null, said: { kind: "nothing" } });
    expect(raw.daemonStopAll).not.toHaveBeenCalled();
  });

  it("the card's Stop asks the shell to stop exactly the number the card named", async () => {
    const { h, calls } = host();
    expect(await confirmStop(createDaemonFeed(h), 2)).toEqual({ kind: "done" });
    expect(calls.filter((c) => c.startsWith("stop"))).toEqual(["stop:2"]);
  });

  it("another number running by then stops nothing, and says how many run now", async () => {
    const { h } = host({ daemonStopAll: vi.fn(async (): Promise<DaemonStopAnswer> => ({ result: "count_changed", now: 3 })) });
    expect(await confirmStop(createDaemonFeed(h), 2)).toEqual({ kind: "changed", running: 3 });
  });

  it("programs that did not end in time are said, with how many still run", async () => {
    const { h } = host({ daemonStopAll: vi.fn(async (): Promise<DaemonStopAnswer> => ({ result: "still_running", left: 1 })) });
    expect(await confirmStop(createDaemonFeed(h), 2)).toEqual({ kind: "left", running: 1 });
  });

  it("an unreachable helper, or a shell that refuses, says it could not be reached and changes nothing", async () => {
    expect(await confirmStop(createDaemonFeed(host({ daemonStopAll: vi.fn(async (): Promise<DaemonStopAnswer> => ({ result: "no_helper" })) }).h), 2)).toEqual({ kind: "failed" });
    expect(await confirmStop(createDaemonFeed(host({ daemonStopAll: vi.fn(async () => Promise.reject(new Error("no"))) }).h), 2)).toEqual({ kind: "failed" });
  });
});

describe("the words", () => {
  it("name how many terminals and agents run, in each of the four languages", () => {
    const sample = { terminals: 2, agents: 1 };
    expect(countsWords(sample)).toBe("2 terminals and 1 agent");
    expect(countsWords({ terminals: 1, agents: 0 })).toBe("1 terminal");
    expect(countsWords({ terminals: 0, agents: 3 })).toBe("3 agents");
    expect(t("daemon.quit.body", { what: countsWords(sample) })).toBe("Still running: 2 terminals and 1 agent. Keep them running after you quit, or stop them?");
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      expect(countsWords(sample), lang).toMatch(/2/);
      expect(countsWords(sample), lang).toMatch(/1/);
    }
    setLang("en");
  });

  it("say how long a program ran without the app as a person says it", () => {
    expect(minutesWords(130)).toBe("2 h 10 min");
    expect(minutesWords(45)).toBe("45 min");
    expect(minutesWords(180)).toBe("3 h");
    expect(keptLine({ minutes: 130, status: "running" })).toBe("Kept running while Manut AI was closed (2 h 10 min)");
    expect(keptLine({ minutes: 130, status: "exited", exitCode: 2 })).toBe("Ended while Manut AI was closed (exit 2)");
    expect(keptLine({ minutes: 130, status: "exited", exitCode: null })).toBe("Ended while Manut AI was closed");
    expect(keptLine({ minutes: null, status: "running" })).toBe("");
    expect(programsWords(0)).toBe("Keeping nothing");
    expect(programsWords(1)).toBe("Keeping 1 program");
    expect(programsWords(4)).toBe("Keeping 4 programs");
  });
});
