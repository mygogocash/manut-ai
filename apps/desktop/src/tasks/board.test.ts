// Tasks › Pull requests (item 100): the readiness order with every state, the list of every project's repository read once each,
// what is noted for the lanes' rows, and when the list is read again (at most once a minute while shown, never while hidden).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { BoardWatch, checksLine, checksWord, due, foldersOfRepo, readiness, READINESS, REFRESH_MS, rowOf, sortRows, type BoardRow } from "./board";
import { MaskingTaskHost, type TaskHost } from "./host";
import { pullFor, resetPulls } from "./pulls";
import { NOTHING_SAID, type PullRow, type TaskChecks } from "./types";

const checks = (passed: number, failed = 0, pending = 0): TaskChecks => ({ passed, failed, pending, total: passed + failed + pending });
const pull = (number: number, over: Partial<PullRow> = {}): PullRow => ({
  number,
  title: `change ${number}`,
  state: "open",
  url: `https://github.com/shop/site/pull/${number}`,
  labels: [],
  author: "noi",
  created: 1000,
  updated: 2000,
  checks: checks(2),
  head: `b${number}`,
  same: true,
  from: "shop/site",
  review: "",
  conflict: false,
  base: "main",
  ...over,
});
const row = (p: PullRow, repo = "shop/site"): BoardRow => ({ source: "github", repo, folder: "/code/site", pull: p });

beforeEach(() => resetPulls());
afterEach(() => setLang("en"));

describe("how ready a request is", () => {
  it("reads every state, the first that holds of draft, conflict, changes asked, failing, running, review needed", () => {
    expect(readiness(pull(1, { review: "approved" }))).toBe("ready");
    // a repository that asks for no review: green and no conflict is ready
    expect(readiness(pull(2))).toBe("ready");
    expect(readiness(pull(3, { checks: checks(0) }))).toBe("ready");
    expect(readiness(pull(4, { checks: null }))).toBe("ready");
    expect(readiness(pull(5, { checks: checks(1, 0, 2), review: "approved" }))).toBe("checks");
    expect(readiness(pull(6, { review: "required" }))).toBe("review");
    expect(readiness(pull(7, { review: "required", checks: checks(1, 0, 1) }))).toBe("checks");
    expect(readiness(pull(8, { review: "changes", checks: checks(0, 1) }))).toBe("changes");
    expect(readiness(pull(9, { checks: checks(1, 1, 1), review: "approved" }))).toBe("failing");
    expect(readiness(pull(10, { conflict: true, review: "changes" }))).toBe("conflict");
    expect(readiness(pull(11, { state: "draft", conflict: true, review: "approved" }))).toBe("draft");
    expect(READINESS).toEqual(["ready", "checks", "review", "changes", "failing", "conflict", "draft"]);
  });

  it("sorts readiest first, then the most recently changed, then by repository and number", () => {
    const rows = [
      row(pull(1, { state: "draft", updated: 9000 })),
      row(pull(2, { review: "changes", updated: 8000 })),
      row(pull(3, { checks: checks(1, 0, 1), updated: 100 })),
      row(pull(4, { review: "approved", updated: 500 })),
      row(pull(5, { review: "approved", updated: 700 })),
      row(pull(6, { review: "required", updated: 5000 })),
      row(pull(7, { checks: checks(0, 2), updated: 9999 })),
      row(pull(8, { conflict: true })),
      row(pull(9, { review: "approved", updated: 700 }), "aaa/site"),
    ];
    expect(sortRows(rows).map((r) => r.pull.number)).toEqual([9, 5, 4, 3, 6, 2, 7, 8, 1]);
    expect(rowOf(rows, "github", "SHOP/site", 4)?.pull.number).toBe(4);
    expect(rowOf(rows, "gitlab", "shop/site", 4)).toBeUndefined();
  });

  it("reads again only when shown and a minute after the last read", () => {
    expect(due(null, 0, true)).toBe(true);
    expect(due(null, 0, false)).toBe(false);
    expect(due(1000, 1000 + REFRESH_MS - 1, true)).toBe(false);
    expect(due(1000, 1000 + REFRESH_MS, true)).toBe(true);
    expect(due(1000, 1000 + 10 * REFRESH_MS, false)).toBe(false);
  });
});

function fakeHost(boards: Record<string, PullRow[]>, remotes: Record<string, { source: "github" | "gitlab"; repo: string } | null>) {
  const board = vi.fn(async (source: "github" | "gitlab", repo: string) => {
    const items = boards[`${source}:${repo}`];
    if (!items) throw new Error("gh: Could not resolve to a Repository");
    return { items, more: false, at: 1 };
  });
  const host = {
    kind: "mock",
    status: async () => ({ installed: true, signed_in: true }),
    list: async () => ({ items: [], more: false }),
    view: async () => {
      throw new Error("not used");
    },
    remote: vi.fn(async (cwd: string) => remotes[cwd] ?? null),
    ghAccounts: async () => ({ installed: true, accounts: [] }),
    me: async () => {
      throw new Error("not used");
    },
    board,
  } as unknown as TaskHost;
  return { host, board };
}

describe("the list of every project's requests", () => {
  it("reads each repository once, however many projects are clones of it, and notes what it read for the lanes' rows", async () => {
    const { host, board } = fakeHost(
      { "github:shop/site": [pull(41, { review: "approved", head: "kit/qr" }), pull(42, { state: "draft" })], "gitlab:shop/sub/app": [pull(7, { review: "changes" })] },
      { "/a/site": { source: "github", repo: "shop/site" }, "/b/site-copy": { source: "github", repo: "Shop/Site" }, "/c/app": { source: "gitlab", repo: "shop/sub/app" }, "/d/notes": null },
    );
    let now = 10_000;
    const w = new BoardWatch(host, () => true, () => now);
    await w.setProjects(["/a/site", "/b/site-copy", "/c/app", "/d/notes"]);
    expect(board).toHaveBeenCalledTimes(2);
    const s = w.get();
    expect(s.repos?.map((r) => `${r.source}:${r.repo}:${r.folder}`)).toEqual(["github:shop/site:/a/site", "gitlab:shop/sub/app:/c/app"]);
    expect(s.folders).toEqual({ "/a/site": "github:shop/site", "/b/site-copy": "github:shop/site", "/c/app": "gitlab:shop/sub/app" });
    expect(s.rows.map((r) => r.pull.number)).toEqual([41, 7, 42]);
    expect(s.at).toBe(10_000);
    // the lane's row reads the same answer: no read of its own
    expect(pullFor("github", "shop/site", "kit/qr")?.number).toBe(41);
    // the same projects again: nothing is read
    await w.setProjects(["/a/site", "/b/site-copy", "/c/app", "/d/notes"]);
    expect(board).toHaveBeenCalledTimes(2);
    // the minute's timer: not yet, then once
    now += REFRESH_MS - 1;
    await w.tick();
    expect(board).toHaveBeenCalledTimes(2);
    now += 1;
    await w.tick();
    expect(board).toHaveBeenCalledTimes(4);
  });

  it("gives each row every folder that is a checkout of its repository, in path order, whichever order the projects came in (99c)", async () => {
    const { host } = fakeHost(
      { "github:shop/site": [pull(41)], "github:Shop/Site": [pull(41)], "gitlab:shop/sub/app": [pull(7)] },
      { "/b/site-copy": { source: "github", repo: "shop/site" }, "/a/site": { source: "github", repo: "Shop/Site" }, "/c/app": { source: "gitlab", repo: "shop/sub/app" }, "/d/notes": null },
    );
    const w = new BoardWatch(host, () => true, () => 1);
    await w.setProjects(["/b/site-copy", "/a/site", "/c/app", "/d/notes"]);
    const site = w.get().rows.find((r) => r.pull.number === 41)!;
    // the row is listed for the first project found, where the shell is asked, and names both clones for their own choices
    expect(site.folder).toBe("/b/site-copy");
    expect(site.folders).toEqual(["/a/site", "/b/site-copy"]);
    expect(w.get().rows.find((r) => r.pull.number === 7)?.folders).toEqual(["/c/app"]);
    // another order of the same projects, the clone that spells the name with capitals now first, names them in the same order
    await w.setProjects(["/c/app", "/a/site", "/b/site-copy"]);
    const again = w.get().rows.find((r) => r.pull.number === 41)!;
    expect(again.folder).toBe("/a/site");
    expect(again.folders).toEqual(["/a/site", "/b/site-copy"]);
  });

  it("names the clones the folder map has when the rows publish: a clone added while a read runs is in the rows that read publishes (CodeRabbit's finding on PR 151)", async () => {
    const { host, board } = fakeHost(
      { "github:shop/site": [pull(41)], "github:shop/app": [pull(7)] },
      { "/a/site": { source: "github", repo: "shop/site" }, "/b/site-copy": { source: "github", repo: "shop/site" }, "/c/app": { source: "github", repo: "shop/app" } },
    );
    const w = new BoardWatch(host, () => true, () => 1);
    await w.setProjects(["/a/site", "/c/app"]);
    expect(w.get().rows.find((r) => r.pull.number === 41)?.folders).toEqual(["/a/site"]);
    // the next read: the site's list answers at once, the app's waits
    const answer = board.getMockImplementation()!;
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    board.mockImplementation(async (source, repo) => {
      if (repo === "shop/app") await slow;
      return answer(source, repo);
    });
    const running = w.read();
    await new Promise((r) => setTimeout(r, 0));
    // a project is added meanwhile: the new folder map is stored, and the read that is running is the one joined
    const adding = w.setProjects(["/a/site", "/b/site-copy", "/c/app"]);
    await new Promise((r) => setTimeout(r, 0));
    expect(w.get().folders).toEqual({ "/a/site": "github:shop/site", "/b/site-copy": "github:shop/site", "/c/app": "github:shop/app" });
    release();
    await Promise.all([running, adding]);
    expect(w.get().rows.find((r) => r.pull.number === 41)?.folders).toEqual(["/a/site", "/b/site-copy"]);
    expect(w.get().rows.find((r) => r.pull.number === 7)?.folders).toEqual(["/c/app"]);
    // joined, and not read again: the two lists of the first read and the two of this one
    expect(board).toHaveBeenCalledTimes(4);
  });

  it("names the folders on every row, none when the map no longer has the repository, and does not leave the field out (item 99d, CodeRabbit's finding on PR 151)", async () => {
    const { host, board } = fakeHost(
      { "github:shop/site": [pull(41)], "github:shop/app": [pull(7)] },
      { "/a/site": { source: "github", repo: "shop/site" }, "/c/app": { source: "github", repo: "shop/app" } },
    );
    const w = new BoardWatch(host, () => true, () => 1);
    await w.setProjects(["/a/site", "/c/app"]);
    // the next read: the site's list waits
    const answer = board.getMockImplementation()!;
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    board.mockImplementation(async (source, repo) => {
      if (repo === "shop/site") await slow;
      return answer(source, repo);
    });
    const running = w.read();
    await new Promise((r) => setTimeout(r, 0));
    // the folder that listed the site's request leaves the projects meanwhile, and the read that is running is the one joined
    const leaving = w.setProjects(["/c/app"]);
    await new Promise((r) => setTimeout(r, 0));
    expect(w.get().folders).toEqual({ "/c/app": "github:shop/app" });
    release();
    await Promise.all([running, leaving]);
    // the row is the one the read that was running made, for a repository no project has now: it names none, the folder it was listed
    // for is not one of them, and so no choice kept for that folder is applied to it
    const site = w.get().rows.find((r) => r.pull.number === 41)!;
    expect(site.folder).toBe("/a/site");
    expect(site.folders).toEqual([]);
    expect(w.get().rows.find((r) => r.pull.number === 7)?.folders).toEqual(["/c/app"]);
  });

  it("names a repository's folders from what was found, and none for a repository no project has", () => {
    const found = { "/z/site": "github:shop/site", "/a/site": "github:shop/site", "/c/app": "gitlab:shop/sub/app" };
    expect(foldersOfRepo(found, "github", "Shop/Site")).toEqual(["/a/site", "/z/site"]);
    expect(foldersOfRepo(found, "gitlab", "shop/sub/app")).toEqual(["/c/app"]);
    expect(foldersOfRepo(found, "github", "shop/other")).toEqual([]);
    expect(foldersOfRepo({}, "github", "shop/site")).toEqual([]);
  });

  it("never reads while hidden, and reads at once on coming back when the last read is a minute old", async () => {
    const { host, board } = fakeHost({ "github:shop/site": [pull(1)] }, { "/a": { source: "github", repo: "shop/site" } });
    let now = 0;
    let shown = true;
    const w = new BoardWatch(host, () => shown, () => now);
    await w.setProjects(["/a"]);
    expect(board).toHaveBeenCalledTimes(1);
    shown = false;
    for (let i = 1; i <= 5; i++) {
      now += REFRESH_MS;
      await w.tick();
    }
    expect(board).toHaveBeenCalledTimes(1);
    shown = true;
    await w.tick();
    expect(board).toHaveBeenCalledTimes(2);
  });

  it("says which repository failed and keeps the others", async () => {
    const { host } = fakeHost({ "github:shop/site": [pull(1)] }, { "/a": { source: "github", repo: "shop/site" }, "/b": { source: "github", repo: "shop/gone" } });
    const w = new BoardWatch(host, () => true, () => 1);
    await w.setProjects(["/a", "/b"]);
    expect(w.get().rows.map((r) => r.pull.number)).toEqual([1]);
    expect(w.get().errors).toEqual([{ source: "github", repo: "shop/gone", error: "gh: Could not resolve to a Repository" }]);
  });

  it("asks one read at a time: a second ask while one runs waits for it", async () => {
    const { host, board } = fakeHost({ "github:shop/site": [pull(1)] }, { "/a": { source: "github", repo: "shop/site" } });
    const w = new BoardWatch(host, () => true, () => 1);
    await w.setProjects(["/a"]);
    await Promise.all([w.read(), w.read(), w.read()]);
    expect(board).toHaveBeenCalledTimes(2);
  });

  it("passes every title through the app's one masker whichever host answered", async () => {
    const fake = `ghp_${"aBcD".repeat(9)}`;
    const { host } = fakeHost({ "github:shop/site": [pull(1, { title: `Use ${fake} here` })] }, {});
    const masked = await new MaskingTaskHost(host).board("github", "shop/site");
    expect(masked.items[0].title).not.toContain(fake);
  });
});

describe("other hosts, read only (item 100b)", () => {
  const azure = { host: "azure" as const, name: "Azure DevOps", repo: "Shop Site/site" };
  const gitea = { host: "gitea" as const, name: "gitea.example.com", repo: "northlight/app" };

  it("asks the other hosts' reader only for a folder not on GitHub or GitLab, and lists what it answers in the same order", async () => {
    const { host, board } = fakeHost({ "github:shop/site": [pull(41)] }, { "/a/site": { source: "github", repo: "shop/site" } });
    const otherRemote = vi.fn(async (cwd: string) => (cwd === "/b/az" ? azure : cwd === "/c/gt" ? gitea : null));
    const otherBoard = vi.fn(async (cwd: string) =>
      cwd === "/b/az" ? { ...azure, items: [pull(31, { review: "changes" }), pull(32, { review: "approved" })], more: false, at: 1 } : cwd === "/c/gt" ? { ...gitea, items: [pull(7, { state: "draft" })], more: false, at: 1 } : null,
    );
    Object.assign(host, { otherRemote, otherBoard });
    const w = new BoardWatch(host, () => true, () => 1);
    await w.setProjects(["/a/site", "/b/az", "/c/gt", "/d/none"]);
    // a GitHub project's folder is never asked of the other hosts' reader
    expect(otherRemote.mock.calls.map((c) => c[0])).toEqual(["/b/az", "/c/gt", "/d/none"]);
    const s = w.get();
    expect(s.otherRepos.map((r) => `${r.host}:${r.repo}:${r.folder}`)).toEqual(["azure:Shop Site/site:/b/az", "gitea:northlight/app:/c/gt"]);
    expect(s.others.map((r) => `${r.host}:${r.pull.number}`)).toEqual(["azure:32", "azure:31", "gitea:7"]);
    expect(s.rows.map((r) => r.pull.number)).toEqual([41]);
    expect(board).toHaveBeenCalledTimes(1);
    // nothing of another host's is noted for a lane's row
    expect(pullFor("github", "Shop Site/site", "b31") ?? null).toBeNull();
  });

  it("a host whose CLI is not here gives nothing and no error; a list that fails says so", async () => {
    const { host } = fakeHost({}, {});
    Object.assign(host, {
      otherRemote: vi.fn(async (cwd: string) => (cwd === "/b/az" ? azure : null)),
      otherBoard: vi.fn(async () => Promise.reject(new Error("az: ERROR: TF400813: not authorized"))),
    });
    const w = new BoardWatch(host, () => true, () => 1);
    await w.setProjects(["/b/az", "/d/none"]);
    expect(w.get().errors).toEqual([{ source: "azure", repo: "Shop Site/site", error: "az: ERROR: TF400813: not authorized" }]);
    const { host: bare } = fakeHost({}, {});
    const w2 = new BoardWatch(bare, () => true, () => 1);
    await w2.setProjects(["/b/az"]);
    expect(w2.get().others).toEqual([]);
    expect(w2.get().errors).toEqual([]);
  });

  it("passes another host's titles through the app's one masker", async () => {
    const inner = {
      otherRemote: async () => azure,
      otherBoard: async () => ({ ...azure, items: [pull(31, { title: "Read the total ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789" })], more: false, at: 1 }),
    } as unknown as TaskHost;
    const b = await new MaskingTaskHost(inner).otherBoard!("/b/az");
    expect(b?.items[0].title).not.toContain("ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789");
  });
});

describe("named checks on a lane row and request list (item 237r)", () => {
  it("names failing checks in checksWord and falls back to counts when names are absent", () => {
    expect(
      checksWord({
        checks: {
          passed: 1,
          failed: 1,
          pending: 0,
          total: 2,
          items: [
            { name: "lint", state: "failed" },
            { name: "Tests", state: "passed" },
          ],
        },
      }),
    ).toEqual({ text: "lint failed", tone: "fail" });
    expect(
      checksWord({
        checks: {
          passed: 1,
          failed: 3,
          pending: 0,
          total: 4,
          items: [
            { name: "lint", state: "failed" },
            { name: "typecheck", state: "failed" },
            { name: "e2e", state: "failed" },
            { name: "build", state: "passed" },
          ],
        },
      }),
    ).toEqual({ text: "lint and 2 more failed", tone: "fail" });
    expect(checksWord({ checks: { passed: 1, failed: 2, pending: 0, total: 3 } })).toEqual({ text: "2 failing", tone: "fail" });
  });

  it("formats named failing, running, and passing checks cleanly for a lane row", () => {
    expect(checksLine(null)).toBeNull();
    expect(checksLine(undefined)).toBeNull();
    expect(checksLine({ passed: 0, failed: 0, pending: 0, total: 0 })).toBeNull();

    // Matches the canvas's StatesCodeDev wording: "lint failed. Tests passed."
    expect(
      checksLine({
        passed: 1,
        failed: 1,
        pending: 0,
        total: 2,
        items: [
          { name: "lint", state: "failed" },
          { name: "Tests", state: "passed" },
        ],
      }),
    ).toEqual({ text: "lint failed. Tests passed.", tone: "fail" });

    // Two failing checks plus two passing checks name both pairs.
    expect(
      checksLine({
        passed: 2,
        failed: 2,
        pending: 0,
        total: 4,
        items: [
          { name: "lint", state: "failed" },
          { name: "test", state: "failed" },
          { name: "build", state: "passed" },
          { name: "docs", state: "passed" },
        ],
      }),
    ).toEqual({ text: "lint and test failed. build and docs passed.", tone: "fail" });

    // Three or more failing checks keep two named plus a remainder; many passing checks stay concise as a count.
    expect(
      checksLine({
        passed: 10,
        failed: 3,
        pending: 1,
        total: 14,
        items: [
          { name: "lint", state: "failed" },
          { name: "typecheck", state: "failed" },
          { name: "e2e", state: "failed" },
          { name: "deploy-preview", state: "pending" },
          { name: "build", state: "passed" },
        ],
      }),
    ).toEqual({ text: "lint, typecheck and 1 more failed. deploy-preview running. 10 checks passed.", tone: "fail" });

    // Duplicate failing names collapse to one distinct name while keeping the true failing count.
    expect(
      checksLine({
        passed: 0,
        failed: 2,
        pending: 0,
        total: 2,
        items: [
          { name: "lint", state: "failed" },
          { name: "LINT", state: "failed" },
        ],
      }),
    ).toEqual({ text: "lint and 1 more failed.", tone: "fail" });

    // Pending primary state names running checks and companion passed checks.
    expect(
      checksLine({
        passed: 1,
        failed: 0,
        pending: 1,
        total: 2,
        items: [
          { name: "e2e", state: "pending" },
          { name: "lint", state: "passed" },
        ],
      }),
    ).toEqual({ text: "e2e running. lint passed.", tone: "run" });

    // All passed: one or two checks are named; three or more stay concise.
    expect(checksLine({ passed: 1, failed: 0, pending: 0, total: 1, items: [{ name: "Tests", state: "passed" }] })).toEqual({ text: "Tests passed.", tone: "ok" });
    expect(
      checksLine({
        passed: 2,
        failed: 0,
        pending: 0,
        total: 2,
        items: [
          { name: "lint", state: "passed" },
          { name: "Tests", state: "passed" },
        ],
      }),
    ).toEqual({ text: "lint and Tests passed.", tone: "ok" });
    expect(
      checksLine({
        passed: 3,
        failed: 0,
        pending: 0,
        total: 3,
        items: [
          { name: "lint", state: "passed" },
          { name: "Tests", state: "passed" },
          { name: "build", state: "passed" },
        ],
      }),
    ).toEqual({ text: t("prs.checks.passed"), tone: "ok" });

    // Skipped checks count toward passed totals without claiming that the skipped check itself passed.
    expect(checksLine({ passed: 1, failed: 0, pending: 0, total: 1, items: [{ name: "deploy", state: "skipped" }] })).toEqual({ text: t("prs.checks.passed"), tone: "ok" });
    expect(
      checksLine({
        passed: 1,
        failed: 1,
        pending: 0,
        total: 2,
        items: [
          { name: "lint", state: "failed" },
          { name: "deploy", state: "skipped" },
        ],
      }),
    ).toEqual({ text: "lint failed. 1 check passed.", tone: "fail" });

    // Count-only checks (such as GitLab pipelines) fall back cleanly to the count wording.
    expect(checksLine({ passed: 2, failed: 1, pending: 0, total: 3 })).toEqual({ text: "1 failing", tone: "fail" });
    expect(checksLine({ passed: 1, failed: 0, pending: 2, total: 3 })).toEqual({ text: "2 running", tone: "run" });
    expect(checksLine({ passed: 3, failed: 0, pending: 0, total: 3 })).toEqual({ text: "Checks passed", tone: "ok" });
  });

  it("masks secrets, strips control characters, bounds long check names, and formats cleanly in all four languages", () => {
    const secret = `ghp_${"B".repeat(36)}`;
    const out = checksLine({
      passed: 1,
      failed: 1,
      pending: 0,
      total: 2,
      items: [
        { name: `lint\n\t${secret}`, state: "failed" },
        { name: "x".repeat(120), state: "passed" },
      ],
    });
    expect(out?.text).not.toContain(secret);
    expect(out?.text).toContain("lint •••• failed.");
    expect(out?.text).toContain(`${"x".repeat(80)}… passed.`);

    const sample: TaskChecks = {
      passed: 1,
      failed: 1,
      pending: 0,
      total: 2,
      items: [
        { name: "lint", state: "failed" },
        { name: "Tests", state: "passed" },
      ],
    };
    for (const lang of LANGS) {
      setLang(lang);
      const line = checksLine(sample);
      const word = checksWord({ checks: sample });
      expect(line?.text, lang).toContain("lint");
      expect(line?.text, lang).toContain("Tests");
      expect(line?.text, lang).not.toMatch(/prs\.checks\.|\{[a-z]+\}/);
      expect(word.text, lang).toContain("lint");
      expect(word.text, lang).not.toMatch(/prs\.checks\.|\{[a-z]+\}/);
    }
  });

  it("masks named check items across board, list, and ready on MaskingTaskHost", async () => {
    const secret = `ghp_${"C".repeat(36)}`;
    const leakyChecks: TaskChecks = { passed: 0, failed: 1, pending: 0, total: 1, items: [{ name: `lint ${secret}`, state: "failed" }] };
    const inner = {
      kind: "mock",
      status: async () => ({ installed: true, signed_in: true }),
      list: async () => ({ items: [pull(1, { checks: leakyChecks })], more: false }),
      view: async () => {
        throw new Error("not used");
      },
      remote: async () => null,
      ghAccounts: async () => ({ installed: true, accounts: [] }),
      me: async () => ({ items: [], more: false }),
      board: async () => ({ items: [pull(1, { checks: leakyChecks })], more: false, at: 1 }),
      ready: async () => ({ ...NOTHING_SAID, checks: leakyChecks }),
    } as unknown as TaskHost;
    const masked = new MaskingTaskHost(inner);
    const b = await masked.board("github", "shop/site");
    const l = await masked.list("github", "shop/site", "prs", "open", 0);
    const r = await masked.ready("github", "shop/site", 1);
    for (const c of [b.items[0].checks, l.items[0].checks, r.checks]) {
      expect(JSON.stringify(c)).not.toContain(secret);
      expect(c?.items?.[0].name).toBe("lint ••••");
    }
  });
});
