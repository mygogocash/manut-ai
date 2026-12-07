import { describe, expect, it } from "vitest";
import { exportFileName } from "../src/ops/download";
import { matchRoute } from "../src/router";

describe("web ReDoS guards on adversarial 50k+ inputs", () => {
  it("matches routes with 50k slashes in linear time", () => {
    matchRoute("/app/");
    const evil = `${"/".repeat(50_000)}a`;
    const started = performance.now();
    expect(matchRoute(evil)).toEqual({ name: "notFound" });
    expect(performance.now() - started).toBeLessThan(25);
    expect(matchRoute("/app///")).toEqual({ name: "app" });
    expect(matchRoute("////")).toEqual({ name: "home" });
  });

  it("builds export filenames from 50k dashes in linear time", () => {
    exportFileName("Northlight Studio", "t1", "2026-11-23T00:00:00Z");
    const evil = `a${"-".repeat(50_000)}!`;
    const started = performance.now();
    expect(exportFileName(evil, "t1", "2026-11-23T00:00:00Z")).toBe("a-export-2026-11-23.json");
    expect(performance.now() - started).toBeLessThan(25);
  });
});
