// Phone and shared mobile UI rendering of Manut's given-work line and 500-chat lists (item 383c5):
// `companion.ts` and `reads.ts` preserve `job` on buddy messages without words, `ManutThread` and `CloudPages`
// draw the plain given-work line instead of an empty bubble or Copy button, `offlineReadOf` keeps plain text with no
// taskId, and the phone's thread decoders and list views hold 500 chats cleanly.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  appStrings,
  cloudClient,
  CloudChatPage,
  CloudManutPage,
  cloudReadsEn,
  companionApi,
  createCloudControlsFactory,
  entriesOf,
  isGivenMessage,
  ManutThread,
  offlineReadOf,
  openCompanion,
  practiceBackend,
  taskThreadsOf,
  threadPageOf,
  threadPresenceOf,
  viewOf,
  type CloudReply,
  type CloudRequest,
  type CloudWorkspace,
  type ManutThreadApi,
  type MobileHost,
  type NeedsRead,
} from "../src";
import { Drawer } from "../src/frame/Drawer";
import { PhoneFrame } from "../src/frame";
import { MoreHub } from "../src/more/MoreHub";
import { DataPage } from "../src/controls/DataPage";
import { MobileHostProvider } from "../src/host";
import { createMemoryPrefsStore } from "../src/prefsSchema";
import { moreWordsOf } from "../src/strings/frame";
import { phoneStrings, phoneWords } from "./words";

const T0 = Date.parse("2026-12-27T01:00:00Z");
const iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
const WS: CloudWorkspace = { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
const EMPTY_NEEDS: NeedsRead = { ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null };

function makeClient(handler: (r: CloudRequest) => CloudReply) {
  return cloudClient({ send: async (r) => handler(r), forget: async () => true });
}

describe("given-work message parsing (item 383c5)", () => {
  it("preserves valid job fields on buddy messages in companion.ts and reads.ts, and drops owner or malformed jobs", async () => {
    const rawMessages = [
      { id: "m1", from: "owner", text: "Reply to Som", at: iso(1), job: { kind: "line_reply", member: "nam", taskId: "t-owner" } },
      { id: "m2", from: "buddy", text: "", at: iso(2), job: { kind: "line_reply", member: "nam", taskId: "tsk-1" } },
      { id: "m3", from: "buddy", text: "", at: iso(3), job: { kind: "social_post", member: "pim" } },
      { id: "m4", from: "buddy", text: "", at: iso(4), job: { kind: "", member: "nam" } },
      { id: "m5", from: "buddy", text: "", at: iso(5), job: { kind: "line_reply", member: 42 } },
      { id: "m6", from: "buddy", text: "Manut answered directly.", at: iso(6), job: { kind: "line_reply", member: "nam", taskId: "tsk-6" } },
    ];

    const page = threadPageOf({ messages: rawMessages, next: null });
    expect(page?.messages).toHaveLength(6);
    expect(page?.messages[0]).not.toHaveProperty("job");
    expect(page?.messages[1]).toMatchObject({ id: "m2", from: "buddy", text: "", job: { kind: "line_reply", member: "nam", taskId: "tsk-1" } });
    expect(page?.messages[2]).toMatchObject({ id: "m3", from: "buddy", text: "", job: { kind: "social_post", member: "pim" } });
    expect(page?.messages[2]?.job).not.toHaveProperty("taskId");
    expect(page?.messages[3]?.job).toBeUndefined();
    expect(page?.messages[4]?.job).toBeUndefined();
    expect(page?.messages[5]?.job).toEqual({ kind: "line_reply", member: "nam", taskId: "tsk-6" });
    expect(isGivenMessage({ from: "owner", text: "", job: { kind: "line_reply", member: "nam" } })).toBe(false);
    expect(isGivenMessage({ from: "buddy", text: "Hi", job: { kind: "line_reply", member: "nam" } })).toBe(false);
    expect(isGivenMessage({ from: "buddy", text: "", job: { kind: "line_reply", member: "nam" } })).toBe(true);

    // Presence check still accepts a thread that contains a given-work message.
    expect(
      threadPresenceOf({ ok: true, value: { status: 200, body: { thread: { id: "cht-1" }, messages: rawMessages.slice(0, 2) } } }, "cht-1"),
    ).toBe("exists");

    // companion.ts messageOf preserves the same contract.
    const client = makeClient((r) => {
      if (r.path === "/v1/web/chat/companion") {
        return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [], canSend: true } };
      }
      return { status: 200, body: { thread: { id: "cmp-1" }, messages: rawMessages, next: null } };
    });
    const comp = await openCompanion(companionApi(client), WS.id);
    expect(comp.ok).toBe(true);
    if (!comp.ok) return;
    expect(comp.value.messages[0]).not.toHaveProperty("job");
    expect(comp.value.messages[1]?.job).toEqual({ kind: "line_reply", member: "nam", taskId: "tsk-1" });
    expect(comp.value.messages[2]?.job).toEqual({ kind: "social_post", member: "pim" });
    expect(comp.value.messages[3]?.job).toBeUndefined();
    expect(comp.value.messages[4]?.job).toBeUndefined();
  });

  it("writes plain human text for given-work messages in the offline copy and never stores taskId", () => {
    const read = offlineReadOf(
      { you: "You", manut: "Manut", gaveTo: (who) => `Manut gave this to ${who}` },
      {
        companion: [
          { key: "cmp-1/m1", from: "owner", text: "Post about mangoes", at: T0 },
          { key: "cmp-1/m2", from: "buddy", text: "", at: T0 + 1000, job: { kind: "social_post", member: "pim", taskId: "tsk-secret" } },
        ],
        thread: {
          id: "cht-1",
          title: "Reply to Som",
          messages: [
            { id: "m1", from: "owner", text: "Reply to Som", at: T0 },
            { id: "m2", from: "buddy", text: "", at: T0 + 1000, job: { kind: "line_reply", member: "nam", taskId: "tsk-2" } },
          ],
        },
      },
    );
    expect(read.messages?.find((m) => m.id === "companion/cmp-1/m2")?.text).toBe("Manut gave this to Pim");
    expect(read.messages?.find((m) => m.id === "cht-1/m2")?.text).toBe("Manut gave this to Nam");
    const serialized = JSON.stringify(entriesOf(read));
    expect(serialized).not.toContain("tsk-secret");
    expect(serialized).not.toContain("tsk-2");
    expect(serialized).not.toContain("social_post");
  });
});

describe("given-work line rendering in ManutThread and CloudPages (item 383c5)", () => {
  it("draws the given-work line in ManutThread (English and Thai), with no empty bubble or Copy button, and handles unknown members safely", async () => {
    const api: ManutThreadApi = {
      companion: async () => ({ status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [], canSend: true } }),
      thread: async () => ({
        status: 200,
        body: {
          thread: { id: "cmp-1" },
          messages: [
            { id: "m1", from: "owner", text: "Draft a post", at: iso(1) },
            { id: "m2", from: "buddy", text: "", at: iso(2), job: { kind: "social_post", member: "pim", taskId: "tsk-1" } },
            { id: "m3", from: "buddy", text: "", at: iso(3), job: { kind: "other", member: "constructor", taskId: "tsk-2" } },
            { id: "m4", from: "buddy", text: "Here is an actual reply.", at: iso(4), job: { kind: "social_post", member: "pim", taskId: "tsk-3" } },
          ],
          next: null,
        },
      }),
      send: async () => ({
        status: 200,
        body: {
          thread: { id: "cmp-1", segment: 1 },
          message: { id: "m5", from: "owner", text: "Reply to Lek", at: iso(5) },
          answer: { id: "m6", from: "buddy", text: "", at: iso(5), job: { kind: "line_reply", member: "nam", taskId: "tsk-5" } },
        },
      }),
      passOn: async () => ({ status: 500, body: {} }),
    };

    const en = render(
      <ManutThread
        s={appStrings("en")}
        api={api}
        shops={[WS]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={T0 + 600_000}
      />,
    );
    const lines = await screen.findAllByTestId("companion-given");
    expect(lines).toHaveLength(2);
    expect(lines[0]!.textContent).toContain("Manut gave this to Pim");
    expect(lines[1]!.textContent).toContain("Manut gave this to constructor");
    // Given-work rows carry no Copy button and are not buddy speech bubbles; the real reply still renders normally.
    for (const line of lines) expect(within(line).queryByRole("button")).toBeNull();
    expect(en.container.querySelectorAll("article.pc-bubbled")).toHaveLength(1);
    expect(screen.getByText("Here is an actual reply.")).toBeTruthy();
    // Sending a message answered with a given-work line announces the localized line instead of empty text.
    fireEvent.change(screen.getByLabelText(appStrings("en").companion.messageLabel), { target: { value: "Reply to Lek" } });
    fireEvent.click(screen.getByRole("button", { name: appStrings("en").companion.send }));
    await waitFor(() => expect(screen.getByTestId("companion-announce").textContent).toBe("Manut gave this to Nam"));
    en.unmount();

    render(
      <ManutThread
        s={appStrings("th")}
        api={api}
        shops={[WS]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={T0 + 600_000}
      />,
    );
    const thLines = await screen.findAllByTestId("companion-given");
    expect(thLines[0]!.textContent).toContain("Manut มอบงานนี้ให้ Pim");
  });

  it("draws the given-work line in CloudChatPage and CloudManutPage", async () => {
    const client = makeClient((r) => {
      if (r.path === "/v1/web/chat/threads/cht-1") {
        return {
          status: 200,
          body: {
            thread: { id: "cht-1" },
            messages: [
              { id: "m1", from: "owner", text: "Reply to Som", at: iso(1) },
              { id: "m2", from: "buddy", text: "", at: iso(2), job: { kind: "line_reply", member: "nam", taskId: "tsk-1" } },
            ],
            next: null,
          },
        };
      }
      return { status: 200, body: {} };
    });

    const chatView = render(
      <CloudChatPage
        client={client}
        workspace={WS}
        thread="cht-1"
        title="Reply to Som"
        w={cloudReadsEn}
        s={phoneStrings()}
        manut="Manut"
        now={T0 + 600_000}
        offline={null}
        keepWords={{ you: "You", manut: "Manut" }}
        reason="r"
        ended={vi.fn()}
      />,
    );
    const given = await screen.findByTestId("cloud-given");
    expect(given.textContent).toContain("Manut gave this to Nam");
    expect(chatView.container.querySelectorAll("article.pc-flat")).toHaveLength(0);
    chatView.unmount();

    const compView = render(
      <CloudManutPage
        reads={{
          owner: true,
          threads: { state: "ok", value: [] },
          companion: {
            state: "ok",
            value: {
              messages: [
                { key: "cmp-1/m1", from: "owner", text: "Make a post", at: T0 },
                { key: "cmp-1/m2", from: "buddy", text: "", at: T0 + 1000, job: { kind: "social_post", member: "pim", taskId: "tsk-2" } },
              ],
              queue: [],
              cursor: null,
              done: true,
              live: "cmp-1",
              canSend: true,
            },
          },
          feed: { state: "ok", value: [] },
          feedPartial: false,
          asks: { state: "ok", value: [] },
          older: "idle",
          sending: false,
          sendError: null,
          outcomes: new Map(),
          deciding: null,
          passes: new Map(),
          passing: null,
          retry: vi.fn(async () => undefined),
          retryThreads: vi.fn(async () => true),
          checkThread: vi.fn(async () => "exists" as const),
          retryAsks: vi.fn(async () => undefined),
          readEarlier: vi.fn(async () => undefined),
          send: vi.fn(async () => true),
          decide: vi.fn(async () => undefined),
          passOn: vi.fn(async () => undefined),
        }}
        workspace={WS}
        w={cloudReadsEn}
        s={phoneStrings()}
        manut="Manut"
        now={T0 + 600_000}
      />,
    );
    const compGiven = screen.getByTestId("cloud-given");
    expect(compGiven.textContent).toContain("Manut gave this to Pim");
    expect(compView.container.querySelectorAll("article.pc-bubbled")).toHaveLength(0);
    compView.unmount();
  });

  it("renders Thai gaveTo live inside PhoneFrame CloudChatPage matching offline Thai copy", async () => {
    const prefs = createMemoryPrefsStore();
    const host: MobileHost = {
      prefs,
      YourMac: () => null,
      cloud: {
        send: async (r) => {
          if (r.path === "/v1/web/shops") return { status: 200, body: { shops: [WS] } };
          if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1, companion: true }, earlier: [], canSend: true } };
          if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { thread: { id: "cmp-1" }, messages: [], next: null } };
          if (r.path === "/v1/web/chat/threads") {
            return { status: 200, body: { threads: [{ id: "cht-thai-1", title: "Post about mangoes", createdAt: iso(1), updatedAt: iso(2), messageCount: 2 }] } };
          }
          if (r.path === "/v1/web/chat/threads/cht-thai-1") {
            return {
              status: 200,
              body: {
                thread: { id: "cht-thai-1" },
                messages: [
                  { id: "m1", from: "owner", text: "Post about mangoes", at: iso(1) },
                  { id: "m2", from: "buddy", text: "", at: iso(2), job: { kind: "social_post", member: "pim", taskId: "tsk-1" } },
                ],
                next: null,
              },
            };
          }
          if (r.path === "/v1/web/approvals") return { status: 200, body: { state: r.query?.state, approvals: [] } };
          if (r.path === "/v1/web/feed") return { status: 200, body: { posts: [], next: null } };
          return { status: 200, body: {} };
        },
        forget: async () => true,
        mayHaveSession: async () => true,
      },
    };
    const frame = render(
      <MobileHostProvider host={host}>
        <PhoneFrame s={appStrings("th")} words={phoneWords} backend={practiceBackend({ paired: false })} practice={false} clock={() => T0 + 600_000} />
      </MobileHostProvider>,
    );
    fireEvent.click(await screen.findByTestId("phone-menu"));
    const drawer = await screen.findByRole("dialog", { name: phoneWords.frame["phone.menu"] });
    const row = await within(drawer).findByTestId("phone-cloud-chat");
    fireEvent.click(within(row).getByRole("button", { name: /^Post about mangoes/ }));
    const given = await screen.findByTestId("cloud-given");
    expect(given.textContent).toContain("Manut มอบงานนี้ให้ Pim");
    expect(given.textContent).not.toContain("Manut gave this to Pim");
    frame.unmount();
  });
});

describe("phone chat lists hold 500 chats (item 383c5)", () => {
  const raw500 = Array.from({ length: 500 }, (_, i) => ({
    id: `cht-${String(i + 1).padStart(4, "0")}`,
    title: `Ask ${i + 1}`,
    createdAt: new Date(T0 + i * 1000).toISOString(),
    updatedAt: new Date(T0 + i * 1000).toISOString(),
    messageCount: 2,
  }));

  it("reads, caches offline, and renders all 500 chats across reads, cloudControls, Drawer, MoreHub, and DataPage", async () => {
    const parsed = taskThreadsOf({
      threads: [...raw500, { id: "cmp-1", title: "Companion", updatedAt: iso(999), companion: true }],
    });
    expect(parsed).toHaveLength(500);
    expect(parsed?.[0]?.id).toBe("cht-0500");
    expect(parsed?.[499]?.id).toBe("cht-0001");

    // Offline cache model preserves all 500 thread entries cleanly.
    const offline = offlineReadOf({ you: "You", manut: "Manut" }, { threads: parsed! });
    const entries = entriesOf(offline);
    expect(entries).toHaveLength(500);
    expect(viewOf({ savedAt: T0, entries }).threads).toHaveLength(500);

    // cloudControls DataApi reads all 500 chats.
    const client = makeClient((r) => {
      if (r.path === "/v1/web/chat/threads") return { status: 200, body: { threads: raw500 } };
      return { status: 200, body: {} };
    });
    const s = appStrings("en");
    const factory = createCloudControlsFactory();
    const dataApi = factory({
      client,
      workspace: WS,
      workspaces: [WS],
      words: { sourceOwner: s.controls.sourceOwner, sourceLearned: s.controls.sourceLearned },
      now: () => T0,
      onEnded: vi.fn(),
      onDeleted: vi.fn(),
    }).data;
    expect(dataApi).not.toBeNull();
    if (!dataApi) return;
    const listed = await dataApi.chats();
    expect(listed.ok).toBe(true);
    if (listed.ok) expect(listed.value).toHaveLength(500);

    // Drawer renders all 500 cloud chats.
    const prefs = createMemoryPrefsStore();
    const host = { prefs, YourMac: () => null };
    const drawer = render(
      <MobileHostProvider host={host}>
        <Drawer
          m={phoneStrings().mac}
          words={phoneWords.frame}
          chats={[]}
          cloud={{ where: "In the cloud", chats: parsed! }}
          page={{ kind: "home" }}
          now={T0 + 600_000}
          canStart={false}
          multi={false}
          go={vi.fn()}
          modal={false}
          open
          close={vi.fn()}
          id="d-500"
        />
      </MobileHostProvider>,
    );
    expect(drawer.getAllByTestId("phone-cloud-chat")).toHaveLength(500);
    drawer.unmount();

    // MoreHub renders all 500 cloud chats.
    const more = render(
      <MobileHostProvider host={host}>
        <MoreHub
          tiles={[]}
          words={moreWordsOf(phoneWords.frame)}
          cloud={{ where: "In the cloud", chats: parsed!, open: vi.fn() }}
        />
      </MobileHostProvider>,
    );
    expect(more.getAllByTestId("more-cloud-chat")).toHaveLength(500);
    more.unmount();

    // DataPage renders all 500 chats without truncation.
    const dataView = render(<DataPage words={s.data} api={dataApi} />);
    await waitFor(() => expect(dataView.getAllByTestId("chat")).toHaveLength(500));
    fireEvent.click(dataView.getAllByTestId("chat-delete")[499]!);
    dataView.unmount();
  });
});
