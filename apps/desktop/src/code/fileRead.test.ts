import { describe, expect, it } from "vitest";
import { rankFiles, readFile, readFiles, readSearch, relativeFile } from "./fileRead";

describe("lane file answers and Quick open", () => {
  it("puts successful recent opens first for an empty query and ranks typed paths with the lifted scorer", () => {
    const paths = ["src/long/fileStore.test.ts", "fileStore.ts", "src/main.ts", "README.md"];
    expect(rankFiles(paths, "", ["README.md", "src/main.ts", "gone"])).toEqual(["README.md", "src/main.ts", "fileStore.ts", "src/long/fileStore.test.ts"]);
    expect(rankFiles(paths, "fileStore")[0]).toBe("fileStore.ts");
    expect(rankFiles(paths, "src/main")).toEqual(["src/main.ts"]);
    expect(rankFiles(paths, "nothere")).toEqual([]);
  });
  it("refuses paths with traversal, metadata, absolute paths and keys", () => {
    for (const path of ["../a", "/a", "a/../b", ".git/config", "a/.GIT/config", "C:\\a", "C:/a", "C:a", "a\\b", "./a", "", "~/a"]) expect(relativeFile(path), path).toBe(false);
    expect(readFiles({ paths: ["src/a.ts", ".git/config", "/bad", "src/a.ts"], cut: false })).toEqual({ paths: ["src/a.ts"], cut: false });
    expect(readFiles({ paths: Array.from({ length: 20_001 }, (_, i) => `a${i}`), cut: false })?.cut).toBe(true);
    expect(readFiles(null)).toBeNull();
    expect(relativeFile("notes:today.txt")).toBe(true);
  });
  it("masks before cutting and discards binary contents; only safe raster data addresses are images", () => {
    const key = "sk-FAKE0000000000000000TEST";
    const file = readFile({ path: "a.txt", kind: "text", content: `${key} ${"x".repeat(300_000)}`, cut: false });
    expect(file.content).not.toContain(key);
    expect(file.cut).toBe(true);
    expect(file.content.length).toBe(256 * 1024);
    expect(readFile({ path: "a.bin", kind: "binary", content: key, cut: false }).content).toBe("");
    for (const content of ["https://outside/a.png", "data:image/svg+xml;base64,PHN2Zz4="]) expect(() => readFile({ path: "a.png", kind: "image", content, cut: false })).toThrow();
    expect(readSearch({ hits: [{ path: "src/a.ts", row: 4, text: key }, { path: "../a", row: 1, text: "outside" }], cut: true }).hits).toEqual([{ path: "src/a.ts", row: 4, text: expect.not.stringContaining(key) }]);
  });
});
it("allows editing only a complete, unmasked text view with a valid shell hash", () => {
  const file = { path: "a.txt", kind: "text", content: "plain", cut: false, tracked: true, hash: "a".repeat(64) };
  expect(readFile(file).hash).toBe(file.hash);
  for (const over of [{ cut: true }, { hash: "invalid" }, { kind: "binary" }, { content: "sk-FAKE0000000000000000TEST" }]) expect(readFile({ ...file, ...over }).hash).toBeUndefined();
});
