import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { APP_VERSION } from "../src/version";

describe("the version Settings shows", () => {
  it("is the one the app is built with", () => {
    const conf = JSON.parse(readFileSync(resolve(__dirname, "../src-tauri/tauri.conf.json"), "utf8")) as { version: string };
    expect(APP_VERSION).toBe(conf.version);
  });
});
