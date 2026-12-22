// The cloud account card (src/cloud/CloudAccount.tsx, item 341c): signed out, asking for a code, typing it, each refusal
// said plainly (a wrong code with the tries left, a code that ended, signing in by email turned off), the workspaces once
// signed in (never the word "shop"), and Sign out, which ends the server's session and then empties the jar, or says why
// it could not. A host with no cloud draws nothing. Nothing secret an answer carried reaches the page, and the code is not
// kept once it has signed someone in.
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { cloudClient, cloudEn as w, MobileHostProvider, type CloudReply, type CloudRequest, type CloudTransport, type MobileHost } from "../src";
import { CloudAccount, useCloudAccount, type CloudAccountState } from "../src/cloud/CloudAccount";

const SECRET = "mat1.do-not-show";

/** A phone-shaped stand-in: an API that answers by route, and a jar that holds a sign-in or not. Every answer carries a
 *  token-shaped field the contract does not have, so a test can see that none reaches the page. */
function cloud(routes: Partial<Record<string, (request: CloudRequest) => CloudReply>>, signedIn = false) {
  const sent: CloudRequest[] = [];
  const jar = { signedIn, cleared: 0 };
  const transport: CloudTransport = {
    send: async (request) => {
      sent.push(request);
      const route = routes[request.path];
      if (!route) return { error: "failed" };
      const reply = route(request);
      return "status" in reply && typeof reply.body === "object" && reply.body !== null
        ? { ...reply, body: { ...reply.body, accessToken: SECRET, cookie: `__Host-manut-access=${SECRET}` } }
        : reply;
    },
    forget: async () => {
      jar.cleared += 1;
      jar.signedIn = false;
      return true;
    },
    mayHaveSession: async () => jar.signedIn,
  };
  return { transport, sent, jar };
}

const WORKSPACES = {
  shops: [
    { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "owner-1", ready: true, token: SECRET },
    { id: "t_2", name: "Khao Soi Nimman", ownerName: "Lek", role: "helper", you: "helper-1", ready: false },
  ],
};

function show(transport: CloudTransport | null) {
  const host: MobileHost = { YourMac: () => null, cloud: transport };
  return render(
    <MobileHostProvider host={host}>
      <CloudAccount />
    </MobileHostProvider>,
  );
}

const sendCodeOk = () => ({ status: 200, body: { sent: true, expiresIn: 600, resendIn: 0 } });

async function toCode() {
  fireEvent.click(await screen.findByRole("button", { name: w.start }));
  fireEvent.change(screen.getByLabelText(w.emailLabel), { target: { value: "  Fon@Example.com " } });
  fireEvent.click(screen.getByRole("button", { name: w.sendCode }));
  await screen.findByText(w.codeSentTo("fon@example.com"));
}

describe("the cloud account card", () => {
  it("draws nothing where the host has no cloud (no API, or practice)", () => {
    const { container } = show(null);
    expect(container.innerHTML).toBe("");
  });

  it("offers Sign in when the jar holds none, without asking the API", async () => {
    const c = cloud({});
    show(c.transport);
    expect(await screen.findByRole("button", { name: w.start })).toBeTruthy();
    expect(screen.getByRole("heading", { name: w.title })).toBeTruthy();
    expect(c.sent).toEqual([]);
  });

  it("asks for a code, then signs in with the typed one, and lists the workspaces", async () => {
    const c = cloud({
      "/v1/auth/email/code": sendCodeOk,
      "/v1/web/sign-in": () => {
        c.jar.signedIn = true;
        return { status: 200, body: { signedIn: true } };
      },
      "/v1/web/shops": () => ({ status: 200, body: WORKSPACES }),
    });
    const view = show(c.transport);
    await toCode();
    // The sixth digit signs in with no extra press.
    fireEvent.change(screen.getByLabelText(w.codeLabel), { target: { value: "123 456" } });
    const list = await screen.findByTestId("cloud-workspaces");
    expect(within(list).getByText("Northlight Studio")).toBeTruthy();
    expect(within(list).getByText(w.owner)).toBeTruthy();
    expect(within(list).getByText(`${w.helperOf("Lek")} · ${w.notReady}`)).toBeTruthy();
    expect(c.sent.map((r) => [r.path, r.body])).toEqual([
      ["/v1/auth/email/code", { email: "fon@example.com" }],
      ["/v1/web/sign-in", { email: "fon@example.com", code: "123456" }],
      ["/v1/web/shops", {}],
    ]);
    // Nothing secret an answer carried, and not the used code, is anywhere on the page.
    const page = view.container.innerHTML;
    expect(page).not.toContain(SECRET);
    expect(page).not.toContain("__Host-manut");
    expect(page).not.toContain("123456");
    expect(page.toLowerCase()).not.toMatch(/\bshops?\b/);
  });

  it("says a wrong code with the tries left, and a code with none left or ended offers a new one", async () => {
    let answer: CloudReply = { status: 401, body: { error: "wrong_code", triesLeft: 2 } };
    const c = cloud({ "/v1/auth/email/code": sendCodeOk, "/v1/web/sign-in": () => answer });
    show(c.transport);
    await toCode();
    fireEvent.change(screen.getByLabelText(w.codeLabel), { target: { value: "000000" } });
    expect(await screen.findByText(w.wrongCode(2))).toBeTruthy();
    expect(screen.getByRole("button", { name: w.confirm })).toBeTruthy();

    answer = { status: 401, body: { error: "code_ended" } };
    fireEvent.change(screen.getByLabelText(w.codeLabel), { target: { value: "11111" } });
    fireEvent.change(screen.getByLabelText(w.codeLabel), { target: { value: "111111" } });
    // The box was full before, so the correction waits for Sign in.
    fireEvent.click(screen.getByRole("button", { name: w.confirm }));
    expect(await screen.findByText(w.codeEnded)).toBeTruthy();
    // An ended code is not tried again: the one button asks for a new code.
    expect(screen.queryByRole("button", { name: w.confirm })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: w.resend }));
    expect(await screen.findByText(w.newCodeSent)).toBeTruthy();
    expect(c.sent.filter((r) => r.path === "/v1/auth/email/code")).toHaveLength(2);
  });

  it("says plainly when signing in by email is not on", async () => {
    const c = cloud({ "/v1/auth/email/code": () => ({ status: 400, body: { error: "email_not_configured" } }) });
    show(c.transport);
    fireEvent.click(await screen.findByRole("button", { name: w.start }));
    fireEvent.change(screen.getByLabelText(w.emailLabel), { target: { value: "fon@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: w.sendCode }));
    expect(await screen.findByText(w.emailOff)).toBeTruthy();
    expect(screen.queryByLabelText(w.emailLabel)).toBeNull();
  });

  it("says signing in is off when the session read says so", async () => {
    const off = cloud({ "/v1/web/shops": () => ({ status: 401, body: { error: "signed_out", emailSignIn: false } }) }, true);
    show(off.transport);
    expect(await screen.findByText(w.emailOff)).toBeTruthy();
  });

  it("says when a code was asked for too often, with the wait", async () => {
    const c = cloud({ "/v1/auth/email/code": () => ({ status: 429, body: { error: "too_many_codes", retryAfter: 300 } }) });
    show(c.transport);
    fireEvent.click(await screen.findByRole("button", { name: w.start }));
    fireEvent.change(screen.getByLabelText(w.emailLabel), { target: { value: "fon@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: w.sendCode }));
    expect(await screen.findByText(w.tooManyCodes(300))).toBeTruthy();
  });

  it("refuses an address that is not one before asking the API", async () => {
    const c = cloud({});
    show(c.transport);
    fireEvent.click(await screen.findByRole("button", { name: w.start }));
    fireEvent.change(screen.getByLabelText(w.emailLabel), { target: { value: "not an address" } });
    fireEvent.click(screen.getByRole("button", { name: w.sendCode }));
    expect(await screen.findByText(w.badAddress)).toBeTruthy();
    expect(c.sent).toEqual([]);
  });

  it("signs out on the server, then empties the jar, and is signed out", async () => {
    const c = cloud(
      {
        "/v1/web/shops": () => ({ status: 200, body: WORKSPACES }),
        "/v1/web/sign-out": () => ({ status: 200, body: { signedOut: true, shopsEnded: 2 } }),
      },
      true,
    );
    show(c.transport);
    await screen.findByTestId("cloud-workspaces");
    fireEvent.click(screen.getByRole("button", { name: w.signOut }));
    expect(await screen.findByRole("button", { name: w.start })).toBeTruthy();
    expect(c.sent.map((r) => r.path)).toEqual(["/v1/web/shops", "/v1/web/sign-out"]);
    expect(c.jar).toEqual({ signedIn: false, cleared: 1 });
  });

  it("stays signed in and says so when the server could not be reached, keeping the jar", async () => {
    const c = cloud({ "/v1/web/shops": () => ({ status: 200, body: WORKSPACES }), "/v1/web/sign-out": () => ({ error: "offline" }) }, true);
    show(c.transport);
    await screen.findByTestId("cloud-workspaces");
    fireEvent.click(screen.getByRole("button", { name: w.signOut }));
    expect(await screen.findByText(w.signOutOffline)).toBeTruthy();
    expect(screen.getByTestId("cloud-workspaces")).toBeTruthy();
    expect(c.jar.cleared).toBe(0);
  });

  it("moves on to the workspaces when a dropped sign-in had already saved the session", async () => {
    const c = cloud({
      "/v1/auth/email/code": sendCodeOk,
      "/v1/web/sign-in": () => {
        // The plugin saved the cookies, then the connection dropped before the answer.
        c.jar.signedIn = true;
        return { error: "offline" };
      },
      "/v1/web/shops": () => ({ status: 200, body: WORKSPACES }),
    });
    show(c.transport);
    await toCode();
    fireEvent.change(screen.getByLabelText(w.codeLabel), { target: { value: "123456" } });
    expect(await screen.findByTestId("cloud-workspaces")).toBeTruthy();
  });

  it("keeps the code form and says so when a dropped sign-in saved nothing", async () => {
    const c = cloud({ "/v1/auth/email/code": sendCodeOk, "/v1/web/sign-in": () => ({ error: "offline" }) });
    show(c.transport);
    await toCode();
    fireEvent.change(screen.getByLabelText(w.codeLabel), { target: { value: "123456" } });
    await waitFor(() => expect(screen.getByLabelText(w.codeLabel)).toBeTruthy());
    expect(screen.queryByTestId("cloud-workspaces")).toBeNull();
  });

  it("shows signed out when a dropped sign-out already emptied the jar", async () => {
    const c = cloud({ "/v1/web/shops": () => ({ status: 200, body: WORKSPACES }), "/v1/web/sign-out": () => ({ error: "offline" }) }, true);
    const send = c.transport.send;
    c.transport.send = async (request) => {
      const reply = await send(request);
      if (request.path === "/v1/web/sign-out") c.jar.signedIn = false;
      return reply;
    };
    show(c.transport);
    await screen.findByTestId("cloud-workspaces");
    fireEvent.click(screen.getByRole("button", { name: w.signOut }));
    expect(await screen.findByRole("button", { name: w.start })).toBeTruthy();
    expect(screen.queryByTestId("cloud-workspaces")).toBeNull();
  });

  it("does not send a corrected code by itself once the code had been typed in full", async () => {
    const c = cloud({ "/v1/auth/email/code": sendCodeOk, "/v1/web/sign-in": () => ({ status: 401, body: { error: "wrong_code", triesLeft: 2 } }) });
    show(c.transport);
    await toCode();
    const box = screen.getByLabelText(w.codeLabel);
    fireEvent.change(box, { target: { value: "123456" } });
    expect(await screen.findByText(w.wrongCode(2))).toBeTruthy();
    fireEvent.change(box, { target: { value: "12345" } });
    fireEvent.change(box, { target: { value: "123457" } });
    await act(async () => {});
    expect(c.sent.filter((r) => r.path === "/v1/web/sign-in")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: w.confirm }));
    await waitFor(() => expect(c.sent.filter((r) => r.path === "/v1/web/sign-in")).toHaveLength(2));
  });

  it("says when the cloud could not be read, and reads it again on Try again", async () => {
    let reply: CloudReply = { error: "offline" };
    const c = cloud({ "/v1/web/shops": () => reply }, true);
    show(c.transport);
    expect(await screen.findByText(w.offline)).toBeTruthy();
    reply = { status: 200, body: { shops: [] } };
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: w.tryAgain }));
    });
    await waitFor(() => expect(screen.getByText(w.noWorkspaces)).toBeTruthy());
  });

  it("goes back to the signed-out card on Cancel, keeping nothing typed in the code", async () => {
    const c = cloud({ "/v1/auth/email/code": sendCodeOk });
    show(c.transport);
    await toCode();
    fireEvent.change(screen.getByLabelText(w.codeLabel), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: w.anotherEmail }));
    expect((screen.getByLabelText(w.emailLabel) as HTMLInputElement).value).toBe("Fon@Example.com");
    fireEvent.click(screen.getByRole("button", { name: w.cancel }));
    expect(await screen.findByRole("button", { name: w.start })).toBeTruthy();
  });
});

describe("the card's words", () => {
  it("never say shop", () => {
    const text = Object.values(w)
      .map((value) => (typeof value === "function" ? [value(1 as never), value(0 as never), value("Lek" as never)].join(" ") : value))
      .join(" ");
    expect(text.toLowerCase()).not.toMatch(/\bshops?\b/);
  });
});

describe("CodeRabbit's findings on #529 and #571", () => {
  it("shows the workspaces a recovered sign-in read, without reading them a second time (#529)", async () => {
    let reads = 0;
    const c = cloud({
      "/v1/auth/email/code": sendCodeOk,
      "/v1/web/sign-in": () => {
        c.jar.signedIn = true;
        return { error: "offline" };
      },
      // Only the first read answers: a second one, which the card used to make, would put "unreachable" over a session it had
      // just found.
      "/v1/web/shops": () => (++reads === 1 ? { status: 200, body: WORKSPACES } : { error: "offline" }),
    });
    show(c.transport);
    await toCode();
    fireEvent.change(screen.getByLabelText(w.codeLabel), { target: { value: "123456" } });
    expect(await screen.findByTestId("cloud-workspaces")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByTestId("cloud-workspaces")).toBeTruthy();
    expect(reads).toBe(1);
  });

  it("takes a code again after an ended code's resend went unanswered, since the server may have sent one (#529)", async () => {
    let sends = 0;
    const c = cloud({
      "/v1/auth/email/code": () => (++sends === 1 ? sendCodeOk() : ({ error: "offline" } as never)),
      "/v1/web/sign-in": () => ({ status: 401, body: { error: "code_ended" } }),
    });
    show(c.transport);
    await toCode();
    fireEvent.change(screen.getByLabelText(w.codeLabel), { target: { value: "111111" } });
    expect(await screen.findByText(w.codeEnded)).toBeTruthy();
    expect(screen.queryByRole("button", { name: w.confirm })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: w.resend }));
    await waitFor(() => expect(sends).toBe(2));
    // The code form is back: a code that arrived by email can be entered and is tried.
    expect(await screen.findByRole("button", { name: w.confirm })).toBeTruthy();
    const tried = c.sent.filter((r) => r.path === "/v1/web/sign-in").length;
    fireEvent.change(screen.getByLabelText(w.codeLabel), { target: { value: "222222" } });
    fireEvent.click(screen.getByRole("button", { name: w.confirm }));
    await waitFor(() => expect(c.sent.filter((r) => r.path === "/v1/web/sign-in").length).toBeGreaterThan(tried));
  });

  it("leaves the signed-in card for the signed-out one when a sign-out ended the session but this device could not forget it (#571)", async () => {
    const c = cloud({ "/v1/web/shops": () => ({ status: 200, body: WORKSPACES }), "/v1/web/sign-out": () => ({ status: 200, body: { signedOut: true } }) }, true);
    c.transport.forget = async () => false;
    show(c.transport);
    await screen.findByTestId("cloud-workspaces");
    fireEvent.click(screen.getByRole("button", { name: w.signOut }));
    expect(await screen.findByRole("button", { name: w.start })).toBeTruthy();
    expect(screen.queryByTestId("cloud-workspaces")).toBeNull();
    expect(screen.queryByText(w.signOutFailed)).toBeNull();
    expect(screen.getByText(w.signOutEnded)).toBeTruthy();
  });

  it("accountDeleted leaves signed-in phase before awaiting offline wipe, reports a jar cleanup failure, and never clobbers a newer sign-in", async () => {
    let finishWipe!: () => void;
    const slowWipe = new Promise<void>((resolve) => {
      finishWipe = resolve;
    });
    const c = cloud(
      {
        "/v1/web/shops": () => ({ status: 200, body: WORKSPACES }),
        "/v1/web/sign-in": () => ({ status: 200, body: { signedIn: true } }),
      },
      true,
    );
    const client = cloudClient(c.transport);
    let latest!: CloudAccountState;
    function Harness() {
      latest = useCloudAccount(client, w, Date.now, () => slowWipe);
      return <div data-testid="phase">{latest.phase.name}</div>;
    }
    render(<Harness />);
    await waitFor(() => expect(latest.phase.name).toBe("in"));

    // Start accountDeleted while slowWipe is still pending: phase must switch to "out" immediately and surface signOutEnded.
    let pendingDelete!: Promise<void>;
    act(() => {
      pendingDelete = latest.accountDeleted();
    });
    expect(latest.phase).toEqual({ name: "out" });
    expect(latest.signOutError).toBeNull();
    act(() => latest.deletionCleanupFailed());
    expect(latest.signOutError).toBe(w.signOutEnded);

    // Another sign-in / check starts and reaches "in" while slowWipe is still pending; resolving slowWipe must not overwrite it.
    await act(async () => {
      await latest.check();
    });
    expect(latest.phase.name).toBe("in");
    await act(async () => {
      finishWipe();
      await pendingDelete;
    });
    expect(latest.phase.name).toBe("in");
  });

  it("finishes forgetting the device's ended session at the next check, so \"will try again\" is true (crfh, CodeRabbit on #612)", async () => {
    const c = cloud({ "/v1/web/shops": () => ({ status: 200, body: WORKSPACES }), "/v1/web/sign-out": () => ({ status: 200, body: { signedOut: true } }) }, true);
    let forgets = 0;
    let works = false;
    c.transport.forget = async () => (++forgets, works);
    const client = cloudClient(c.transport);
    const hook = renderHook(() => useCloudAccount(client, w));
    await waitFor(() => expect(hook.result.current.phase.name).toBe("in"));
    await act(async () => hook.result.current.signOut());
    expect(forgets).toBe(1);
    expect(hook.result.current.phase.name).toBe("out");
    // The next check asks the device to forget again, and stops once it has.
    works = true;
    await act(async () => hook.result.current.check());
    expect(forgets).toBe(2);
    await act(async () => hook.result.current.check());
    expect(forgets).toBe(2);
  });
});
