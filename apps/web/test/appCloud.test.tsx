// The owner's web app on the shared cloud client (src/app/cloud.ts, item 341c): live, it signs in, reads its workspaces
// and signs out through @manut/mobile-ui's `webTransport` on the browser's fetch, with this origin's cookies and the
// app's header and no credential of its own; in practice mode and the tests, `pilotTransport` answers those calls from
// the `PilotApi` as the API would, refusals included, so the app reads both alike.
import { cloudClient, webTransport, appEn as s } from "@manut/mobile-ui";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/api";
import { apiErrorOf, pilotTransport } from "../src/app/cloud";
import { OwnerApp } from "../src/app/OwnerApp";
import { OWNED } from "./appKit";
import { renderWithApi, stubApi } from "./helpers";

vi.hoisted(() => {
  window.history.replaceState(null, "", "/app/?shell=0");
});

const ORIGIN = "https://app.manut.test";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("the live app's sign-in, workspaces and sign-out", () => {
  it("go through the web transport with cookies and the app's header, while the code is still asked through the app's API", async () => {
    let signedIn = false;
    const sent: { url: string; init: RequestInit }[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      sent.push({ url, init: init ?? {} });
      if (url.endsWith("/v1/web/sign-in")) {
        signedIn = true;
        return json({ signedIn: true });
      }
      if (url.endsWith("/v1/web/sign-out")) {
        signedIn = false;
        return json({ signedOut: true, shopsEnded: 1 });
      }
      if (url.endsWith("/v1/web/shops")) {
        return signedIn ? json({ shops: [OWNED] }) : json({ error: "signed_out", emailSignIn: true }, 401);
      }
      return json({ state: "open", approvals: [] });
    });
    const requestEmailCode = vi.fn(async () => ({ sent: true as const, expiresIn: 600, resendIn: 60 }));
    const api = stubApi({
      requestEmailCode,
      webApprovals: async (_shop, state) => ({ status: 200, body: { state, approvals: [] } }),
    });
    renderWithApi(<OwnerApp cloud={webTransport({ origin: ORIGIN, fetch })} />, api);
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "fon@northlight.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText("6-digit code"), { target: { value: "482915" } });
    expect(await screen.findByRole("heading", { name: /^Good (morning|afternoon|evening), Fon$/ })).toBeTruthy();
    expect(requestEmailCode).toHaveBeenCalledWith("fon@northlight.example");

    window.location.hash = "#shops";
    fireEvent(window, new HashChangeEvent("hashchange"));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: s.signInTitle })).toBeTruthy();

    const paths = sent.map((r) => new URL(r.url).pathname);
    expect(paths).toEqual(["/v1/web/shops", "/v1/web/shops", "/v1/web/sign-in", "/v1/web/shops", "/v1/web/sign-out"]);
    for (const { url, init } of sent) {
      // Compare parsed origins rather than a string prefix so an arbitrary host suffix cannot match ORIGIN.
      expect(new URL(url).origin).toBe(ORIGIN);
      expect(init.credentials).toBe("same-origin");
      expect(init.headers).toMatchObject({ "x-manut-web": "1" });
      expect(Object.keys(init.headers as Record<string, string>).map((h) => h.toLowerCase())).not.toContain("authorization");
    }
    expect(JSON.parse(String(sent[2]!.init.body))).toEqual({ email: "fon@northlight.example", code: "482915" });
    window.location.hash = "";
  });

  it("says a wrong code from the API in the app's own words", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith("/v1/web/sign-in")
        ? json({ error: "wrong_code", triesLeft: 2 }, 401)
        : json({ error: "signed_out", emailSignIn: true }, 401));
    renderWithApi(<OwnerApp cloud={webTransport({ origin: ORIGIN, fetch })} />, stubApi({
      requestEmailCode: async () => ({ sent: true, expiresIn: 600, resendIn: 60 }),
    }));
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "fon@northlight.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText("6-digit code"), { target: { value: "111111" } });
    expect(await screen.findByText("That code does not match. 2 tries left. Check the newest email from Manut AI.")).toBeTruthy();
  });

  it("says offline when the API cannot be reached on opening", async () => {
    const fetch = vi.fn(async () => Promise.reject(new TypeError("Failed to fetch")));
    renderWithApi(<OwnerApp cloud={webTransport({ origin: ORIGIN, fetch })} />, stubApi({}));
    await waitFor(() => expect(screen.getByText(s.offlineTitle)).toBeTruthy());
  });
});

describe("the practice transport", () => {
  it("answers the moved calls from the PilotApi as the API would, refusals and no answer included", async () => {
    const client = cloudClient(pilotTransport(stubApi({
      webShops: async () => ({ signedIn: false, emailSignIn: false }),
      webSignIn: async () => Promise.reject(new ApiError(401, "wrong_code", undefined, { triesLeft: 1 })),
      webSignOut: async () => Promise.reject(new ApiError(0, "network")),
    })));
    expect(await client.workspaces()).toEqual({ ok: true, value: { signedIn: false, emailSignIn: false } });
    expect(await client.signIn("a@b.c", "123456")).toEqual({ ok: false, refusal: { kind: "refused", status: 401, code: "wrong_code", triesLeft: 1 } });
    expect(await client.signOut()).toEqual({ ok: false, refusal: { kind: "offline" } });
    // Routes it was not moved for are not answered.
    expect(await client.approvals("t_1", "open")).toEqual({ ok: false, refusal: { kind: "failed" } });
  });

  it("passes the address and the code on, and nothing else", async () => {
    const webSignIn = vi.fn(async () => undefined);
    await cloudClient(pilotTransport(stubApi({ webSignIn }))).signIn("fon@northlight.example", "123456");
    expect(webSignIn).toHaveBeenCalledWith({ email: "fon@northlight.example", code: "123456" });
  });

  it("says a refusal back as the sign-in steps read one", () => {
    expect(apiErrorOf({ kind: "offline" })).toMatchObject({ status: 0, code: "network" });
    expect(apiErrorOf({ kind: "failed" })).toMatchObject({ status: 502, code: "bad_response" });
    expect(apiErrorOf({ kind: "refused", status: 429, code: "rate_limited", retryAfter: 30 })).toMatchObject({ status: 429, code: "rate_limited", retryAfter: 30 });
  });
});
