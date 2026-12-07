/// An answer still out when the person signs out, in the mobile shell (CodeRabbit on #570). The shell is off unless the address asks for
/// it when the page loads, so the address is set before the app's module is read.
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type WebAnswer } from "../src/api";
import { OwnerApp } from "../src/app/OwnerApp";
import { approvalJson, listing, OWNED, T0 } from "./appKit";
import { renderWithApi, stubApi } from "./helpers";

vi.hoisted(() => {
  window.history.replaceState(null, "", "/app/?shell=1#chat");
});

const REPLY = "ขออภัยที่พัสดุล่าช้านะคะ ของออกจากคลังแล้วค่ะ";

describe("an answer still out when the person signs out", () => {
  it("does not put the first person's request back for whoever signs in next on the tab", async () => {
    let signedIn = true;
    let failReads = false;
    let release: (answer: WebAnswer) => void = () => undefined;
    const api = stubApi({
      webShops: async () => (signedIn ? { signedIn: true, shops: [OWNED] } : { signedIn: false, emailSignIn: true }),
      webApprovals: async (_shop, state): Promise<WebAnswer> => {
        if (failReads) throw new ApiError(0, "offline");
        return state === "recent" ? listing("recent") : listing("open", approvalJson({ id: "bm-reply", createdAt: T0, detail: { actionId: "bm-reply",
          operationType: "line.message.push", targetResourceId: "bot", recipient: "U-c", text: REPLY } }));
      },
      webDecide: () => new Promise<WebAnswer>((resolve) => { release = resolve; }),
      webSignOut: async () => { signedIn = false; },
      requestEmailCode: async () => ({ sent: true as const, expiresIn: 600, resendIn: 60 }),
      webSignIn: async () => { signedIn = true; failReads = true; },
    });
    renderWithApi(<OwnerApp />, api);
    await waitFor(() => expect(document.querySelector("[data-ask]")).toBeTruthy());
    const approve = Array.from(document.querySelectorAll("[data-ask] button")).find((b) => b.textContent === "Approve") as HTMLElement;
    fireEvent.click(approve);
    fireEvent.click(await screen.findByTestId("shell-tab-more"));
    fireEvent.click(await screen.findByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-out"));
    await act(async () => void (await new Promise((r) => setTimeout(r, 100))));
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.click(screen.getByTestId("shell-tab-manut"));
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "ton@northlight.example" } });
    await act(async () => release({ status: 200, body: { result: { ok: true }, action: "confirmed" } }));
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByRole("heading", { name: "Check your email" });
    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: "482915" } });
    await waitFor(() => expect(failReads).toBe(true));
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    expect(document.body.textContent).not.toContain(REPLY);
  });
});
