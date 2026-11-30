// engine-image.ts: the image add-on's limits, and attach/detach against a real, unopened xterm with the real add-on
// (it changes the terminal's size-report switches; drawing is checked on a page by e2e/term-images.spec.ts).
import { Terminal } from "@xterm/xterm";
import { ImageAddon } from "@xterm/addon-image";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IMAGE_SEQUENCE_BYTES, IMAGE_STORAGE_MB, attachImages, detachImages, drawsImages, holdsPicture, imageBytes, imageOptions, loadImages, resetImageLoad, virtualImages } from "./engine-image";


afterEach(() => {
  resetImageLoad();
  vi.unstubAllGlobals();
});

describe("engine-image", () => {
  it("keeps 32 MB of pictures per terminal, one picture no larger than that, and every protocol on", () => {
    expect(IMAGE_STORAGE_MB).toBe(32);
    expect(imageOptions()).toEqual({
      storageLimit: 32,
      pixelLimit: 8_000_000,
      sixelSupport: true,
      sixelSizeLimit: IMAGE_SEQUENCE_BYTES,
      iipSupport: true,
      iipSizeLimit: IMAGE_SEQUENCE_BYTES,
      kittySupport: true,
      kittySizeLimit: IMAGE_SEQUENCE_BYTES,
    });
    // the add-on's own defaults are larger (128 MB, 4096x4096): these are ours, not its
    expect(imageOptions().pixelLimit! * 4).toBeLessThanOrEqual(IMAGE_STORAGE_MB * 1_000_000);
  });

  it("loads the chunk once, and tries again after a failed load", async () => {
    let calls = 0;
    const fail = () => {
      calls++;
      return Promise.reject(new Error("offline"));
    };
    await expect(loadImages(fail)).rejects.toThrow("offline");
    const ok = () => {
      calls++;
      return Promise.resolve({ ImageAddon });
    };
    expect(await loadImages(ok)).toBe(ImageAddon);
    expect(await loadImages(ok)).toBe(ImageAddon);
    expect(calls).toBe(2);
  });

  // drawing needs a canvas (a page): e2e/term-images.spec.ts feeds real pictures to a terminal on the page
  it("attaches once per terminal, and detaching drops its pictures", () => {
    const t = new Terminal({ cols: 20, rows: 5, allowProposedApi: true });
    expect(drawsImages(t)).toBe(false);
    expect(attachImages(t, ImageAddon)).toBe(true);
    expect(drawsImages(t)).toBe(true);
    expect(attachImages(t, ImageAddon)).toBe(true);
    expect(imageBytes(t)).toBe(0);
    detachImages(t);
    expect(drawsImages(t)).toBe(false);
    detachImages(t); // twice is nothing
    t.dispose();
  });

  it("puts the size reports back as they were when the add-on goes", () => {
    const t = new Terminal({ cols: 20, rows: 5, allowProposedApi: true });
    expect(t.options.windowOptions?.getCellSizePixels).toBeFalsy();
    attachImages(t, ImageAddon);
    expect(t.options.windowOptions?.getCellSizePixels).toBe(true);
    // another terminal, made while this one draws pictures, does not get them on
    const other = new Terminal({ cols: 20, rows: 5, allowProposedApi: true });
    expect(other.options.windowOptions?.getCellSizePixels).toBeFalsy();
    detachImages(t);
    expect(t.options.windowOptions?.getCellSizePixels).toBeFalsy();
    t.dispose();
    other.dispose();
  });

  it("an add-on that will not start leaves the terminal without pictures and says so", () => {
    const t = new Terminal({ cols: 20, rows: 5, allowProposedApi: true });
    class Broken extends ImageAddon {
      override activate(): void {
        throw new Error("no canvas");
      }
    }
    expect(attachImages(t, Broken)).toBe(false);
    expect(drawsImages(t)).toBe(false);
    t.dispose();
  });
});

// holdsPicture: whether a picture a program placed is still in the scrollback (item 163i). Decoding a picture needs a canvas,
// which a page has and these tests do not, so a picture is handed to the add-on's own store as a size (the store reads only a
// picture's width and height); its tiles in the cells, its end marker and the eviction when that marker's row is trimmed are
// the real add-on's.
describe("holdsPicture", () => {
  class Probe extends ImageAddon {
    static taken: Probe | null = null;
    constructor(o?: ConstructorParameters<typeof ImageAddon>[0]) {
      super(o);
      Probe.taken = this;
    }
  }
  const small = () => new Terminal({ cols: 20, rows: 5, scrollback: 10, allowProposedApi: true });
  const write = (t: Terminal, data: string) => new Promise<void>((done) => t.write(data, done));
  /** A picture 2 cells wide and 2 rows high (the add-on's default cell is 7 by 14 pixels), kept at the cursor. */
  const place = (): void => {
    const store = (Probe.taken as unknown as { _storage: { addImage(img: { width: number; height: number }, o: object): number } })._storage;
    store.addImage({ width: 14, height: 28 }, { scrolling: true, layer: "top", zIndex: 0, cursorPos: "vt340" });
  };
  const KITTY_VIRTUAL = "\x1b_Ga=T,U=1,i=7,f=32,s=1,v=1;AAAAAA\x1b\\";
  const CELL = String.fromCodePoint(0x10eeee);

  it("holds nothing with pictures off, and with pictures on while none was placed (the default)", () => {
    const t = small();
    expect(holdsPicture(t)).toBe(false);
    expect(attachImages(t, Probe)).toBe(true);
    expect(drawsImages(t)).toBe(true);
    expect(holdsPicture(t)).toBe(false);
    t.dispose();
  });

  it("holds a picture once one is placed, and stops holding it when its rows have scrolled out of the scrollback", async () => {
    vi.stubGlobal("window", globalThis); // the add-on reads window.ImageBitmap when it drops a picture
    const t = small();
    attachImages(t, Probe);
    await write(t, "before\r\n");
    place();
    expect(imageBytes(t)).toBeGreaterThan(0);
    expect(holdsPicture(t)).toBe(true);
    // the picture's rows move up with the text and stay in the scrollback while it has room
    await write(t, "after\r\n".repeat(8));
    expect(holdsPicture(t)).toBe(true);
    await write(t, "later\r\n".repeat(40));
    expect(imageBytes(t)).toBe(0);
    expect(holdsPicture(t)).toBe(false);
    t.dispose();
  });

  it("holds nothing once pictures are turned off, whatever was placed", async () => {
    vi.stubGlobal("window", globalThis);
    const t = small();
    attachImages(t, Probe);
    place();
    expect(holdsPicture(t)).toBe(true);
    detachImages(t);
    expect(holdsPicture(t)).toBe(false);
    t.dispose();
  });

  it("tells each placed picture to the one who asked, the add-on's and a Kitty virtual placement's command", async () => {
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    const t = small();
    const placed = vi.fn();
    attachImages(t, Probe, false, placed);
    expect(placed).not.toHaveBeenCalled();
    place();
    expect(placed).toHaveBeenCalledTimes(1);
    await write(t, KITTY_VIRTUAL);
    expect(placed).toHaveBeenCalledTimes(2);
    // a delete or a query is not a placement
    await write(t, "\x1b_Ga=d\x1b\\\x1b_Ga=q,i=1,s=1,v=1,f=24;AAAA\x1b\\");
    expect(placed).toHaveBeenCalledTimes(2);
    t.dispose();
  });

  it("holds a Kitty virtual placement while its placeholder cells are in the buffers, and not once they have scrolled out", async () => {
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    const t = small();
    attachImages(t, Probe);
    expect(virtualImages(t)).not.toBeNull();
    // the command alone (its picture still decoding, here never) prints nothing that a copy would show wrongly
    await write(t, KITTY_VIRTUAL);
    expect(virtualImages(t)!.seen).toBe(true);
    expect(holdsPicture(t)).toBe(false);
    await write(t, `row ${CELL}\u0305\u0305\r\n`);
    expect(holdsPicture(t)).toBe(true);
    await write(t, "later\r\n".repeat(40));
    expect(holdsPicture(t)).toBe(false);
    // and the second screen counts too
    await write(t, `\x1b[?1049h${CELL}`);
    expect(holdsPicture(t)).toBe(true);
    await write(t, "\x1b[?1049l");
    expect(holdsPicture(t)).toBe(false);
    t.dispose();
  });

  it("holds a Kitty virtual picture the store keeps, with no placeholder printed yet", () => {
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    const t = small();
    attachImages(t, Probe);
    const v = virtualImages(t)!;
    v.store.put({ id: 3, picture: { width: 4, height: 4 } as never, bytes: 64, cols: 0, rows: 0 });
    expect(holdsPicture(t)).toBe(true);
    v.store.clear();
    expect(holdsPicture(t)).toBe(false);
    t.dispose();
  });

  it("counts a store it cannot read as holding a picture, never as free, so such a terminal is never copied", () => {
    const t = small();
    attachImages(t, Probe);
    const addon = Probe.taken!;
    expect(holdsPicture(t)).toBe(false);
    // The add-on's store stops answering (another add-on version, say). Not knowing must keep the terminal in main: a copy
    // that turned out to have a picture would lose it. Only this instance's getter fails, after the attach has read it.
    Object.defineProperty(addon, "storageUsage", { configurable: true, get: () => { throw new Error("unreadable"); } });
    expect(holdsPicture(t)).toBe(true);
    // the prototype's getter again, so disposing reads a working store
    delete (addon as { storageUsage?: number }).storageUsage;
    expect(holdsPicture(t)).toBe(false);
    t.dispose();
  });
});
