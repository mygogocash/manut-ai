// @vitest-environment jsdom
// The runtime's jobs as the pages and the side menu read them (jobList.ts, item 381a): the newest list of the workspace shown and how the
// read of it stands. A read that fails is never told as an empty list, a workspace never shows another's jobs, and an answer that comes
// late changes nothing. The store is a stand-in, and each read is answered by the test, so the order of the answers is the test's own.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobRow, OlderState } from "../runtime/mission";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Answer = { jobs: JobRow[]; older?: OlderState };
interface Read {
  /** the workspace that was on show as the read went out */
  shop: string | null;
  answer: (a: Answer) => Promise<void>;
  fail: (code: string) => Promise<void>;
}

/** What the hook reads of the store. */
interface Shown {
  conn: string;
  shops: { current: string | null; switching: string | null };
  bots: unknown[];
}

const fixture = vi.hoisted((): { st: Shown; reads: unknown[] } => ({ st: { conn: "open", shops: { current: "a", switching: null }, bots: [] }, reads: [] }));

vi.mock("../state/store", () => ({
  // the page is drawn again by the test after each change of the state (`draw`), as the store would have it drawn
  useStore: () => fixture.st,
  getStore: () => ({
    actions: {
      missionJobs: () =>
        new Promise<Answer>((resolve, reject) => {
          const settled = (done: () => void) => act(async () => done());
          const read: Read = {
            shop: fixture.st.shops.current,
            answer: (a) => settled(() => resolve(a)),
            fail: (code) => settled(() => reject({ code, message: code })),
          };
          fixture.reads.push(read);
        }),
    },
  }),
}));

const { jobsAfter, UNREAD, useJobList } = await import("./jobList");

const job = (id: string, over: Partial<JobRow> = {}): JobRow => ({ id, title: id, bot: "nam", stage: "sent", at: 100, ...over });
const reads = () => fixture.reads as Read[];

let host: HTMLDivElement;
let root: Root;
let shown: ReturnType<typeof useJobList>;
let wanted = true;
function Reader() {
  const list = useJobList(wanted);
  useLayoutEffect(() => {
    shown = list;
  });
  return null;
}
/** Draws the reader with the state as it now is. */
const draw = () => act(async () => root.render(<Reader />));
const ids = () => shown.jobs.map((j) => j.id);
/** The store has the members again, as it does when the runtime says that one changed. */
const membersChange = () => {
  fixture.st = { ...fixture.st, bots: [] };
  return draw();
};
const show = (shop: string | null, switching: string | null = null) => {
  fixture.st = { ...fixture.st, shops: { current: shop, switching } };
  return draw();
};
const connect = (conn: string) => {
  fixture.st = { ...fixture.st, conn };
  return draw();
};

beforeEach(() => {
  wanted = true;
  fixture.st = { conn: "open", shops: { current: "a", switching: null }, bots: [] };
  fixture.reads.length = 0;
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

describe("the jobs of the workspace shown", () => {
  it("are on their way until the first read has answered, and then what it said", async () => {
    await draw();
    expect(shown).toMatchObject({ jobs: [], read: "loading" });
    await reads()[0].answer({ jobs: [job("a1")], older: "more" });
    expect(shown).toMatchObject({ jobs: [job("a1")], older: "more", read: "ready" });
  });

  it("are read again when a member changes, and stay as they were meanwhile", async () => {
    await draw();
    await reads()[0].answer({ jobs: [job("a1")] });
    await membersChange();
    expect(reads()).toHaveLength(2);
    expect(shown).toMatchObject({ jobs: [job("a1")], read: "ready" });
    await reads()[1].answer({ jobs: [job("a2"), job("a1")] });
    expect(ids()).toEqual(["a2", "a1"]);
  });

  it("keep the last good list when a read fails, and say that it failed until one works", async () => {
    await draw();
    await reads()[0].answer({ jobs: [job("a1")] });
    await membersChange();
    await reads()[1].fail("internal");
    expect(shown).toMatchObject({ jobs: [job("a1")], read: "failed" });
    act(() => shown.reload());
    expect(reads()).toHaveLength(3);
    await reads()[2].answer({ jobs: [] });
    expect(shown).toMatchObject({ jobs: [], read: "ready" });
  });

  it("say that a try is on its way until it was answered, by it or by the read that took its place (CodeRabbit on #1308)", async () => {
    await draw();
    await reads()[0].fail("internal");
    expect(shown).toMatchObject({ read: "failed", trying: false });
    act(() => shown.reload());
    expect(shown).toMatchObject({ read: "failed", trying: true });
    await reads()[1].fail("internal");
    expect(shown).toMatchObject({ read: "failed", trying: false });
    act(() => shown.reload());
    await membersChange();
    await reads()[2].answer({ jobs: [job("late")] });
    expect(shown).toMatchObject({ jobs: [], read: "failed", trying: true });
    await reads()[3].answer({ jobs: [job("a1")] });
    expect(shown).toMatchObject({ jobs: [job("a1")], read: "ready", trying: false });
  });

  it("say a first read that failed has failed, with nothing listed", async () => {
    await draw();
    await reads()[0].fail("unavailable");
    expect(shown).toMatchObject({ jobs: [], read: "failed" });
  });

  it("are none, and read, where the runtime has none to give and would say so again", async () => {
    // the bridge has no such list, and a person who only helps is not shown the owner's
    for (const code of ["unknown_op", "owner_only", "not_yet"]) expect(jobsAfter({ ...UNREAD, jobs: [job("old")] }, { kind: "unavailable", code, message: "" }), code).toEqual({ jobs: [], older: undefined, read: "ready" });
  });
});

describe("a place that has no use for the jobs yet (item 383c3a)", () => {
  it("asks for nothing, whatever changes, and reads them once it has", async () => {
    wanted = false;
    await draw();
    await membersChange();
    expect(reads()).toHaveLength(0);
    expect(shown).toMatchObject({ jobs: [], read: "loading" });
    wanted = true;
    await draw();
    expect(reads()).toHaveLength(1);
    await reads()[0].answer({ jobs: [job("a1")] });
    expect(shown).toMatchObject({ jobs: [job("a1")], read: "ready" });
    // what it held stays when it has none again, and nothing more is asked
    wanted = false;
    await draw();
    await membersChange();
    expect(reads()).toHaveLength(1);
    expect(ids()).toEqual(["a1"]);
  });
});

describe("the jobs of two workspaces", () => {
  it("are never each other's: the one now shown starts unread, and the answer for the one left is dropped", async () => {
    await draw();
    await show("b");
    expect(shown).toMatchObject({ jobs: [], read: "loading" });
    expect(reads().map((r) => r.shop)).toEqual(["a", "b"]);
    await reads()[1].answer({ jobs: [job("b1")] });
    // the first workspace's answer lands last, and changes nothing
    await reads()[0].answer({ jobs: [job("a1")] });
    expect(shown).toMatchObject({ jobs: [job("b1")], read: "ready" });
  });

  it("do not stand in for each other, while the next one's are read or when that read fails", async () => {
    await draw();
    await reads()[0].answer({ jobs: [job("a1")] });
    await show("b");
    expect(shown).toMatchObject({ jobs: [], read: "loading" });
    await reads()[1].fail("internal");
    expect(shown).toMatchObject({ jobs: [], read: "failed" });
  });

  it("are not asked for while a switch is on its way", async () => {
    await show("a", "b");
    expect(reads()).toHaveLength(0);
    await show("b");
    expect(reads().map((r) => r.shop)).toEqual(["b"]);
  });
});

describe("an answer that comes late, and a connection that is down", () => {
  it("drops an older read's answer once a newer one was asked for", async () => {
    await draw();
    await membersChange();
    await reads()[1].answer({ jobs: [job("new")] });
    await reads()[0].answer({ jobs: [job("old")] });
    expect(ids()).toEqual(["new"]);
  });

  it("asks for nothing while the connection is down, and says a list never read could not be", async () => {
    await connect("closed");
    expect(reads()).toHaveLength(0);
    expect(shown.read).toBe("failed");
    // still opening is not failed: the answer may be a moment away
    await connect("connecting");
    expect(shown.read).toBe("loading");
    await connect("open");
    await reads()[0].answer({ jobs: [job("a1")] });
    // what was read stays known when the connection goes: it is as of then, and says so elsewhere
    await connect("closed");
    expect(shown).toMatchObject({ jobs: [job("a1")], read: "ready" });
  });
});
