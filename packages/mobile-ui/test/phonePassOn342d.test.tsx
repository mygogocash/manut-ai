// Item 342d: Pass on in the phone's `CloudAsk`. A helper sees the control only where the web's `passable` would show it, a
// press posts exactly `{ shop, note }` to the pass-on route once, a second press or another device's pass-on changes
// nothing a second time, and what is said comes from the route's answer: "Passed on" only after a 200, "we could not
// confirm" for a lost answer (and the requests are read again), a refusal leaves the form with a retry, and a late answer
// after a workspace switch is dropped.
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { cloudClient, useWorkspaceReads, type CloudReply, type CloudRequest, type CloudWorkspace } from "../src";
import { CloudManutPage } from "../src/cloud/CloudPages";
import { cloudReadsEn } from "../src/strings/cloudReads";
import { phoneStrings } from "./words";

const HELPER: CloudWorkspace = { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "helper", you: "h-1", ready: true };
const OTHER: CloudWorkspace = { id: "t_2", name: "Noi", ownerName: "Lek", role: "helper", you: "h-1", ready: true };
const OWNER: CloudWorkspace = { ...HELPER, role: "owner", you: "o-1" };

const ask = (kind: string, extra: Record<string, unknown> = {}, standing: Record<string, unknown> = { state: "open", reason: "waiting" }) => ({
  taskId: "task-1",
  record: { status: "pending", request: { id: "req-1", kind, options: [], revision: 1, createdAt: 1, expiresAt: 9e12, detail: { text: "Pay the supplier" } } },
  standing,
  ...extra,
});
const PASSED = { by: "h-1", name: "Mali", note: "Over my limit", at: 5 };

/** A client whose pass-on route answers by `answerOf`, counting its posts, and whose requests list is `listing()`. */
function setup(answerOf: (n: number) => CloudReply | "lost" | Promise<CloudReply>, listing: () => unknown[] | Promise<unknown[]>) {
  const posts: CloudRequest[] = [];
  let listed = 0;
  const client = cloudClient({
    send: async (r) => {
      if (r.path.endsWith("/pass-on")) {
        posts.push(r);
        const answer = await answerOf(posts.length);
        if (answer === "lost") throw new Error("connection lost");
        return answer;
      }
      if (r.path === "/v1/web/approvals") {
        listed += 1;
        return { status: 200, body: { approvals: await listing(), next: null } };
      }
      return { status: 200, body: { posts: [], approvals: [], next: null, thread: { id: "c" }, messages: [], current: { id: "c" }, earlier: [] } };
    },
    forget: async () => true,
  });
  return { client, posts, listed: () => listed };
}

function Page({ client, workspace }: { client: ReturnType<typeof cloudClient>; workspace: CloudWorkspace }) {
  const reads = useWorkspaceReads({ client, workspace, ended: () => undefined, offline: null, keepWords: { you: "You", manut: "Manut" }, feedWords: null, reason: "r", skipCompanion: true });
  return <CloudManutPage reads={reads} workspace={workspace} w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={10} />;
}

const form = () => screen.queryByTestId("cloud-ask-pass-on");
const type = (text: string) => fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
const press = () => fireEvent.click(screen.getByTestId("cloud-ask-pass-on-send"));

describe("Pass on shows only where the web's passable shows it", () => {
  it("offers it to a helper for a kind a helper may not decide, an open ask not yet passed on", async () => {
    const { client } = setup(() => ({ status: 200, body: {} }), () => [ask("money")]);
    render(<Page client={client} workspace={HELPER} />);
    expect(await screen.findByTestId("cloud-ask-pass-on")).toBeTruthy();
    expect(screen.getByText("Pass on to Fon")).toBeTruthy();
  });

  it("not to the owner, not for a kind a helper decides, not once passed on", async () => {
    const cases: Array<[CloudWorkspace, unknown]> = [
      [OWNER, ask("money")],
      [HELPER, ask("reply")],
      [HELPER, ask("money", { passedOn: PASSED })],
    ];
    for (const [workspace, one] of cases) {
      const { client } = setup(() => ({ status: 200, body: {} }), () => [one]);
      const view = render(<Page client={client} workspace={workspace} />);
      await screen.findByTestId("cloud-ask");
      expect(form()).toBeNull();
      view.unmount();
    }
  });

  it("shows who passed an ask on, and with what note, instead of the form", async () => {
    const { client } = setup(() => ({ status: 200, body: {} }), () => [ask("money", { passedOn: PASSED })]);
    render(<Page client={client} workspace={HELPER} />);
    expect((await screen.findByTestId("cloud-ask-passed")).textContent).toBe("Mali passed this on: “Over my limit”");
  });
});

describe("a press", () => {
  it("posts exactly { shop, note } once, says Passed on only after the 200, and reads the requests again", async () => {
    let passed = false;
    const t = setup(() => {
      passed = true;
      return { status: 200, body: { ok: true } };
    }, () => [ask("money", passed ? { passedOn: PASSED } : {})]);
    render(<Page client={t.client} workspace={HELPER} />);
    await screen.findByTestId("cloud-ask-pass-on");
    type("  Over my limit  ");
    expect(screen.queryByTestId("cloud-ask-passed")).toBeNull();
    press();
    // Twice in the same tick: the second changes nothing.
    press();
    await waitFor(() => expect(screen.getByTestId("cloud-ask-passed").textContent).toBe("Passed on to Fon. It waits for them."));
    expect(t.posts).toHaveLength(1);
    expect(t.posts[0]).toMatchObject({ method: "POST", path: "/v1/web/approvals/req-1/pass-on", body: { shop: "t_1", note: "Over my limit" } });
    expect(t.listed()).toBe(2);
    expect(form()).toBeNull();
  });

  it("says Passed on to the owner when the 200 came and the re-read could not be had", async () => {
    let reads = 0;
    const t = setup(() => ({ status: 200, body: {} }), () => {
      reads += 1;
      return [ask("money")];
    });
    render(<Page client={t.client} workspace={HELPER} />);
    await screen.findByTestId("cloud-ask-pass-on");
    type("Over my limit");
    press();
    expect((await screen.findByTestId("cloud-ask-passed")).textContent).toBe("Passed on to Fon. It waits for them.");
    expect(reads).toBeGreaterThan(0);
  });

  it("shows the real state when another device passed it on first (409 already_passed), and posts nothing more", async () => {
    let theirs = false;
    const t = setup(() => {
      theirs = true;
      return { status: 409, body: { error: "already_passed" } };
    }, () => [ask("money", theirs ? { passedOn: { ...PASSED, name: "Nok", note: "Theirs" } } : {})]);
    render(<Page client={t.client} workspace={HELPER} />);
    await screen.findByTestId("cloud-ask-pass-on");
    type("Mine");
    press();
    await waitFor(() => expect(screen.getByTestId("cloud-ask-passed").textContent).toBe("Nok passed this on: “Theirs”"));
    expect(t.posts).toHaveLength(1);
  });

  it("refuses an empty note and one of 501 characters without posting, and takes 500", async () => {
    const t = setup(() => ({ status: 200, body: {} }), () => [ask("money")]);
    render(<Page client={t.client} workspace={HELPER} />);
    await screen.findByTestId("cloud-ask-pass-on");
    press();
    expect(screen.getByTestId("cloud-ask-pass-error").textContent).toBe("Write a note of up to 500 characters.");
    type("😀".repeat(501));
    press();
    expect(t.posts).toHaveLength(0);
    type("😀".repeat(500));
    press();
    await waitFor(() => expect(t.posts).toHaveLength(1));
  });
});

describe("a refusal and a lost answer", () => {
  it("leaves the card as it was, with the note kept and a retry that posts again", async () => {
    const t = setup((n) => (n === 1 ? { status: 503, body: {} } : { status: 200, body: {} }), () => [ask("money")]);
    render(<Page client={t.client} workspace={HELPER} />);
    await screen.findByTestId("cloud-ask-pass-on");
    type("Over my limit");
    press();
    await waitFor(() => expect(screen.getByTestId("cloud-ask-pass-error").textContent).toBe(cloudReadsEn.passOnFailed));
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Over my limit");
    expect(screen.queryByTestId("cloud-ask-passed")).toBeNull();
    press();
    await waitFor(() => expect(screen.getByTestId("cloud-ask-passed")).toBeTruthy());
    expect(t.posts).toHaveLength(2);
  });

  it("says it could not confirm when the answer is lost, reads the requests again, and never posts again by itself", async () => {
    let reads = 0;
    const t = setup(() => "lost", () => {
      reads += 1;
      return [ask("money")];
    });
    render(<Page client={t.client} workspace={HELPER} />);
    await screen.findByTestId("cloud-ask-pass-on");
    type("Over my limit");
    press();
    await waitFor(() => expect(reads).toBe(2));
    expect(screen.queryByTestId("cloud-ask-passed")).toBeNull();
    expect(t.posts).toHaveLength(1);
  });

  it("says it could not confirm, not that nothing changed, while the re-read is on its way", async () => {
    let release: (reply: CloudReply) => void = () => undefined;
    let reads = 0;
    const posts: CloudRequest[] = [];
    const client = cloudClient({
      send: async (r) => {
        if (r.path.endsWith("/pass-on")) {
          posts.push(r);
          throw new Error("lost");
        }
        if (r.path === "/v1/web/approvals") {
          reads += 1;
          if (reads === 2) return new Promise<CloudReply>((resolve) => (release = resolve));
          return { status: 200, body: { approvals: [ask("money")], next: null } };
        }
        return { status: 200, body: { posts: [], approvals: [], next: null } };
      },
      forget: async () => true,
    });
    render(<Page client={client} workspace={HELPER} />);
    await screen.findByTestId("cloud-ask-pass-on");
    type("Over my limit");
    press();
    await waitFor(() => expect(reads).toBe(2));
    expect(screen.getByTestId("cloud-ask-pass-error").textContent).toBe(cloudReadsEn.passOnUnclear);
    expect(screen.queryByTestId("cloud-ask-passed")).toBeNull();
    await act(async () => release({ status: 200, body: { approvals: [ask("money")], next: null } }));
    expect(posts).toHaveLength(1);
    // The request is still open and unpassed, so the form is back as it was.
    expect(screen.queryByTestId("cloud-ask-pass-error")).toBeNull();
  });
});

describe("focus", () => {
  it("moves to the status line when the pass-on form held it and a 200 replaces the form", async () => {
    const t = setup(() => ({ status: 200, body: {} }), () => [ask("money")]);
    render(<Page client={t.client} workspace={HELPER} />);
    await screen.findByTestId("cloud-ask-pass-on");
    type("Over my limit");
    const send = screen.getByTestId("cloud-ask-pass-on-send");
    send.focus();
    fireEvent.click(send);
    const line = await screen.findByTestId("cloud-ask-passed");
    await waitFor(() => expect(document.activeElement).toBe(line));
  });

  it("moves to the card's container when a reread removes the ask under the focused form", async () => {
    let gone = false;
    const t = setup(() => "lost", () => (gone ? [] : [ask("money")]));
    render(<Page client={t.client} workspace={HELPER} />);
    await screen.findByTestId("cloud-ask-pass-on");
    type("Over my limit");
    const send = screen.getByTestId("cloud-ask-pass-on-send");
    send.focus();
    gone = true;
    fireEvent.click(send);
    await waitFor(() => expect(screen.queryByTestId("cloud-ask")).toBeNull());
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe("focus the person has moved on", () => {
  it("is left where it is when the delayed 200 arrives after the person focused another control (CodeRabbit on #922)", async () => {
    let answer: (reply: CloudReply) => void = () => undefined;
    const t = setup(() => new Promise<CloudReply>((resolve) => (answer = resolve)), () => [ask("money")]);
    render(<><Page client={t.client} workspace={HELPER} /><button type="button" data-testid="elsewhere">Elsewhere</button></>);
    await screen.findByTestId("cloud-ask-pass-on");
    type("Over my limit");
    const send = screen.getByTestId("cloud-ask-pass-on-send");
    send.focus();
    fireEvent.click(send);
    await waitFor(() => expect(t.posts).toHaveLength(1));
    const elsewhere = screen.getByTestId("elsewhere");
    // A real move of focus: the form's control blurs with the other control as its new target.
    act(() => elsewhere.focus());
    expect(document.activeElement).toBe(elsewhere);
    await act(async () => answer({ status: 200, body: {} }));
    await screen.findByTestId("cloud-ask-passed");
    expect(document.activeElement).toBe(elsewhere);
  });

  it("is handed on when the delayed reread removes the card while focus sits on the status line a 200 moved it to (CodeRabbit on #922)", async () => {
    let release: (rows: unknown[]) => void = () => undefined;
    let reads = 0;
    const t = setup(() => ({ status: 200, body: {} }), () => {
      reads += 1;
      return reads === 1 ? [ask("money")] : new Promise<unknown[]>((resolve) => (release = resolve));
    });
    render(<Page client={t.client} workspace={HELPER} />);
    await screen.findByTestId("cloud-ask-pass-on");
    type("Over my limit");
    const send = screen.getByTestId("cloud-ask-pass-on-send");
    send.focus();
    fireEvent.click(send);
    const line = await screen.findByTestId("cloud-ask-passed");
    await waitFor(() => expect(document.activeElement).toBe(line));
    await act(async () => release([]));
    await waitFor(() => expect(screen.queryByTestId("cloud-ask")).toBeNull());
    // The status line took the focus when the 200 replaced the form, and the delayed reread then removed the whole card: the focus is
    // handed to the card's container and not dropped on the page body.
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe("a late answer", () => {
  it("after a workspace switch changes nothing in the new workspace", async () => {
    let answer: (reply: CloudReply) => void = () => undefined;
    const t = setup(() => new Promise<CloudReply>((resolve) => (answer = resolve)), () => [ask("money")]);
    const view = render(<Page client={t.client} workspace={HELPER} />);
    await screen.findByTestId("cloud-ask-pass-on");
    type("Over my limit");
    press();
    await waitFor(() => expect(t.posts).toHaveLength(1));
    view.rerender(<Page client={t.client} workspace={OTHER} />);
    await screen.findByTestId("cloud-ask-pass-on");
    await act(async () => answer({ status: 200, body: {} }));
    expect(screen.queryByTestId("cloud-ask-passed")).toBeNull();
    // The new workspace's own form is free: it is not left busy by the old one.
    expect(screen.getByTestId("cloud-ask-pass-on-send").getAttribute("aria-busy")).toBeNull();
  });
});

describe("the hook, without the card's busy button in the way", () => {
  const read = (client: ReturnType<typeof cloudClient>, workspace: CloudWorkspace, ended: () => void) =>
    renderHook(({ workspace: now }) => useWorkspaceReads({ client, workspace: now, ended, offline: null, keepWords: { you: "You", manut: "Manut" }, feedWords: null, reason: "r", skipCompanion: true }), { initialProps: { workspace } });

  it("posts once for two calls in the same tick", async () => {
    const t = setup(() => ({ status: 200, body: {} }), () => [ask("money")]);
    const hook = read(t.client, HELPER, () => undefined);
    await waitFor(() => expect(hook.result.current.asks.state).toBe("ok"));
    const approval = (hook.result.current.asks as { value: Parameters<typeof hook.result.current.passOn>[0][] }).value[0]!;
    await act(async () => {
      await Promise.all([hook.result.current.passOn(approval, "Over my limit"), hook.result.current.passOn(approval, "Over my limit")]);
    });
    expect(t.posts).toHaveLength(1);
  });

  it("drops a session-ended answer that arrives after the workspace switched, and does not ask the account to check", async () => {
    let answer: (reply: CloudReply) => void = () => undefined;
    const t = setup(() => new Promise<CloudReply>((resolve) => (answer = resolve)), () => [ask("money")]);
    let ended = 0;
    const hook = read(t.client, HELPER, () => void (ended += 1));
    await waitFor(() => expect(hook.result.current.asks.state).toBe("ok"));
    const approval = (hook.result.current.asks as { value: Parameters<typeof hook.result.current.passOn>[0][] }).value[0]!;
    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = hook.result.current.passOn(approval, "Over my limit");
    });
    await waitFor(() => expect(t.posts).toHaveLength(1));
    hook.rerender({ workspace: OTHER });
    await waitFor(() => expect(hook.result.current.asks.state).toBe("ok"));
    await act(async () => {
      answer({ status: 403, body: { error: "forbidden" } });
      await pending;
    });
    expect(ended).toBe(0);
    expect(hook.result.current.passing).toBeNull();
    expect(hook.result.current.passes.size).toBe(0);
  });

  it("takes a pass-on in the new workspace while the old workspace's is still pending", async () => {
    const t = setup((n) => (n === 1 ? new Promise<CloudReply>(() => undefined) : { status: 200, body: {} }), () => [ask("money")]);
    const hook = read(t.client, HELPER, () => undefined);
    await waitFor(() => expect(hook.result.current.asks.state).toBe("ok"));
    const first = (hook.result.current.asks as { value: Parameters<typeof hook.result.current.passOn>[0][] }).value[0]!;
    act(() => void hook.result.current.passOn(first, "Over my limit"));
    await waitFor(() => expect(t.posts).toHaveLength(1));
    hook.rerender({ workspace: OTHER });
    await waitFor(() => expect(hook.result.current.asks.state).toBe("ok"));
    const second = (hook.result.current.asks as { value: Parameters<typeof hook.result.current.passOn>[0][] }).value[0]!;
    await act(async () => {
      await hook.result.current.passOn(second, "Over my limit");
    });
    expect(t.posts).toHaveLength(2);
    expect(t.posts[1]).toMatchObject({ body: { shop: "t_2" } });
  });

  it("clears an earlier request's could-not-confirm notice when a later request's reread shows the listing, though its own reread was overtaken (CodeRabbit on #922)", async () => {
    const other = { taskId: "task-2", record: { status: "pending", request: { id: "req-2", kind: "money", options: [], revision: 1, createdAt: 1, expiresAt: 9e12, detail: { text: "Pay the courier" } } }, standing: { state: "open", reason: "waiting" } };
    let release: (rows: unknown[]) => void = () => undefined;
    let reads = 0;
    const t = setup((n) => (n === 1 ? "lost" : { status: 200, body: {} }), () => {
      reads += 1;
      // The first read is the load, the second is the lost pass-on's own reread, held; the third is the next pass-on's.
      if (reads === 2) return new Promise<unknown[]>((resolve) => (release = resolve));
      return [ask("money"), other];
    });
    const hook = read(t.client, HELPER, () => undefined);
    await waitFor(() => expect(hook.result.current.asks.state).toBe("ok"));
    const [a, b] = (hook.result.current.asks as { value: Parameters<typeof hook.result.current.passOn>[0][] }).value;
    act(() => void hook.result.current.passOn(a!, "Over my limit"));
    await waitFor(() => expect([...hook.result.current.passes.values()]).toEqual(["unclear"]));
    await act(async () => {
      await hook.result.current.passOn(b!, "Over my limit");
    });
    // The newer read showed the listing, with the first request still open: its notice is over, and only the newer pass-on's remains.
    await waitFor(() => expect([...hook.result.current.passes.values()]).toEqual(["done"]));
    // The older read answers now, overtaken: it changes nothing.
    await act(async () => release([ask("money"), other]));
    expect([...hook.result.current.passes.values()]).toEqual(["done"]);
  });

  it("keeps the could-not-confirm notice when the reread after a lost answer fails", async () => {
    let reads = 0;
    const t = setup(() => "lost", () => {
      reads += 1;
      if (reads === 2) throw new Error("offline");
      return [ask("money")];
    });
    render(<Page client={t.client} workspace={HELPER} />);
    await screen.findByTestId("cloud-ask-pass-on");
    type("Over my limit");
    press();
    await waitFor(() => expect(reads).toBe(2));
    await waitFor(() => expect(screen.getByTestId("cloud-ask-pass-error").textContent).toBe(cloudReadsEn.passOnUnclear));
  });

  it("drops an older requests answer that arrives after a newer read, so a passed-on card does not come back", async () => {
    const card = (id: string, extra: Record<string, unknown> = {}) => {
      const one = ask("money", extra) as { record: { request: { id: string } } };
      return { ...one, record: { ...one.record, request: { ...one.record.request, id } } };
    };
    const releases: Array<(reply: CloudReply) => void> = [];
    let reads = 0;
    const client = cloudClient({
      send: async (r) => {
        if (r.path.endsWith("/pass-on")) throw new Error("lost");
        if (r.path === "/v1/web/approvals") {
          reads += 1;
          if (reads >= 2) return new Promise<CloudReply>((resolve) => releases.push(resolve));
          return { status: 200, body: { approvals: [card("req-1"), card("req-2")], next: null } };
        }
        return { status: 200, body: { posts: [], approvals: [], next: null } };
      },
      forget: async () => true,
    });
    const hook = renderHook(() => useWorkspaceReads({ client, workspace: HELPER, ended: () => undefined, offline: null, keepWords: { you: "You", manut: "Manut" }, feedWords: null, reason: "r", skipCompanion: true }));
    await waitFor(() => expect(hook.result.current.asks.state).toBe("ok"));
    type A = Parameters<typeof hook.result.current.passOn>[0];
    const [one, two] = (hook.result.current.asks as { value: A[] }).value as [A, A];
    act(() => void hook.result.current.passOn(one, "Over my limit"));
    await waitFor(() => expect(releases).toHaveLength(1));
    act(() => void hook.result.current.passOn(two, "Over my limit"));
    await waitFor(() => expect(releases).toHaveLength(2));
    // The newer read (the second card's) shows req-2 passed on; the older one, answering last, still lists it open.
    await act(async () => releases[1]!({ status: 200, body: { approvals: [card("req-1"), card("req-2", { passedOn: PASSED })], next: null } }));
    await act(async () => releases[0]!({ status: 200, body: { approvals: [card("req-1"), card("req-2")], next: null } }));
    const shown = (hook.result.current.asks as { value: Array<{ record: { request: { id: string } }; passedOn?: unknown }> }).value;
    expect(shown.find((a) => a.record.request.id === "req-2")?.passedOn).toBeTruthy();
  });
});
