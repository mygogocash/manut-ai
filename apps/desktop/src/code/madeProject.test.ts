// Reading a made or cloned project's folder on every platform, and the browser mock's clone being a repository a lane can start in
// (CodeRabbit on #526). The shell answers with its canonical native path, a drive path on Windows.
import { describe, expect, it } from "vitest";
import { readMadeProject } from "./source";
import { parseCodePreferences } from "./codeVisitState";
import { MockHost } from "../sessions/host.mock";

describe("readMadeProject", () => {
  it("accepts Unix and Windows absolute folders, and never a relative one", () => {
    for (const folder of ["/home/you/code/shop", "C:\\Users\\you\\code\\shop", "c:/Users/you/shop", "\\\\?\\C:\\Users\\you\\shop", "\\\\server\\share\\shop"]) {
      expect(readMadeProject({ folder, name: "shop", existed: false })).toEqual({ folder, name: "shop", existed: false });
    }
    for (const folder of ["code/shop", "./shop", "~/shop", "C:shop", ""]) expect(readMadeProject({ folder, name: "shop" })).toBeNull();
    expect(readMadeProject({ folder: "C:\\shop", name: "" })).toBeNull();
  });
});

describe("parseCodePreferences", () => {
  it("keeps a saved Windows project, as it keeps a Unix one", () => {
    expect(parseCodePreferences(JSON.stringify({ project: "C:\\Users\\you\\shop" })).project).toBe("C:\\Users\\you\\shop");
    expect(parseCodePreferences(JSON.stringify({ project: "shop" })).project).toBeNull();
  });
});

describe("the mock's new and cloned projects", () => {
  it("are repositories, so a lane starts in one; a refused clone leaves nothing behind", async () => {
    const host = new MockHost({ __manutMockAgents: ["claude"] });
    const made = await host.projectClone("acme/shop", "/home/you/code/shop");
    await expect(host.laneWorktree(made.folder, ["manut/one"])).resolves.toMatchObject({ branch: "manut/one" });
    const fresh = await host.projectNew("/home/you/code/fresh");
    await expect(host.laneWorktree(fresh.folder, ["manut/two"])).resolves.toMatchObject({ branch: "manut/two" });
    const g = (host as unknown as { g: { __manutCloneFails?: string[]; __manutBranches?: Record<string, string> } }).g;
    g.__manutCloneFails = ["acme/gone"];
    await expect(host.projectClone("acme/gone", "/home/you/code/gone")).rejects.toThrow(/clone_failed/);
    expect(g.__manutBranches?.["/home/you/code/gone"]).toBeUndefined();
    await expect(host.laneWorktree("/home/you/code/gone", ["manut/three"])).rejects.toThrow("not_a_repository");
  });

  it("puts back an existing empty folder as it was when its clone is refused, and keeps a branch the fixture gave it", async () => {
    const host = new MockHost({ __manutMockAgents: ["claude"] });
    const g = (host as unknown as { g: { __manutCloneFails?: string[]; __manutBranches?: Record<string, string>; __manutFolders?: Record<string, string> } }).g;
    g.__manutCloneFails = ["acme/gone"];
    g.__manutFolders = { "/home/you/code/empty": "empty", "/home/you/code/given": "empty" };
    g.__manutBranches = { ...g.__manutBranches, "/home/you/code/given": "trunk" };
    await expect(host.projectClone("acme/gone", "/home/you/code/empty")).rejects.toThrow(/clone_failed/);
    expect(g.__manutFolders["/home/you/code/empty"]).toBe("empty");
    expect(g.__manutBranches?.["/home/you/code/empty"]).toBeUndefined();
    await expect(host.laneWorktree("/home/you/code/empty", ["manut/one"])).rejects.toThrow("not_a_repository");
    await expect(host.projectClone("acme/gone", "/home/you/code/given")).rejects.toThrow(/clone_failed/);
    expect(g.__manutFolders["/home/you/code/given"]).toBe("empty");
    expect(g.__manutBranches?.["/home/you/code/given"]).toBe("trunk");
  });

  it("keeps the fixture repository's own default branch when a clone into its folder is refused with the branch map unset", async () => {
    const host = new MockHost({ __manutMockAgents: ["claude"] });
    const g = (host as unknown as { g: { __manutCloneFails?: string[]; __manutBranches?: Record<string, string>; __manutFolders?: Record<string, string> } }).g;
    g.__manutCloneFails = ["acme/gone"];
    g.__manutFolders = { "/home/you/code/manut": "empty" };
    expect(g.__manutBranches).toBeUndefined();
    await expect(host.projectClone("acme/gone", "/home/you/code/manut")).rejects.toThrow(/clone_failed/);
    expect(g.__manutBranches?.["/home/you/code/manut"]).toBe("feat/session-controls");
    await expect(host.laneWorktree("/home/you/code/manut", ["manut/one"])).resolves.toMatchObject({ branch: "manut/one" });
  });
});
