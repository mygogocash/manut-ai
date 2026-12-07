// The shell's word on a workflow's project, as the page reads it (item 91): a real path, or a reason it knows; anything else
// (an older shell, an error, a reason it does not know, a path that is not absolute) is `unchecked`, which allows nothing.
// Item 235: the shell's record of what the person allowed, read and changed only through its own commands.
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../runtime/http/sha256";
import { allowWhy, MockWorkflowsHost, projectWhy, readProjectCheck, TauriWorkflowsHost } from "./host";

describe("a project's check", () => {
  it("reads a real path, and each reason the shell gives", () => {
    expect(readProjectCheck({ real: "/Users/nam/code/shop" })).toEqual({ real: "/Users/nam/code/shop" });
    expect(readProjectCheck({ real: "C:\\code\\shop" })).toEqual({ real: "C:\\code\\shop" });
    for (const why of ["missing", "link", "too_broad", "app_folder", "not_repo", "no_git"]) expect(readProjectCheck({ why })).toEqual({ why });
  });

  it("allows nothing on an answer it does not understand", () => {
    for (const v of [null, undefined, "", "/Users/nam", 7, [], {}, { real: "" }, { real: "code/shop" }, { real: 1 }, { why: "ok" }, { why: "unchecked" }, { why: "__proto__" }]) {
      expect(readProjectCheck(v), JSON.stringify(v)).toEqual({ why: "unchecked" });
    }
    expect(projectWhy(new Error("too_broad"))).toBe("too_broad");
    expect(projectWhy("link")).toBe("link");
    for (const e of [new Error("invoke failed"), "command workflows_project not found", undefined, 3]) expect(projectWhy(e)).toBe("unchecked");
  });

  it("asks the shell once per check and reads a refusal as its reason", async () => {
    const calls: unknown[] = [];
    const answer = (v: unknown, fail = false) =>
      new (class extends TauriWorkflowsHost {
        protected override async core() {
          return { invoke: (async (cmd: string, args: unknown) => { calls.push([cmd, args]); if (fail) throw v; return v; }) as never };
        }
      })();
    expect(await answer("/Users/nam/code/shop").project("/Users/nam/code/shop")).toEqual({ real: "/Users/nam/code/shop" });
    expect(calls).toEqual([["workflows_project", { project: "/Users/nam/code/shop" }]]);
    expect(await answer("too_broad", true).project("/Users/nam")).toEqual({ why: "too_broad" });
    expect(await answer("something else", true).project("/x")).toEqual({ why: "unchecked" });
    expect(await answer({ not: "a path" }).project("/x")).toEqual({ why: "unchecked" });
  });

  it("the browser's stand-in: a folder its stand-in sessions shell knows as a repository, else not one, unless a test says", async () => {
    const g = { __manutBranches: { "/home/you/code/shop": "main" } } as Record<string, unknown>;
    const h = new MockWorkflowsHost(g as never);
    expect(await h.project("/home/you/code/shop")).toEqual({ real: "/home/you/code/shop" });
    expect(await h.project("/home/you")).toEqual({ why: "not_repo" });
    h.control.projects = { "/home/you": { why: "too_broad" } };
    expect(await h.project("/home/you")).toEqual({ why: "too_broad" });
  });
});

describe("what the person allowed, as the shell keeps it (item 235)", () => {
  const D = "a".repeat(64);
  const host = (answer: (cmd: string, args: unknown) => unknown, calls: unknown[] = []) =>
    new (class extends TauriWorkflowsHost {
      protected override async core() {
        return { invoke: (async (cmd: string, args: unknown) => { calls.push([cmd, args]); return answer(cmd, args); }) as never };
      }
    })();

  it("reads the shell's record, keeping only what is exactly an allowance", async () => {
    const calls: unknown[] = [];
    const h = host(() => ({ "nightly.json": { digest: D, project: "/w/shop", at: 7 }, "bad.json": { digest: "x", project: "/w/shop", at: 7 }, "../up.json": { digest: D, project: "/w/shop", at: 7 } }), calls);
    expect(await h.allowed()).toEqual({ "nightly.json": { digest: D, project: "/w/shop", at: 7 } });
    expect(calls).toEqual([["workflows_allowed", undefined]]);
    for (const v of [null, "x", [], 3]) expect(await host(() => v).allowed(), JSON.stringify(v)).toEqual({});
    // a record the shell cannot read is not read as empty here: the store's own read allows nothing on it
    await expect(host(() => { throw "allow_store"; }).allowed()).rejects.toBe("allow_store");
  });

  it("asks the shell to allow and to stop allowing, and reads each refusal as its reason", async () => {
    const calls: unknown[] = [];
    expect(await host(() => ({ digest: D, project: "/w/shop", at: 1 }), calls).allow("nightly.json", D, "/w/shop")).toEqual({ ok: true });
    await host(() => null, calls).disallow("nightly.json");
    expect(calls).toEqual([
      ["workflows_allow", { file: "nightly.json", digest: D, project: "/w/shop" }],
      ["workflows_disallow", { file: "nightly.json" }],
    ]);
    for (const [code, why] of [["changed", "changed"], ["too_broad", "too_broad"], ["link", "link"], ["not_repo", "not_repo"], ["allow_store", "unkept"], ["command workflows_allow not found", "unkept"], ["unchecked", "unkept"]] as const) {
      expect(await host(() => { throw code; }).allow("nightly.json", D, "/w/shop"), code).toEqual({ ok: false, why });
      expect(allowWhy(new Error(code)), code).toBe(why);
    }
    await expect(host(() => { throw "allow_store"; }).disallow("nightly.json")).rejects.toBe("allow_store");
  });

  it("the browser's stand-in keeps an allowance only as the shell would: the file as it is now, and the project checked", async () => {
    const text = JSON.stringify({ name: "Nightly", project: "/home/you/code/shop", agent: "claude", steps: ["Run the tests."] });
    const g = { __manutBranches: { "/home/you/code/shop": "main" }, __manutMockWorkflows: { path: "/home/you/.manut/workflows", state: "ok", files: [{ name: "nightly.json", text }], reads: 0 } } as Record<string, unknown>;
    const h = new MockWorkflowsHost(g as never);
    expect(await h.allowed()).toEqual({});
    expect(await h.allow("nightly.json", "0".repeat(64), "/home/you/code/shop")).toEqual({ ok: false, why: "changed" });
    expect(await h.allow("gone.json", sha256Hex(text), "/home/you/code/shop")).toEqual({ ok: false, why: "changed" });
    expect(await h.allow("nightly.json", sha256Hex(text), "/home/you")).toEqual({ ok: false, why: "not_repo" });
    expect(await h.allowed()).toEqual({});
    expect(await h.allow("nightly.json", sha256Hex(text), "/home/you/code/shop")).toEqual({ ok: true });
    expect(await h.allowed()).toEqual({ "nightly.json": { digest: sha256Hex(text), project: "/home/you/code/shop", at: expect.any(Number) } });
    await h.disallow("nightly.json");
    expect(await h.allowed()).toEqual({});
    h.control.allowBroken = true;
    await expect(h.allowed()).rejects.toThrow("allow_store");
    expect(await h.allow("nightly.json", sha256Hex(text), "/home/you/code/shop")).toEqual({ ok: false, why: "unkept" });
    await expect(h.disallow("nightly.json")).rejects.toThrow("allow_store");
  });
});

describe("writing a new workflow file (item 271)", () => {
  const host = (fail?: unknown) => {
    const calls: unknown[] = [];
    const h = new (class extends TauriWorkflowsHost {
      protected override async core() {
        return { invoke: (async (cmd: string, args: unknown) => { calls.push([cmd, args]); if (fail !== undefined) throw fail; return "/Users/nam/.manut/workflows/a.json"; }) as never };
      }
    })();
    return { h, calls };
  };

  it("answers a reason, never a rejection, when the shell's bridge cannot be loaded", async () => {
    const h = new (class extends TauriWorkflowsHost {
      protected override async core(): Promise<never> {
        throw new Error("import failed");
      }
    })();
    expect(await h.write("a.json", "{}")).toEqual({ ok: false, why: "unwritable" });
    expect(await h.replace("a.json", "{}", "0")).toEqual({ ok: false, why: "unwritable" });
  });

  it("asks the shell once with the name and the text, and answers its path", async () => {
    const { h, calls } = host();
    expect(await h.write("a.json", "{}")).toEqual({ ok: true, path: "/Users/nam/.manut/workflows/a.json" });
    expect(calls).toEqual([["workflows_write", { name: "a.json", text: "{}" }]]);
  });

  it("reads a refusal as its code, and anything else as unwritable", async () => {
    for (const why of ["name", "too_big", "link", "exists", "unwritable"]) expect(await host(why).h.write("a.json", "{}")).toEqual({ ok: false, why });
    expect(await host(new Error("exists")).h.write("a.json", "{}")).toEqual({ ok: false, why: "exists" });
    expect(await host("command not found").h.write("a.json", "{}")).toEqual({ ok: false, why: "unwritable" });
  });
});

describe("replace, through the shell (item 271b)", () => {
  it("sends the name, the text and the digest it was read as, and reads the shell's refusal as a code", async () => {
    const calls: [string, unknown][] = [];
    class T extends TauriWorkflowsHost {
      protected override async core() {
        return {
          invoke: (async (cmd: string, args: unknown) => {
            calls.push([cmd, args]);
            if ((args as { name: string }).name === "gone.json") throw "missing";
            if ((args as { name: string }).name === "moved.json") throw new Error("changed");
            return "/w/a.json";
          }) as never,
        };
      }
    }
    const h = new T();
    expect(await h.replace("a.json", "{}", "abc")).toEqual({ ok: true, path: "/w/a.json" });
    expect(calls[0]).toEqual(["workflows_replace", { name: "a.json", text: "{}", was: "abc" }]);
    expect(await h.replace("gone.json", "{}", "abc")).toEqual({ ok: false, why: "missing" });
    expect(await h.replace("moved.json", "{}", "abc")).toEqual({ ok: false, why: "changed" });
  });
});

describe("remove and rename, through the shell (item 271c)", () => {
  class T extends TauriWorkflowsHost {
    calls: [string, unknown][] = [];
    constructor(private readonly answer: (args: Record<string, string>) => unknown) {
      super();
    }
    protected override async core() {
      return {
        invoke: (async (cmd: string, args: Record<string, string>) => {
          this.calls.push([cmd, args]);
          const a = this.answer(args);
          if (a instanceof Error || (typeof a === "string" && a.startsWith("!"))) throw a instanceof Error ? a : a.slice(1);
          return a;
        }) as never,
      };
    }
  }

  it("sends the name and the digest, and reads each refusal as its code", async () => {
    const h = new T((a) => (a.name === "gone.json" ? "!missing" : a.name === "moved.json" ? new Error("changed") : a.name === "x.json" ? "!surprise" : null));
    expect(await h.remove("a.json", "abc")).toEqual({ ok: true });
    expect(h.calls[0]).toEqual(["workflows_remove", { name: "a.json", was: "abc" }]);
    expect(await h.remove("gone.json", "abc")).toEqual({ ok: false, why: "missing" });
    expect(await h.remove("moved.json", "abc")).toEqual({ ok: false, why: "changed" });
    // a refusal this page does not know is unwritable, which the card says as "could not confirm"
    expect(await h.remove("x.json", "abc")).toEqual({ ok: false, why: "unwritable" });
  });

  it("sends both names and the digest, answers the new path, and reads a taken name as exists", async () => {
    const h = new T((a) => (a.to === "taken.json" ? "!exists" : `/w/${a.to}`));
    expect(await h.rename("a.json", "b.json", "abc")).toEqual({ ok: true, path: "/w/b.json" });
    expect(h.calls[0]).toEqual(["workflows_rename", { from: "a.json", to: "b.json", was: "abc" }]);
    expect(await h.rename("a.json", "taken.json", "abc")).toEqual({ ok: false, why: "exists" });
  });

  it("answers a reason, never a rejection, when the bridge cannot be loaded", async () => {
    class Broken extends TauriWorkflowsHost {
      protected override async core(): Promise<never> {
        throw new Error("no bridge");
      }
    }
    expect(await new Broken().remove("a.json", "abc")).toEqual({ ok: false, why: "unwritable" });
    expect(await new Broken().rename("a.json", "b.json", "abc")).toEqual({ ok: false, why: "unwritable" });
  });
});
