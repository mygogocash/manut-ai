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
  it("cuts text and discards binary contents; only safe raster data addresses are images", () => {
    const file = readFile({ path: "a.txt", kind: "text", content: `token=•••• ${"x".repeat(300_000)}`, cut: false });
    expect(file.content.startsWith("token=•••• xx")).toBe(true);
    expect(file.cut).toBe(true);
    expect(file.content.length).toBe(256 * 1024);
    expect(readFile({ path: "a.bin", kind: "binary", content: "never drawn", cut: false }).content).toBe("");
    for (const content of ["https://outside/a.png", "data:image/svg+xml;base64,PHN2Zz4="]) expect(() => readFile({ path: "a.png", kind: "image", content, cut: false })).toThrow();
    expect(readSearch({ hits: [{ path: "src/a.ts", row: 4, text: "token=••••" }, { path: "../a", row: 1, text: "outside" }], cut: true }).hits).toEqual([{ path: "src/a.ts", row: 4, text: "token=••••" }]);
  });
  it("shows the shell's answer as it is: the shell masked it before it left, so nothing is masked twice (item 205)", () => {
    // what the shell sends for a file with a key on a classic Mac line (lane_files.rs's test of the same file): the key
    // masked, line ends kept, and no hash, since a masked view must never be saved over the file
    const sent = { path: "mac.yml", kind: "text", content: "name: shop\rpassword: ••••\rport: 1\r", cut: false, tracked: true };
    expect(readFile(sent)).toEqual(sent);
    const found = { hits: [{ path: "mac.yml", row: 1, text: "••••" }, { path: "notes.md", row: 2, text: "x\u2028y" }], cut: false };
    expect(readSearch(found)).toEqual(found);
  });
});
it("allows editing only a complete text view the shell gave a valid hash, which it gives no view it masked", () => {
  const file = { path: "a.txt", kind: "text", content: "plain", cut: false, tracked: true, hash: "a".repeat(64) };
  expect(readFile(file).hash).toBe(file.hash);
  for (const over of [{ cut: true }, { hash: "invalid" }, { kind: "binary" }, { content: "token=••••", hash: undefined }]) expect(readFile({ ...file, ...over }).hash).toBeUndefined();
});
