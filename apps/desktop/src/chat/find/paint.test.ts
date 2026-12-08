// Range resolution in chat/find/paint.ts: binary search over sorted segments must match a linear scan
// for single-segment, multi-segment, boundary, zero-length, inverted, empty, and disconnected inputs.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Block } from "./read";
import { rangeOf } from "./paint";

type FakeNode = { nodeType: number; data: string; isConnected: boolean };
type FakeRange = { startContainer: FakeNode | null; startOffset: number; endContainer: FakeNode | null; endOffset: number };

function stubDomRanges() {
  vi.stubGlobal("document", {
    createRange() {
      const r: FakeRange & {
        setStart: (n: FakeNode, o: number) => void;
        setEnd: (n: FakeNode, o: number) => void;
      } = {
        startContainer: null,
        startOffset: 0,
        endContainer: null,
        endOffset: 0,
        setStart(n, o) {
          this.startContainer = n;
          this.startOffset = o;
        },
        setEnd(n, o) {
          this.endContainer = n;
          this.endOffset = o;
        },
      };
      return r;
    },
  });
}

function makeBlock(parts: string[], disconnectedAt?: number): Block {
  let pos = 0;
  const segs = parts.map((data, i) => {
    const start = pos;
    pos += data.length;
    return {
      node: { nodeType: 3, data, isConnected: disconnectedAt !== i },
      start,
      end: pos,
    };
  });
  return { key: "row:0", text: parts.join(""), segs, fold: null };
}

afterEach(() => vi.unstubAllGlobals());

describe("rangeOf", () => {
  it("resolves single-segment, multi-segment, and exact boundary matches", () => {
    stubDomRanges();
    const block = makeBlock(["hello ", "world", " again"]);
    // Inside first segment.
    const r1 = rangeOf(block, 1, 5) as unknown as FakeRange;
    expect(r1.startContainer).toBe(block.segs[0]!.node);
    expect(r1.startOffset).toBe(1);
    expect(r1.endContainer).toBe(block.segs[0]!.node);
    expect(r1.endOffset).toBe(5);

    // Exact segment boundaries (second segment: 6..11).
    const r2 = rangeOf(block, 6, 11) as unknown as FakeRange;
    expect(r2.startContainer).toBe(block.segs[1]!.node);
    expect(r2.startOffset).toBe(0);
    expect(r2.endContainer).toBe(block.segs[1]!.node);
    expect(r2.endOffset).toBe(5);

    // Spanning all three segments.
    const r3 = rangeOf(block, 3, 15) as unknown as FakeRange;
    expect(r3.startContainer).toBe(block.segs[0]!.node);
    expect(r3.startOffset).toBe(3);
    expect(r3.endContainer).toBe(block.segs[2]!.node);
    expect(r3.endOffset).toBe(4);
  });

  it("handles empty blocks, out-of-range offsets, inverted ranges, zero-length segments, and detached nodes", () => {
    stubDomRanges();
    const empty: Block = { key: "empty:0", text: "", segs: [], fold: null };
    expect(rangeOf(empty, 0, 1)).toBeNull();

    const block = makeBlock(["abc", "", "def"]);
    expect(rangeOf(block, 6, 8)).toBeNull();
    expect(rangeOf(block, 0, 0)).toBeNull();
    expect(rangeOf(block, 5, 2)).toBeNull();
    // Skips the zero-length middle segment cleanly.
    const hit = rangeOf(block, 3, 6) as unknown as FakeRange;
    expect(hit.startContainer).toBe(block.segs[2]!.node);
    expect(hit.startOffset).toBe(0);
    expect(hit.endContainer).toBe(block.segs[2]!.node);
    expect(hit.endOffset).toBe(3);

    const detached = makeBlock(["abc", "def"], 1);
    expect(rangeOf(detached, 1, 5)).toBeNull();
  });

  it("matches every segment offset in a 600-segment block", () => {
    stubDomRanges();
    const parts = Array.from({ length: 600 }, (_, i) => `seg${String(i).padStart(3, "0")}`);
    const block = makeBlock(parts);
    for (let i = 0; i < parts.length; i++) {
      const start = i * 6 + 1;
      const end = Math.min(block.text.length, i * 6 + 9);
      const r = rangeOf(block, start, end) as unknown as FakeRange;
      expect(r).not.toBeNull();
      expect(r.startContainer).toBe(block.segs[i]!.node);
      expect(r.startOffset).toBe(1);
      const expectedEndSeg = i + 1 < parts.length ? i + 1 : i;
      expect(r.endContainer).toBe(block.segs[expectedEndSeg]!.node);
      expect(r.endOffset).toBe(end - block.segs[expectedEndSeg]!.start);
    }
  });
});
