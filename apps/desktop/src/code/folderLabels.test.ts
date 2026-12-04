// What the Code room calls a folder where it shows no path (folderLabels.ts, item 328): two folders of one name are told apart by the
// name of the folder each is in, which is a name and never a path.
import { afterEach, describe, expect, it } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { folderLabels } from "./folderLabels";

afterEach(() => setLang("en"));

describe("a folder's name where the room shows no path", () => {
  it("is the folder's own name while no other folder there has it", () => {
    const labels = folderLabels(["/home/you/code/baanmali-preorder", "/home/you/code/storefront"]);
    expect(labels.get("/home/you/code/baanmali-preorder")).toBe("baanmali-preorder");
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

  it("leaves alike two folders whose parents share a name too, since telling them apart would take a path", () => {
    const labels = folderLabels(["/a/x/shop", "/b/x/shop"]);
    expect(labels.get("/a/x/shop")).toBe("shop (in x)");
    expect(labels.get("/b/x/shop")).toBe("shop (in x)");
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
