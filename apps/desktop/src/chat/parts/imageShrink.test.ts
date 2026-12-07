import { describe, expect, it, vi } from "vitest";
import { IMAGE_SHRINK_BYTES, SHRINK_TRIES, firstScale, goesSmaller, shrinkImage, shrinkType } from "./imageShrink";

const big = (name: string, size = IMAGE_SHRINK_BYTES + 1) => ({ name, size }) as File;
const blob = (size: number) => ({ size }) as Blob;

describe("which pictures go smaller", () => {
  it("only a raster picture over 20 MB, at the limit plus one", () => {
    expect(goesSmaller("a.png", IMAGE_SHRINK_BYTES)).toBe(false);
    expect(goesSmaller("a.png", IMAGE_SHRINK_BYTES + 1)).toBe(true);
    for (const n of ["a.JPG", "a.jpeg", "a.webp", "a.bmp"]) expect(goesSmaller(n, IMAGE_SHRINK_BYTES + 1), n).toBe(true);
    for (const n of ["a.svg", "a.gif", "a.ico", "a.pdf", "a.mp4", "a"]) expect(goesSmaller(n, IMAGE_SHRINK_BYTES + 1), n).toBe(false);
  });

  it("writes the type the extension names", () => {
    expect(shrinkType("a.jpg")).toBe("image/jpeg");
    expect(shrinkType("a.webp")).toBe("image/webp");
    expect(shrinkType("a.bmp")).toBe("image/png");
  });
});

describe("shrinkImage", () => {
  it("starts at the square root of what is over, and keeps the first result that fits", async () => {
    const size = IMAGE_SHRINK_BYTES * 4;
    expect(firstScale(size)).toBeCloseTo(Math.sqrt(0.2), 5);
    const encode = vi.fn().mockResolvedValue(blob(1000));
    const out = await shrinkImage(big("a.png", size), encode);
    expect(out.size).toBe(1000);
    expect(encode).toHaveBeenCalledTimes(1);
    expect(encode.mock.calls[0]![1]).toBeCloseTo(firstScale(size), 5);
    expect(encode.mock.calls[0]![2]).toBe("image/png");
  });

  it("tries again at a smaller scale while the result is still over, then gives up without sending the original", async () => {
    const encode = vi.fn().mockResolvedValue(blob(IMAGE_SHRINK_BYTES + 1));
    await expect(shrinkImage(big("a.png"), encode)).rejects.toThrow();
    expect(encode).toHaveBeenCalledTimes(SHRINK_TRIES);
    const scales = encode.mock.calls.map((c) => c[1] as number);
    expect(scales.every((s, i) => i === 0 || s < scales[i - 1]!)).toBe(true);
  });

  it("succeeds on a later try", async () => {
    const encode = vi.fn().mockResolvedValueOnce(blob(IMAGE_SHRINK_BYTES + 1)).mockResolvedValueOnce(blob(IMAGE_SHRINK_BYTES));
    expect((await shrinkImage(big("a.jpg"), encode)).size).toBe(IMAGE_SHRINK_BYTES);
    expect(encode).toHaveBeenCalledTimes(2);
  });

  it("fails when the browser cannot draw it", async () => {
    await expect(shrinkImage(big("a.png"), async () => null)).rejects.toThrow();
  });
});
