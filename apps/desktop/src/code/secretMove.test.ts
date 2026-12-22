// Move it out's ask on the page's side (item 293b): approval-core settles it once, only a settled Yes reaches the shell, a withdrawn
// ask moves nothing, and nothing the page holds carries the key. The shell is a stand-in that counts what reaches it.
import { afterEach, describe, expect, it } from "vitest";
import { answerMoveAsk, askItems, doneNames, getSecretMover, moveAskRecord, movedAs, movedNames, openMoveAsk, withMoved, resetSecretMoves, setSecretMover, withdrawMoveAsk, type MoveAsk, type SecretMover } from "./secretMove";

// A made-up key, never a real one: the stand-in shell never hands it to the page, and the test checks nothing the page holds has it.
const KEY = "ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";

function standIn(fail?: string) {
  const settled: [string, boolean][] = [];
  const withdrawn: string[] = [];
  let n = 0;
  const shell: SecretMover = {
    async ask(_folder, file, name) {
      const chosen = Array.isArray(name) ? (name[0] ?? "STRIPE_KEY") : (name ?? "STRIPE_KEY");
      return { id: `m${++n}`, file, line: 3, name: chosen, before: 'const k = "••••";', after: `const k = (process.env.${chosen} ?? "");` };
    },
    async settle(id, yes) {
      settled.push([id, yes]);
      if (fail) throw new Error(fail);
      return yes ? { file: "src/pay.ts", name: "STRIPE_KEY" } : null;
    },
    async withdraw(id) {
      withdrawn.push(id);
    },
  };
  setSecretMover(shell);
  return { settled, withdrawn };
}

afterEach(() => resetSecretMoves());

describe("Move it out's ask", () => {
  it("names the exact file, line and variable, and holds no key", async () => {
    standIn();
    const ask = await getSecretMover().ask("/Users/fon/web", "src/pay.ts");
    await openMoveAsk(ask, "/p");
    const rec = await moveAskRecord(ask.id);
    expect(rec?.request.kind).toBe("command");
    expect(rec?.request.detail).toMatchObject({ file: "src/pay.ts", line: 3, name: "STRIPE_KEY" });
    expect(JSON.stringify(rec)).not.toContain(KEY);
  });

  it("settles once: a Yes reaches the shell one time and a second press moves nothing", async () => {
    const s = standIn();
    const ask = await getSecretMover().ask("/Users/fon/web", "src/pay.ts");
    await openMoveAsk(ask, "/p");
    const [a, b] = await Promise.all([answerMoveAsk(ask.id, true), answerMoveAsk(ask.id, true)]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(s.settled).toEqual([[ask.id, true]]);
    expect(movedAs("/p", "src/pay.ts")).toBe("STRIPE_KEY");
  });

  it("adds a moved name to its own folder's preview needs and no other lane's", async () => {
    standIn();
    const ask = await getSecretMover().ask("/lanes/a", "src/pay.ts");
    await openMoveAsk(ask, "/lanes/a");
    await answerMoveAsk(ask.id, true);
    expect(withMoved("/lanes/a", []).map((n) => n.name)).toEqual(["STRIPE_KEY"]);
    expect(withMoved("/lanes/a", [{ name: "STRIPE_KEY", kind: "key" }])).toHaveLength(1);
    expect(withMoved("/lanes/b", [])).toEqual([]);
  });

  it("records a move for its folder and file together, so another lane's file of the same name still offers the move", async () => {
    standIn();
    const ask = await getSecretMover().ask("/lanes/a", "src/pay.ts");
    await openMoveAsk(ask, "/lanes/a");
    await answerMoveAsk(ask.id, true);
    expect(movedAs("/lanes/a", "src/pay.ts")).toBe("STRIPE_KEY");
    expect(movedAs("/lanes/b", "src/pay.ts")).toBeNull();
  });

  it("never reaches the shell for an ask approval-core never opened", async () => {
    const s = standIn();
    const got = await answerMoveAsk("made-up", true);
    expect(got.ok).toBe(false);
    expect(s.settled).toEqual([]);
  });

  it("moves nothing once withdrawn, on either side", async () => {
    const s = standIn();
    const ask: MoveAsk = await getSecretMover().ask("/Users/fon/web", "src/pay.ts");
    await openMoveAsk(ask, "/p");
    await withdrawMoveAsk(ask.id);
    expect(s.withdrawn).toEqual([ask.id]);
    expect((await answerMoveAsk(ask.id, true)).ok).toBe(false);
    expect(s.settled).toEqual([]);
    expect(movedAs("/p", "src/pay.ts")).toBeNull();
  });

  it("a No reaches the shell as a No and nothing is noted as moved", async () => {
    const s = standIn();
    const ask = await getSecretMover().ask("/Users/fon/web", "src/pay.ts");
    await openMoveAsk(ask, "/p");
    expect(await answerMoveAsk(ask.id, false)).toEqual({ ok: true, done: null });
    expect(s.settled).toEqual([[ask.id, false]]);
    expect(movedAs("/p", "src/pay.ts")).toBeNull();
  });

  it("says the shell's refusal and notes nothing as moved", async () => {
    standIn("changed");
    const ask = await getSecretMover().ask("/Users/fon/web", "src/pay.ts");
    await openMoveAsk(ask, "/p");
    expect(await answerMoveAsk(ask.id, true)).toEqual({ ok: false, refused: "changed" });
    expect(movedAs("/p", "src/pay.ts")).toBeNull();
  });

  it("in a browser, the stand-in shows a masked line and refuses a name no variable has", async () => {
    setSecretMover(null);
    const m = getSecretMover();
    const ask = await m.ask("/x", "a.ts");
    expect(ask.before).not.toContain(KEY);
    await expect(m.ask("/x", "a.ts", "bad name")).rejects.toThrow("bad_name");
    await expect(m.ask("/x", "a.ts", ["A_KEY", "A_KEY"])).rejects.toThrow("bad_name");
  });

  it("moves multiple keys at once in one settled ask and adds every moved name to preview needs", async () => {
    setSecretMover(null);
    const m = getSecretMover();
    const ask = await m.ask("/lanes/multi", ".env", ["STRIPE_KEY", "WEBHOOK_SECRET"]);
    expect(askItems(ask)).toHaveLength(2);
    expect(askItems(ask).map((i) => i.name)).toEqual(["STRIPE_KEY", "WEBHOOK_SECRET"]);
    await openMoveAsk(ask, "/lanes/multi");
    const ans = await answerMoveAsk(ask.id, true);
    expect(ans.ok).toBe(true);
    if (ans.ok && ans.done) {
      expect(doneNames(ans.done)).toEqual(["STRIPE_KEY", "WEBHOOK_SECRET"]);
    }
    expect(movedNames("/lanes/multi", ".env")).toEqual(["STRIPE_KEY", "WEBHOOK_SECRET"]);
    expect(movedAs("/lanes/multi", ".env")).toBe("STRIPE_KEY, WEBHOOK_SECRET");
    expect(withMoved("/lanes/multi", []).map((n) => n.name)).toEqual(["STRIPE_KEY", "WEBHOOK_SECRET"]);
    expect(withMoved("/lanes/other", [])).toEqual([]);
  });
});
