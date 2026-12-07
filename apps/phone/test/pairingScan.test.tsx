// The pairing screen with the phone's reader (src/host.tsx, src/scanner.ts `pairingScanner`, item 347b), over a stand-in for the
// native scanner: a code read pairs, Cancel and a refused camera say so and pair nothing, a code `readPairingLink` refuses is "not
// from Manut AI", and a pasted link still works. The web keeps its own reader: with none the screen offers paste only.
import { newPairingOffer, pairingLink } from "@manut/remote-channel";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { practiceBackend, PRACTICE_DIGITS } from "@manut/mobile-ui";
import { PhoneFrame } from "../src/host";
import { pairingScanner, type NativeScanner, type ScanResult } from "../src/scanner";
import { phoneStrings, phoneWords } from "../src/strings";
import { quickTimers, withNormalTimers } from "./quickTimers";

const s = phoneStrings();
const m = s.mac;
const LINK = pairingLink("https://manut.xyz/mac", newPairingOffer("A".repeat(43)));

/** A native reader that answers `answer` (a function lets a test hold the reader open until it aborts it). */
function standIn(answer: ScanResult | ((signal?: AbortSignal) => Promise<ScanResult>), available = true) {
  const asked: Array<AbortSignal | undefined> = [];
  const native: NativeScanner = {
    available,
    scan: async (signal) => {
      asked.push(signal);
      return typeof answer === "function" ? answer(signal) : answer;
    },
  };
  return { native, asked };
}

function show(native: NativeScanner) {
  const pretend = practiceBackend({ paired: false, timers: quickTimers });
  render(<PhoneFrame s={s} words={phoneWords} backend={withNormalTimers(pretend)} practice={pretend} device={{ scanner: pairingScanner(native), haptics: undefined }} />);
}

const scanButton = () => screen.findByRole("button", { name: m.scan });

describe("the pairing screen's Scan on the phone", () => {
  it("opens the native reader only when Scan is pressed, and pairs with a pairing link it read", async () => {
    const reader = standIn({ text: LINK });
    show(reader.native);
    const button = await scanButton();
    expect(reader.asked).toHaveLength(0);
    fireEvent.click(button);
    expect(await screen.findByRole("img", { name: m.digitsSpoken(PRACTICE_DIGITS) })).toBeTruthy();
    expect(reader.asked).toHaveLength(1);
  });

  it("says a code that is not a pairing link is not Manut AI's, and pairs nothing", async () => {
    show(standIn({ text: "https://example.com/menu" }).native);
    fireEvent.click(await scanButton());
    expect(await screen.findByText(m.scanNotCode)).toBeTruthy();
    expect(screen.queryByTestId("mac-digits")).toBeNull();
    expect(screen.queryByRole("img", { name: m.digitsSpoken(PRACTICE_DIGITS) })).toBeNull();
  });

  it("refuses a pairing-shaped text readPairingLink does not accept", async () => {
    show(standIn({ text: "https://manut.xyz/mac#pair=not-an-offer" }).native);
    fireEvent.click(await scanButton());
    expect(await screen.findByText(m.scanNotCode)).toBeTruthy();
    expect(screen.queryByRole("img", { name: m.digitsSpoken(PRACTICE_DIGITS) })).toBeNull();
  });

  it("says plainly that the camera was refused, and pairs nothing", async () => {
    show(standIn({ refused: true }).native);
    fireEvent.click(await scanButton());
    expect(await screen.findByText(m.cameraRefused)).toBeTruthy();
    expect(screen.queryByRole("img", { name: m.digitsSpoken(PRACTICE_DIGITS) })).toBeNull();
  });

  it("ends the scan on Cancel: the reader's signal is aborted, nothing is paired and no note says it failed", async () => {
    const reader = standIn(
      (signal) => new Promise<ScanResult>((resolve) => signal?.addEventListener("abort", () => resolve({ cancelled: true }), { once: true })),
    );
    show(reader.native);
    fireEvent.click(await scanButton());
    fireEvent.click(await screen.findByRole("button", { name: m.cancelScan }));
    expect(await scanButton()).toBeTruthy();
    expect(reader.asked[0]?.aborted).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("img", { name: m.digitsSpoken(PRACTICE_DIGITS) })).toBeNull();
  });

  it("still pairs with a pasted link", async () => {
    show(standIn({ cancelled: true }).native);
    fireEvent.change(await screen.findByLabelText(m.pasteLabel), { target: { value: LINK } });
    fireEvent.click(screen.getByRole("button", { name: m.pair }));
    expect(await screen.findByRole("img", { name: m.digitsSpoken(PRACTICE_DIGITS) })).toBeTruthy();
  });

  it("offers paste only where the app has no reader (a browser, Practice on a Mac)", async () => {
    show(standIn({ cancelled: true }, false).native);
    expect(await screen.findByText(m.noScanner)).toBeTruthy();
    expect(screen.queryByRole("button", { name: m.scan })).toBeNull();
    expect(screen.getByLabelText(m.pasteLabel)).toBeTruthy();
  });
});

describe("the reader's own answers", () => {
  it("hands the screen the text it read, and null for a cancel", async () => {
    const live = new AbortController();
    expect(await pairingScanner(standIn({ text: LINK }).native).scan(null, live.signal)).toBe(LINK);
    expect(await pairingScanner(standIn({ cancelled: true }).native).scan(null, live.signal)).toBeNull();
    expect(await pairingScanner(standIn({ refused: true }).native).scan(null, live.signal)).toBe("refused");
    expect(await pairingScanner(standIn({ text: "hello" }).native).scan(null, live.signal)).toBe("unreadable");
  });
});
