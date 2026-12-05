// Kit's folders kept on this computer (KeptLanes.tsx), drawn with react-dom/server from props, and its buttons read from the
// elements it returns (the view uses no hooks). The folders are the canvas's baanmali-preorder's lanes.
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { KeptLanesView, afterRemove, askOf, failedRemove, removeAll, type KeptBatch, type KeptLanesProps, type KeptOpen } from "./KeptLanes";
import type { KeptLane } from "./laneBranch";

const HOME = "/Users/fon";
const kept = (over: Partial<KeptLane> = {}): KeptLane => ({
  worktree: `${HOME}/.manut/lanes/baanmali-preorder/promptpay-qr`,
  dir: `${HOME}/.manut/lanes/baanmali-preorder/promptpay-qr`,
  branch: "kit/promptpay-qr",
  base: "main",
  made: 1,
  exists: true,
  changed: 3,
  ahead: 2,
  unpushed: 0,
  ...over,
});
const opened = (over: Partial<KeptOpen> = {}): KeptOpen => ({ worktree: kept().worktree, changed: 3, ahead: 2, branch: false, busy: false, why: null, ...over });

function props(over: Partial<KeptLanesProps> = {}): KeptLanesProps {
  return { rows: [kept()], home: HOME, open: null, notice: null, onShow: vi.fn(), onMake: vi.fn(), onRemove: vi.fn(), onBranch: vi.fn(), onConfirm: vi.fn(), onCancel: vi.fn(), ...over };
}

function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function") return drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}
const byId = (p: KeptLanesProps, id: string) => drawn(KeptLanesView(p)).filter((e) => e.props["data-testid"] === id);
const html = (p: KeptLanesProps) => renderToString(createElement(KeptLanesView, p));
const press = (p: KeptLanesProps, id: string) => (byId(p, id)[0].props.onClick as () => void)();

/** A button held by work in flight, as the kit draws one (packages/ui-kit, `Button` with `busy`): still in the tab order, so a keyboard
 *  user who pressed it keeps their place, marked busy for a screen reader, and refusing a second press itself. The browser's own
 *  `disabled` would take it out of the tab order, and the focus with it (CodeRabbit on #476). */
function heldByWork(button: ReactElement<Record<string, unknown>>, pressed: ReturnType<typeof vi.fn>) {
  expect(button.props.disabled).toBeUndefined();
  expect(button.props["aria-busy"]).toBe(true);
  expect(button.props["aria-disabled"]).toBe(true);
  (button.props.onClick as (e: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
  expect(pressed).not.toHaveBeenCalled();
}

afterEach(() => setLang("en"));

describe("Kit's folders kept", () => {
  it("fits Removed on the Board, with a quiet empty line and the same removal ask", () => {
    expect(html(props({ board: true, rows: [] }))).toContain("No lanes here.");
    const p = props({ board: true });
    expect(html(p)).not.toContain("Kit&#x27;s folders kept");
    expect(html(p)).toContain("kit/promptpay-qr");
    press(p, "kept-remove");
    expect(p.onRemove).toHaveBeenCalledWith(kept());
    expect(p.onConfirm).not.toHaveBeenCalled();
    expect(p.onMake).not.toHaveBeenCalled();
  });

  it("keeps Removed's empty line beside a cleanup notice or warning", () => {
    const notice = html(props({ board: true, rows: [], notice: "One clean folder removed." }));
    expect(notice).toContain("One clean folder removed.");
    expect(notice).toContain("No lanes here.");
    const warning = html(props({ board: true, rows: [], cannot: "config" }));
    expect(warning).toContain('data-testid="kept-cannot"');
    expect(warning).toContain("No lanes here.");
  });
  it("draws nothing while no folder is kept", () => {
    expect(KeptLanesView(props({ rows: [] }))).toBeNull();
  });

  it("names each kept folder by its branch, with what is in it and where it is", () => {
    const out = html(props({ rows: [kept(), kept({ worktree: "/x/1", branch: "kit/thai-date", changed: 1 }), kept({ worktree: "/x/2", branch: "kit/a", changed: 0 }), kept({ worktree: "/x/3", branch: "kit/b", changed: null }), kept({ worktree: "/x/4", branch: "kit/c", exists: false })] }));
    expect(out).toContain("Kit&#x27;s folders kept");
    expect(byId(props(), "kept-line")[0].props.children).toBe("3 changed files in it are not on the branch.");
    for (const words of ["1 changed file in it is not on the branch.", "Everything in it is on the branch.", "Could not read what is in it.", "The folder is gone."]) expect(out).toContain(words);
    expect(out).toContain('title="~/.manut/lanes/baanmali-preorder/promptpay-qr"');
  });

  it("shows a folder that is there, and opens Remove's panel for it", () => {
    const p = props();
    press(p, "kept-show");
    expect(p.onShow).toHaveBeenCalledWith(kept());
    press(p, "kept-remove");
    expect(p.onRemove).toHaveBeenCalledWith(kept());
    // a folder that is gone has nothing to show
    expect(byId(props({ rows: [kept({ exists: false })] }), "kept-show")).toHaveLength(0);
  });

  it("says in Remove's panel what goes with the folder, and that the branch stays unless it is ticked", () => {
    const p = props({ open: opened() });
    const out = html(p);
    expect(out).toContain("Remove Kit&#x27;s folder for kit/promptpay-qr?");
    expect(out).toContain("~/.manut/lanes/baanmali-preorder/promptpay-qr");
    expect(byId(p, "kept-lose")[0].props.children).toBe("3 changed files in it go with it.");
    expect(byId(p, "kept-ahead")[0].props.children).toBe("The branch stays, with its commits.");
    expect(byId(p, "kept-branch")[0].props.checked).toBe(false);
    expect(byId(props({ open: opened({ changed: 1 }) }), "kept-lose")[0].props.children).toBe("1 changed file in it goes with it.");
    expect(byId(props({ open: opened({ changed: 0 }) }), "kept-lose")).toHaveLength(0);
  });

  it("says how many commits go with a ticked branch, and when it cannot tell", () => {
    const ahead = (a: number | null) => byId(props({ open: opened({ branch: true, ahead: a }) }), "kept-ahead")[0].props.children;
    expect(ahead(2)).toBe("2 commits on it are not on main. They go with the branch.");
    expect(ahead(1)).toBe("1 commit on it is not on main. It goes with the branch.");
    expect(ahead(0)).toBe("Everything on it is on main.");
    expect(ahead(null)).toBe("Could not tell whether its commits are on main. Any that are not go with the branch.");
  });

  it("ticks the branch, presses Remove, and cancels", () => {
    const p = props({ open: opened() });
    (byId(p, "kept-branch")[0].props.onChange as (e: { currentTarget: { checked: boolean } }) => void)({ currentTarget: { checked: true } });
    expect(p.onBranch).toHaveBeenCalledWith(true);
    press(p, "kept-confirm-remove");
    expect(p.onConfirm).toHaveBeenCalled();
    // the row's Remove closes an open panel
    press(p, "kept-remove");
    expect(p.onCancel).toHaveBeenCalled();
    // while the removal runs the press is the kit's busy button: it keeps its place in the tab order and takes no second press
    const running = props({ open: opened({ busy: true }) });
    heldByWork(byId(running, "kept-confirm-remove")[0], running.onConfirm as ReturnType<typeof vi.fn>);
    // and idle it is a plain press, neither busy nor held
    const idle = byId(p, "kept-confirm-remove")[0];
    expect(idle.props["aria-busy"]).toBeUndefined();
    expect(idle.props["aria-disabled"]).toBeUndefined();
  });

  it("says when what is in it changed since, when it could not be removed, and when the branch stayed", () => {
    expect(html(props({ open: opened({ why: "changed" }) }))).toContain("What is in it changed since. Nothing was removed: look again.");
    expect(html(props({ open: opened({ why: "failed", error: "fatal: cannot remove" }) }))).toContain("Could not remove it: fatal: cannot remove");
    expect(html(props({ rows: [], notice: "The folder is gone. The branch stays: error: cannot delete" }))).toContain("The branch stays");
  });

  it("asks for exactly the numbers the person saw", () => {
    expect(askOf(opened({ branch: true }))).toEqual({ changed: 3, branch: true, ahead: 2 });
    expect(askOf(opened({ changed: 0, ahead: null }))).toEqual({ changed: 0, branch: false, ahead: null });
  });

  it("says its words in Korean, Japanese and Chinese", () => {
    for (const [lang, words] of [
      ["ko", "남겨 둔 Kit의 폴더"],
      ["ja", "残してある Kit のフォルダ"],
      ["zh", "保留的 Kit 文件夹"],
    ] as const) {
      setLang(lang);
      expect(html(props({ open: opened() }))).toContain(words);
    }
  });
});

describe("what a clean-up left, said where the kept folders are listed", () => {
  const text = (p: KeptLanesProps) => byId(p, "kept-clean").map((e) => e.props.children);

  it("says a clean folder is kept for commits on no remote", () => {
    expect(text(props({ rows: [kept({ changed: 0, unpushed: 1 })] }))).toEqual(["1 commit on its branch is on no remote, so a clean-up leaves it."]);
    expect(text(props({ rows: [kept({ changed: 0, unpushed: 4 })] }))).toEqual(["4 commits on its branch are on no remote, so a clean-up leaves it."]);
    // nothing to say of a folder with changes (its own line says it) or one with nothing unpushed
    expect(text(props({ rows: [kept({ changed: 2, unpushed: 4 }), kept({ worktree: "/x/1", branch: "kit/a", changed: 0, unpushed: 0 })] }))).toEqual([]);
  });

  it("gives the reason the clean-up left each folder, by branch", () => {
    const p = props({ rows: [kept(), kept({ worktree: "/x/1", branch: "kit/a", changed: 0 }), kept({ worktree: "/x/2", branch: "kit/b", changed: 0 })], why: { "kit/promptpay-qr": "changes", "kit/a": "not_in_default", "kit/b": "open" } });
    expect(text(p)).toEqual(["It has changes of its own, so the clean-up left it.", "Its pull request merged, but its commits are not in the default branch yet.", "Its pull request has not merged."]);
  });

  it("names the files git ignores that a clean-up left a folder for, and says Remove takes them", () => {
    const files = [".env.local", "data/", "dev.db"];
    expect(text(props({ rows: [kept({ changed: 0, ignored: files })] }))).toEqual(["It holds files git ignores that may be yours (.env.local, data/, dev.db), so a clean-up leaves it. Remove takes them with it."]);
    expect(text(props({ rows: [kept({ changed: 0, ignored: files })], why: { "kit/promptpay-qr": "ignored" } }))[0]).toContain(".env.local, data/, dev.db");
    // the merged clean-up's reason alone, before the list read the folder
    expect(text(props({ rows: [kept({ changed: 0 })], why: { "kit/promptpay-qr": "ignored" } }))).toEqual(["It holds files git ignores that may be yours, so the clean-up left it."]);
    // more than five are cut, and the Remove panel names them as going too
    const many = ["a", "b", "c", "d", "e", "f"].map((x) => `${x}.db`);
    expect(text(props({ rows: [kept({ changed: 0, ignored: many })] }))[0]).toContain("a.db, b.db, c.db, d.db, e.db, …");
    expect(String(byId(props({ rows: [kept({ ignored: files })], open: opened() }), "kept-lose-ignored")[0].props.children)).toBe("Files git ignores in it go with it too: .env.local, data/, dev.db.");
    expect(byId(props({ rows: [kept()], open: opened() }), "kept-lose-ignored")).toHaveLength(0);
  });

  it("says a folder with submodules is not counted inside them, so a clean-up leaves it and Remove does not force it", () => {
    const words = "It has submodules. Changes inside them are not counted here, so a clean-up leaves it and Remove does not force it.";
    expect(text(props({ rows: [kept({ changed: 0, submodules: true })] }))).toEqual([words]);
    // the merged clean-up's reason alone, before the list read the folder
    expect(text(props({ rows: [kept({ changed: 0 })], why: { "kit/promptpay-qr": "submodules" } }))).toEqual([words]);
    // a reason of its own comes first, and a folder that is gone says nothing of its submodules
    expect(text(props({ rows: [kept({ changed: null, submodules: true })], why: { "kit/promptpay-qr": "config" } }))).toEqual(["This project's own git settings name a program for git to run, so the clean-up did nothing here."]);
    expect(text(props({ rows: [kept({ exists: false, submodules: true })] }))).toEqual([]);
    for (const l of ["ko", "ja", "zh"] as const) {
      setLang(l);
      const line = text(props({ rows: [kept({ changed: 0, submodules: true })] }))[0];
      expect(line, l).toBeTruthy();
      expect(line, l).not.toMatch(/submodule|lane\.kept/);
    }
    setLang("en");
  });

  it("says it could not tell, and why, even with no folder to list", () => {
    for (const [code, words] of [["no_remote", "remote is not on GitHub or GitLab"], ["not_installed", "gh or glab is not installed"], ["not_signed_in", "gh or glab is not signed in"]]) {
      const p = props({ rows: [kept()], cannot: code });
      expect(String(byId(p, "kept-cannot")[0].props.children)).toContain(words);
    }
    expect(byId(props({ rows: [], cannot: "not_signed_in" }), "kept-cannot")).toHaveLength(1);
    // the project's own git config names a program: which setting, and that the app runs none of it by itself
    expect(String(byId(props({ rows: [kept()], cannot: "config", setting: "credential.helper" }), "kept-cannot")[0].props.children)).toBe(
      "Did not clean up: this project's own git settings name a program for git to run, or another address to fetch from (credential.helper). The app does not run those by itself.",
    );
    expect(text(props({ rows: [kept({ changed: null })], why: { "kit/promptpay-qr": "config" } }))).toEqual(["This project's own git settings name a program for git to run, so the clean-up did nothing here."]);
  });

  it("is written in every language", () => {
    for (const l of ["ko", "ja", "zh"] as const) {
      setLang(l);
      expect(html(props({ rows: [kept({ changed: 0, unpushed: 2 })], why: { "kit/promptpay-qr": "busy" }, cannot: "no_remote" }))).not.toContain("clean-up");
      expect(html(props({ rows: [kept({ changed: 0, ignored: [".env.local"] })], open: opened() }))).not.toMatch(/clean-up|go with it/);
    }
  });
});



it("Make again chooses the kept branch whether its folder still exists or is gone", () => {
  for (const exists of [true, false]) {
    const k = kept({ exists });
    const p = props({ rows: [k] });
    press(p, "kept-make");
    expect(p.onMake).toHaveBeenCalledWith(k);
    expect(html(p)).toContain("Make again");
  }
});

describe("Kit's folders kept: several in one go and past the newest twenty (item 256)", () => {
  const other = kept({ worktree: `${HOME}/.manut/lanes/baanmali-preorder/line-login`, branch: "kit/line-login", changed: 1 });

  it("ticks folders only when there is more than one, and offers Remove for the ticked ones", () => {
    const alone = props({ onPick: vi.fn(), picked: new Set() });
    expect(byId(alone, "kept-pick")).toHaveLength(0);
    const two = props({ rows: [kept(), other], onPick: vi.fn(), picked: new Set() });
    expect(byId(two, "kept-pick")).toHaveLength(2);
    expect(byId(two, "kept-remove-picked")).toHaveLength(0);
    (byId(two, "kept-pick")[1].props.onChange as (e: unknown) => void)({ currentTarget: { checked: true } });
    expect(two.onPick).toHaveBeenCalledWith(other, true);
    const ticked = props({ rows: [kept(), other], onPick: vi.fn(), picked: new Set([other.worktree]), onBatch: vi.fn() });
    expect(html(ticked)).toContain("Remove 1 picked folders…");
    press(ticked, "kept-remove-picked");
    expect(ticked.onBatch).toHaveBeenCalled();
    // without the page's handlers (the Board's stand-in) nothing is ticked
    expect(byId(props({ rows: [kept(), other] }), "kept-pick")).toHaveLength(0);
  });

  it("names the folders and the total of changed files that go, says the branches stay, and removes only on the press", () => {
    const batch: KeptBatch = { asks: [{ worktree: kept().worktree, branch: "kit/promptpay-qr", changed: 3 }, { worktree: other.worktree, branch: "kit/line-login", changed: 1 }], busy: false, done: null };
    const p = props({ rows: [kept(), other], batch, onBatchConfirm: vi.fn(), onBatchCancel: vi.fn() });
    const out = html(p);
    expect(out).toContain("Remove Kit&#x27;s folders for 2 lanes?");
    expect(out).toContain("kit/promptpay-qr, kit/line-login");
    expect(String(byId(p, "kept-batch-lose")[0].props.children)).toBe("4 changed files in it go with it.");
    expect(out).toContain("The branches stay, with their commits.");
    expect(p.onBatchConfirm).not.toHaveBeenCalled();
    press(p, "kept-batch-remove");
    expect(p.onBatchConfirm).toHaveBeenCalledTimes(1);
    press(p, "kept-batch-cancel");
    expect(p.onBatchCancel).toHaveBeenCalledTimes(1);
    // the press is the kit's busy button while it runs: in the tab order, marked busy, and it takes no second press
    const running = props({ rows: [kept(), other], batch: { ...batch, busy: true }, onBatchConfirm: vi.fn(), onBatchCancel: vi.fn() });
    heldByWork(byId(running, "kept-batch-remove")[0], running.onBatchConfirm as ReturnType<typeof vi.fn>);
    expect(byId(p, "kept-batch-remove")[0].props["aria-busy"]).toBeUndefined();
  });

  it("says how many went and how many stayed, even when the list is now empty", () => {
    const done: KeptBatch = { asks: [], busy: false, done: { removed: 1, left: 2 } };
    const out = html(props({ rows: [], batch: done }));
    expect(out).toContain("Removed 1 folders.");
    expect(out).toContain("2 stayed: what is in them changed since");
    expect(html(props({ rows: [], batch: { ...done, done: { removed: 3, left: 0 } } }))).not.toContain("stayed");
  });

  it("removes one after another with each folder's own number and never a branch, counting what the shell refused as left", async () => {
    const calls: [string, unknown][] = [];
    const remove = vi.fn(async (worktree: string, ask: unknown) => {
      calls.push([worktree, ask]);
      if (worktree === "/b") return { removed: false, deleted: false, changed: 5, ahead: null, error: null };
      if (worktree === "/c") throw new Error("lane_scripts_needed");
      return { removed: true, deleted: false, changed: null, ahead: null, error: null };
    });
    const got = await removeAll(remove, [
      { worktree: "/a", branch: "kit/a", changed: 2 },
      { worktree: "/b", branch: "kit/b", changed: 1 },
      { worktree: "/c", branch: "kit/c", changed: 0 },
      { worktree: "/d", branch: "kit/d", changed: 0 },
    ]);
    expect(got).toEqual({ removed: 2, left: 2 });
    expect(calls).toEqual([
      ["/a", { changed: 2, branch: false, ahead: null }],
      ["/b", { changed: 1, branch: false, ahead: null }],
      ["/c", { changed: 0, branch: false, ahead: null }],
      ["/d", { changed: 0, branch: false, ahead: null }],
    ]);
    expect(await removeAll(remove, [])).toEqual({ removed: 0, left: 0 });
  });

  it("settles a single press the same way from the kept list and from a lane's own row", () => {
    const open = opened({ branch: true });
    expect(afterRemove(open, { removed: true, deleted: true, changed: null, ahead: null, error: null })).toBeNull();
    // what is there is not what was shown: nothing removed, the new numbers shown
    expect(afterRemove({ ...open, busy: true }, { removed: false, deleted: false, changed: 7, ahead: 4, error: null })).toMatchObject({ busy: false, why: "changed", changed: 7, ahead: 4 });
    expect(afterRemove(opened(), { removed: false, deleted: false, changed: null, ahead: 9, error: null })).toMatchObject({ changed: 3, ahead: 2 });
    expect(failedRemove(open, new Error("locked"))).toMatchObject({ why: "failed", error: "locked", busy: false });
  });
});
