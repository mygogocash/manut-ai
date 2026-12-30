// @vitest-environment jsdom
// Unit and accessibility tests for all seven U10 shared state primitives (StateEmpty, StateLoad, StateError,
// StateDown, StateNoRight, UpdateReady, StateCrash), plus stylesheet token hygiene and five-locale copy parity.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SKELETON_DELAY_MS, SKELETON_SAY_MS, SKELETON_SLOW_MS } from "@manut/ui-kit";
import { LANGS, setLang } from "../../i18n";
import {
  STATES_COPY,
  StateCrash,
  StateDown,
  StateEmpty,
  StateError,
  StateLoad,
  StateNoRight,
  UpdateReady,
  type StateCopyKey,
  type StateEmptyPreset,
} from "./index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CSS_PATH = join(__dirname, "statesU10.css");
const FAKE_KEY = ["sk", "ant", "api03", "abcdefghijklmnopqrstuvwxyz0123456789"].join("-");

describe("U10 shared state primitives", () => {
  let host: HTMLDivElement;
  let root: Root;

  const renderNode = (node: React.ReactNode) => {
    act(() => {
      root.render(node);
    });
  };

  beforeEach(() => {
    setLang("en");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    vi.useRealTimers();
    act(() => root.unmount());
    host.remove();
  });

  describe("StateEmpty", () => {
    const presets: readonly StateEmptyPreset[] = ["needs", "library", "memory", "payouts", "routines", "code"];

    it("renders all six canonical starter presets in Thai and English with decorative faces and action callbacks", () => {
      const onAction = vi.fn();
      for (const preset of presets) {
        renderNode(<StateEmpty preset={preset} lang="th" onAction={onAction} framed testId={`empty-${preset}`} />);
        const el = host.querySelector(`[data-testid="empty-${preset}"]`)!;
        expect(el.className).toContain("u10-box");
        expect(el.querySelector(`[data-testid="empty-${preset}-face"]`)?.getAttribute("aria-hidden")).toBe("true");
        const button = el.querySelector<HTMLButtonElement>(`[data-testid="empty-${preset}-action"]`)!;
        act(() => button.click());
      }
      expect(onAction).toHaveBeenCalledTimes(presets.length);

      renderNode(<StateEmpty preset="needs" lang="en" level={3} testId="empty-en" />);
      const heading = host.querySelector('[data-testid="empty-en"] h3');
      expect(heading?.textContent).toBe("Nothing waiting on you");
    });

    it("supports line icon fallback when member is omitted and custom primary + secondary actions", () => {
      const primary = vi.fn();
      const secondary = vi.fn();
      renderNode(
        <StateEmpty
          icon="inbox"
          title="Custom empty"
          line="Items will appear here."
          action={{ label: "Start now", kind: "primary", onClick: primary, testId: "empty-primary" }}
          secondaryAction={{ label: "Learn more", kind: "quiet", onClick: secondary, testId: "empty-secondary" }}
        />,
      );
      expect(host.querySelector(".u10-empty-icon")?.getAttribute("aria-hidden")).toBe("true");
      act(() => {
        host.querySelector<HTMLButtonElement>('[data-testid="empty-primary"]')?.click();
        host.querySelector<HTMLButtonElement>('[data-testid="empty-secondary"]')?.click();
      });
      expect(primary).toHaveBeenCalledTimes(1);
      expect(secondary).toHaveBeenCalledTimes(1);
    });
  });

  describe("StateLoad", () => {
    it("waits 200ms before showing shapes, announces after 1s in a polite region, and shows the slow note after 10s", () => {
      vi.useFakeTimers();
      renderNode(<StateLoad layout="page" lang="th" />);

      const container = host.querySelector('[data-testid="state-load"]')!;
      expect(container.getAttribute("aria-busy")).toBe("true");
      expect(host.querySelector('[data-testid="state-load-shapes"]')).toBeNull();
      const status = host.querySelector('[data-testid="state-load-status"]')!;
      expect(status.getAttribute("role")).toBe("status");
      expect(status.getAttribute("aria-live")).toBe("polite");
      expect(status.textContent).toBe("");

      act(() => {
        vi.advanceTimersByTime(SKELETON_DELAY_MS - 1);
      });
      expect(host.querySelector('[data-testid="state-load-shapes"]')).toBeNull();

      act(() => {
        vi.advanceTimersByTime(1);
      });
      const shapes = host.querySelector('[data-testid="state-load-shapes"]')!;
      expect(shapes.getAttribute("aria-hidden")).toBe("true");
      expect(shapes.querySelectorAll(".u10-skel").length).toBeGreaterThanOrEqual(6);

      act(() => {
        vi.advanceTimersByTime(SKELETON_SAY_MS - SKELETON_DELAY_MS);
      });
      expect(status.textContent).toContain("กำลังโหลด");
      expect(host.querySelector('[data-testid="state-load-slow"]')).toBeNull();

      act(() => {
        vi.advanceTimersByTime(SKELETON_SLOW_MS - SKELETON_SAY_MS);
      });
      expect(host.querySelector('[data-testid="state-load-slow"]')?.textContent).toBe(
        "กำลังเปิดงานล่าสุดของคุณ เน็ตช้ากว่าปกติ",
      );
    });

    it("supports immediate rendering, slowVisible, and list/cards/detail layouts", () => {
      for (const layout of ["list", "cards", "detail"] as const) {
        renderNode(<StateLoad layout={layout} immediate slowVisible lang="en" testId={`load-${layout}`} />);
        expect(host.querySelector(`[data-testid="load-${layout}-shapes"]`)).not.toBeNull();
        expect(host.querySelector(`[data-testid="load-${layout}-slow"]`)?.textContent).toContain("slower than usual");
      }
    });
  });

  describe("StateError", () => {
    it("renders card error with member face, masked details, polite live region, and action callbacks", () => {
      const onPrimary = vi.fn();
      const onRetry = vi.fn();
      const onReport = vi.fn();

      renderNode(
        <StateError
          member="ton"
          who="Ton"
          message="Could not read this file. The file format is unsupported. Nothing was changed."
          summary="march-ledger.csv could not be opened"
          details={`decrypt failed for ${FAKE_KEY}`}
          primaryAction={{ label: "Upload another file", onClick: onPrimary, testId: "err-primary" }}
          onRetry={onRetry}
          onReport={onReport}
        />,
      );

      expect(host.querySelector('[data-testid="state-error-face"]')?.getAttribute("aria-hidden")).toBe("true");
      const banner = host.querySelector('[data-testid="state-error-banner"]')!;
      expect(banner.getAttribute("role")).toBe("status");
      expect(banner.textContent).toContain("march-ledger.csv could not be opened");

      // Sensitive tokens in details are always masked before reaching the DOM.
      const code = host.querySelector('[data-testid="state-error-details-code"]')!;
      expect(code.textContent).toContain("decrypt failed");
      expect(code.textContent).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");

      act(() => {
        host.querySelector<HTMLButtonElement>('[data-testid="err-primary"]')?.click();
        host.querySelector<HTMLButtonElement>('[data-testid="state-error-retry"]')?.click();
        host.querySelector<HTMLButtonElement>('[data-testid="state-error-report"]')?.click();
      });
      expect(onPrimary).toHaveBeenCalledTimes(1);
      expect(onRetry).toHaveBeenCalledTimes(1);
      expect(onReport).toHaveBeenCalledTimes(1);
    });

    it("renders inline unsent-draft error with draft preview, Send again, Edit, and optional alert role", () => {
      const onRetry = vi.fn();
      const onEdit = vi.fn();
      renderNode(
        <StateError
          variant="inline"
          lang="th"
          urgent
          draftText="แล้วของรายการเมื่อวานล่ะ"
          onRetry={onRetry}
          onEdit={onEdit}
        />,
      );
      expect(host.querySelector('[role="alert"]')?.textContent).toContain("ส่งข้อความไม่สำเร็จ เก็บเป็นร่างไว้แล้ว");
      expect(host.querySelector('[data-testid="state-error-draft"]')?.textContent).toBe("แล้วของรายการเมื่อวานล่ะ");

      act(() => {
        host.querySelector<HTMLButtonElement>('[data-testid="state-error-retry"]')?.click();
        host.querySelector<HTMLButtonElement>('[data-testid="state-error-edit"]')?.click();
      });
      expect(onRetry).toHaveBeenCalledTimes(1);
      expect(onEdit).toHaveBeenCalledTimes(1);
    });
  });

  describe("StateDown", () => {
    it("renders outage warning banner, paused portrait with start time, capability lists, and retry callback", () => {
      const onRetry = vi.fn();
      renderNode(<StateDown since="10:35" lang="th" onRetry={onRetry} />);

      const banner = host.querySelector('[data-testid="state-down-banner"]')!;
      expect(banner.getAttribute("role")).toBe("status");
      expect(banner.textContent).toContain("Manut AI ขัดข้องอยู่");
      expect(host.textContent).toContain("ทีมพักชั่วคราว");
      expect(host.textContent).toContain("เริ่มเมื่อ 10:35");

      const face = host.querySelector('[data-testid="state-down-face"]')!;
      expect(face.getAttribute("data-s")).toBe("paused");
      expect(face.getAttribute("aria-hidden")).toBe("true");

      const availableItems = [...host.querySelectorAll('[data-testid="state-down-available"] li')].map((el) => el.textContent);
      const unavailableItems = [...host.querySelectorAll('[data-testid="state-down-unavailable"] li')].map((el) => el.textContent);
      expect(availableItems).toEqual(["อ่านแชตที่เก็บไว้ในเครื่อง", "เขียนร่างไว้ส่งทีหลัง"]);
      expect(unavailableItems).toEqual(["ส่งข้อความและอนุมัติงาน"]);

      act(() => {
        host.querySelector<HTMLButtonElement>('[data-testid="state-down-retry"]')?.click();
      });
      expect(onRetry).toHaveBeenCalledTimes(1);

      // English defaults match shipped offline capabilities, and callers can supply custom lists when needed.
      renderNode(<StateDown lang="en" testId="state-down-en" />);
      expect([...host.querySelectorAll('[data-testid="state-down-en-available"] li')].map((el) => el.textContent)).toEqual([
        "Read saved chats",
        "Write a draft to send later",
      ]);
      expect([...host.querySelectorAll('[data-testid="state-down-en-unavailable"] li')].map((el) => el.textContent)).toEqual([
        "Sending messages and approving jobs",
      ]);

      renderNode(
        <StateDown
          lang="en"
          available={["Custom local check"]}
          unavailable={["Custom remote check"]}
          testId="state-down-custom"
        />,
      );
      expect([...host.querySelectorAll('[data-testid="state-down-custom-available"] li')].map((el) => el.textContent)).toEqual([
        "Custom local check",
      ]);
      expect([...host.querySelectorAll('[data-testid="state-down-custom-unavailable"] li')].map((el) => el.textContent)).toEqual([
        "Custom remote check",
      ]);
    });
  });

  describe("StateNoRight", () => {
    it("renders owner-only access message distinct from empty state, supports request access and back callbacks", () => {
      const onRequest = vi.fn();
      const onBack = vi.fn();
      renderNode(
        <StateNoRight
          lang="th"
          area="รายงานรายรับประจำเดือน"
          ownerName="ณัชชา"
          viewerName="ปาล์ม"
          onRequestAccess={onRequest}
          onBack={onBack}
        />,
      );

      const section = host.querySelector('[data-testid="state-no-right"]')!;
      expect(section.getAttribute("aria-labelledby")).toBeTruthy();
      expect(section.textContent).toContain("หน้านี้ดูได้เฉพาะเจ้าของ");
      expect(section.textContent).toContain("รายงานรายรับประจำเดือน ณัชชายังไม่ได้เปิดให้ปาล์มดู");
      expect(host.querySelector('[data-testid="state-no-right-request"]')?.textContent).toBe("ขอดูจากณัชชา");

      act(() => {
        host.querySelector<HTMLButtonElement>('[data-testid="state-no-right-request"]')?.click();
        host.querySelector<HTMLButtonElement>('[data-testid="state-no-right-back"]')?.click();
      });
      expect(onRequest).toHaveBeenCalledTimes(1);
      expect(onBack).toHaveBeenCalledTimes(1);

      // After access is requested, the primary button disables and the polite live region announces confirmation.
      renderNode(
        <StateNoRight
          lang="en"
          member={null}
          requestSent
          onRequestAccess={onRequest}
        />,
      );
      expect(host.querySelector(".u10-empty-icon")).not.toBeNull();
      expect(host.querySelector<HTMLButtonElement>('[data-testid="state-no-right-request"]')?.disabled).toBe(true);
      expect(host.querySelector('[data-testid="state-no-right-status"]')?.textContent).toBe("Access request sent.");
    });
  });

  describe("UpdateReady", () => {
    it("traps Tab/Shift+Tab, marks background inert, handles Escape, masks errors, and restores focus to opener", () => {
      const onLater = vi.fn();
      const onUpdate = vi.fn();

      const renderWithOpener = (open: boolean) =>
        renderNode(
          <>
            <button type="button" data-testid="update-opener">
              Check updates
            </button>
            <UpdateReady
              open={open}
              version="0.4.2"
              lang="th"
              workingMembers={["Nam", "Ton"]}
              highlights={["สรุปตารางคำสั่งซื้อจาก CSV ได้เร็วขึ้น", "แจ้งเตือนรายการค้างส่งในแชต"]}
              error={`install failed ${FAKE_KEY}`}
              onLater={onLater}
              onUpdate={onUpdate}
            />
          </>,
        );

      renderWithOpener(false);
      const opener = host.querySelector<HTMLButtonElement>('[data-testid="update-opener"]')!;
      opener.focus();
      expect(document.activeElement).toBe(opener);

      renderWithOpener(true);

      const dialog = document.querySelector('[data-testid="update-ready"]')!;
      expect(dialog.getAttribute("role")).toBe("dialog");
      expect(dialog.getAttribute("aria-modal")).toBe("true");
      expect(dialog.textContent).toContain("อัปเดตเป็นรุ่น 0.4.2 ไหม");
      expect(dialog.textContent).toContain("Nam กับ Ton");
      expect(document.querySelectorAll('[data-testid="update-ready-highlights"] li')).toHaveLength(2);
      expect(document.querySelector('[data-testid="update-ready-error"]')?.textContent).not.toContain(
        "abcdefghijklmnopqrstuvwxyz0123456789",
      );

      // Background sibling host is marked inert while the modal is open.
      expect(host.hasAttribute("inert")).toBe(true);

      const laterBtn = document.querySelector<HTMLButtonElement>('[data-testid="update-ready-later"]')!;
      const confirmBtn = document.querySelector<HTMLButtonElement>('[data-testid="update-ready-confirm"]')!;
      expect(document.activeElement).toBe(confirmBtn);

      // Tab from the last button wraps back to the first button inside the dialog.
      act(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
      });
      expect(document.activeElement).toBe(laterBtn);

      // Shift+Tab from the first button wraps back to the last button inside the dialog.
      act(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }));
      });
      expect(document.activeElement).toBe(confirmBtn);

      // Confirm click fires onUpdate.
      act(() => confirmBtn.click());
      expect(onUpdate).toHaveBeenCalledTimes(1);

      // Escape calls onLater.
      act(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(onLater).toHaveBeenCalledTimes(1);

      // Closing unmounts the portal, clears inert from the background host, and restores focus to the opener.
      renderWithOpener(false);
      expect(document.querySelector('[data-testid="update-ready"]')).toBeNull();
      expect(host.hasAttribute("inert")).toBe(false);
      expect(document.activeElement).toBe(opener);
    });

    it("blocks Escape and backdrop dismissal while busy installing", () => {
      const onLater = vi.fn();
      const onUpdate = vi.fn();
      renderNode(<UpdateReady open version="0.4.2" busy onLater={onLater} onUpdate={onUpdate} />);

      act(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        document.querySelector('[data-testid="update-ready-scrim"]')?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      });
      expect(onLater).not.toHaveBeenCalled();
      expect(document.querySelector('[data-testid="update-ready-confirm"]')?.getAttribute("aria-busy")).toBe("true");
    });

    it("wraps action buttons in flex-stretchable slots for full-width mobile buttons", () => {
      renderNode(<UpdateReady open modal={false} version="0.4.2" onLater={() => {}} onUpdate={() => {}} />);
      const slots = host.querySelectorAll(".u10-actions-end > .u10-action-slot");
      expect(slots).toHaveLength(2);
      expect(slots[0]?.querySelector('[data-testid="update-ready-later"]')).not.toBeNull();
      expect(slots[1]?.querySelector('[data-testid="update-ready-confirm"]')).not.toBeNull();
    });
  });

  describe("StateCrash", () => {
    it("renders crash recovery surface with Manut portrait, masked details, and Reopen/report callbacks", () => {
      const onRetry = vi.fn();
      const onReport = vi.fn();
      renderNode(
        <StateCrash
          lang="th"
          details={`render failed near ${FAKE_KEY}`}
          onRetry={onRetry}
          onReport={onReport}
        />,
      );

      const crash = host.querySelector('[data-testid="state-crash"]')!;
      expect(crash.getAttribute("role")).toBe("alert");
      expect(crash.querySelector("h1")?.textContent).toBe("หน้านี้เปิดไม่ขึ้น");
      expect(crash.textContent).toContain("งานของคุณเก็บไว้ครบ ไม่มีอะไรถูกส่งออกไป");
      expect(host.querySelector('[data-testid="state-crash-details-code"]')?.textContent).not.toContain(
        "abcdefghijklmnopqrstuvwxyz0123456789",
      );

      act(() => {
        host.querySelector<HTMLButtonElement>('[data-testid="state-crash-retry"]')?.click();
        host.querySelector<HTMLButtonElement>('[data-testid="state-crash-report"]')?.click();
      });
      expect(onRetry).toHaveBeenCalledTimes(1);
      expect(onReport).toHaveBeenCalledTimes(1);
    });
  });

  describe("copy parity and stylesheet token hygiene", () => {
    it("keeps all five locales complete with matching placeholders, no Thai polite particles, and no English 'shop'", () => {
      const enKeys = (Object.keys(STATES_COPY.en) as StateCopyKey[]).sort();
      const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

      for (const locale of LANGS) {
        const keys = (Object.keys(STATES_COPY[locale]) as StateCopyKey[]).sort();
        expect(keys, locale).toEqual(enKeys);
        for (const key of enKeys) {
          const text = STATES_COPY[locale][key];
          expect(text.trim().length, `${locale}.${key}`).toBeGreaterThan(0);
          expect(placeholders(text), `${locale}.${key}`).toEqual(placeholders(STATES_COPY.en[key]));
        }
      }

      for (const [key, text] of Object.entries(STATES_COPY.th)) {
        expect(text, `th.${key}`).not.toMatch(/(ครับ|ค่ะ|คะ|นะครับ|นะคะ)/);
      }
      for (const [key, text] of Object.entries(STATES_COPY.en)) {
        expect(text, `en.${key}`).not.toMatch(/\bshop\b/i);
      }
    });

    it("uses only semantic corner, font, and motion tokens in statesU10.css and stretches mobile action slots", () => {
      const css = readFileSync(CSS_PATH, "utf8");
      expect(css).not.toMatch(/border-radius:\s*\d+px/);
      expect(css).not.toMatch(/\blinear\(/);
      expect(css).not.toMatch(/manut[\s-]?sans/i);
      expect(css).not.toMatch(/--aui-(?:on-)?yes\b/);
      expect(css).toMatch(/@media\s*\(max-width:\s*760px\)[\s\S]*\.u10-actions-end\s*>\s*\*[\s\S]*flex:\s*1 1 auto/);
      expect(css).toMatch(/@media\s*\(max-width:\s*760px\)[\s\S]*\.u10-actions-end\s+\.u10-action-slot[\s\S]*display:\s*flex/);
      expect(css).toMatch(/@media\s*\(max-width:\s*760px\)[\s\S]*\.u10-actions-end\s+\.k-btn[\s\S]*width:\s*100%/);
    });

    it("imports @manut/ui-kit/controls.css before ./statesU10.css in every state component for direct-import cascade safety", () => {
      const stateFiles = [
        "StateEmpty.tsx",
        "StateLoad.tsx",
        "StateError.tsx",
        "StateDown.tsx",
        "StateNoRight.tsx",
        "UpdateReady.tsx",
        "StateCrash.tsx",
        "index.ts",
      ];
      for (const file of stateFiles) {
        const src = readFileSync(join(__dirname, file), "utf8");
        const controlsIdx = src.indexOf('import "@manut/ui-kit/controls.css";');
        const statesIdx = src.indexOf('import "./statesU10.css";');
        expect(controlsIdx, `${file} missing controls.css import`).toBeGreaterThanOrEqual(0);
        expect(statesIdx, `${file} missing statesU10.css import`).toBeGreaterThan(controlsIdx);
      }
    });
  });
});
