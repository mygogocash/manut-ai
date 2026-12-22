// Item 377: Bring context from… reads another chat before its chip joins the box, and a deliberate sign-out while it reads clears what the
// person left half done, the box it was for among it. The chip then joins no box: the box made after the sign-out never shows the signed-out
// person's chat. The read itself is threadContext.ts's (its own tests); here it waits for the test, then hands its chip on as it does.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Carried } from "./carry";

const read = vi.hoisted(() => ({ wait: Promise.resolve() as Promise<void> }));
vi.mock("./threadContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./threadContext")>()),
  bringContext: async (_ref: unknown, to: { key: string }, _reader: unknown, put: (key: string, chip: Carried) => string | null) => {
    try {
      await read.wait;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
    const chip: Carried = { kind: "thread", id: "t-kami", ref: "kami:t1", title: "Chat with kami", text: "what kami and the person said", scope: {} };
    return put(to.key, chip) ? "refused" : null;
  },
}));
// the app's own reader is never asked: the read above stands in for it
vi.mock("./contextReader", () => ({ appReader: () => ({}) }));

const { bringInto } = await import("./Bring");
const { getCarried, setCarried } = await import("./carry");
const { raiseDraftGen, resetDraftShop, setDraftShop } = await import("../../app/draftScope");

afterEach(() => {
  setCarried("buddy", []);
  resetDraftShop();
});

describe("bringing another chat's context into a box", () => {
  const ref = { kind: "thread" as const, bot: "kami", thread: "t1" };

  it("puts the chip in the box when nothing ended the session meanwhile", async () => {
    read.wait = Promise.resolve();
    expect(await bringInto("buddy", {}, ref)).toBeNull();
    expect(getCarried("buddy").map((c) => c.id)).toEqual(["t-kami"]);
  });

  it("drops a read that outlived its workspace even after a switch back", async () => {
    setDraftShop("a");
    read.wait = Promise.resolve();
    const bringing = bringInto("buddy", {}, ref);
    setDraftShop("b");
    setDraftShop("a");
    await bringing;
    expect(getCarried("buddy")).toEqual([]);
    setDraftShop("b");
    expect(getCarried("buddy")).toEqual([]);
  });

  it("puts no chip in any box when a deliberate sign-out came while the chat was read", async () => {
    let open: () => void = () => undefined;
    read.wait = new Promise<void>((resolve) => (open = resolve));
    const bringing = bringInto("buddy", {}, ref);
    raiseDraftGen();
    open();
    await bringing;
    expect(getCarried("buddy")).toEqual([]);
  });

  it("drops a failed read's error after a workspace switch", async () => {
    setDraftShop("a");
    let fail: (e: Error) => void = () => undefined;
    read.wait = new Promise<void>((_resolve, reject) => (fail = reject));
    const bringing = bringInto("buddy", {}, ref);
    setDraftShop("b");
    fail(new Error("offline"));
    expect(await bringing).toBeNull();
    expect(getCarried("buddy")).toEqual([]);
  });

  it("drops a failed read's error after a deliberate sign-out", async () => {
    let fail: (e: Error) => void = () => undefined;
    read.wait = new Promise<void>((_resolve, reject) => (fail = reject));
    const bringing = bringInto("buddy", {}, ref);
    raiseDraftGen();
    fail(new Error("offline"));
    expect(await bringing).toBeNull();
    expect(getCarried("buddy")).toEqual([]);
  });

  it("returns the read error when neither workspace nor session changed", async () => {
    setDraftShop("a");
    read.wait = Promise.reject(new Error("offline"));
    expect(await bringInto("buddy", {}, ref)).toBe("offline");
  });
});
