// Tasks › Pull requests (item 100), drawn with react-dom/server: the requests under grey bands by readiness, readiest first, each
// row with its repository, number, author, checks, review and whether it is a lane's; the detail with the description as plain
// text, the checks, the files and their counts, Open on the host, and no Merge for a fork's request; and the empty states.
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { LANGS, setLang, t } from "../i18n";
import { checksWord, retainedPull, methodsOf, PullDetailView, PullsListView, reviewWord, rowKey, type PullsListViewProps } from "./PullsView";
import type { BoardRow } from "./board";
import type { PullDetail, PullRow } from "./types";
import { withoutTags } from "../withoutTags";

// `&amp;` is read last: the text `&lt;` is drawn as `&amp;lt;`, and read first it would come out as `<` (item 203).
const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const noop = () => {};
const NOW = 2_000_000_000_000;
const pull = (number: number, over: Partial<PullRow> = {}): PullRow => ({
  number,
  title: `Change ${number}`,
  state: "open",
  url: `https://github.com/shop/site/pull/${number}`,
  labels: [],
  author: "noi",
  created: NOW / 1000 - 7200,
  updated: NOW / 1000 - 3600,
  checks: { passed: 2, failed: 0, pending: 0, total: 2 },
  head: `b${number}`,
  same: true,
  from: "shop/site",
  review: "",
  conflict: false,
  base: "main",
  ...over,
});
const row = (p: PullRow): BoardRow => ({ source: "github", repo: "shop/site", folder: "/code/site", pull: p });
const ROWS = [row(pull(41, { review: "approved", title: "Make the QR code bigger" })), row(pull(42, { checks: { passed: 1, failed: 0, pending: 1, total: 2 } })), row(pull(43, { review: "changes" })), row(pull(44, { state: "draft" }))];

function list(over: Partial<PullsListViewProps> = {}) {
  return renderToString(<PullsListView state={{ rows: ROWS, errors: [], repos: [{ source: "github", repo: "shop/site", folder: "/code/site" }], at: 1 }} noProjects={false} selected={null} isLane={(r) => r.pull.number === 41} onOpen={noop} onRetry={noop} now={NOW} {...over} />);
}

afterEach(() => setLang("en"));

describe("the list", () => {
  it("groups the requests under bands in readiness order, each row with its repository, number, author, age, checks and review", () => {
    const html = list();
    const order = ["ready", "checks", "changes", "draft"].map((g) => html.indexOf(`data-testid="prs-group-${g}"`));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const text = words(html);
    expect(text).toContain(t("prs.band.ready"));
    expect(text).toContain("Make the QR code bigger");
    expect(text).toContain(t("prs.line", { repo: "shop/site", n: 41, author: "noi", age: t("unit.h", { n: 1 }) }));
    expect(text).toContain(t("prs.checks.passed"));
    expect(text).toContain(t("prs.review.approved"));
    expect(text).toContain(t("prs.checks.running", { n: 1 }));
    expect(text).toContain(t("prs.review.changes"));
    // the lane's request says so, and only it
    expect(html.match(/data-testid="prs-lane"/g)?.length).toBe(1);
  });

  it("names the chat that opened a request itself, on its row and in its detail", () => {
    const text = words(list({ chatOf: (r) => (r.pull.number === 42 ? "Order total" : null) }));
    expect(text).toContain(t("prs.chat", { title: "Order total" }));
    expect(text.split(t("prs.chat", { title: "Order total" })).length).toBe(2);
    const html = renderToString(<PullDetailView row={row(pull(42))} detail={null} error={null} chat="Order total" onOpenChat={noop} onClose={noop} onOpenUrl={noop} />);
    expect(html).toContain('data-testid="prs-open-chat"');
    expect(words(html)).toContain(t("prs.openChat", { title: "Order total" }));
    expect(renderToString(<PullDetailView row={row(pull(42))} detail={null} error={null} onClose={noop} onOpenUrl={noop} />)).not.toContain("prs-open-chat");
  });

  it("colours a check only by what it means", () => {
    expect(checksWord(pull(1)).tone).toBe("ok");
    expect(checksWord(pull(1, { checks: { passed: 1, failed: 1, pending: 1, total: 3 } }))).toEqual({ text: t("prs.checks.failing", { n: 1 }), tone: "fail" });
    expect(
      checksWord(
        pull(1, {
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
      ),
    ).toEqual({ text: "lint failed", tone: "fail" });
    expect(checksWord(pull(1, { checks: { passed: 0, failed: 0, pending: 2, total: 2 } })).tone).toBe("run");
    expect(checksWord(pull(1, { checks: null })).tone).toBe("none");
    expect(reviewWord(pull(1))).toBe("");
  });

  it("says why it is empty: no project, no project on a host, no open request, a repository that failed", () => {
    expect(list({ noProjects: true })).toContain("prs-noprojects");
    expect(list({ state: { rows: [], errors: [], repos: [], at: null } })).toContain("prs-norepos");
    expect(list({ state: { rows: [], errors: [], repos: [{ source: "github", repo: "shop/site", folder: "/a" }], at: 1 } })).toContain("prs-none");
    const failed = words(list({ state: { rows: [], errors: [{ source: "github", repo: "shop/gone", error: "not found" }], repos: [{ source: "github", repo: "shop/gone", folder: "/a" }], at: 1 } }));
    expect(failed).toContain(t("prs.failed", { repo: "shop/gone", error: "not found" }));
    expect(failed).not.toContain(t("prs.none"));
  });

  it("has every word in every language", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const text = words(list());
      for (const k of ["prs.band.ready", "prs.band.checks", "prs.band.changes", "prs.band.draft", "prs.lane"] as const) expect(text).toContain(t(k));
    }
  });
});

const DETAIL: PullDetail = {
  pull: pull(41, { review: "approved", title: "Make the QR code bigger", head: "fix/qr-size" }),
  body: "Makes the QR **bigger**.\n\n<img src=x onerror=alert(1)> [a link](https://example.com)",
  checks: [{ name: "build", state: "passed", url: "" }, { name: "test", state: "failed", url: "" }],
  files: [{ path: "src/qr.ts", additions: 12, deletions: 3 }, { path: "src/qr.test.ts", additions: 20, deletions: 0 }],
  additions: 32,
  deletions: 3,
  changed: 5,
};

describe("a request opened in the app", () => {
  it("shows the description as plain text, the checks, the files and their counts, and Open on the host", () => {
    const html = renderToString(<PullDetailView row={row(DETAIL.pull)} detail={DETAIL} error={null} merge={<span data-testid="merge-here" />} onClose={noop} onOpenUrl={noop} />);
    const text = words(html);
    expect(text).toContain("Make the QR code bigger");
    expect(text).toContain(t("prs.into", { branch: "fix/qr-size", base: "main" }));
    // nothing in the description is drawn: no bold, no picture, no link
    expect(html).not.toContain("<strong");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<a ");
    expect(text).toContain("Makes the QR **bigger**.");
    expect(text).toContain("build");
    expect(text).toContain(t("tasks.ck.failed"));
    expect(text).toContain("src/qr.ts +12 -3");
    expect(text).toContain(t("prs.counts", { files: 5, add: 32, del: 3 }));
    expect(text).toContain(t("prs.moreFiles", { n: 3, host: "GitHub" }));
    expect(text).toContain(t("prs.openOn", { host: "GitHub" }));
    expect(html).toContain('data-testid="merge-here"');
  });

  it("offers no Merge for a request from another repository, and says where to merge it", () => {
    const fork = pull(46, { same: false, from: "stranger/site" });
    const html = renderToString(<PullDetailView row={row(fork)} detail={null} error={null} merge={<span data-testid="merge-here" />} onClose={noop} onOpenUrl={noop} />);
    expect(html).not.toContain("merge-here");
    expect(words(html)).toContain(t("prs.fork", { from: "stranger/site", host: "GitHub" }));
    // GitLab names no fork's repository: the note says so without a name
    const gl = renderToString(<PullDetailView row={{ ...row(pull(5, { same: false, from: "" })), source: "gitlab" }} detail={null} error={null} merge={<span data-testid="merge-here" />} onClose={noop} onOpenUrl={noop} />);
    expect(gl).not.toContain("merge-here");
    expect(words(gl)).toContain(t("prs.forkNoName", { host: "GitLab" }));
  });

  it("reads GitLab's count of changed files alone", () => {
    const gl: PullDetail = { ...DETAIL, files: [], additions: null, deletions: null, changed: 1000 };
    expect(words(renderToString(<PullDetailView row={{ ...row(gl.pull), source: "gitlab" }} detail={gl} error={null} onClose={noop} onOpenUrl={noop} />))).toContain(t("prs.countsFiles", { files: 1000 }));
  });

  it("knows a request by its repository and number, and offers the methods a repository allows", () => {
    expect(rowKey(row(pull(7)))).toBe("github:shop/site:7");
    expect(methodsOf({ merge: false, squash: true, rebase: true, read: true })).toEqual(["squash", "rebase"]);
    expect(methodsOf(null)).toEqual(["merge", "squash", "rebase"]);
  });
});

describe("another host's requests (item 100b)", () => {
  const other = { host: "azure" as const, name: "Azure DevOps", repo: "Shop Site/site", folder: "/code/az", pull: pull(31, { review: "approved", title: "PromptPay QR at checkout", url: "https://dev.azure.com/northlight/Shop%20Site/_git/site/pullrequest/31" }) };

  it("are listed read only in the same bands, with their host and Open on <host>, and open nothing in the app", () => {
    const opened: string[] = [];
    const html = renderToString(
      <PullsListView state={{ rows: [], others: [other], otherRepos: [{ host: "azure", name: "Azure DevOps", repo: "Shop Site/site", folder: "/code/az" }], errors: [], repos: [], at: 1 }} noProjects={false} selected={null} isLane={() => false} onOpen={noop} onOpenUrl={(u) => opened.push(u)} onRetry={noop} now={NOW} />,
    );
    expect(html).toContain('data-testid="prs-group-ready"');
    expect(html).toContain('data-testid="prs-other-row"');
    expect(words(html)).toContain("PromptPay QR at checkout");
    expect(words(html)).toContain("Azure DevOps");
    expect(words(html)).toContain(t("prs.openOn", { host: "Azure DevOps" }));
    // no row button that opens it in the app, and no Merge
    expect(html).not.toContain('data-testid="prs-row"');
    expect(html).not.toMatch(/pr-merge|review-/);
    expect(html).not.toContain('data-testid="prs-norepos"');
  });

  it("with no project on any host the list says so as before", () => {
    const html = renderToString(<PullsListView state={{ rows: [], others: [], otherRepos: [], errors: [], repos: [], at: 1 }} noProjects={false} selected={null} isLane={() => false} onOpen={noop} onRetry={noop} now={NOW} />);
    expect(html).toContain('data-testid="prs-norepos"');
  });
});


it("offers Start lane on a request, including a fork, and refuses an invalid list number", () => {
  for (const same of [true, false]) {
    const html = renderToString(<PullDetailView row={row(pull(12, { same, head: "--not-a-refspec" }))} detail={null} error={null} onStartLane={noop} onClose={noop} onOpenUrl={noop} />);
    expect(html).toContain('data-testid="prs-start-lane"');
    expect(words(html)).toContain("Start lane on this request");
    expect(html).not.toContain('disabled=""');
  }
  const html = renderToString(<PullDetailView row={row(pull(0))} detail={null} error={null} onStartLane={noop} onClose={noop} onOpenUrl={noop} />);
  expect(html).toMatch(/disabled=""[^>]*data-testid="prs-start-lane"/);
});


it("keeps a selected request after close removes its open row, so its separate Reopen ask remains reachable", () => {
  const selected: BoardRow = { source: "github", repo: "shop/site", folder: "/code/site", pull: pull(12) };
  const map = { "/code/site": "github:shop/site" };
  // the same request, naming the checkouts the map has now (item 99d)
  expect(retainedPull([], selected, map)).toEqual({ ...selected, folders: ["/code/site"] });
  expect(retainedPull([], null, map)).toBeUndefined();
  const updated: BoardRow = { ...selected, folders: ["/code/site"], pull: { ...selected.pull, title: "Updated title" } };
  // a row the list still has, which names the map's checkouts already, is that very row
  expect(retainedPull([updated], selected, map)).toBe(updated);
});

describe("what a retained request follows (item 99d, CodeRabbit's finding on PR 151)", () => {
  it("names the checkouts of its repository from the folder map as it is now, not from the snapshot kept when it was opened", () => {
    const selected: BoardRow = { source: "github", repo: "shop/site", folder: "/code/site", folders: ["/code/gone", "/code/site"], pull: pull(12) };
    // a checkout that left the map is not named, one added since is, and another repository's is not
    const now = { "/code/site": "github:shop/site", "/code/site-2": "github:shop/site", "/code/app": "github:shop/app" };
    expect(retainedPull([], selected, now)?.folders).toEqual(["/code/site", "/code/site-2"]);
    // none left: it names none, which is not the same as naming nothing at all, and the folder it was listed for does not stand in
    expect(retainedPull([], selected, { "/code/app": "github:shop/app" })?.folders).toEqual([]);
    expect(retainedPull([], selected, {})?.folders).toEqual([]);
    // the snapshot is not changed
    expect(selected.folders).toEqual(["/code/gone", "/code/site"]);
  });

  it("does so for a row the list still has, when the map moved after the list was published, and a repository spelled with capitals is the same", () => {
    const listed: BoardRow = { source: "github", repo: "Shop/Site", folder: "/code/gone", folders: ["/code/gone"], pull: pull(12) };
    const out = retainedPull([listed], listed, { "/code/site": "github:shop/site" })!;
    expect(out.folders).toEqual(["/code/site"]);
    expect(out.pull).toBe(listed.pull);
    expect(rowKey(out)).toBe(rowKey(listed));
  });

  it("keeps where the shell is asked as it was: only the choices follow the map", () => {
    const selected: BoardRow = { source: "github", repo: "shop/site", folder: "/code/gone", folders: ["/code/gone"], pull: pull(12) };
    expect(retainedPull([], selected, { "/code/site": "github:shop/site" })?.folder).toBe("/code/gone");
  });
});
