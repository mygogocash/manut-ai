// Regressions for CodeRabbit's sixth review of #759 (item 342c): each test was run against the code before its fix and failed.
import { decodeRecord, encodeRecord, encodeStanding } from "@manut/approval-core";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { appEn, cloudClient, decodeApprovals, PhoneManutThread, scopedAskKey, useCloudNeeds, type CloudReply, type CloudRequest, type CloudWorkspace, type OfflineEntry, type OfflineStore } from "../src";
import { AttachedChip, useAttach, type AttachWords } from "../src/chat/Attach";
import type { Attachment } from "../src/chat/attachRules";

const T0 = Date.parse("2026-12-05T03:00:00Z");
const WS_A: CloudWorkspace = { id: "t_a", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-a", ready: true };
const WS_B: CloudWorkspace = { id: "t_b", name: "Khao Soi", ownerName: "Lek", role: "owner", you: "o-b", ready: true };
const WORDS = { you: "You", manut: "Manut" };

function request(id: string) {
  return {
    id,
    kind: "reply",
    options: [
      { id: "approve", label: "Approve", effect: "approve" },
      { id: "decline", label: "Decline", effect: "decline" },
    ],
    revision: 1,
    createdAt: T0 - 60_000,
    expiresAt: T0 + 24 * 3600_000,
    detail: { actionId: id, operationType: "line.message.push", targetResourceId: "bot", recipient: "U-1", text: `Ship ${id}.` },
  };
}
const open = (id: string) => ({ taskId: "task-1", record: encodeRecord(decodeRecord({ status: "pending", request: request(id) })), standing: encodeStanding({ state: "open", reason: "waiting" } as never) });
const expired = (id: string, at: number) => ({
  taskId: "task-1",
  record: encodeRecord(decodeRecord({ status: "pending", request: { ...request(id), revision: 2 } })),
  standing: { state: "expired", reason: "expired", expiredAt: at },
});
const askOf = (shop: CloudWorkspace, id: string) => ({ shop, approval: decodeApprovals({ approvals: [open(id)] }, [])[0]! });

function makeClient(handler: (r: CloudRequest) => Promise<CloudReply> | CloudReply) {
  return cloudClient({ send: async (r) => await handler(r), forget: async () => true });
}
const needsArgs = (client: ReturnType<typeof makeClient>, workspaces: readonly CloudWorkspace[], over: Partial<Parameters<typeof useCloudNeeds>[0]> = {}) => ({
  client,
  workspaces,
  live: true,
  s: appEn,
  ended: () => undefined,
  offline: null,
  keepWords: WORDS,
  reason: "r",
  clock: () => T0,
  ...over,
});

const attachWords: AttachWords = {
  attach: "Attach a text file",
  title: "Attach",
  chooseFile: "Choose a text file",
  pasteLabel: "Or paste text",
  nameLabel: "Name it (optional)",
  addPasted: "Attach the text",
  cancel: "Cancel",
  textOnly: "Text only.",
  remove: (name) => `Remove ${name}`,
  chars: (count) => `${count} characters`,
  why: { binary: "b", too_long: "t", empty: "e", bad_name: "n" },
};

describe("a file read that finishes after the sheet closed (rule 1)", () => {
  it("is not attached", async () => {
    let finish: (text: string) => void = () => undefined;
    const slow = new File(["x"], "late.txt", { type: "text/plain" });
    Object.defineProperty(slow, "text", { value: () => new Promise<string>((resolve) => (finish = resolve)) });
    function Page() {
      const [file, setFile] = useState<Attachment | null>(null);
      const { plus, sheet } = useAttach({ words: attachWords, disabled: false, held: file !== null, onAttach: setFile });
      return (
        <footer>
          {sheet}
          {plus}
          {file && <AttachedChip words={attachWords} file={file} onRemove={() => setFile(null)} />}
        </footer>
      );
    }
    render(<Page />);
    fireEvent.click(screen.getByTestId("chat-attach"));
    await act(async () => {
      fireEvent.change(screen.getByTestId("chat-attach-input"), { target: { files: [slow] } });
    });
    fireEvent.keyDown(screen.getByTestId("chat-attach-sheet"), { key: "Escape" });
    fireEvent.click(screen.queryByText("Cancel") ?? document.body);
    await act(async () => {
      finish("late words");
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByTestId("chat-attached")).toBeNull();
  });
});

const store = (puts: OfflineEntry[][], status: () => Promise<{ ok: true; value: { on: boolean; bytes: number } }>): OfflineStore => {
  const done = { ok: true as const, value: { on: true, bytes: 0 } };
  return { status, turnOn: async () => done, turnOff: async () => done, clear: async () => done, put: async (_scope, entries) => (puts.push([...entries]), done), read: async () => ({ ok: true, value: null }) };
};
const emptyNeeds = { needs: { ok: true as const, asks: [], recent: [], settledIds: [], recentRead: ["t_a"], problems: [], unreadable: 0, shops: null }, answered: new Map(), busy: null, retry: async () => undefined, answer: async () => undefined };

describe("an offline save whose thread unmounted while the store answered (rules 4, 5)", () => {
  it("writes nothing under the thread's scope", async () => {
    const puts: OfflineEntry[][] = [];
    let release: () => void = () => undefined;
    let asked = false;
    const client = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } };
      if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { messages: [{ id: "m1", from: "buddy", text: "Hello", at: new Date(T0).toISOString() }], next: null } };
      return { status: 200, body: {} };
    });
    const view = render(
      <PhoneManutThread
        s={appEn}
        client={client}
        workspaces={[WS_A, WS_B]}
        needsState={emptyNeeds}
        live
        visible
        now={T0}
        briefs={[]}
        offline={store(puts, () => {
          asked = true;
          return new Promise((resolve) => (release = () => resolve({ ok: true, value: { on: true, bytes: 0 } })));
        })}
        keepWords={WORDS}
        reason="r"
        ended={async () => true}
      />,
    );
    await screen.findByText("Hello");
    await waitFor(() => expect(asked).toBe(true));
    view.unmount();
    await act(async () => {
      release();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(puts).toEqual([]);
  });
});

describe("a refusal for an owner-only route (the sign-out rule)", () => {
  it("turns sending off, asks the account to check, and does not end the session", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let reads = 0;
      const client = makeClient(async (r) => {
        if (r.path === "/v1/web/chat/companion") {
          reads += 1;
          if (reads === 2) return { status: 403, body: { error: "owner_only" } };
          return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [], canSend: true } };
        }
        if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { messages: [], next: null } };
        return { status: 200, body: {} };
      });
      const seen: (boolean | null)[] = [];
      const checks: (string | undefined)[] = [];
      render(
        <PhoneManutThread
          s={appEn}
          client={client}
          workspaces={[WS_A]}
          needsState={emptyNeeds}
          live
          visible
          now={T0}
          briefs={[]}
          offline={null}
          keepWords={WORDS}
          reason="r"
          ended={async (why?: string) => (checks.push(why), true)}
          onCanSend={(_shop, can) => seen.push(can)}
        />,
      );
      const step = async (ms: number) => {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });
      };
      await step(50);
      expect(seen.at(-1)).toBe(true);
      expect(checks).toEqual([]);
      await step(30_000);
      expect(seen.at(-1)).toBe(false);
      expect(checks.length).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("what a settled request does to the unclear hold and the offline copy (rules 3, 7)", () => {
  async function unclear(client: ReturnType<typeof makeClient>, offline: OfflineStore | null = null) {
    const ask = askOf(WS_A, "req-h");
    const hook = renderHook(() => useCloudNeeds(needsArgs(client, [WS_A], { offline })));
    await waitFor(() => expect(hook.result.current.needs?.ok).toBe(true));
    await act(async () => {
      await hook.result.current.answer(ask, "approve");
    });
    expect(hook.result.current.answered.get(scopedAskKey(ask))?.outcome.kind).toBe("unclear");
    return { hook, ask };
  }

  it("keeps the answer when the request settled but newer settlements fill the shown list", async () => {
    let listed = false;
    const client = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals" && r.method === "GET") {
        if (r.query?.state === "open") return { status: 200, body: { state: "open", approvals: listed ? [open("req-h")] : [] } };
        const newer = Array.from({ length: 7 }, (_, i) => expired(`new-${i}`, T0 - i * 1000));
        return { status: 200, body: { state: "recent", approvals: listed ? [...newer, expired("req-h", T0 - 9_000_000)] : [] } };
      }
      if (r.method === "POST") return { error: "offline" };
      return { status: 200, body: {} };
    });
    const { hook, ask } = await unclear(client);
    listed = true;
    await act(async () => {
      await hook.result.current.retry();
    });
    expect(hook.result.current.answered.get(scopedAskKey(ask))?.outcome.kind).toBe("unclear");
  });

  it("keeps the answer when that workspace's recent listing failed, and lifts it when only another workspace's did", async () => {
    let recent: "failed" | "read" = "failed";
    const client = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals" && r.method === "GET") {
        if (r.query?.state === "open") return { status: 200, body: { state: "open", approvals: [open("req-h")] } };
        return recent === "failed" ? { status: 500, body: {} } : { status: 200, body: { state: "recent", approvals: [] } };
      }
      if (r.method === "POST") return { error: "offline" };
      return { status: 200, body: {} };
    });
    const ask = askOf(WS_A, "req-h");
    const hook = renderHook(() => useCloudNeeds(needsArgs(client, [WS_A])));
    await waitFor(() => expect(hook.result.current.needs?.ok).toBe(true));
    await act(async () => {
      await hook.result.current.answer(ask, "approve");
    });
    await act(async () => {
      await hook.result.current.retry();
    });
    expect(hook.result.current.answered.get(scopedAskKey(ask))?.outcome.kind).toBe("unclear");
    recent = "read";
    await act(async () => {
      await hook.result.current.retry();
    });
    await waitFor(() => expect(hook.result.current.answered.has(scopedAskKey(ask))).toBe(false));
  });

  it("does not save a request that the recent listing reports settled as an offline ask", async () => {
    const puts: OfflineEntry[][] = [];
    const client = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals" && r.method === "GET") {
        if (r.query?.state === "open") return { status: 200, body: { state: "open", approvals: [open("req-1"), open("req-2")] } };
        return { status: 200, body: { state: "recent", approvals: [expired("req-2", T0 - 1000)] } };
      }
      return { status: 200, body: {} };
    });
    const done = { ok: true as const, value: { on: true, bytes: 0 } };
    const kept = store(puts, async () => done);
    renderHook(() => useCloudNeeds(needsArgs(client, [WS_A], { offline: kept })));
    await waitFor(() => expect(puts.length).toBeGreaterThan(0));
    const text = JSON.stringify(puts);
    expect(text).toContain("Ship req-1.");
    expect(text).not.toContain("Ship req-2.");
  });
});

describe("sending after the session ended, and an unconfirmed send (rules 2, 7)", () => {
  const phone = (client: ReturnType<typeof makeClient>, ended: () => Promise<boolean>) => (
    <PhoneManutThread s={appEn} client={client} workspaces={[WS_A]} needsState={emptyNeeds} live visible now={T0} briefs={[]} offline={null} keepWords={WORDS} reason="r" ended={ended} />
  );
  const base = (r: CloudRequest) => {
    if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [], canSend: true } };
    if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { messages: [], next: null } };
    return null;
  };
  const type = (text: string) => {
    fireEvent.change(screen.getByTestId("chat-composer").querySelector("textarea")!, { target: { value: text } });
  };

  it("offers no Try again for a send whose receipt could not be read, since it may already be stored", async () => {
    let posts = 0;
    const client = makeClient(async (r) => {
      if (r.method === "POST" && r.path.includes("/chat/")) {
        posts += 1;
        // A 200 with no segment: the server may have written the message.
        return { status: 200, body: {} };
      }
      return base(r) ?? { status: 200, body: {} };
    });
    render(phone(client, async () => true));
    await waitFor(() => expect((screen.getByTestId("chat-composer").querySelector("textarea") as HTMLTextAreaElement).disabled).toBe(false));
    type("Hello there");
    await act(async () => {
      fireEvent.click(screen.getByTestId("chat-send"));
    });
    await waitFor(() => expect(posts).toBe(1));
    await screen.findByText(/Hello there/);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByTestId("companion-again")).toBeNull();
  });

  it("sends nothing typed while the account check after an ended session is pending", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let reads = 0;
      let posts = 0;
      const client = makeClient(async (r) => {
        if (r.path === "/v1/web/chat/companion") {
          reads += 1;
          if (reads === 2) return { status: 401, body: { error: "session_ended" } };
        }
        if (r.method === "POST" && r.path.includes("/chat/")) posts += 1;
        return base(r) ?? { status: 200, body: {} };
      });
      render(phone(client, () => new Promise<boolean>(() => undefined)));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      type("Typed after the end");
      const send = screen.getByTestId("chat-send") as HTMLButtonElement;
      expect(send.disabled).toBe(true);
      await act(async () => {
        fireEvent.submit(screen.getByTestId("chat-composer"));
      });
      expect(posts).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the phone's card while an answer is unclear (rule 7)", () => {
  it("shows the warning without Approve or Decline until a read confirms the request still waits", async () => {
    let hold: Promise<void> | null = null;
    let release: () => void = () => undefined;
    const client = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals" && r.method === "GET") {
        if (hold) await hold;
        return { status: 200, body: { state: r.query?.state, approvals: r.query?.state === "open" ? [open("req-card")] : [] } };
      }
      if (r.method === "POST" && r.path.includes("/decision")) {
        hold = new Promise<void>((resolve) => (release = resolve));
        return { error: "offline" };
      }
      if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [], canSend: true } };
      if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { messages: [], next: null } };
      return { status: 200, body: {} };
    });
    function Home() {
      const state = useCloudNeeds(needsArgs(client, [WS_A]));
      return <PhoneManutThread s={appEn} client={client} workspaces={[WS_A]} needsState={state} live visible now={T0} briefs={[]} offline={null} keepWords={WORDS} reason="r" ended={async () => true} />;
    }
    render(<Home />);
    fireEvent.click(await screen.findByRole("button", { name: /^Approve/ }));
    await waitFor(() => expect(hold).not.toBeNull());
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull());
    expect(screen.queryByRole("button", { name: /^Decline/ })).toBeNull();
    await act(async () => {
      release();
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Approve/ })).not.toBeNull());
    expect(screen.queryByRole("button", { name: /^Decline/ })).not.toBeNull();
  });
});
