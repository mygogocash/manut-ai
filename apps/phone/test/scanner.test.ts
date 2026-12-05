// The page's side of the scanner plugin (src/scanner.ts, item 347), against a stand-in for the Swift plugin: the three
// answers, the abort, and the one place a scanned text is read.
import { describe, expect, it } from "vitest";
import { encodePairingOffer, newPairingOffer, pairingLink } from "@manut/remote-channel";
import { nativeScanner, pairingFromScan, type PluginCall } from "../src/scanner";

function fakePlugin(answer: unknown, hold = false) {
  const calls: string[] = [];
  let release: (value: unknown) => void = () => undefined;
  const call: PluginCall = (command) => {
    calls.push(command);
    if (command.endsWith("|dismiss")) {
      release({ cancelled: true });
      return Promise.resolve(undefined);
    }
    if (answer instanceof Error) return Promise.reject(answer);
    if (hold) return new Promise((resolve) => (release = resolve));
    return Promise.resolve(answer);
  };
  return { calls, call };
}

const offer = newPairingOffer("A".repeat(43));
const LINK = pairingLink("https://manut.xyz/mac", offer);

describe("the camera reader", () => {
  it("answers the text of a code", async () => {
    const plugin = fakePlugin({ text: "hello" });
    expect(await nativeScanner(plugin.call, true).scan()).toEqual({ text: "hello" });
    expect(plugin.calls).toEqual(["plugin:manut-scanner|scan"]);
  });

  it("answers cancelled and refused as the plugin says them", async () => {
    expect(await nativeScanner(fakePlugin({ cancelled: true }).call, true).scan()).toEqual({ cancelled: true });
    expect(await nativeScanner(fakePlugin({ refused: true }).call, true).scan()).toEqual({ refused: true });
  });

  it("reads anything else, or a failed plugin, as cancelled", async () => {
    for (const answer of [undefined, null, {}, { text: 5 }, "x", new Error("no plugin")]) {
      expect(await nativeScanner(fakePlugin(answer).call, true).scan()).toEqual({ cancelled: true });
    }
  });

  it("is unavailable, and never calls the plugin, outside the app", async () => {
    const plugin = fakePlugin({ text: "x" });
    const scanner = nativeScanner(plugin.call, false);
    expect(scanner.available).toBe(false);
    expect(await scanner.scan()).toEqual({ cancelled: true });
    expect(plugin.calls).toEqual([]);
  });

  it("dismisses the reader when the signal aborts", async () => {
    const plugin = fakePlugin(undefined, true);
    const controller = new AbortController();
    const pending = nativeScanner(plugin.call, true).scan(controller.signal);
    controller.abort();
    expect(await pending).toEqual({ cancelled: true });
    expect(plugin.calls).toEqual(["plugin:manut-scanner|scan", "plugin:manut-scanner|dismiss"]);
  });

  it("does not open the reader for a signal already aborted", async () => {
    const plugin = fakePlugin({ text: "x" });
    const result = await nativeScanner(plugin.call, true).scan(AbortSignal.abort());
    expect(result).toEqual({ cancelled: true });
    expect(plugin.calls).toEqual([]);
  });

  it("answers cancelled when the abort lands just as the native side answers with a text", async () => {
    const controller = new AbortController();
    const call: PluginCall = (command) => {
      if (command.endsWith("|scan")) {
        controller.abort();
        return Promise.resolve({ text: LINK });
      }
      return Promise.resolve(undefined);
    };
    expect(await nativeScanner(call, true).scan(controller.signal)).toEqual({ cancelled: true });
    expect(await pairingFromScan(nativeScanner(call, true), AbortSignal.abort())).toEqual({ cancelled: true });
  });

  it("names its scan in both calls so a dismiss only ends the scan that asked", async () => {
    const seen: Array<[string, Record<string, unknown> | undefined]> = [];
    let release: (value: unknown) => void = () => undefined;
    const call: PluginCall = (command, args) => {
      seen.push([command, args]);
      if (command.endsWith("|dismiss")) return Promise.resolve(undefined);
      return new Promise((resolve) => (release = resolve));
    };
    const controller = new AbortController();
    const pending = nativeScanner(call, true).scan(controller.signal);
    controller.abort();
    release({ cancelled: true });
    await pending;
    const scanId = seen[0]?.[1]?.id;
    expect(typeof scanId).toBe("string");
    expect(seen[1]?.[1]?.id).toBe(scanId);
    // A second scan gets its own name.
    const second = nativeScanner(call, true).scan();
    release({ cancelled: true });
    await second;
    expect(seen[2]?.[1]?.id).not.toBe(scanId);
  });

  it("does not dismiss on an abort that comes after the scan ended", async () => {
    const plugin = fakePlugin({ text: "x" });
    const controller = new AbortController();
    await nativeScanner(plugin.call, true).scan(controller.signal);
    controller.abort();
    expect(plugin.calls).toEqual(["plugin:manut-scanner|scan"]);
  });
});

describe("the one reader of a scanned text", () => {
  const scannerSaying = (answer: unknown) => nativeScanner(fakePlugin(answer).call, true);

  it("answers the offer of a pairing link, and of the bare code", async () => {
    const fromLink = await pairingFromScan(scannerSaying({ text: LINK }));
    expect(fromLink).toHaveProperty("offer.hostId", offer.hostId);
    const bare = await pairingFromScan(scannerSaying({ text: encodePairingOffer(offer) }));
    expect(bare).toHaveProperty("offer.doorId", offer.doorId);
  });

  it("refuses a code readPairingLink refuses", async () => {
    for (const text of ["https://example.com/", "hello", "#pair=AAAA", "x".repeat(5_000)]) {
      expect(await pairingFromScan(scannerSaying({ text }))).toEqual({ unreadable: true });
    }
  });

  it("passes cancelled and refused through", async () => {
    expect(await pairingFromScan(scannerSaying({ cancelled: true }))).toEqual({ cancelled: true });
    expect(await pairingFromScan(scannerSaying({ refused: true }))).toEqual({ refused: true });
  });
});
