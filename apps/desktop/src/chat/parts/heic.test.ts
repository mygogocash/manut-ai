import { describe, expect, it } from "vitest";
import { drawnSize, isHeicFile } from "./heic";

describe("heic (item 238j4)", () => {
  it("tells a HEIC or HEIF picture by its extension or the type the system names", () => {
    expect(isHeicFile("IMG_0001.HEIC")).toBe(true);
    expect(isHeicFile("a.heif")).toBe(true);
    expect(isHeicFile("pasted", "image/heic")).toBe(true);
    expect(isHeicFile("pasted", "image/heif")).toBe(true);
    expect(isHeicFile("a.jpg", "image/jpeg")).toBe(false);
    expect(isHeicFile("heic")).toBe(false);
    expect(isHeicFile("notes.txt")).toBe(false);
  });

  it("draws a picture at its own size, and shrinks one past 4,096 px on its long edge so the API's 8,000 px limit never refuses a phone photo", () => {
    expect(drawnSize(1200, 800)).toEqual({ width: 1200, height: 800 });
    expect(drawnSize(4096, 100)).toEqual({ width: 4096, height: 100 });
    expect(drawnSize(8192, 4096)).toEqual({ width: 4096, height: 2048 });
    expect(drawnSize(3000, 12000)).toEqual({ width: 1024, height: 4096 });
    // never nothing: a sliver stays one pixel wide
    expect(drawnSize(1, 40000)).toEqual({ width: 1, height: 4096 });
  });
});
