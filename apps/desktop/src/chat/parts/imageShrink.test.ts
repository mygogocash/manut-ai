import { describe, expect, it, vi } from "vitest";
import { ANIM_SCAN_BYTES, IMAGE_SHRINK_BYTES, SHRINK_TRIES, animatedHead, firstScale, goesSmaller, shrinkImage, shrinkType } from "./imageShrink";

// a stand-in for a file whose first bytes are `head` (a still picture's are none of the animation marks)
const big = (name: string, size = IMAGE_SHRINK_BYTES + 1, head = new Uint8Array(0)) =>
  ({ name, size, slice: (a: number, b: number) => ({ arrayBuffer: async () => head.slice(a, b).buffer }) }) as unknown as File;
const bytes = (...parts: (string | number[])[]) => Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const chunk = (type: string, len: number) => [0, 0, 0, len, ...bytes(type), ...Array.from({ length: len + 4 }, () => 0)];
const PNG = [0x89, ...bytes("PNG"), 13, 10, 26, 10];
const ihdr = chunk("IHDR", 13);
const blob = (size: number, type = "image/png") => ({ size, type }) as Blob;

describe("which pictures go smaller", () => {
  it("only a raster picture over 20 MB, at the limit plus one", () => {
    expect(goesSmaller("a.png", IMAGE_SHRINK_BYTES)).toBe(false);
    expect(goesSmaller("a.png", IMAGE_SHRINK_BYTES + 1)).toBe(true);
    for (const n of ["a.JPG", "a.jpeg", "a.webp"]) expect(goesSmaller(n, IMAGE_SHRINK_BYTES + 1), n).toBe(true);
    for (const n of ["a.bmp", "a.tif", "a.tiff", "a.svg", "a.gif", "a.ico", "a.pdf", "a.mp4", "a"]) expect(goesSmaller(n, IMAGE_SHRINK_BYTES + 1), n).toBe(false);
  });

  it("writes the type the extension names", () => {
    expect(shrinkType("a.jpg")).toBe("image/jpeg");
    expect(shrinkType("a.webp")).toBe("image/webp");
    expect(shrinkType("a.png")).toBe("image/png");
  });
});

describe("shrinkImage", () => {
  it("starts at the square root of what is over, and keeps the first result that fits", async () => {
    const size = IMAGE_SHRINK_BYTES * 4;
    expect(firstScale(size)).toBeCloseTo(Math.sqrt(0.2), 5);
    const encode = vi.fn().mockResolvedValue(blob(1000));
    const out = await shrinkImage(big("a.png", size), encode, "failed");
    expect(out.size).toBe(1000);
    expect(encode).toHaveBeenCalledTimes(1);
    expect(encode.mock.calls[0]![1]).toBeCloseTo(firstScale(size), 5);
    expect(encode.mock.calls[0]![2]).toBe("image/png");
  });

  it("tries again at a smaller scale while the result is still over, then gives up without sending the original", async () => {
    const encode = vi.fn().mockResolvedValue(blob(IMAGE_SHRINK_BYTES + 1));
    await expect(shrinkImage(big("a.png"), encode, "failed")).rejects.toThrow("failed");
    expect(encode).toHaveBeenCalledTimes(SHRINK_TRIES);
    const scales = encode.mock.calls.map((c) => c[1] as number);
    expect(scales.every((s, i) => i === 0 || s < scales[i - 1]!)).toBe(true);
  });

  it("succeeds on a later try", async () => {
    const encode = vi.fn().mockResolvedValueOnce(blob(IMAGE_SHRINK_BYTES + 1, "image/jpeg")).mockResolvedValueOnce(blob(IMAGE_SHRINK_BYTES, "image/jpeg"));
    expect((await shrinkImage(big("a.jpg"), encode, "failed")).size).toBe(IMAGE_SHRINK_BYTES);
    expect(encode).toHaveBeenCalledTimes(2);
  });

  it("turns a rejected conversion into the translated failure", async () => {
    await expect(shrinkImage(big("a.png"), async () => Promise.reject(new Error("The source image could not be decoded.")), "failed")).rejects.toThrow("failed");
  });

  it("refuses a result of another type than the one asked for (a browser that cannot write webp hands back png)", async () => {
    const encode = vi.fn().mockResolvedValue({ size: 10, type: "image/png" });
    await expect(shrinkImage(big("a.webp"), encode, "failed")).rejects.toThrow("failed");
    expect(encode).toHaveBeenCalledTimes(1);
  });

  it("fails when the browser cannot draw it", async () => {
    await expect(shrinkImage(big("a.png"), async () => null, "failed")).rejects.toThrow("failed");
  });

  it("sends an animated png or webp whole, never one drawn frame", async () => {
    const apng = bytes(PNG, ihdr, chunk("acTL", 8), chunk("IDAT", 4));
    const webp = bytes("RIFF", [0, 0, 0, 0], "WEBPVP8X", [10, 0, 0, 0, 0x12, 0, 0, 0]);
    for (const f of [big("a.png", IMAGE_SHRINK_BYTES + 1, apng), big("a.webp", IMAGE_SHRINK_BYTES + 1, webp)]) {
      const encode = vi.fn();
      expect(await shrinkImage(f, encode, "failed")).toBe(f);
      expect(encode).not.toHaveBeenCalled();
    }
  });
});

describe("animatedHead", () => {
  it("finds the apng chunk before the pixels, and only there", () => {
    expect(animatedHead(bytes(PNG, ihdr, chunk("acTL", 8), chunk("IDAT", 4)))).toBe(true);
    expect(animatedHead(bytes(PNG, ihdr, chunk("IDAT", 4), chunk("acTL", 8)))).toBe(false);
    expect(animatedHead(bytes(PNG, ihdr, chunk("IDAT", 4)))).toBe(false);
  });

  it("reads the webp animation flag, and nothing else as animated", () => {
    expect(animatedHead(bytes("RIFF", [0, 0, 0, 0], "WEBPVP8X", [10, 0, 0, 0, 0x02, 0, 0, 0]))).toBe(true);
    expect(animatedHead(bytes("RIFF", [0, 0, 0, 0], "WEBPVP8X", [10, 0, 0, 0, 0x10, 0, 0, 0]))).toBe(false);
    expect(animatedHead(bytes("RIFF", [0, 0, 0, 0], "WEBPVP8 ", [10, 0, 0, 0, 0x02, 0, 0, 0]))).toBe(false);
    expect(animatedHead(new Uint8Array(0))).toBe(false);
    expect(animatedHead(bytes("GIF89a"))).toBe(false);
    expect(ANIM_SCAN_BYTES).toBe(256 * 1024);
  });
});
