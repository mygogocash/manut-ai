// What the Code room calls a folder where it shows no path (folderLabels.ts, item 328): two folders of one name are told apart by the
// name of the folder each is in, which is a name and never a path.
import { afterEach, describe, expect, it } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { folderLabels, isAppScratchFolder, simpleFolderLabel } from "./folderLabels";

afterEach(() => setLang("en"));

describe("a folder's name where the room shows no path", () => {
  it("is the folder's own name while no other folder there has it", () => {
    const labels = folderLabels(["/home/you/code/northlight-portal", "/home/you/code/storefront"]);
    expect(labels.get("/home/you/code/northlight-portal")).toBe("northlight-portal");
    expect(labels.get("/home/you/code/storefront")).toBe("storefront");
  });

  it("tells two folders of one name apart by the folder each is in, and never shows their paths", () => {
    const labels = folderLabels(["/home/you/code/shop", "/home/you/work/shop", "/home/you/code/storefront"]);
    expect(labels.get("/home/you/code/shop")).toBe("shop (in code)");
    expect(labels.get("/home/you/work/shop")).toBe("shop (in work)");
    expect(labels.get("/home/you/code/storefront")).toBe("storefront");
    for (const label of labels.values()) expect(label).not.toContain("/");
  });

  it("counts a folder named twice as one, so it is not told apart from itself", () => {
    expect(folderLabels(["/home/you/code/shop", "/home/you/code/shop"]).get("/home/you/code/shop")).toBe("shop");
  });

  it("tells apart two folders whose parents share a name too by the nearest folder above whose name differs, still one name each", () => {
    const labels = folderLabels(["/home/you/clients/a/site/shop", "/home/you/clients/b/site/shop"]);
    expect(labels.get("/home/you/clients/a/site/shop")).toBe("shop (in a)");
    expect(labels.get("/home/you/clients/b/site/shop")).toBe("shop (in b)");
  });

  it("names each of three folders of one name by a folder no other has at that height, so all three differ", () => {
    const labels = folderLabels(["/code/shop", "/work/shop", "/b/work/shop"]);
    expect(labels.get("/code/shop")).toBe("shop (in code)");
    expect(labels.get("/b/work/shop")).toBe("shop (in b)");
    // nothing above it differs from the others, so it is named by the folder it is in, which is still its own among the three
    expect(labels.get("/work/shop")).toBe("shop (in work)");
    expect(new Set(labels.values()).size).toBe(3);
  });

  it("never gives two folders one label when one is nested where another is: each is named by a folder that holds none of the others", () => {
    // by height alone /x/shop and /x/y/shop were both "shop (in x)" (CodeRabbit on #476)
    const labels = folderLabels(["/x/shop", "/x/y/shop", "/z/y/shop"]);
    expect(labels.get("/x/shop")).toBe("shop (in x)");
    expect(labels.get("/x/y/shop")).toBe("shop (in y)");
    expect(labels.get("/z/y/shop")).toBe("shop (in z)");
  });

  it("checks the labels as they are shown, across heights: a folder named at one height never meets another named at another", () => {
    // by height alone /x/site/shop and /z/x/shop were both "shop (in x)" (CodeRabbit on #476)
    const labels = folderLabels(["/x/site/shop", "/y/site/shop", "/z/x/shop"]);
    expect(labels.get("/x/site/shop")).toBe("shop (in site)");
    expect(labels.get("/y/site/shop")).toBe("shop (in y)");
    expect(labels.get("/z/x/shop")).toBe("shop (in z)");
  });

  it("moves a label that would meet another's up to a holder no label names yet", () => {
    // every folder holding /b/a/shop holds another too (a holds /a/shop, b holds /b/x/shop), so it starts as "in a", meets /a/shop's
    // label, and moves up to b, which no label names
    const labels = folderLabels(["/a/shop", "/b/a/shop", "/b/x/shop"]);
    expect(labels.get("/a/shop")).toBe("shop (in a)");
    expect(labels.get("/b/a/shop")).toBe("shop (in b)");
    expect(labels.get("/b/x/shop")).toBe("shop (in x)");
  });

  it("lets an earlier folder move when a later one has no other name, so the order the folders come in changes nothing", () => {
    // /b/a/shop came first and kept "in a", which /a/shop, with nothing else above it, then met (CodeRabbit on #476)
    const want = new Map([
      ["/b/a/shop", "shop (in b)"],
      ["/a/shop", "shop (in a)"],
      ["/c/b/shop", "shop (in c)"],
    ]);
    const orders = [
      ["/b/a/shop", "/a/shop", "/c/b/shop"],
      ["/a/shop", "/b/a/shop", "/c/b/shop"],
      ["/c/b/shop", "/b/a/shop", "/a/shop"],
      ["/c/b/shop", "/a/shop", "/b/a/shop"],
      ["/a/shop", "/c/b/shop", "/b/a/shop"],
      ["/b/a/shop", "/c/b/shop", "/a/shop"],
    ];
    for (const order of orders) expect(folderLabels(order), order.join(" ")).toEqual(want);
  });

  it("settles two equal claims on one name the same way in either order", () => {
    // both start as "in a" and each has two holders left; by order alone they came out as a and b one way, c and a the other
    const want = new Map([
      ["/b/c/a/shop", "shop (in a)"],
      ["/c/b/a/shop", "shop (in b)"],
    ]);
    expect(folderLabels(["/b/c/a/shop", "/c/b/a/shop"])).toEqual(want);
    expect(folderLabels(["/c/b/a/shop", "/b/c/a/shop"])).toEqual(want);
  });

  it("leaves alike only folders that no single name tells apart, as /work/shop and /work/work/shop, where only a path would", () => {
    const labels = folderLabels(["/work/shop", "/work/work/shop"]);
    expect(labels.get("/work/shop")).toBe("shop (in work)");
    expect(labels.get("/work/work/shop")).toBe("shop (in work)");
  });

  it("names a folder at the disk's top by its name alone: the top is no folder's name to go by", () => {
    const labels = folderLabels(["/shop", "/x/shop"]);
    expect(labels.get("/shop")).toBe("shop");
    expect(labels.get("/x/shop")).toBe("shop (in x)");
  });

  it("reads Windows paths as the shell gives them", () => {
    const labels = folderLabels(["C:\\Users\\you\\code\\shop", "C:\\Users\\you\\work\\shop"]);
    expect(labels.get("C:\\Users\\you\\code\\shop")).toBe("shop (in code)");
    expect(labels.get("C:\\Users\\you\\work\\shop")).toBe("shop (in work)");
  });

  it("is said in each of the app's languages, with the folder's name and the one it is in", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const said = t("room.folderIn", { name: "shop", parent: "work" });
      expect(said, lang).toContain("shop");
      expect(said, lang).toContain("work");
      expect(said, lang).not.toContain("{");
    }
  });
});

describe("Simple-view workspace labels for internal scratch folders (UX G06 #1114)", () => {
  it("recognizes both the app default scratch folder and dated scratch folders, and never a normal project", () => {
    expect(isAppScratchFolder("/home/you/.manut/scratch", "/home/you/.manut/scratch")).toBe(true);
    expect(isAppScratchFolder("/Users/k/.manut/scratch/", null)).toBe(true);
    expect(isAppScratchFolder("C:\\Users\\k\\.manut\\scratch", null)).toBe(true);
    expect(isAppScratchFolder("/home/you/manut-scratch/chat-2026-12-05-0930", null)).toBe(true);
    expect(isAppScratchFolder("/home/you/code/northlight-portal", "/home/you/.manut/scratch")).toBe(false);
    expect(isAppScratchFolder("/home/you/code/scratch", "/home/you/.manut/scratch")).toBe(false);
  });

  it("replaces internal scratch folder names with plain workspace labels in Simple view without leaking paths", () => {
    const labels = folderLabels(["/home/you/.manut/scratch", "/home/you/code/site"]);
    const workspace = simpleFolderLabel("/home/you/.manut/scratch", labels, "/home/you/.manut/scratch");
    expect(workspace).toBe(t("sessions.simpleScratch"));
    expect(workspace.toLowerCase()).not.toContain("scratch");
    expect(workspace).not.toContain("/");
    const dated = simpleFolderLabel("/home/you/manut-scratch/chat-2026-12-05-0930", labels, "/home/you/.manut/scratch");
    expect(dated).toBe(t("sessions.simpleScratchDated", { when: "2026-12-05 09:30" }));
    expect(dated.toLowerCase()).not.toContain("scratch");
    expect(dated).not.toContain("/");
    expect(simpleFolderLabel("/home/you/code/site", labels, "/home/you/.manut/scratch")).toBe("site");
  });
});
