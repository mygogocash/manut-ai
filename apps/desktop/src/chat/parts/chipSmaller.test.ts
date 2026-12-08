// A picture over 20 MB becomes a chip that reads smaller and says so (item 324b); every other file's chip is as it was.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chipsFor, dropSmallerIfAnimated, withoutSmaller } from "./Attach";
import { IMAGE_SHRINK_BYTES } from "./imageShrink";

const encode = vi.fn();
vi.mock("./imageShrink", async (orig) => ({ ...(await orig<typeof import("./imageShrink")>()), browserEncode: (...a: unknown[]) => encode(...a) }));

const file = (name: string, size: number) => {
  const f = new File(["x"], name, { type: "image/png" });
  Object.defineProperty(f, "size", { value: size });
  return f;
};

// the suite runs in node, which has neither a FileReader nor object URLs: a stand-in reads any blob as one fixed base64 word
class StubReader {
  result = "data:application/octet-stream;base64,dGlueQ==";
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  error = null;
  readAsDataURL() {
    queueMicrotask(() => this.onload?.());
  }
}

beforeEach(() => {
  vi.stubGlobal("FileReader", StubReader);
  URL.createObjectURL = vi.fn(() => "blob:x");
});
afterEach(() => {
  encode.mockReset();
  vi.unstubAllGlobals();
});

describe("chips for big pictures", () => {
  it("marks a picture over 20 MB, and reads the smaller one", async () => {
    encode.mockResolvedValue(new Blob(["tiny"], { type: "image/png" }));
    const [big, exact, svg] = chipsFor([file("a.png", IMAGE_SHRINK_BYTES + 1), file("b.png", IMAGE_SHRINK_BYTES), file("c.svg", IMAGE_SHRINK_BYTES + 1)], 0);
    expect(big!.smaller).toBe(true);
    expect(exact!.smaller).toBeUndefined();
    expect(svg!.smaller).toBeUndefined();
    expect(await big!.read()).toBe("dGlueQ==");
    expect(encode).toHaveBeenCalledTimes(1);
  });

  it("a picture that cannot be made smaller fails its read, so the original is never sent", async () => {
    encode.mockResolvedValue(null);
    const [big] = chipsFor([file("a.png", IMAGE_SHRINK_BYTES + 1)], 0);
    await expect(big!.read()).rejects.toThrow();
  });

  it("a picture turned away for the count is not drawn smaller", () => {
    const [over] = chipsFor([file("a.png", IMAGE_SHRINK_BYTES + 1)], 20);
    expect(over!.reason).not.toBeNull();
    expect(over!.smaller).toBeUndefined();
  });
});

describe("an animated picture does not claim to go smaller (#710)", () => {
  const apngHead = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 8, 0x61, 0x63, 0x54, 0x4c, ...Array.from({ length: 12 }, () => 0)]);
  it("drops the claim for an animated file and keeps it for a still one", async () => {
    const still = file("a.png", IMAGE_SHRINK_BYTES + 1);
    const anim = new File([apngHead], "b.png", { type: "image/png" });
    Object.defineProperty(anim, "size", { value: IMAGE_SHRINK_BYTES + 1 });
    const made = chipsFor([still, anim], 0);
    const dropped: string[] = [];
    dropSmallerIfAnimated(made, [still, anim], (id) => dropped.push(id));
    await vi.waitFor(() => expect(dropped).toEqual([made[1]!.id]));
    const plain = withoutSmaller(made[1]!);
    expect(plain.smaller).toBeUndefined();
    expect(plain.readOriginal).toBeUndefined();
    expect(made[0]!.smaller).toBe(true);
  });
});
