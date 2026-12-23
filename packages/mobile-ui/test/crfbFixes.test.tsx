// CodeRabbit's findings on merged #532 and #571 (item crfb), each pinned by a test that fails without its fix: a 403 that
// ends the session on a companion read and on the approvals listing, a manual send that checks the account again after an
// earlier check was offline, the drawer's chat list read again alone, a Composer that keeps edits typed back to the sent
// words, the drawer's merged order and its closing on a workspace chat, the action and recipient beside a reply's words,
// and what Home and a chat say when the requests could not be read or the session ended.
import { memoryVault, systemTimers, type ChatRow, type MacBackend } from "@manut/machine-client";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { cloudClient, MobileHostProvider, useWorkspaceReads, type CloudReply, type CloudRequest, type CloudWorkspace, type MobileHost, type WorkspaceChat } from "../src";
import { Composer } from "../src/chat/Composer";
import { CloudAsk } from "../src/cloud/CloudPages";
import { refusalOf } from "../src/cloud/companion";
import { PhoneFrame } from "../src/frame";
import { eraseWhenSettled, keepRead, keptCopyOf, otherWriteOn, sameCopy } from "../src/offline/model";
import { Drawer } from "../src/frame/Drawer";
import type { PhoneChat } from "../src/frame/model";
import { cloudReadsEn } from "../src/strings/cloudReads";
import { phoneStrings, phoneWords } from "./words";

const OWNER: CloudWorkspace = { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true };

describe("a 403 on a companion read (#571)", () => {
  it("ends the session unless the server named another reason, and a 503 stays unavailable", () => {
    expect(refusalOf({ status: 403, body: { error: "forbidden" } })).toBe("session_ended");
    expect(refusalOf({ status: 403, body: {} })).toBe("session_ended");
    expect(refusalOf({ status: 403, body: { error: "owner_only" } })).toBe("owner_only");
    expect(refusalOf({ status: 503, body: { error: "chat_unavailable" } })).toBe("unavailable");
  });
});

/** The answers a signed-in owner's workspace gives by default; `handler` overrides any route. */
function defaults(r: CloudRequest): CloudReply {
  switch (r.path) {
    case "/v1/web/chat/companion":
      return { status: 200, body: { current: { id: "cmp-1", segment: 1, companion: true }, earlier: [] } };
    case "/v1/web/chat/threads/cmp-1":
      return { status: 200, body: { thread: { id: "cmp-1" }, messages: [], next: null } };
    case "/v1/web/chat/threads":
      return { status: 200, body: { threads: [] } };
    case "/v1/web/chat/messages":
      return { status: 401, body: { error: "session_ended" } };
    default:
      return { status: 200, body: { posts: [], approvals: [], next: null } };
  }
}

function routes(handler: (r: CloudRequest) => CloudReply | undefined) {
  const sent: CloudRequest[] = [];
  const client = cloudClient({
    send: async (r) => {
      sent.push(r);
      return handler(r) ?? defaults(r);
    },
    forget: async () => true,
  });
  return { client, sent };
}

function reads(client: ReturnType<typeof cloudClient>, ended: () => void) {
  return renderHook(() => useWorkspaceReads({ client, workspace: OWNER, ended, offline: null, keepWords: { you: "You", manut: "Manut" }, feedWords: null, reason: "r" }));
}

describe("the previous workspace's reads on the switch render (CodeRabbit on #766)", () => {
  it("shows nothing of workspace A on the first render under B", async () => {
    const { client } = routes((r) =>
      r.path === "/v1/web/chat/threads" ? { status: 200, body: { threads: [{ id: "th-a", title: "A's secret order", kind: "task", updatedAt: "2026-12-07T01:00:00Z" }] } } : undefined,
    );
    const other: CloudWorkspace = { ...OWNER, id: "t_2", name: "Noi Studio" };
    const seen: string[] = [];
    const hook = renderHook(
      ({ workspace }: { workspace: CloudWorkspace }) => {
        const got = useWorkspaceReads({ client, workspace, ended: () => {}, offline: null, keepWords: { you: "You", manut: "Manut" }, feedWords: null, reason: "r" });
        if (workspace.id === "t_2" && got.threads.state === "ok") seen.push(workspace.id);
        return got;
      },
      { initialProps: { workspace: OWNER } },
    );
    await waitFor(() => expect(hook.result.current.threads.state).toBe("ok"));
    // The render where the workspace has changed but its load has not begun: A's list must not be on offer.
    hook.rerender({ workspace: other });
    expect(seen).toEqual([]);
  });
});

describe("the account check after a refusal (#571)", () => {
  it("is asked after an approvals 403 that is not owner_only, and not after owner_only", async () => {
    const a = routes((r) => (r.path === "/v1/web/approvals" ? { status: 403, body: { error: "forbidden" } } : undefined));
    const askedA = vi.fn();
    reads(a.client, askedA);
    await waitFor(() => expect(askedA).toHaveBeenCalledTimes(1));
    const b = routes((r) => (r.path === "/v1/web/approvals" ? { status: 403, body: { error: "owner_only" } } : undefined));
    const askedB = vi.fn();
    const hook = reads(b.client, askedB);
    await waitFor(() => expect(hook.result.current.asks.state).toBe("failed"));
    expect(askedB).not.toHaveBeenCalled();
  });

  it("is asked again for a manual send after an earlier check was already asked for", async () => {
    // The first check failed offline, so the card never cleared the flag; the person's own send is a new attempt.
    const api = routes((r) => (r.path === "/v1/web/approvals" ? { status: 401, body: { error: "session_ended" } } : undefined));
    const asked = vi.fn();
    const { result } = reads(api.client, asked);
    await waitFor(() => expect(result.current.companion.state).toBe("ok"));
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
    await act(async () => void result.current.send("Hello"));
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("reads only the chat list again for the drawer's Try again, leaving the conversation alone", async () => {
    let failing = true;
    const api = routes((r) => (r.path === "/v1/web/chat/threads" && failing ? { status: 503, body: {} } : undefined));
    const { result } = reads(api.client, vi.fn());
    await waitFor(() => expect(result.current.threads.state).toBe("failed"));
    await waitFor(() => expect(result.current.companion.state).toBe("ok"));
    const companion = result.current.companion;
    const before = api.sent.length;
    failing = false;
    await act(async () => void result.current.retryThreads());
    expect(result.current.threads.state).toBe("ok");
    // Only the list was read, and the conversation's state was never reset to loading.
    expect(api.sent.slice(before).map((r) => r.path)).toEqual(["/v1/web/chat/threads"]);
    expect(result.current.companion).toBe(companion);
  });
});

describe("the composer clears only an unchanged draft (#571)", () => {
  it("keeps words typed after the send began even when they were typed back to the sent ones", async () => {
    let finish: (went: boolean) => void = () => undefined;
    render(<Composer label="Message" sendLabel="Send" locked={false} send={() => new Promise<boolean>((go) => (finish = go))} />);
    const box = screen.getByLabelText("Message") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "A" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(box, { target: { value: "B" } });
    fireEvent.change(box, { target: { value: "A" } });
    await act(async () => finish(true));
    expect(box.value).toBe("A");
  });

  it("still clears a draft nobody touched", async () => {
    let finish: (went: boolean) => void = () => undefined;
    render(<Composer label="Message" sendLabel="Send" locked={false} send={() => new Promise<boolean>((go) => (finish = go))} />);
    const box = screen.getByLabelText("Message") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "A" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    await act(async () => finish(true));
    expect(box.value).toBe("");
  });
});

describe("the drawer's workspace chats (#532)", () => {
  const f = phoneWords.frame;
  const m = phoneStrings().mac;
  const NOW = Date.parse("2026-12-05T08:00:00Z");
  const row = (chat: string, minutesAgo: number): ChatRow => ({ chat, title: `Mac ${chat}`, state: "done", updatedAt: NOW / 1000 - minutesAgo * 60 });
  const mac: PhoneChat[] = [{ host: "mac", machine: null, row: row("old", 120) }];
  const ws: WorkspaceChat = { id: "w1", title: "Workspace chat", pinned: false, updatedAt: NOW - 5 * 60_000 };

  function draw(modal: boolean) {
    const opened = vi.fn();
    const close = vi.fn();
    const host: MobileHost = { YourMac: () => null, workspace: { chats: [ws], open: opened, pin: async () => true } };
    const view = render(
      <MobileHostProvider host={host}>
        <Drawer m={m} words={f} chats={mac} page={null} now={NOW} canStart={false} multi={false} go={vi.fn()} modal={modal} open close={close} id="d" />
      </MobileHostProvider>,
    );
    return { opened, close, view };
  }

  it("lists a newer workspace chat before an older Mac chat of the same day", () => {
    draw(false);
    expect(screen.getAllByTestId("phone-chat-item").map((e) => e.textContent)).toEqual([expect.stringContaining("Workspace chat"), expect.stringContaining("Mac old")]);
  });

  it("closes the modal drawer when a workspace chat opens, and leaves a tablet's sidebar open", () => {
    const phone = draw(true);
    fireEvent.click(screen.getByText("Workspace chat"));
    expect(phone.opened).toHaveBeenCalledWith("w1");
    expect(phone.close).toHaveBeenCalledTimes(1);
    phone.view.unmount();
    const tablet = draw(false);
    fireEvent.click(screen.getByText("Workspace chat"));
    expect(tablet.opened).toHaveBeenCalledWith("w1");
    expect(tablet.close).not.toHaveBeenCalled();
  });
});

describe("a reply's card names what Approve does (#571)", () => {
  const approval = (detail: Record<string, unknown>) =>
    ({ taskId: "task-1", record: { request: { id: "r1", kind: "reply", options: [], detail }, decision: null }, standing: { state: "open" }, passedOn: null }) as never;
  const card = (detail: Record<string, unknown>) => <CloudAsk w={cloudReadsEn} approval={approval(detail)} role="owner" outcome={undefined} busy={null} decide={() => undefined} />;

  it("shows the LINE message's recipient beside its text, so two replies with one text differ", () => {
    const { rerender } = render(card({ text: "See you at 5", operationType: "line.message.push", recipient: "U-anna", targetResourceId: "chat-1" }));
    expect(screen.getByText("See you at 5")).toBeTruthy();
    expect(screen.getByTestId("cloud-ask-action").textContent).toBe("Sends this LINE message to U-anna");
    rerender(card({ text: "See you at 5", operationType: "line.message.push", recipient: "U-bo" }));
    expect(screen.getByTestId("cloud-ask-action").textContent).toBe("Sends this LINE message to U-bo");
  });

  it("falls back to the target when the recipient is an empty string (crfh, CodeRabbit on #612)", () => {
    render(card({ text: "See you at 5", operationType: "line.message.push", recipient: "", targetResourceId: "chat-7" }));
    expect(screen.getByTestId("cloud-ask-action").textContent).toBe("Sends this LINE message to chat-7");
  });

  it("shows no extra line for a request with no words, which already says its operation and target", () => {
    render(card({ operationType: "files.delete", targetResourceId: "folder-9" }));
    expect(screen.queryByTestId("cloud-ask-action")).toBeNull();
    expect(screen.getByText("files.delete on folder-9")).toBeTruthy();
  });
});

/** A backend with no Mac paired, so a signed-in phone is a cloud-only one. */
function nobody(): MacBackend {
  return {
    vault: memoryVault(),
    timers: systemTimers,
    now: () => Date.now(),
    passkeys: { available: false, create: () => Promise.reject(new Error("none")), get: () => Promise.reject(new Error("none")) },
    relay: async () => "on",
    pair: async () => ({ ok: false, why: "bad_link" }),
    connect: async () => ({ ok: false, end: { why: "refused" } }),
  };
}

function framed(handler: (r: CloudRequest) => CloudReply | undefined) {
  const jar = { signedIn: true };
  const host: MobileHost = {
    YourMac: () => null,
    cloud: {
      send: async (r) =>
        handler(r) ??
        (r.path === "/v1/web/shops"
          ? { status: 200, body: { shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }] } }
          : defaults(r)),
      forget: async () => {
        jar.signedIn = false;
        return true;
      },
      mayHaveSession: async () => jar.signedIn,
    },
  };
  return render(
    <MobileHostProvider host={host}>
      <PhoneFrame s={phoneStrings()} words={phoneWords} backend={nobody()} practice={false} />
    </MobileHostProvider>,
  );
}

describe("Home on a signed-in phone (#571)", () => {
  it("does not say nothing needs the person when the requests could not be read, and offers to read them again", async () => {
    let failing = true;
    framed((r) => (r.path === "/v1/web/approvals" && failing ? { status: 503, body: {} } : undefined));
    fireEvent.click(await screen.findByTestId("shell-tab-home"));
    const failed = await screen.findByTestId("cloud-asks-failed");
    expect(screen.queryByTestId("home-clear")).toBeNull();
    failing = false;
    fireEvent.click(within(failed).getByRole("button", { name: cloudReadsEn.retry }));
    expect(await screen.findByTestId("home-clear")).toBeTruthy();
    expect(screen.queryByTestId("cloud-asks-failed")).toBeNull();
  });

  it("counts a request listed open and settled as settled, and one listed only open as waiting", async () => {
    const pending = (id: string) => ({
      taskId: "task-1",
      record: { status: "pending", request: { id, kind: "reply", options: [], revision: 1, createdAt: 1, expiresAt: 9e12, detail: { text: `Ask ${id}` } } },
      standing: { state: "open", reason: "waiting" },
    });
    const settled = { ...pending("req-a"), record: { status: "pending", request: { ...pending("req-a").record.request, revision: 2 } }, standing: { state: "expired", reason: "expired", expiredAt: 2 } };
    framed((r) => {
      if (r.path !== "/v1/web/approvals") return undefined;
      return { status: 200, body: { approvals: r.query?.state === "open" ? [pending("req-a"), pending("req-b")] : [settled], next: null } };
    });
    fireEvent.click(await screen.findByTestId("shell-tab-home"));
    const card = await screen.findByTestId("phone-home-needs");
    expect(card.textContent).toContain("1 waiting");
    expect(card.textContent).toContain("Ask req-b");
  });
});

describe("the offline copy's owner after overlapping writes (CodeRabbit on #766)", () => {
  const SCOPE_A = { person: "o-1", workspace: "t_a" };
  const SCOPE_B = { person: "o-1", workspace: "t_b" };
  const READ = { threads: [{ id: "cht-1", title: "Order", at: 1 }], messages: [], feed: [] } as never;

  /** A store whose puts settle only when the test says, and which says when each put begins. */
  function gatedStore() {
    const puts: Array<{ workspace: string; settle: (ok: boolean) => void }> = [];
    const store = {
      status: async () => ({ ok: true, value: { on: true, bytes: 0 } }),
      put: (scope: { workspace: string }) => new Promise((resolve) => {
        puts.push({ workspace: scope.workspace, settle: (ok) => resolve(ok ? { ok: true, value: { on: true, bytes: 0 } } : { ok: false, refusal: "failed" }) });
      }),
    };
    return { store: store as never, puts };
  }
  const keep = (store: never, scope: typeof SCOPE_A) => keepRead(store, scope, READ, 1, "r", 0);

  it("makes writes in the order they were asked, so the copy on the disk is the last one asked", async () => {
    const { store, puts } = gatedStore();
    const first = keep(store, SCOPE_A);
    const second = keep(store, SCOPE_B);
    await waitFor(() => expect(puts.map((p) => p.workspace)).toEqual(["t_a"]));
    // B's put has not begun while A's is open, so the store can never commit B before A.
    await act(async () => puts[0]!.settle(true));
    await waitFor(() => expect(puts.map((p) => p.workspace)).toEqual(["t_a", "t_b"]));
    expect(keptCopyOf(store)).toEqual(SCOPE_A);
    await act(async () => puts[1]!.settle(true));
    await Promise.all([first, second]);
    expect(keptCopyOf(store)).toEqual(SCOPE_B);
  });

  it("counts a write from any producer of the copy, and keeps one owed erasure for each workspace", async () => {
    const { store, puts } = gatedStore();
    const writing = keep(store, SCOPE_A);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(otherWriteOn(store, "o-1", "t_b")).toBe(true);
    expect(otherWriteOn(store, "o-1", "t_a")).toBe(false);
    const erasedB = vi.fn();
    const erasedC = vi.fn();
    eraseWhenSettled(store, "o-1", "t_b", erasedB);
    eraseWhenSettled(store, "o-1", "t_c", erasedC);
    expect(erasedB).not.toHaveBeenCalled();
    await act(async () => puts[0]!.settle(false));
    await writing;
    // The second removal did not replace the first: both run once the write has settled.
    expect(erasedB).toHaveBeenCalledTimes(1);
    expect(erasedC).toHaveBeenCalledTimes(1);
  });

  it("tells another person's copy of the same workspace from this one's", () => {
    expect(sameCopy({ person: "o-2", workspace: "t_a" }, "o-1", "t_a")).toBe(false);
    expect(sameCopy({ person: "o-1", workspace: "t_a" }, "o-1", "t_a")).toBe(true);
    // A deletion that knows no person is matched by the workspace alone.
    expect(sameCopy({ person: "o-2", workspace: "t_a" }, null, "t_a")).toBe(true);
  });
});
