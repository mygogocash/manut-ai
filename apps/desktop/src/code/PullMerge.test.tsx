// Merge from Tasks › Pull requests (item 100): a lane's request reaches the lane's own ask, any other the project's ask with its
// folder, and the steps are Review.tsx's own (the method, only those the repository allows; the ask with exactly what will be
// sent; the refusals in words). Nothing here can write: the ask is answered by the shell (review.rs, whose tests run the plan).
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { LANGS, setLang, t } from "../i18n";
import { askFor, choiceRow, creditsFor, firstMethod, PullMergeView, startFor, type MergeHost, type PullMergeViewProps } from "./PullMerge";
import { setProjectSource, setSourceSettings } from "../lib/sourceControl";
import { whyWords, type ReviewStep } from "./Review";
import type { ReviewAsk } from "./source";
import type { BoardRow } from "../tasks/board";
import { retainedPull } from "../tasks/PullsView";
import { withoutTags } from "../withoutTags";

const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const noop = () => {};
const ROW: BoardRow = {
  source: "github",
  repo: "shop/site",
  folder: "/code/site",
  pull: { number: 41, title: "Make the QR code bigger", state: "open", url: "", labels: [], author: "noi", created: 0, updated: 0, checks: null, head: "fix/qr-size", same: true, from: "shop/site", review: "approved", conflict: false, base: "main" },
};
const ASK: ReviewAsk = { id: "f".repeat(32), kind: "merge", source: "github", repo: "shop/site", remote: "origin", from: "shop/site", branch: "fix/qr-size", base: "main", head: "c".repeat(40), commits: 1, uncommitted: 0, title: "Make the QR code bigger", body: "", number: 41, url: "https://github.com/shop/site/pull/41", method: "squash", subject: "Make the QR code bigger (#41)", message: "* Make the QR code bigger", dropped: 0 };

function draw(step: ReviewStep, over: Partial<PullMergeViewProps> = {}) {
  return renderToString(<PullMergeView step={step} draft={false} methods={["merge", "squash", "rebase"]} onStart={noop} onMethod={noop} onAsk={noop} onYes={noop} onNo={noop} onClose={noop} onChange={noop} {...over} />);
}

afterEach(() => setLang("en"));

describe("which ask a request reaches", () => {
  it("a lane's request is asked as the lane's own Merge, with the lane's folder", async () => {
    const host: MergeHost = { reviewMerge: vi.fn(async () => ASK), reviewMergePull: vi.fn(async () => ASK) };
    await askFor(host, ROW, "/lanes/site/qr", "squash", true);
    expect(host.reviewMerge).toHaveBeenCalledWith("/lanes/site/qr", 41, "squash", true);
    expect(host.reviewMergePull).not.toHaveBeenCalled();
  });

  it("any other request is asked for the project's folder, its repository and number, and nothing else", async () => {
    const host: MergeHost = { reviewMerge: vi.fn(async () => ASK), reviewMergePull: vi.fn(async () => ASK) };
    await askFor(host, ROW, null, "merge", false);
    expect(host.reviewMergePull).toHaveBeenCalledWith("/code/site", "github", "shop/site", 41, "merge", false);
    expect(host.reviewMerge).not.toHaveBeenCalled();
    // a shell without the list's ask asks nothing
    await expect(askFor({}, ROW, null, "merge", false)).rejects.toThrow("no_shell");
  });

  it("starts on the person's method when the repository allows it, else on the first it allows", () => {
    expect(firstMethod("merge", ["merge", "squash", "rebase"])).toBe("merge");
    expect(firstMethod("merge", ["squash"])).toBe("squash");
    expect(firstMethod("rebase", [])).toBe("rebase");
  });
});

describe("a request's merge starts from its project's own source control choices (item 99)", () => {
  const kept = new Map<string, string>();
  const all = ["merge", "squash", "rebase"] as const;
  afterEach(() => vi.unstubAllGlobals());
  const stub = () => {
    kept.clear();
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  };

  it("takes the project's method and credits choice, where the request's folder is a project that set its own", () => {
    stub();
    setSourceSettings({ mergeMethod: "rebase", dropCredits: false });
    setProjectSource("/code/site", { mergeMethod: "squash", dropCredits: true });
    expect(startFor(ROW, all)).toBe("squash");
    expect(creditsFor(ROW)).toBe(true);
    // another project follows every project's
    expect(startFor({ folder: "/code/other" }, all)).toBe("rebase");
    expect(creditsFor({ folder: "/code/other" })).toBe(false);
  });

  it("for a repository with two checkouts takes each choice from the one that set it, and from the first in path order when both did (99c)", () => {
    stub();
    setSourceSettings({ mergeMethod: "merge", dropCredits: false });
    const two: BoardRow = { ...ROW, folder: "/code/site", folders: ["/code/site", "/code/site-2"] };
    // only the second set its own: the row is the repository's, so they count though the first is where the shell is asked
    setProjectSource("/code/site-2", { mergeMethod: "squash", dropCredits: true });
    expect(startFor(two, all)).toBe("squash");
    expect(creditsFor(two)).toBe(true);
    // both set the method: the first in path order answers, whichever checkout the row was listed for
    setProjectSource("/code/site", { mergeMethod: "rebase" });
    expect(startFor(two, all)).toBe("rebase");
    expect(startFor({ ...two, folder: "/code/site-2" }, all)).toBe("rebase");
    // what the first left out is still the second's
    expect(creditsFor(two)).toBe(true);
    // a row read before the folders were found is its own folder's alone, as before
    expect(startFor({ folder: "/code/site-2" }, all)).toBe("squash");
  });

  it("for a lane's request follows the project the lane belongs to alone, not the repository's other checkouts (99c)", () => {
    stub();
    setSourceSettings({ mergeMethod: "merge", dropCredits: false });
    const two: BoardRow = { ...ROW, folders: ["/code/site", "/code/site-2"] };
    setProjectSource("/code/site", { mergeMethod: "rebase", dropCredits: true });
    // the lane belongs to the second checkout, which set nothing: every project's choice, not the first checkout's
    const lane = choiceRow(two, "/lanes/site-2/qr", "/code/site-2");
    expect(startFor(lane, all)).toBe("merge");
    expect(creditsFor(lane)).toBe(false);
    // the same request with no lane follows the checkouts, and so does a lane whose project is not known
    expect(startFor(choiceRow(two, null, "/code/site-2"), all)).toBe("rebase");
    expect(startFor(choiceRow(two, "/lanes/site-2/qr", null), all)).toBe("rebase");
    expect(startFor(choiceRow(two, "/lanes/site-2/qr"), all)).toBe("rebase");
  });

  it("for a row that names no checkout follows every project's, and not the folder it was listed for, which may have left the map (item 99d)", () => {
    stub();
    setSourceSettings({ mergeMethod: "merge", dropCredits: false });
    setProjectSource("/code/site", { mergeMethod: "squash", dropCredits: true });
    // `folders` is the map's checkouts when the row was made or read: an empty list is none, and a row with no list at all is one made before
    // the folders were found
    expect(startFor({ folder: "/code/site", folders: [] }, all)).toBe("merge");
    expect(creditsFor({ folder: "/code/site", folders: [] })).toBe(false);
    expect(startFor({ folder: "/code/site" }, all)).toBe("squash");
    expect(creditsFor({ folder: "/code/site" })).toBe(true);
  });

  it("for a retained request follows the checkouts the map has now: one that left it lends its choices to no merge (item 99d, CodeRabbit's finding on PR 151)", () => {
    stub();
    setSourceSettings({ mergeMethod: "merge", dropCredits: false });
    setProjectSource("/code/gone", { mergeMethod: "squash", dropCredits: true });
    setProjectSource("/code/site", { mergeMethod: "rebase" });
    // the snapshot kept when the request was opened named both checkouts; the first has left the map since, its choices stored still
    const selected: BoardRow = { ...ROW, folder: "/code/gone", folders: ["/code/gone", "/code/site"] };
    const open = retainedPull([], selected, { "/code/site": "github:shop/site" })!;
    // the checkout that is left follows its own method, and the credits are every project's: the one that set them is gone
    expect(startFor(open, all)).toBe("rebase");
    expect(creditsFor(open)).toBe(false);
    // with no checkout left it is every project's, not the folder the row was listed for
    const orphan = retainedPull([], selected, {})!;
    expect(startFor(orphan, all)).toBe("merge");
    expect(creditsFor(orphan)).toBe(false);
    // a checkout added since is heard, as the rows the list publishes now hear it
    setProjectSource("/code/site-2", { dropCredits: true });
    const grown = retainedPull([], selected, { "/code/site": "github:shop/site", "/code/site-2": "github:shop/site" })!;
    expect(creditsFor(grown)).toBe(true);
  });

  it("still starts on the first method the repository allows when the project's is not one of them", () => {
    stub();
    setProjectSource("/code/site", { mergeMethod: "rebase" });
    expect(startFor(ROW, ["merge", "squash"])).toBe("merge");
    expect(startFor(ROW, [])).toBe("rebase");
  });
});

describe("the steps", () => {
  it("offers Merge as the one dark button, and none for a draft", () => {
    const html = draw({ at: "closed" });
    expect(html).toContain('data-testid="pr-merge-start"');
    // the kit's primary button, since this is the one thing the card is for
    expect(html).toMatch(/<button[^>]*data-testid="pr-merge-start"[^>]*class="k-btn k-primary"/);
    expect(words(html)).toContain(t("prs.merge"));
    expect(draw({ at: "closed" }, { draft: true })).not.toContain("pr-merge-start");
  });

  it("offers only the methods the repository allows", () => {
    const html = draw({ at: "method", method: "squash", busy: false, why: null }, { methods: ["squash"] });
    expect(html).toContain('value="squash"');
    expect(html).not.toContain('value="merge"');
    expect(html).not.toContain('value="rebase"');
    // all three when the repository's were not read
    const all = draw({ at: "method", method: "merge", busy: false, why: null });
    for (const m of ["merge", "squash", "rebase"]) expect(all).toContain(`value="${m}"`);
  });

  it("shows the lane's own ask card, naming the repository, the branch and exactly the message", () => {
    const text = words(draw({ at: "ask", ask: ASK, busy: false, why: null }));
    expect(text).toContain("shop/site");
    expect(text).toContain("fix/qr-size");
    expect(text).toContain("Make the QR code bigger (#41)");
    expect(text).toContain("* Make the QR code bigger");
  });

  it("says why in every language when the request is not the project's or the method is not allowed", () => {
    for (const lang of LANGS) {
      setLang(lang);
      for (const code of ["not_this_project", "method_not_allowed"]) {
        expect(whyWords(code)).not.toBe(code);
        expect(words(draw({ at: "method", method: "merge", busy: false, why: code }))).toContain(whyWords(code));
      }
    }
  });

  it("after a merge says so and offers no second Merge", () => {
    const html = draw({ at: "closed", kind: "merge", done: { outcome: "merged", pushed: false, url: ASK.url, number: 41, step: "", error: "" } });
    expect(words(html)).toContain(t("review.done.merged", { n: 41 }));
    expect(html).not.toContain("pr-merge-start");
  });
});
