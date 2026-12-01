// A notification is sent once for each request id, never twice for one (item 153i; docs/terminal-daemon.md, "How it fits item
// 108a's hidden machine"). A lane the terminal helper kept waits on an ask across a restart, and the page that comes back is
// handed the ask rebuilt as one card under the agent's own request id (rule S3). Each test is a life of the page: fresh modules
// over the same storage, as a restart is, with the notification plugin stood in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  helper: { enabled: true, state: "running", version: "0.1.1", sessions: 1, health: "healthy" } as Record<string, unknown>,
}));
vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: async () => true,
  requestPermission: async () => "granted",
  registerActionTypes: async () => {},
  onAction: async () => ({ unregister: async () => {} }),
  sendNotification: (options: Record<string, unknown>) => void h.sent.push(options),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string) => {
    if (cmd === "daemon_status") return h.helper;
    throw new Error(`unexpected ${cmd}`);
  },
}));

const data: Record<string, string> = {};
/** One life of the page: new modules, the same storage. */
async function life(enabled = true) {
  h.helper = { ...h.helper, enabled };
  vi.resetModules();
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {}, addEventListener: () => {} });
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  vi.stubGlobal("localStorage", { getItem: (k: string) => (k in data ? data[k] : null), setItem: (k: string, v: string) => void (data[k] = v), removeItem: (k: string) => void delete data[k] });
  const notify = await import("./notify");
  await (await import("./askTold")).toldReady();
  return notify;
}

const ask = (id: string) => ({ title: "Kit needs your approval", body: "Run the tests", bot: "agent:s1", tag: "agent:s1:approval", ask: { id, approval: "command", member: "Kit", canApprove: false, waiting: 1 } });

beforeEach(() => {
  h.sent.length = 0;
  for (const k of Object.keys(data)) delete data[k];
  data["manut.notify.quiet"] = "00:00-00:00";
});
afterEach(() => vi.unstubAllGlobals());

describe("one notification for each request id", () => {
  it("sends one however many times the same ask is offered in a life", async () => {
    const { showNote } = await life();
    expect(await showNote(ask("req-1"))).toBe(true);
    expect(await showNote(ask("req-1"))).toBe(false);
    expect(await showNote(ask("req-1"))).toBe(false);
    expect(await showNote(ask("req-2"))).toBe(true);
    expect(h.sent).toHaveLength(2);
  });

  it("does not send it again for the card a restart rebuilds, while the helper is on", async () => {
    const first = await life();
    expect(await first.showNote(ask("req-1"))).toBe(true);
    expect(h.sent).toHaveLength(1);
    // The app quits or updates; the helper keeps the lane; the page comes back and is handed the same ask.
    const second = await life();
    expect(await second.showNote(ask("req-1"))).toBe(false);
    expect(h.sent).toHaveLength(1);
    // An ask the person was never told of, one that arrived while the app was closed, is told once.
    expect(await second.showNote(ask("req-2"))).toBe(true);
    expect(await second.showNote(ask("req-2"))).toBe(false);
    expect(h.sent).toHaveLength(2);
  });

  it("with the helper off a restart forgets, as it always did, and nothing is kept", async () => {
    const first = await life(false);
    expect(await first.showNote(ask("req-1"))).toBe(true);
    const second = await life(false);
    expect(await second.showNote(ask("req-1"))).toBe(true);
    expect(h.sent).toHaveLength(2);
    expect(Object.keys(data).filter((k) => k.startsWith("manut.asks.told"))).toEqual([]);
  });

  it("news that asks nothing is not an ask and is never held back", async () => {
    const first = await life();
    const news = { title: "Kit finished", body: "Done", bot: "agent:s1", tag: "agent:s1:message" };
    expect(await first.showNote(news)).toBe(true);
    const second = await life();
    expect(await second.showNote(news)).toBe(true);
  });
});
