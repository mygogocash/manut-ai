/// A read of the owner's requests that is still out when the account is deleted from Data controls (item 344b). It runs in the
/// mobile shell, which is off unless the address asks for it when the page loads, so the address is set before the app's module is read.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WebAnswer } from "../src/api";
import { createFakeApi, PRACTICE_SIGN_IN_CODE } from "../src/api/fake";
import { OwnerApp } from "../src/app/OwnerApp";
import { appEn as en } from "@manut/mobile-ui";
import { renderWithApi } from "./helpers";

vi.hoisted(() => {
  window.history.replaceState(null, "", "/app/?shell=1");
});

const GREETING = /^Good (morning|afternoon|evening), Fon$/;

describe("a read still out when the account is deleted", () => {
  it("cannot sign the person back in or bring their requests back once the deletion is done", async () => {
    const api = createFakeApi({ pagePath: () => "/app/", pageSearch: () => "" });
    window.history.replaceState(null, "", "/app/?shell=1");
    renderWithApi(<OwnerApp />, api, "fake");
    fireEvent.change(await screen.findByLabelText("Email", {}, { timeout: 5000 }), { target: { value: "fon@northlight.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText(/Practice mode: no email was sent/);
    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: PRACTICE_SIGN_IN_CODE } });
    await screen.findByRole("heading", { name: GREETING });
    fireEvent.click(await screen.findByTestId("shell-tab-more"));
    fireEvent.click(await screen.findByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-data"));
    const field = await screen.findByLabelText("Type Northlight Studio");
    // What the practice world would have answered before the deletion, kept to hand to the read that is still out.
    const session = await api.webShops();
    if (!session.signedIn) throw new Error("the practice person is signed in");
    const real = api.webApprovals.bind(api);
    const before = new Map<string, WebAnswer>();
    for (const shop of session.shops) for (const state of ["open", "recent"] as const) before.set(`${shop.id}/${state}`, await real(shop.id, state));
    // The next read's first answer is held back, and says the session ended, so that read goes to reopen the session when it is let go.
    let release: () => void = () => {};
    let held = true;
    api.webApprovals = (shop, state) => {
      if (held) {
        held = false;
        return new Promise<WebAnswer>((resolve) => {
          release = () => resolve({ status: 401, body: { error: "session_ended", shop } });
        });
      }
      return Promise.resolve(before.get(`${shop}/${state}`)!);
    };
    api.webShops = () => Promise.resolve(session);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    fireEvent.change(field, { target: { value: "Northlight Studio" } });
    fireEvent.click(screen.getByTestId("account-delete"));
    expect(await screen.findByLabelText("Email", {}, { timeout: 5000 })).toBeTruthy();
    await act(async () => {
      release();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByLabelText("Email")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: GREETING })).toBeNull();
  });

  it("keeps no answer that was still on its way when the account was deleted, for the next person to sign in", async () => {
    const api = createFakeApi({ pagePath: () => "/app/", pageSearch: () => "" });
    window.history.replaceState(null, "", "/app/?shell=1");
    renderWithApi(<OwnerApp />, api, "fake");
    fireEvent.change(await screen.findByLabelText("Email", {}, { timeout: 5000 }), { target: { value: "fon@baanmali.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText(/Practice mode: no email was sent/);
    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: PRACTICE_SIGN_IN_CODE } });
    await screen.findByRole("heading", { name: GREETING });
    // One answer is sent and held on its way.
    let release: (answer: WebAnswer) => void = () => undefined;
    const decide = vi.fn(() => new Promise<WebAnswer>((resolve) => {
      release = resolve;
    }));
    api.webDecide = decide;
    // The reads that follow are answered as the practice world did before the deletion, so the late answer's own reread does
    // not find the session over and clear the answers itself: only the epoch can stop it.
    const session = await api.webShops();
    if (!session.signedIn) throw new Error("the practice person is signed in");
    const real = api.webApprovals.bind(api);
    const before = new Map<string, WebAnswer>();
    for (const shop of session.shops) for (const state of ["open", "recent"] as const) before.set(`${shop.id}/${state}`, await real(shop.id, state));
    api.webApprovals = (shop, state) => Promise.resolve(before.get(`${shop}/${state}`)!);
    fireEvent.click(await screen.findByTestId("shell-tab-manut"));
    const approve = await screen.findAllByRole("button", { name: /^Approve\b/ }, { timeout: 5000 });
    fireEvent.click(approve[0]!);
    await waitFor(() => expect(decide).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByTestId("shell-tab-more"));
    fireEvent.click(await screen.findByTestId("more-settings"));
    fireEvent.click(await screen.findByTestId("settings-data"));
    fireEvent.change(await screen.findByLabelText("Type Northlight Studio"), { target: { value: "Northlight Studio" } });
    fireEvent.click(screen.getByTestId("account-delete"));
    expect(await screen.findByLabelText("Email", {}, { timeout: 5000 })).toBeTruthy();
    // The late answer says it may or may not have gone, which is the card's warning text.
    await act(async () => {
      release({ status: 200, body: { result: { ok: true }, action: "unknown" } });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "next@baanmali.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText(/Practice mode: no email was sent/);
    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: PRACTICE_SIGN_IN_CODE } });
    await screen.findByRole("heading", { name: GREETING });
    fireEvent.click(await screen.findByTestId("shell-tab-manut"));
    await screen.findAllByRole("button", { name: /^Approve\b/ }, { timeout: 5000 });
    expect(screen.queryByText(en.sendUnknown)).toBeNull();
    expect(within(document.body).queryByText(en.sendUnknown)).toBeNull();
  });
});
