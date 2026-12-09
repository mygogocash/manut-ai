// Saving the activity log's CSV on the session hosts (item 237b): in the app, one shell command (src-tauri/src/csv_save.rs) that
// opens the save dialog and writes only to the path picked there, so only a suggested name and the text ever cross; in a plain
// browser, the stand-in, which a spec drives.
import { describe, expect, it } from "vitest";
import { MockHost, TauriHost, type MockGlobals } from "./host";

class Host extends TauriHost {
  calls: [string, Record<string, unknown> | undefined][] = [];
  answer: unknown = "saved";
  protected override async core() {
    const invoke = async (cmd: string, args?: Record<string, unknown>) => {
      this.calls.push([cmd, args]);
      if (this.answer instanceof Error) throw this.answer;
      return this.answer;
    };
    return { invoke, Channel: class {} } as unknown as Awaited<ReturnType<TauriHost["core"]>>;
  }
}

describe("saving a CSV in the app", () => {
  it("calls the shell's one save command with a name and the text, and no path", async () => {
    const h = new Host();
    expect(await h.saveCsv("manut-activity-2026-11-22.csv", "a,b\r\n1,2")).toBe("saved");
    expect(h.calls).toEqual([["save_csv_file", { name: "manut-activity-2026-11-22.csv", text: "a,b\r\n1,2" }]]);
    expect(Object.keys(h.calls[0][1] ?? {}).sort()).toEqual(["name", "text"]);
  });

  it("reads anything but the shell's \"saved\" as the person cancelling", async () => {
    const h = new Host();
    h.answer = "cancelled";
    expect(await h.saveCsv("x.csv", "a")).toBe("cancelled");
  });

  it("lets a refusal or a failed write reject, for the page to say nothing was saved", async () => {
    const h = new Host();
    h.answer = new Error("write_failed: PermissionDenied");
    await expect(h.saveCsv("x.csv", "a")).rejects.toThrow("write_failed");
  });
});

describe("saving a CSV in a plain browser", () => {
  it("keeps the name and text for a spec, and saves unless the spec says the person cancelled or the write failed", async () => {
    const g: MockGlobals = {};
    const h = new MockHost(g);
    expect(await h.saveCsv("x.csv", "a,b")).toBe("saved");
    expect(g.__manutSessionCalls).toEqual([{ op: "saveCsv", name: "x.csv", data: "a,b" }]);
    g.__manutSaveCsv = "cancelled";
    expect(await h.saveCsv("x.csv", "a,b")).toBe("cancelled");
    g.__manutSaveCsv = "write_failed";
    await expect(h.saveCsv("x.csv", "a,b")).rejects.toThrow("write_failed");
  });
});

describe("saving what the team made in the app (item 237q2)", () => {
  it("calls the shell's second save command with a name, the kind and the text, and no path", async () => {
    const h = new Host();
    expect(await h.saveText("Menu", "html", "<h1>x</h1>")).toBe("saved");
    expect(h.calls).toEqual([["save_text_file", { name: "Menu", ext: "html", text: "<h1>x</h1>" }]]);
    h.answer = "cancelled";
    expect(await h.saveText("Menu", "md", "#")).toBe("cancelled");
  });

  it("is a refusal of a kind the stand-in does not write, as the shell's is", async () => {
    const m = new MockHost({} as MockGlobals);
    await expect(m.saveText("x", "exe", "a")).rejects.toThrow("bad_kind");
    expect(await m.saveText("x", "tsv", "a\tb")).toBe("saved");
  });
});
