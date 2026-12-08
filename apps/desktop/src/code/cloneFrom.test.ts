import { describe, expect, it, test } from "vitest";
import {
  GITHUB_REPO_LIST_MAX,
  cloneFolder,
  cloneTarget,
  filterGithubRepos,
  parseGitCloneProgress,
  readCloneProgress,
  readGithubRepo,
  readGithubRepoList,
} from "./cloneFrom";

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

describe("parseGitCloneProgress and readCloneProgress", () => {
  it("reads every git clone --progress stage and rejects out-of-range or non-progress lines", () => {
    expect(parseGitCloneProgress("remote: Enumerating objects: 100% (4/4), done.")).toEqual({ stage: "enumerating", percent: 100 });
    expect(parseGitCloneProgress("remote: Counting objects:  45% (12/27)")).toEqual({ stage: "counting", percent: 45 });
    expect(parseGitCloneProgress("remote: Compressing objects: 100% (18/18), done.")).toEqual({ stage: "compressing", percent: 100 });
    expect(parseGitCloneProgress("Receiving objects:   0% (0/180)")).toEqual({ stage: "receiving", percent: 0 });
    expect(parseGitCloneProgress("Receiving objects:  67% (120/180), 4.20 MiB | 2.10 MiB/s")).toEqual({ stage: "receiving", percent: 67 });
    expect(parseGitCloneProgress("Resolving deltas:  82% (41/50)")).toEqual({ stage: "resolving", percent: 82 });
    expect(parseGitCloneProgress("Updating files: 100% (30/30), done.")).toEqual({ stage: "updating", percent: 100 });

    for (const bad of ["", "Cloning into '/tmp/a'...", "remote: Enumerating objects: 120, done.", "Receiving objects: 101% (1/1)", "fatal: repository not found"]) {
      expect(parseGitCloneProgress(bad), bad).toBeNull();
    }
  });

  it("validates IPC CloneProgress payloads strictly", () => {
    expect(readCloneProgress({ stage: "receiving", percent: 0 })).toEqual({ stage: "receiving", percent: 0 });
    expect(readCloneProgress({ stage: "resolving", percent: 100 })).toEqual({ stage: "resolving", percent: 100 });
    expect(readCloneProgress({ stage: "receiving", percent: 101 })).toBeNull();
    expect(readCloneProgress({ stage: "receiving", percent: -1 })).toBeNull();
    expect(readCloneProgress({ stage: "receiving", percent: 42.5 })).toBeNull();
    expect(readCloneProgress({ stage: "unknown", percent: 50 })).toBeNull();
    expect(readCloneProgress(null)).toBeNull();
  });
});

describe("readGithubRepoList and filterGithubRepos", () => {
  it("validates repository names, deduplicates case-insensitively, and enforces limit + 1 cap", () => {
    const raw = {
      state: "ready",
      repos: [
        { full_name: "evil/..", description: "bad", private: false, updated_at: "" },
        { full_name: "https://gitlab.com/a/b", description: "bad", private: false, updated_at: "" },
        { full_name: "Fon/Site-A", description: "Main storefront", private: true, updated_at: "2026-12-07T00:00:00Z" },
        { full_name: "fon/site-a", description: "Duplicate", private: false, updated_at: "" },
        ...Array.from({ length: GITHUB_REPO_LIST_MAX + 5 }, (_, i) => ({
          full_name: `fon/repo-${i}`,
          description: `Project ${i}`,
          private: i % 2 === 0,
          updated_at: "2026-12-07T00:00:00Z",
        })),
      ],
      error: "",
    };
    const parsed = readGithubRepoList(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.state).toBe("ready");
    expect(parsed!.repos).toHaveLength(GITHUB_REPO_LIST_MAX);
    expect(parsed!.repos[0]).toEqual({
      fullName: "Fon/Site-A",
      owner: "Fon",
      name: "Site-A",
      description: "Main storefront",
      private: true,
      updatedAt: "2026-12-07T00:00:00Z",
    });
    expect(readGithubRepoList({ state: "bogus", repos: [] })).toBeNull();
  });

  it("filters repositories by multiple case-insensitive words across fullName and description", () => {
    const list = readGithubRepoList({
      state: "ready",
      repos: [
        { full_name: "fon/web-store", description: "Checkout app in React", private: true, updated_at: "" },
        { full_name: "fon/api-worker", description: "Cloudflare worker API", private: false, updated_at: "" },
      ],
      error: "",
    })!.repos;
    expect(filterGithubRepos(list, "")).toHaveLength(2);
    expect(filterGithubRepos(list, "react store").map((r) => r.fullName)).toEqual(["fon/web-store"]);
    expect(filterGithubRepos(list, "WORKER").map((r) => r.fullName)).toEqual(["fon/api-worker"]);
    expect(filterGithubRepos(list, "nonexistent")).toHaveLength(0);
  });
});
