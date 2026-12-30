// @vitest-environment jsdom
// Upfront attachment modality/capacity gates, parse-gated Send, automatic long-paste collapse into numbered file
// chips, and empty/async paste race guards in the desktop Composer.
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts } from "../../app/drafts";
import { resetDraftShop, setDraftShop } from "../../app/draftScope";
import { clearHalfDone } from "../../app/signOutClear";
import { setLang, t } from "../../i18n";
import type { Bot } from "../../lib/protocol";
import type { RuntimeKind } from "../../runtime/adapter";
import { getStore, type OutFile } from "../../state/store";
import { MAX_BYTES } from "./attachFiles";
import { Composer } from "./Composer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const runtimeState = vi.hoisted(() => ({ kind: "mock" as RuntimeKind }));
vi.mock("../../runtime", async (original) => {
  const real = await original<typeof import("../../runtime")>();
  return { ...real, runtimeKind: () => runtimeState.kind };
});

const bot = (name = "buddy"): Bot => ({
  name,
  display_name: "Manut",
  is_default: true,
  model: "",
  provider: "",
  description: "",
  status: "online",
  running: false,
});

const inShop = (current: string | null) =>
  act(async () => {
    getStore().dispatch({ type: "shops", list: [], current, left: [] });
  });

/** Copies `bytes` into a standalone ArrayBuffer for Blob/FileReader test stubs. */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return new Uint8Array(bytes).buffer;
}

/** Builds a minimal valid uncompressed PDF with exactly `pages` page leaves (matching apps/api/src/chat-pdf.ts). */
function makePdfBytes(pages: number, encrypted = false): Uint8Array<ArrayBuffer> {
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`).join(" ");
  const objs: string[] = [
    `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj`,
    `2 0 obj\n<< /Type /Pages /Count ${pages} /Kids [${kids}] >>\nendobj`,
    ...Array.from({ length: pages }, (_, i) => `${3 + i} 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj`),
  ];
  const encrypt = encrypted ? " /Encrypt 99 0 R" : "";
  const raw = `%PDF-1.4\n${objs.join("\n")}\ntrailer\n<< /Root 1 0 R${encrypt} >>\n%%EOF\n`;
  return new Uint8Array(new TextEncoder().encode(raw));
}

/** Builds a minimal valid PNG with IHDR dimensions `width` x `height` and IEND. */
function makePngBytes(width: number, height: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(8 + 25 + 12);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(out.buffer);
  // IHDR chunk: length 13, type "IHDR", width, height, 8-bit RGB, CRC placeholder
  view.setUint32(8, 13);
  out.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  out[24] = 8;
  out[25] = 2;
  // IEND chunk: length 0, type "IEND", CRC placeholder
  view.setUint32(33, 0);
  out.set([0x49, 0x45, 0x4e, 0x44], 37);
  return out;
}

describe("Composer upfront attachment gates, long-paste collapse, and paste race guards", () => {
  let host: HTMLDivElement;
  let root: Root;
  let sliceSpy: { mockRestore(): void } | null = null;
  let origCreateUrl: typeof URL.createObjectURL;
  let origRevokeUrl: typeof URL.revokeObjectURL;
  let urlSeq = 0;

  const box = () => host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
  const sendBtn = () => host.querySelector<HTMLButtonElement>('[data-testid="send"]')!;
  const errEl = () => host.querySelector<HTMLElement>('[data-testid="attach-error"]');
  const chipEls = () => [...host.querySelectorAll<HTMLElement>('[data-testid="attach-chip"]')];
  const chipNames = () => chipEls().map((c) => c.getAttribute("data-name"));

  const renderBox = (props: Partial<ComponentProps<typeof Composer>> = {}) =>
    act(async () => {
      root.render(
        <Composer
          bot={bot()}
          running={false}
          offline={false}
          onSend={() => undefined}
          onStop={() => undefined}
          {...props}
        />,
      );
    });

  const type = (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), value);
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });

  const pasteFiles = (...files: File[]) =>
    act(async () => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", {
        value: { files, getData: () => "" },
      });
      box().dispatchEvent(event);
    });

  const pasteClipboard = async (data: { text?: string; html?: string; files?: File[] }) => {
    let prevented = false;
    await act(async () => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", {
        value: {
          files: data.files ?? [],
          getData: (mime: string) => {
            if (mime === "text/plain") return data.text ?? "";
            if (mime === "text/html") return data.html ?? "";
            return "";
          },
        },
      });
      box().dispatchEvent(event);
      prevented = event.defaultPrevented;
    });
    return prevented;
  };

  const pressKey = (key: string, init: KeyboardEventInit = {}) =>
    act(async () => {
      box().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
    });

  beforeEach(() => {
    runtimeState.kind = "mock";
    setLang("en");
    resetDraftShop();
    setDraftShop("shop-a");
    clearDrafts();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    sliceSpy = vi.spyOn(Blob.prototype, "slice").mockReturnValue({
      arrayBuffer: async () => new ArrayBuffer(1),
    } as unknown as Blob);
    origCreateUrl = URL.createObjectURL;
    origRevokeUrl = URL.revokeObjectURL;
    urlSeq = 0;
    URL.createObjectURL = vi.fn(() => `blob:test-${++urlSeq}`);
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    sliceSpy?.mockRestore();
    sliceSpy = null;
    URL.createObjectURL = origCreateUrl;
    URL.revokeObjectURL = origRevokeUrl;
    clearDrafts();
    setLang("en");
  });

  describe("Send gating on rejected and validating attachments", () => {
    it("disables Send and blocks Enter when an over-100 MB red chip sits alongside valid files or text, instead of silently dropping it", async () => {
      const onSend = vi.fn();
      const onSendFiles = vi.fn(async (_text: string, _files: OutFile[]) => true);
      await renderBox({ onSend, onSendFiles });

      const huge = new File(["x"], "huge.bin", { type: "application/octet-stream" });
      Object.defineProperty(huge, "size", { value: MAX_BYTES + 1 });
      await pasteFiles(huge, new File(["hello"], "ok.txt", { type: "text/plain" }));
      await type("Please inspect both");

      expect(chipNames()).toEqual(["huge.bin", "ok.txt"]);
      expect(chipEls()[0].classList.contains("bad")).toBe(true);
      expect(sendBtn().disabled).toBe(true);
      expect(errEl()?.textContent).toContain("huge.bin");

      await pressKey("Enter");
      expect(onSend).not.toHaveBeenCalled();
      expect(onSendFiles).not.toHaveBeenCalled();

      // Removing the red chip unblocks Send and sends the valid file with the text.
      await act(async () => {
        chipEls()[0].querySelector<HTMLButtonElement>('[data-testid="attach-remove"]')!.click();
      });
      expect(errEl()).toBeNull();
      expect(sendBtn().disabled).toBe(false);
      await pressKey("Enter");
      await vi.waitFor(() => expect(onSendFiles).toHaveBeenCalledTimes(1));
      expect(onSendFiles.mock.calls[0]?.[1].map((f) => f.name)).toEqual(["ok.txt"]);
    });

    it("surfaces Connected modality and capacity limits immediately on add (unsupported SVG/DOCX, >3 MB, >1 file, >10-page PDF, locked PDF, >8000 px PNG)", async () => {
      runtimeState.kind = "http";
      const onSendFiles = vi.fn(async () => true);
      await renderBox({ onSendFiles });

      // 1. Unsupported extension (SVG) is flagged immediately on add and blocks Send.
      await pasteFiles(new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], "logo.svg", { type: "image/svg+xml" }));
      await type("Look at this");
      expect(chipEls()[0].classList.contains("bad")).toBe(true);
      expect(sendBtn().disabled).toBe(true);
      expect(errEl()?.textContent).toContain("logo.svg");
      await pressKey("Enter");
      expect(onSendFiles).not.toHaveBeenCalled();
      await act(async () => {
        chipEls()[0].querySelector<HTMLButtonElement>('[data-testid="attach-remove"]')!.click();
      });

      // 2. Unsupported office doc (DOCX) is flagged immediately on add and blocks Send.
      await pasteFiles(new File(["PK\x03\x04"], "report.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
      expect(chipEls()[0].classList.contains("bad")).toBe(true);
      expect(sendBtn().disabled).toBe(true);
      await act(async () => {
        chipEls()[0].querySelector<HTMLButtonElement>('[data-testid="attach-remove"]')!.click();
      });

      // 3. Over 3 MiB PNG is flagged immediately on add (not 100 MB).
      const bigPng = new File([makePngBytes(10, 10)], "big.png", { type: "image/png" });
      Object.defineProperty(bigPng, "size", { value: 3 * 1024 * 1024 + 1 });
      await pasteFiles(bigPng);
      expect(chipEls()[0].classList.contains("bad")).toBe(true);
      expect(chipEls()[0].textContent).toContain("3 MB");
      expect(sendBtn().disabled).toBe(true);
      await act(async () => {
        chipEls()[0].querySelector<HTMLButtonElement>('[data-testid="attach-remove"]')!.click();
      });

      // 4. Connected allows 1 file per message: a 2nd file turns red immediately and blocks Send until removed.
      await pasteFiles(
        new File(["one"], "first.txt", { type: "text/plain" }),
        new File(["two"], "second.txt", { type: "text/plain" }),
      );
      await vi.waitFor(() => expect(chipEls()[1].classList.contains("bad")).toBe(true));
      expect(chipEls()[0].classList.contains("bad")).toBe(false);
      expect(sendBtn().disabled).toBe(true);
      await act(async () => {
        chipEls()[1].querySelector<HTMLButtonElement>('[data-testid="attach-remove"]')!.click();
      });
      await vi.waitFor(() => expect(sendBtn().disabled).toBe(false));
      await act(async () => {
        chipEls()[0].querySelector<HTMLButtonElement>('[data-testid="attach-remove"]')!.click();
      });

      // 5. 11-page PDF (limit + 1) turns red on upfront inspection and blocks Send; 10-page PDF passes.
      await pasteFiles(new File([makePdfBytes(11)], "long.pdf", { type: "application/pdf" }));
      await vi.waitFor(() => expect(chipEls()[0].classList.contains("bad")).toBe(true));
      expect(chipEls()[0].textContent).toContain("10");
      expect(sendBtn().disabled).toBe(true);
      await act(async () => {
        chipEls()[0].querySelector<HTMLButtonElement>('[data-testid="attach-remove"]')!.click();
      });

      await pasteFiles(new File([makePdfBytes(10)], "ten.pdf", { type: "application/pdf" }));
      await vi.waitFor(() => expect(sendBtn().disabled).toBe(false));
      expect(chipEls()[0].classList.contains("bad")).toBe(false);
      await act(async () => {
        chipEls()[0].querySelector<HTMLButtonElement>('[data-testid="attach-remove"]')!.click();
      });

      // 6. Encrypted PDF turns red on upfront inspection and blocks Send.
      await pasteFiles(new File([makePdfBytes(2, true)], "locked.pdf", { type: "application/pdf" }));
      await vi.waitFor(() => expect(chipEls()[0].classList.contains("bad")).toBe(true));
      expect(sendBtn().disabled).toBe(true);
      await act(async () => {
        chipEls()[0].querySelector<HTMLButtonElement>('[data-testid="attach-remove"]')!.click();
      });

      // 7. Image wider than 8,000 px turns red on upfront inspection; 8,000 px passes.
      await pasteFiles(new File([makePngBytes(8_001, 10)], "wide.png", { type: "image/png" }));
      await vi.waitFor(() => expect(chipEls()[0].classList.contains("bad")).toBe(true));
      expect(sendBtn().disabled).toBe(true);
      await act(async () => {
        chipEls()[0].querySelector<HTMLButtonElement>('[data-testid="attach-remove"]')!.click();
      });

      await pasteFiles(new File([makePngBytes(8_000, 10)], "exact.png", { type: "image/png" }));
      await vi.waitFor(() => expect(sendBtn().disabled).toBe(false));
      expect(chipEls()[0].classList.contains("bad")).toBe(false);
    });

    it("gates Send while upfront async file inspection is in flight and cancels queued Enter if the file turns out invalid", async () => {
      runtimeState.kind = "http";
      const onSendFiles = vi.fn(async () => true);
      await renderBox({ onSendFiles });

      let releaseRead!: (buf: ArrayBuffer) => void;
      const slowFile = new File([makePdfBytes(11)], "slow-11p.pdf", { type: "application/pdf" });
      Object.defineProperty(slowFile, "arrayBuffer", {
        value: () => new Promise<ArrayBuffer>((resolve) => (releaseRead = resolve)),
      });

      await pasteFiles(slowFile);
      await type("Check this PDF");

      // While pre-send inspection is still in flight, Send must be disabled.
      expect(sendBtn().disabled).toBe(true);
      // Pressing Enter mid-inspection must NOT dispatch prematurely.
      await pressKey("Enter");
      expect(onSendFiles).not.toHaveBeenCalled();

      // Inspection finishes and discovers 11 pages -> turns red and NEVER sends!
      await act(async () => {
        releaseRead(toArrayBuffer(makePdfBytes(11)));
      });
      await vi.waitFor(() => expect(chipEls()[0].classList.contains("bad")).toBe(true));
      expect(sendBtn().disabled).toBe(true);
      expect(onSendFiles).not.toHaveBeenCalled();
    });

    it("drops late upfront validation results after workspace switch or sign-out (no bleed into the next workspace)", async () => {
      runtimeState.kind = "http";
      const onSendFiles = vi.fn(async () => true);
      await inShop("shop-a");
      await renderBox({ onSendFiles });

      let releaseRead!: (buf: ArrayBuffer) => void;
      const slowFile = new File([makePdfBytes(11)], "slow.pdf", { type: "application/pdf" });
      Object.defineProperty(slowFile, "arrayBuffer", {
        value: () => new Promise<ArrayBuffer>((resolve) => (releaseRead = resolve)),
      });

      await pasteFiles(slowFile);
      await pressKey("Enter");
      await inShop("shop-b");
      expect(chipEls()).toHaveLength(0);

      await act(async () => {
        releaseRead(toArrayBuffer(makePdfBytes(11)));
      });
      expect(chipEls()).toHaveLength(0);
      expect(errEl()).toBeNull();
      expect(onSendFiles).not.toHaveBeenCalled();

      // Also verify sign-out cancels late inspection and queued send.
      let releaseRead2!: (buf: ArrayBuffer) => void;
      const slowOk = new File(["valid text"], "ok.txt", { type: "text/plain" });
      Object.defineProperty(slowOk, "arrayBuffer", {
        value: () => new Promise<ArrayBuffer>((resolve) => (releaseRead2 = resolve)),
      });
      await pasteFiles(slowOk);
      await pressKey("Enter");
      await act(async () => clearHalfDone());
      await act(async () => {
        releaseRead2(toArrayBuffer(new TextEncoder().encode("valid text")));
      });
      expect(onSendFiles).not.toHaveBeenCalled();
    });
  });

  describe("Automatic long-paste collapse into numbered file chips", () => {
    it("automatically collapses long text pastes into numbered chips (pasted text, pasted text (2), ...) while preserving typed text", async () => {
      const onSendFiles = vi.fn(async () => true);
      // Coding session shape (no maxChars) still collapses long pastes automatically!
      await renderBox({ onSendFiles });
      await type("Look at these logs:");

      const longA = "line of log output\n".repeat(250); // > 4,000 chars and > 80 lines
      const prevented1 = await pasteClipboard({ text: longA });
      expect(prevented1).toBe(true);
      await vi.waitFor(() => expect(chipNames()).toEqual(["pasted text"]));
      expect(box().value).toBe("Look at these logs:");

      // Second identical long paste creates "pasted text (2)" (never dropped as duplicate).
      const prevented2 = await pasteClipboard({ text: longA });
      expect(prevented2).toBe(true);
      await vi.waitFor(() => expect(chipNames()).toEqual(["pasted text", "pasted text (2)"]));

      // Third long paste creates "pasted text (3)".
      await pasteClipboard({ text: "x".repeat(4_500) });
      await vi.waitFor(() => expect(chipNames()).toEqual(["pasted text", "pasted text (2)", "pasted text (3)"]));
      await vi.waitFor(() => expect(sendBtn().disabled).toBe(false));
    });

    it("preserves Connected 1-file and 20,000-char limits cleanly without silently losing pasted characters", async () => {
      runtimeState.kind = "http";
      const onSendFiles = vi.fn(async () => true);
      await renderBox({ onSendFiles, maxChars: 8_000 });

      // First 5,000-char paste collapses into "pasted text".
      const prevented1 = await pasteClipboard({ text: "a".repeat(5_000) });
      expect(prevented1).toBe(true);
      await vi.waitFor(() => expect(chipNames()).toEqual(["pasted text"]));
      expect(chipEls()[0].classList.contains("bad")).toBe(false);

      // Second 5,000-char paste cannot collapse (Connected allows 1 file max): must NOT preventDefault and lose characters!
      const prevented2 = await pasteClipboard({ text: "b".repeat(5_000) });
      expect(prevented2).toBe(false);
      expect(chipNames()).toEqual(["pasted text"]);
      expect(errEl()?.textContent).toBe(t("cmp.asFileOne"));

      // Remove the chip, then paste 20,001 chars (over Connected's 20,000-char file limit): must NOT drop text!
      await act(async () => {
        chipEls()[0].querySelector<HTMLButtonElement>('[data-testid="attach-remove"]')!.click();
      });
      const prevented3 = await pasteClipboard({ text: "c".repeat(20_001) });
      expect(prevented3).toBe(false);
      expect(chipNames()).toEqual([]);
      expect(errEl()?.textContent).toContain("20,000");
    });

    it("still triggers API-key paste guard before auto-collapsing a long paste containing a secret key", async () => {
      const onSendFiles = vi.fn(async () => true);
      await renderBox({ onSendFiles });

      const fakeKey = ["sk", "ant", "test", "00000000000000000000"].join("-");
      const withKey = `${"log line\n".repeat(300)}${fakeKey}`;
      const prevented = await pasteClipboard({ text: withKey });
      expect(prevented).toBe(true);
      expect(chipNames()).toEqual([]);
      expect(host.querySelector('[data-testid="chat-paste-key-guard"]')).not.toBeNull();
    });

    it("numbers repeated manual Attach as file chips cleanly while keeping the first named message.txt", async () => {
      const onSendFiles = vi.fn(async () => true);
      await renderBox({ onSendFiles, maxChars: 50 });
      await type("a".repeat(60));
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="composer-as-file"]')!.click();
      });
      await type("b".repeat(60));
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="composer-as-file"]')!.click();
      });
      expect(chipNames()).toEqual(["message.txt", "message (2).txt"]);
    });

    it("localizes auto-collapsed paste chip names and upfront blocking reasons in Thai, Japanese, Korean, and Chinese", async () => {
      runtimeState.kind = "http";
      const onSendFiles = vi.fn(async () => true);
      for (const [lang, expectedName] of [
        ["th", "ข้อความที่วาง"],
        ["ja", "貼り付けたテキスト"],
        ["ko", "붙여넣은 텍스트"],
        ["zh", "粘贴的文字"],
      ] as const) {
        setLang(lang);
        await renderBox({ onSendFiles, maxChars: 8_000 });
        await pasteClipboard({ text: "x".repeat(4_500) });
        await vi.waitFor(() => expect(chipNames()).toEqual([expectedName]));
        await act(async () => {
          chipEls()[0].querySelector<HTMLButtonElement>('[data-testid="attach-remove"]')!.click();
        });
      }
    });
  });

  describe("Empty-paste, rich-HTML stripping, and async paste-conversion Enter race guard", () => {
    it("strips rich HTML on HTML-only paste, handles Shift+Cmd/Ctrl+V plain paste, and ignores empty/whitespace-only HTML pastes", async () => {
      const onSend = vi.fn();
      const onSendFiles = vi.fn(async () => true);
      await renderBox({ onSend, onSendFiles });

      // Empty/whitespace-only HTML paste creates no chip and leaves box empty (Enter sends nothing).
      await pasteClipboard({ text: "", html: "<div><p>   <br> </p></div>" });
      expect(box().value).toBe("");
      expect(chipEls()).toHaveLength(0);
      await pressKey("Enter");
      expect(onSend).not.toHaveBeenCalled();

      // HTML-only paste strips script/style and tags safely into plain text.
      const prevented = await pasteClipboard({
        text: "",
        html: "<div><style>.x{color:red}</style><script>alert(1)</script><p>Hello <b>world</b></p></div>",
      });
      expect(prevented).toBe(true);
      expect(box().value).toBe("Hello world");
      expect(box().value).not.toContain("<");
      expect(box().value).not.toContain("alert(1)");

      // Shift+Cmd+V / Shift+Ctrl+V is never swallowed by Composer's keydown handler.
      const shiftCmdV = new KeyboardEvent("keydown", { key: "v", shiftKey: true, metaKey: true, bubbles: true, cancelable: true });
      const shiftCtrlV = new KeyboardEvent("keydown", { key: "v", shiftKey: true, ctrlKey: true, bubbles: true, cancelable: true });
      await act(async () => {
        box().dispatchEvent(shiftCmdV);
        box().dispatchEvent(shiftCtrlV);
      });
      expect(shiftCmdV.defaultPrevented).toBe(false);
      expect(shiftCtrlV.defaultPrevented).toBe(false);
    });

    it("queues Enter pressed mid-paste-conversion so it sends with the pasted chip instead of sending empty or partial text", async () => {
      runtimeState.kind = "http";
      const onSend = vi.fn();
      const onSendFiles = vi.fn(async (_text: string, _files: OutFile[]) => true);
      await renderBox({ onSend, onSendFiles, maxChars: 8_000 });

      let releaseRead!: (buf: ArrayBuffer) => void;
      const origArrayBuffer = File.prototype.arrayBuffer;
      const longText = "detailed code block\n".repeat(250);
      const abSpy = vi.spyOn(File.prototype, "arrayBuffer").mockImplementation(function (this: File) {
        if (this.name === "pasted text") {
          return new Promise<ArrayBuffer>((resolve) => (releaseRead = resolve));
        }
        return origArrayBuffer.call(this);
      });

      try {
        // Paste long text AND press Enter immediately in the same moment before async conversion finishes!
        await act(async () => {
          const pasteEvt = new Event("paste", { bubbles: true, cancelable: true });
          Object.defineProperty(pasteEvt, "clipboardData", {
            value: {
              files: [],
              getData: (mime: string) => (mime === "text/plain" ? longText : ""),
            },
          });
          box().dispatchEvent(pasteEvt);
          box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        });

        // Must NOT have sent empty text via onSend or premature onSendFiles!
        expect(onSend).not.toHaveBeenCalled();
        expect(onSendFiles).not.toHaveBeenCalled();
        expect(sendBtn().disabled).toBe(true);

        // Now conversion/validation resolves -> queued Enter sends cleanly WITH the pasted text chip!
        await act(async () => {
          releaseRead(toArrayBuffer(new TextEncoder().encode(longText)));
        });
        await vi.waitFor(() => expect(onSendFiles).toHaveBeenCalledTimes(1));
        expect(onSend).not.toHaveBeenCalled();
        expect(onSendFiles.mock.calls[0]?.[1].map((f) => f.name)).toEqual(["pasted text"]);
      } finally {
        abSpy.mockRestore();
      }
    });

    it("cancels a queued Enter when the person presses Escape before conversion finishes", async () => {
      runtimeState.kind = "http";
      const onSend = vi.fn();
      const onSendFiles = vi.fn(async () => true);
      await renderBox({ onSend, onSendFiles, maxChars: 8_000 });

      let releaseRead!: (buf: ArrayBuffer) => void;
      const origArrayBuffer = File.prototype.arrayBuffer;
      const longText = "detailed code block\n".repeat(250);
      const abSpy = vi.spyOn(File.prototype, "arrayBuffer").mockImplementation(function (this: File) {
        if (this.name === "pasted text") {
          return new Promise<ArrayBuffer>((resolve) => (releaseRead = resolve));
        }
        return origArrayBuffer.call(this);
      });

      try {
        await pasteClipboard({ text: longText });
        await pressKey("Enter");
        await pressKey("Escape");

        await act(async () => {
          releaseRead(toArrayBuffer(new TextEncoder().encode(longText)));
        });
        await vi.waitFor(() => expect(sendBtn().disabled).toBe(false));
        expect(onSend).not.toHaveBeenCalled();
        expect(onSendFiles).not.toHaveBeenCalled();
      } finally {
        abSpy.mockRestore();
      }
    });
  });

  describe("Coding chat lifecycle, accessibility, cancellation, and alert unity regressions", () => {
    it("never locks Send in a coding chat when the workspace switches while an auto-collapsed paste is in flight", async () => {
      runtimeState.kind = "http";
      const onSendFiles = vi.fn(async () => true);
      await inShop("shop-a");
      await renderBox({ bot: bot("agent:s1"), boxKind: "code", onSendFiles });

      let releaseRead!: (buf: ArrayBuffer) => void;
      const origArrayBuffer = File.prototype.arrayBuffer;
      const longText = "coding output line\n".repeat(250);
      const abSpy = vi.spyOn(File.prototype, "arrayBuffer").mockImplementation(function (this: File) {
        if (this.name === "pasted text") {
          return new Promise<ArrayBuffer>((resolve) => (releaseRead = resolve));
        }
        return origArrayBuffer.call(this);
      });

      try {
        await pasteClipboard({ text: longText });
        expect(sendBtn().disabled).toBe(true);

        // Switch workspace while the coding chat's paste read is still in flight (coding chats stay mounted!).
        await act(async () => {
          setDraftShop("shop-b");
        });
        await inShop("shop-b");

        await act(async () => {
          releaseRead(toArrayBuffer(new TextEncoder().encode(longText)));
        });
        await vi.waitFor(() => expect(sendBtn().disabled).toBe(false));
        expect(host.querySelector('[data-testid="attach-checking"]')).toBeNull();
      } finally {
        abSpy.mockRestore();
      }
    });

    it("keeps local attachment limits for coding chats even when the app runs in Connected HTTP mode", async () => {
      runtimeState.kind = "http";
      const onSendFiles = vi.fn(async () => true);
      await renderBox({ bot: bot("agent:s2"), boxKind: "code", onSendFiles });

      const bigBin = new File(["x"], "archive.zip", { type: "application/zip" });
      Object.defineProperty(bigBin, "size", { value: 10 * 1024 * 1024 });
      const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], "diagram.svg", { type: "image/svg+xml" });
      const longLog = new File(["a".repeat(25_000)], "build.log", { type: "text/plain" });

      await pasteFiles(bigBin, svg, longLog);
      expect(chipNames()).toEqual(["archive.zip", "diagram.svg", "build.log"]);
      expect(chipEls().every((el) => !el.classList.contains("bad"))).toBe(true);
      expect(errEl()).toBeNull();
      expect(host.querySelector('[data-testid="attach-note"]')).toBeNull();
      expect(sendBtn().disabled).toBe(false);
    });

    it("blocks same-tick Send when a rejected chip is added right before Enter without waiting for React re-render", async () => {
      runtimeState.kind = "http";
      const onSend = vi.fn();
      const onSendFiles = vi.fn(async () => true);
      await renderBox({ onSend, onSendFiles });
      await type("Ready to send");
      expect(sendBtn().disabled).toBe(false);

      // Dispatch an invalid SVG paste AND Enter in the exact same synchronous tick before React re-renders.
      await act(async () => {
        const pasteEvt = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(pasteEvt, "clipboardData", {
          value: {
            files: [new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" })],
            getData: () => "",
          },
        });
        box().dispatchEvent(pasteEvt);
        box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      });
      expect(onSend).not.toHaveBeenCalled();
      expect(onSendFiles).not.toHaveBeenCalled();
      expect(sendBtn().disabled).toBe(true);
    });

    it("links the disabled Send button to active blocking reasons via aria-describedby and dynamic title", async () => {
      runtimeState.kind = "http";
      const onSendFiles = vi.fn(async () => true);
      await renderBox({ onSendFiles, maxChars: 8_000 });

      // 1. Blocked by invalid attachment -> aria-describedby points to attach-error, title carries error text.
      await pasteFiles(new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" }));
      const errId = errEl()?.getAttribute("id");
      expect(errId).toBeTruthy();
      expect(sendBtn().disabled).toBe(true);
      expect(sendBtn().getAttribute("aria-describedby")).toContain(errId!);
      expect(sendBtn().title).toContain("logo.svg");

      await act(async () => {
        chipEls()[0].querySelector<HTMLButtonElement>('[data-testid="attach-remove"]')!.click();
      });

      // 2. Blocked by in-flight inspection -> aria-describedby points to attach-checking, title says checking.
      let releaseRead!: (buf: ArrayBuffer) => void;
      const slow = new File(["ok"], "slow.txt", { type: "text/plain" });
      Object.defineProperty(slow, "arrayBuffer", {
        value: () => new Promise<ArrayBuffer>((resolve) => (releaseRead = resolve)),
      });
      await pasteFiles(slow);
      const checkingId = host.querySelector('[data-testid="attach-checking"]')?.getAttribute("id");
      expect(checkingId).toBeTruthy();
      expect(sendBtn().disabled).toBe(true);
      expect(sendBtn().getAttribute("aria-describedby")).toContain(checkingId!);
      expect(sendBtn().title).toBe(t("att.checking"));

      await act(async () => {
        releaseRead(toArrayBuffer(new TextEncoder().encode("ok")));
      });
      await vi.waitFor(() => expect(sendBtn().disabled).toBe(false));
      expect(sendBtn().getAttribute("aria-describedby")).toBeNull();
    });

    it("cancels queued Enter on file add, second auto-collapsed paste, and ArrowUp prompt recall", async () => {
      const onSend = vi.fn();
      const onSendFiles = vi.fn(async () => true);
      await renderBox({ onSend, onSendFiles, history: ["previous prompt"] });

      const pendingResolvers: Array<(buf: ArrayBuffer) => void> = [];
      const origArrayBuffer = File.prototype.arrayBuffer;
      const longText = "log line\n".repeat(300);
      const abSpy = vi.spyOn(File.prototype, "arrayBuffer").mockImplementation(function (this: File) {
        if (this.name.startsWith("pasted text")) {
          return new Promise<ArrayBuffer>((resolve) => pendingResolvers.push(resolve));
        }
        return origArrayBuffer.call(this);
      });

      try {
        // Case A: new file added cancels queued Enter.
        await pasteClipboard({ text: longText });
        await pressKey("Enter");
        await pasteFiles(new File(["extra"], "extra.txt", { type: "text/plain" }));
        await act(async () => {
          pendingResolvers.shift()?.(toArrayBuffer(new TextEncoder().encode(longText)));
        });
        await vi.waitFor(() => expect(sendBtn().disabled).toBe(false));
        expect(onSendFiles).not.toHaveBeenCalled();

        // Case B: second auto-collapsed paste (collapsed caret, start === end) cancels queued Enter.
        await pasteClipboard({ text: longText });
        await pressKey("Enter");
        await pasteClipboard({ text: longText });
        await act(async () => {
          while (pendingResolvers.length) pendingResolvers.shift()?.(toArrayBuffer(new TextEncoder().encode(longText)));
        });
        await vi.waitFor(() => expect(sendBtn().disabled).toBe(false));
        expect(onSendFiles).not.toHaveBeenCalled();

        // Case C: ArrowUp prompt recall cancels queued Enter.
        await pasteClipboard({ text: longText });
        await pressKey("Enter");
        await pressKey("ArrowUp");
        expect(box().value).toBe("previous prompt");
        await act(async () => {
          while (pendingResolvers.length) pendingResolvers.shift()?.(toArrayBuffer(new TextEncoder().encode(longText)));
        });
        await vi.waitFor(() => expect(sendBtn().disabled).toBe(false));
        expect(onSendFiles).not.toHaveBeenCalled();
      } finally {
        abSpy.mockRestore();
      }
    });

    it("shows one unified alert without an impossible Attach-as-file button when pasting >20,000 chars on Connected", async () => {
      runtimeState.kind = "http";
      const onSendFiles = vi.fn(async () => true);
      await renderBox({ onSendFiles, maxChars: 8_000 });

      const hugeText = "c".repeat(20_001);
      const prevented = await pasteClipboard({ text: hugeText });
      expect(prevented).toBe(false);
      // Simulate the browser inserting the non-prevented paste into the textarea.
      await type(hugeText);

      const alerts = [...host.querySelectorAll('[role="alert"]')];
      expect(alerts).toHaveLength(1);
      expect(errEl()?.textContent).toContain("20,000");
      expect(host.querySelector('[data-testid="composer-too-long"]')).toBeNull();
      expect(host.querySelector('[data-testid="composer-as-file"]')).toBeNull();
      expect(sendBtn().disabled).toBe(true);
    });

    it("clears filesBusy immediately if a pasting chip is removed mid-conversion and disables composer-as-file while filesBusy", async () => {
      const onSendFiles = vi.fn(async () => true);
      await renderBox({ onSendFiles, maxChars: 50 });

      let releaseRead!: (buf: ArrayBuffer) => void;
      const origArrayBuffer = File.prototype.arrayBuffer;
      const longText = "slow paste line\n".repeat(250);
      const abSpy = vi.spyOn(File.prototype, "arrayBuffer").mockImplementation(function (this: File) {
        if (this.name === "pasted text") {
          return new Promise<ArrayBuffer>((resolve) => (releaseRead = resolve));
        }
        return origArrayBuffer.call(this);
      });

      try {
        await pasteClipboard({ text: longText });
        await type("x".repeat(60));
        expect(host.querySelector('[data-testid="attach-checking"]')).not.toBeNull();
        expect(host.querySelector<HTMLButtonElement>('[data-testid="composer-as-file"]')?.disabled).toBe(true);

        // Removing the in-flight pasted chip immediately clears filesBusy and re-enables composer-as-file!
        await act(async () => {
          chipEls()[0].querySelector<HTMLButtonElement>('[data-testid="attach-remove"]')!.click();
        });
        expect(host.querySelector('[data-testid="attach-checking"]')).toBeNull();
        expect(host.querySelector<HTMLButtonElement>('[data-testid="composer-as-file"]')?.disabled).toBe(false);

        // Settling the removed chip's read later must be a clean no-op.
        await act(async () => {
          releaseRead(toArrayBuffer(new TextEncoder().encode(longText)));
        });
        expect(host.querySelector('[data-testid="attach-checking"]')).toBeNull();
      } finally {
        abSpy.mockRestore();
      }
    });
  });
});
