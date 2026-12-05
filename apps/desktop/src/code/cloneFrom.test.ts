import { expect, test } from "vitest";
import { cloneFolder, readGithubRepo } from "./cloneFrom";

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
