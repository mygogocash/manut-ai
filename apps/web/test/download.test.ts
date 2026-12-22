import { describe, expect, it, vi } from "vitest";
import { downloadText, exportFileName, REVOKE_AFTER_MS } from "../src/ops/download";
import { captureDownloads } from "./helpers";

const AT = "2026-11-23T03:00:00Z";

describe("the export's file name", () => {
  it("is the workspace's name and the export's day on the workspace's calendar", () => {
    expect(exportFileName("Northlight Studio", "shop_northlight", AT)).toBe("northlight-studio-export-2026-11-23.json");
    // 00:30 on 24 November in Bangkok is still 23 November in UTC.
    expect(exportFileName("Northlight Studio", "shop_northlight", "2026-11-23T17:30:00Z")).toBe(
      "northlight-studio-export-2026-11-24.json",
    );
  });

  it("keeps letters in any script, turns everything else into dashes, and falls back to the workspace's id", () => {
    expect(exportFileName("สตูดิโอนอร์ทไลท์", "shop_x", AT)).toBe("สตูดิโอนอร์ทไลท์-export-2026-11-23.json");
    expect(exportFileName("  Willow Tutoring & Co. / 2 ", "shop_x", AT)).toBe("willow-tutoring-co-2-export-2026-11-23.json");
    expect(exportFileName("!!!", "pilot:6f1c-22aa", AT)).toBe("pilot-6f1c-22aa-export-2026-11-23.json");
    expect(exportFileName("x".repeat(300), "shop_x", AT)).toBe(`${"x".repeat(50)}-export-2026-11-23.json`);
  });

  it("uses the day it is now when the export carries no time it can read", () => {
    expect(exportFileName("Northlight Studio", "shop_northlight", "", Date.parse(AT))).toBe(
      "northlight-studio-export-2026-11-23.json",
    );
  });
});

describe("downloading a file", () => {
  it("hands the text to the browser under the file's name, then lets the object URL go", async () => {
    const { blobs, revoked, downloads } = captureDownloads();
    vi.useFakeTimers();

    downloadText("northlight-studio-export-2026-11-23.json", '{"tenant":"shop_northlight"}', "application/json");

    expect(downloads).toEqual([
      { name: "northlight-studio-export-2026-11-23.json", href: "blob:https://web.test/download-1", attached: true },
    ]);
    expect(document.querySelector("a")).toBeNull();
    expect(revoked).toEqual([]);
    vi.advanceTimersByTime(REVOKE_AFTER_MS);
    expect(revoked).toEqual(["blob:https://web.test/download-1"]);

    vi.useRealTimers();
    expect(blobs[0]!.type).toBe("application/json");
    expect(await blobs[0]!.text()).toBe('{"tenant":"shop_northlight"}');
  });
});
