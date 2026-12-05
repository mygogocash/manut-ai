import { describe, expect, it, test } from "vitest";
import { cloneFolder, cloneTarget, readGithubRepo } from "./cloneFrom";

test("only a GitHub repository address or owner/repo is read, as the shell reads it", () => {
  expect(readGithubRepo("https://github.com/mygogocash/manut-ai.git")).toEqual({ owner: "mygogocash", repo: "manut-ai" });
  expect(readGithubRepo(" https://www.github.com/a/b/ ")).toEqual({ owner: "a", repo: "b" });
  expect(readGithubRepo("owner/repo.x_y")).toEqual({ owner: "owner", repo: "repo.x_y" });
  for (const bad of ["", "repo", "http://github.com/a/b", "https://gitlab.com/a/b", "https://github.com.evil.example/a/b", "https://user@github.com/a/b", "https://github.com/a/b/tree/main", "git@github.com:a/b.git", "ext::sh -c x", "file:///etc/passwd", "/tmp/repo", "a/..", "-a/b", "a-/b", "a/b c"]) {
    expect(readGithubRepo(bad), bad).toBeNull();
  }
});

test("the folder follows the repository's name, under the base", () => {
  expect(cloneFolder("https://github.com/a/shop-site")).toBe("~/shop-site");
  expect(cloneFolder("a/shop-site", "~/code/")).toBe("~/code/shop-site");
  expect(cloneFolder("nonsense")).toBe("");
});

describe("cloneTarget", () => {
  it("keeps a chosen parent apart from the address and puts the repository's name under it once the name is known", () => {
    // a parent chosen before any address: the field is the parent for now, never the clone's target
    expect(cloneTarget("", true, "~/code", "~/code", "~/")).toBe("~/code");
    expect(cloneTarget("a/site", true, "~/code", "~/code", "~/")).toBe("~/code/site");
    // the address changes again: the name under the same parent follows it
    expect(cloneTarget("a/other", true, "~/code", "~/code/site", "~/")).toBe("~/code/other");
  });

  it("keeps a folder typed by hand, and otherwise follows the address under the home folder", () => {
    expect(cloneTarget("a/site", true, null, "~/mine", "~/")).toBe("~/mine");
    expect(cloneTarget("a/site", false, null, "~/", "~/")).toBe("~/site");
    expect(cloneTarget("nonsense", false, null, "~/site", "~/")).toBe("~/");
  });
});
