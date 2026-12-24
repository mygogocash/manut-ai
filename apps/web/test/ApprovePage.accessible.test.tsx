import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApprovePage } from "../src/approve/ApprovePage";
import { ownerStrings } from "../src/approve/strings";
import { renderWithApi, sampleView, stubApi } from "./helpers";

const TOKEN = "tok_b01";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ApprovePage accessible two-step and hold confirmation (#1152)", () => {
  it("shows Thai proposed labels ตรวจผู้รับก่อนส่ง and ยืนยันแบบสองขั้น and supports cancelable hold + 2-step keyboard confirm", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["th-TH"]);
    const s = ownerStrings("th");
    const decide = vi.fn(() => Promise.resolve(sampleView({ state: "dispatching", decidedAt: new Date().toISOString() })));
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView()), decide }));

    expect(await screen.findByTestId("approve-check-recipient")).toBeTruthy();
    expect(screen.getByTestId("approve-check-recipient").textContent).toContain("ตรวจผู้รับก่อนส่ง");
    expect(screen.getByTestId("approve-two-step-summary").textContent).toContain("ยืนยันแบบสองขั้น");
    expect(s.checkRecipient("คุณเมย์", s.kindLineReply)).toBe(`ตรวจผู้รับก่อนส่ง: คุณเมย์ (${s.kindLineReply})`);
    expect(s.twoStepConfirm).toBe("ยืนยันแบบสองขั้น");

    // Expand the accessible confirmation panel.
    fireEvent.click(screen.getByTestId("approve-two-step-summary"));
    const step1 = await screen.findByTestId("approve-confirm-step1");
    expect(step1.style.minHeight).toBe("44px");
    expect(screen.getByTestId("approve-confirm-hold").style.minHeight).toBe("44px");

    // Step 1 arms without calling decide; Cancel disarms with nothing sent.
    fireEvent.click(step1);
    expect(decide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("approve-confirm-cancel"));
    expect(screen.queryByTestId("approve-confirm-step2")).toBeNull();
    expect(decide).not.toHaveBeenCalled();

    // Deliberate Step 1 -> Step 2 calls decide strictly once.
    fireEvent.click(screen.getByTestId("approve-confirm-step1"));
    const step2 = screen.getByTestId("approve-confirm-step2");
    await act(async () => {
      fireEvent.click(step2);
    });
    expect(decide).toHaveBeenCalledTimes(1);
    expect(decide).toHaveBeenCalledWith(TOKEN, true);
  });

  it("cancels early hold release without sending and confirms once after deliberate hold completion and release", async () => {
    vi.useFakeTimers();
    const decide = vi.fn(() => Promise.resolve(sampleView({ state: "dispatching" })));
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView()), decide }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    fireEvent.click(screen.getByTestId("approve-two-step-summary"));
    const hold = screen.getByTestId("approve-confirm-hold");
    vi.spyOn(hold, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 200,
      bottom: 44,
      width: 200,
      height: 44,
      toJSON: () => ({}),
    });

    // Early release sends nothing.
    fireEvent.pointerDown(hold, { button: 0, pointerId: 1, clientX: 50, clientY: 20 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    fireEvent.pointerUp(hold, { button: 0, pointerId: 1, clientX: 50, clientY: 20 });
    expect(decide).not.toHaveBeenCalled();

    // Full hold + release inside target confirms strictly once.
    fireEvent.pointerDown(hold, { button: 0, pointerId: 2, clientX: 50, clientY: 20 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    await act(async () => {
      fireEvent.pointerUp(hold, { button: 0, pointerId: 2, clientX: 50, clientY: 20 });
    });
    expect(decide).toHaveBeenCalledTimes(1);
  });

  it("shows Thai ตรวจสอบสถานะ on unknown status, reconciles read-only to confirmed without calling decide again, and separates accepted vs delivered vs read (#1153)", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["th-TH"]);
    let reads = 0;
    const getApproval = vi.fn(() =>
      Promise.resolve(
        sampleView({
          customerName: "คุณเมย์",
          replyText: "รับของได้เวลา 17.30 น.",
          state: reads++ === 0 ? "unknown" : "confirmed",
        }),
      ),
    );
    const decide = vi.fn();

    renderWithApi(<ApprovePage token={TOKEN} pollMs={60_000} />, stubApi({ getApproval, decide }));

    const checkBtn = await screen.findByTestId("approve-check-status");
    expect(checkBtn.textContent).toBe("ตรวจสอบสถานะ");

    fireEvent.click(checkBtn);
    const stages = await screen.findByTestId("approve-delivery-stages");
    expect(stages.textContent).toContain("รับคำสั่งแล้ว");
    expect(stages.textContent).toContain("ส่งถึงระบบปลายทางแล้ว");
    expect(stages.textContent).toContain("สถานะการอ่าน: ไม่มีการรายงาน");
    expect(decide).not.toHaveBeenCalled();
    expect(getApproval).toHaveBeenCalledTimes(2);
  });

  it("renders status-check failures on the unknown card and keeps retry enabled", async () => {
    let reads = 0;
    const getApproval = vi.fn(() => {
      if (reads++ === 0) return Promise.resolve(sampleView({ state: "unknown" }));
      return Promise.reject(new Error("network down"));
    });

    renderWithApi(<ApprovePage token={TOKEN} pollMs={60_000} />, stubApi({ getApproval }));

    const checkBtn = await screen.findByTestId("approve-check-status");
    fireEvent.click(checkBtn);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBeTruthy();
    expect(screen.getByTestId("approve-check-status").getAttribute("aria-disabled")).toBeNull();
  });

  it("discards stale status-check responses after a decision starts", async () => {
    let resolveStale!: (view: ReturnType<typeof sampleView>) => void;
    const decide = vi.fn(() => Promise.resolve(sampleView({ state: "dispatching" })));
    let step = 0;
    const apiGet = vi.fn(() => {
      step += 1;
      if (step === 1) return Promise.resolve(sampleView({ state: "proposed" }));
      if (step === 2) return Promise.reject(new Error("network down"));
      return new Promise<ReturnType<typeof sampleView>>((resolve) => {
        resolveStale = resolve;
      });
    });
    let decideCount = 0;
    const apiDecide = vi.fn(() => {
      decideCount += 1;
      if (decideCount === 1) return Promise.reject(new Error("timeout"));
      return decide();
    });

    renderWithApi(<ApprovePage token={TOKEN} pollMs={60_000} />, stubApi({ getApproval: apiGet, decide: apiDecide }));
    const approveBtn = await screen.findByRole("button", { name: ownerStrings("en").approve });
    fireEvent.click(approveBtn);

    const checkBtn = await screen.findByTestId("approve-check-status");
    fireEvent.click(checkBtn);

    // Approve again while the status check is still in flight; the later stale proposed snapshot must be ignored.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: ownerStrings("en").approve }));
    });
    expect(await screen.findByText(ownerStrings("en").sendingTag)).toBeTruthy();

    await act(async () => {
      resolveStale(sampleView({ state: "proposed" }));
    });
    expect(screen.getByText(ownerStrings("en").sendingTag)).toBeTruthy();
    expect(screen.queryByRole("button", { name: ownerStrings("en").approve })).toBeNull();
  });
});
