import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../../test/property-options";
import { chatPullOf, noteChatPull, resetChatPulls } from "../code/chatPull";
import { dropPull, notePulls, pullFor, resetPulls } from "../tasks/pulls";
import type { TaskHost } from "../tasks/host";
import type { CliSource, TaskItem } from "../tasks/types";

const name = fc.array(fc.constantFrom(...Array.from("abcdef0123456789")), { minLength: 1, maxLength: 12 }).map((xs) => xs.join(""));
const item = (number: number, branch: string, same: boolean | undefined): TaskItem => ({
  number, title: `Change ${number}`, state: "open", url: "", labels: [], author: "owner", created: 0, updated: 0,
  checks: null, head: branch, same, from: same ? "owner/project" : "stranger/project",
});

// Item 86's fork and item 120's other branch had the same local-looking names as the lane's own request.
describe("pull identity properties from items 86 and 120", () => {
  it("never substitutes a fork or unknown source for the lane's request, regardless of order", () => {
    fc.assert(fc.property(name, fc.integer({ min: 1, max: 100_000 }), fc.boolean(),
      fc.constantFrom("github", "gitlab"), (suffix, number, reversed, source) => {
        resetPulls();
        const repo = `owner/project-${suffix}`;
        const branch = `kit/${suffix}`;
        const rows = [item(number, branch, true), item(number + 1, branch, false), item(number + 2, branch, undefined)];
        if (reversed) rows.reverse();
        notePulls(source, repo, rows, 1, true);
        expect(pullFor(source, repo, branch)?.number).toBe(number);
        expect(pullFor(source, `${repo}-other`, branch)).toBeNull();
        expect(pullFor(source === "github" ? "gitlab" : "github", repo, branch)).toBeNull();
        dropPull(source, repo, number);
        expect(pullFor(source, repo, branch)).toBeNull();
      }), propertyOptions);
  });

  it("links only the exact repository, branch and number the host confirms", async () => {
    await fc.assert(fc.asyncProperty(name, fc.integer({ min: 1, max: 100_000 }),
      fc.constantFrom("github", "gitlab"), async (suffix, number, source) => {
        resetPulls();
        const repo = `owner/project-${suffix}`;
        const branch = `kit/${suffix}`;
        const url = source === "github" ? `https://github.com/${repo}/pull/${number}` : `https://gitlab.com/${repo}/-/merge_requests/${number}`;
        const command = source === "github" ? "gh pr create --title Change --body Reviewed" : "glab mr create --title Change --description Reviewed --yes";
        const where = { root: "/code/site", cwd: "/code/site", home: "/home/person", branch };
        const event = { event: "tool.end", command, output: url, ok: true };
        for (const failure of ["none", "repository", "branch", "fork", "number"] as const) {
          resetChatPulls();
          // Each scenario represents a different repository, so its folder-to-remote cache must start empty.
          resetPulls();
          const row = item(failure === "number" ? number + 1 : number, failure === "branch" ? `${branch}-other` : branch, failure !== "fork");
          const host = {
            remote: async () => ({ source: source as CliSource, repo: failure === "repository" ? `${repo}-other` : repo }),
            view: async () => ({ item: row, body: "", comments: [], checks: [] }),
          } satisfies Pick<TaskHost, "remote" | "view">;
          const result = await noteChatPull(host, "agent:property", event, where);
          if (failure === "none") {
            expect(result).toHaveProperty("linked");
            expect(chatPullOf("agent:property")).toMatchObject({ source, repo, number, head: branch });
          } else {
            expect(result).toHaveProperty("why", { repository: "other_repo", branch: "other_branch", fork: "fork", number: "unread" }[failure]);
            expect(chatPullOf("agent:property")).toBeNull();
          }
        }
      }), propertyOptions);
  });
});
