// A coding chat with no project (item 258): the scratch folder's name and how it is made through New project's own step.
import { describe, expect, it, vi } from "vitest";
import { chatScratchFolders, makeScratch, SCRATCH_DIR, scratchPath, scratchWhen } from "./scratch";

const NOW = new Date(2026, 11, 4, 9, 5, 30);

describe("scratchPath", () => {
  it("is a folder of its own under home, named by the local minute, with no space in it", () => {
    expect(scratchPath("/Users/fon", NOW)).toBe("/Users/fon/manut-scratch/chat-2026-12-04-0905");
    expect(scratchPath("/Users/fon/", NOW)).toBe("/Users/fon/manut-scratch/chat-2026-12-04-0905");
    expect(scratchPath("/Users/fon", NOW)).not.toMatch(/\s/);
    expect(SCRATCH_DIR).toBe("manut-scratch");
  });

  it("numbers a second folder of the same minute from 2", () => {
    expect(scratchPath("/h", NOW, 2)).toBe("/h/manut-scratch/chat-2026-12-04-0905-2");
  });

  it("is null with no usable home folder", () => {
    for (const home of [null, "", "relative/home"]) expect(scratchPath(home, NOW), String(home)).toBeNull();
  });
});

describe("makeScratch", () => {
  it("makes the folder through projectNew (git started, the shell's rules) and returns where it really is", async () => {
    const projectNew = vi.fn(async (p: string) => ({ folder: `/real${p}`, name: "x", existed: false }));
    expect(await makeScratch({ projectNew }, "/h", NOW)).toEqual({ ok: true, folder: "/real/h/manut-scratch/chat-2026-12-04-0905" });
    expect(projectNew).toHaveBeenCalledTimes(1);
  });

  it("takes the next name when one is taken, and gives up after a few", async () => {
    const taken = new Set(["/h/manut-scratch/chat-2026-12-04-0905", "/h/manut-scratch/chat-2026-12-04-0905-2"]);
    const projectNew = vi.fn(async (p: string) => {
      if (taken.has(p)) throw new Error("not_empty");
      return { folder: p, name: "x", existed: false };
    });
    expect(await makeScratch({ projectNew }, "/h", NOW)).toEqual({ ok: true, folder: "/h/manut-scratch/chat-2026-12-04-0905-3" });
    const never = vi.fn(async () => {
      throw new Error("not_empty");
    });
    expect(await makeScratch({ projectNew: never }, "/h", NOW)).toEqual({ ok: false, why: "not_empty" });
    expect(never).toHaveBeenCalledTimes(20);
  });

  it("stops at any other refusal and says its code, making nothing more", async () => {
    const projectNew = vi.fn(async () => {
      throw new Error("outside_home");
    });
    expect(await makeScratch({ projectNew }, "/h", NOW)).toEqual({ ok: false, why: "outside_home" });
    expect(projectNew).toHaveBeenCalledTimes(1);
  });

  it("says no_home with no home folder and no_host where the host cannot make a folder, and calls nothing", async () => {
    const projectNew = vi.fn();
    expect(await makeScratch({ projectNew }, null, NOW)).toEqual({ ok: false, why: "no_home" });
    expect(await makeScratch({}, "/h", NOW)).toEqual({ ok: false, why: "no_host" });
    expect(projectNew).not.toHaveBeenCalled();
  });
});

describe("scratchWhen", () => {
  it("reads the minute a scratch folder was made from its name, so the list can say which chat it is", () => {
    expect(scratchWhen("/Users/fon/manut-scratch/chat-2026-12-04-0905")).toBe("2026-12-04 09:05");
    expect(scratchWhen("/Users/fon/manut-scratch/chat-2026-12-04-0905-2/")).toBe("2026-12-04 09:05 (2)");
    expect(scratchWhen(scratchPath("/h", NOW)!)).toBe("2026-12-04 09:05");
  });

  it("is null for any other folder, even one named alike elsewhere", () => {
    for (const p of ["/h/code/chat-2026-12-04-0905", "/h/manut-scratch/notes", "/h/manut-scratch/chat-2026-12-04-0905/sub", "/h/manut-scratch"]) expect(scratchWhen(p), p).toBeNull();
  });
});

describe("chatScratchFolders", () => {
  it("lists each scratch folder a chat is in once, and no folder that is not one of ours", () => {
    const a = "/h/manut-scratch/chat-2026-12-04-0905";
    const b = "/h/manut-scratch/chat-2026-12-04-0905-2";
    expect(chatScratchFolders([{ cwd: a }, { cwd: "/h/code/site" }, { cwd: b }, { cwd: a }])).toEqual([a, b]);
    expect(chatScratchFolders([])).toEqual([]);
  });
});
