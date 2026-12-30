// Unit tests for the incremental streaming Markdown stabilizer and 40ms paint-frame coalescer.
import { describe, expect, it, vi } from "vitest";
import { createStreamCoalescer, stabilizeStreamingMarkdown, STREAM_PAINT_MS } from "../src/chat/streamMarkdown";

describe("stabilizeStreamingMarkdown", () => {
  it("flushes 100% of raw text verbatim when complete is true (zero dropped tail chars)", () => {
    const samples = [
      "Hello **unclosed bold",
      "Check [this link](https://example.com/path",
      "```ts\nconst x = 1;\n``",
      "| A | B |\n| --- |\n| 1 | 2",
      "สรุปยอดขายวันนี้มีรายละเอียดดังนี้ **ยอดรวม",
    ];
    for (const raw of samples) {
      expect(stabilizeStreamingMarkdown(raw, true)).toBe(raw);
    }
  });

  it("holds back incomplete fence openers and partial closing fences while streaming open fence bodies smoothly", () => {
    expect(stabilizeStreamingMarkdown("Look:\n`", false)).toBe("Look:");
    expect(stabilizeStreamingMarkdown("Look:\n``", false)).toBe("Look:");
    expect(stabilizeStreamingMarkdown("Look:\n```ts", false)).toBe("Look:");

    // Once the opening fence line has a newline, code lines stream cleanly inside a synthesized closing fence.
    const body = stabilizeStreamingMarkdown("Look:\n```ts\nconst x = 1;", false);
    expect(body).toContain("const x = 1;");
    expect(body.endsWith("\n```")).toBe(true);

    // Partial closing fence line (`` at end of open fence) is held back cleanly instead of showing raw backticks.
    const closing = stabilizeStreamingMarkdown("Look:\n```ts\nconst x = 1;\n``", false);
    expect(closing).toBe("Look:\n```ts\nconst x = 1;\n```");

    // Once closed, no extra fence is appended.
    const done = stabilizeStreamingMarkdown("Look:\n```ts\nconst x = 1;\n```\nAll set.", false);
    expect(done).toBe("Look:\n```ts\nconst x = 1;\n```\nAll set.");
  });

  it("holds back incomplete GFM table headers and partial trailing table rows without disturbing ordinary prose with pipes", () => {
    // Incomplete table header (no delimiter row yet)
    expect(stabilizeStreamingMarkdown("Summary:\n\n| Item | Price |", false)).toBe("Summary:\n");
    // Incomplete delimiter row
    expect(stabilizeStreamingMarkdown("Summary:\n\n| Item | Price |\n| ---", false)).toBe("Summary:\n");
    // Complete table header + complete row + incomplete trailing row: completed row shows, partial trailing row waits
    const partialRow = stabilizeStreamingMarkdown(
      "Summary:\n\n| Item | Price |\n| --- | --- |\n| Rice | 48 |\n| Eggs",
      false,
    );
    expect(partialRow).toBe("Summary:\n\n| Item | Price |\n| --- | --- |\n| Rice | 48 |");
    // Once the trailing row ends with a pipe (or newline), it renders immediately
    const fullRow = stabilizeStreamingMarkdown(
      "Summary:\n\n| Item | Price |\n| --- | --- |\n| Rice | 48 |\n| Eggs | 5 |",
      false,
    );
    expect(fullRow).toBe("Summary:\n\n| Item | Price |\n| --- | --- |\n| Rice | 48 |\n| Eggs | 5 |");
    // Ordinary prose containing a pipe is NOT held back
    expect(stabilizeStreamingMarkdown("Choose A | B right now", false)).toBe("Choose A | B right now");
  });

  it("holds back dangling unclosed inline tokens ([label](url, **, ~~, `) and streams Thai prose without newlines smoothly", () => {
    expect(stabilizeStreamingMarkdown("See [docs](https://manut.ai/help", false)).toBe("See ");
    expect(stabilizeStreamingMarkdown("See [docs]", false)).toBe("See ");
    expect(stabilizeStreamingMarkdown("Total is **120", false)).toBe("Total is ");
    expect(stabilizeStreamingMarkdown("Old price ~~99", false)).toBe("Old price ");
    expect(stabilizeStreamingMarkdown("Run `pnpm test", false)).toBe("Run ");
    expect(stabilizeStreamingMarkdown("Note *", false)).toBe("Note ");
    expect(stabilizeStreamingMarkdown("Approx ~", false)).toBe("Approx ");

    // Closed inline tokens stream immediately
    expect(stabilizeStreamingMarkdown("Total is **120** baht.", false)).toBe("Total is **120** baht.");
    expect(stabilizeStreamingMarkdown("See [docs](https://manut.ai/help) now.", false)).toBe(
      "See [docs](https://manut.ai/help) now.",
    );

    // Thai single-paragraph streaming without newlines renders progressively without dropping words
    const thai = "วันนี้ยอดขายรวมอยู่ที่ 12,450 บาท เพิ่มขึ้นจากเมื่อวาน 8 เปอร์เซ็นต์";
    for (let i = 1; i <= thai.length; i += 5) {
      expect(stabilizeStreamingMarkdown(thai.slice(0, i), false)).toBe(thai.slice(0, i));
    }
  });

  it("stays strictly linear-time on pathological table separators and repeated unclosed brackets (no ReDoS)", () => {
    const t0 = performance.now();
    const tableAttack = `| A | B |\n${" ".repeat(5_000)}x`;
    expect(stabilizeStreamingMarkdown(tableAttack, false)).toBe(tableAttack);

    const bracketAttack = "[".repeat(10_000);
    expect(stabilizeStreamingMarkdown(bracketAttack, false)).toBe(bracketAttack);

    const trailingCloseBracketAttack = `${"[".repeat(10_000)}]x`;
    expect(stabilizeStreamingMarkdown(trailingCloseBracketAttack, false)).toBe(trailingCloseBracketAttack);

    // Tilde and 4-backtick closing fences with trailing spaces/tabs close cleanly without RegExp allocation per line.
    const tildeFence = "Start\n~~~~js\nconst a = 1;\n~~~~  \t\nDone";
    expect(stabilizeStreamingMarkdown(tildeFence, false)).toBe(tildeFence);
    const unclosedLongFence = "Start\n````\n```\nstill inside";
    expect(stabilizeStreamingMarkdown(unclosedLongFence, false)).toBe("Start\n````\n```\nstill inside\n````");

    expect(performance.now() - t0).toBeLessThan(250);
  });
});

describe("createStreamCoalescer", () => {
  it("coalesces rapid token deltas into ~40ms paint updates and supports flushNow and cancel", () => {
    vi.useFakeTimers();
    try {
      const flushes: string[] = [];
      let clock = 0;
      const coalescer = createStreamCoalescer((text) => flushes.push(text), {
        intervalMs: STREAM_PAINT_MS,
        now: () => clock,
      });

      // Rapid burst of 10 deltas within 10ms should produce only 1 scheduled paint after ~40ms.
      for (let i = 1; i <= 10; i += 1) {
        clock += 1;
        coalescer.push(`chunk-${i}`);
      }
      expect(flushes).toEqual([]);

      clock += STREAM_PAINT_MS;
      vi.advanceTimersByTime(STREAM_PAINT_MS + 5);
      expect(flushes).toEqual(["chunk-10"]);

      // flushNow immediately delivers any pending text without waiting for the timer.
      clock += 5;
      coalescer.push("chunk-11");
      coalescer.flushNow();
      expect(flushes).toEqual(["chunk-10", "chunk-11"]);

      // cancel drops pending buffered output cleanly.
      clock += 5;
      coalescer.push("chunk-12");
      coalescer.cancel();
      clock += 100;
      vi.advanceTimersByTime(100);
      expect(flushes).toEqual(["chunk-10", "chunk-11"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
