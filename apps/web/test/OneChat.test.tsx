import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, type PilotApi, type WebAnswer } from "../src/api";
import { createFakeApi, PRACTICE_SIGN_IN_CODE } from "../src/api/fake";
import { PRACTICE_CHAT, PRACTICE_HELPED_CHAT } from "../src/api/practiceChatLink";
import { chatReadOf } from "../src/app/OneChat";
import { OneChat } from "../src/app/OneChat";
import { OwnerApp, shellViewFor } from "../src/app/OwnerApp";
import { appEn as s } from "@manut/mobile-ui";
import { appPath, openPath } from "../src/open/chatLink";
import { approvalJson, listing, OWNED, T0 } from "./appKit";
import { renderWithApi, stubApi } from "./helpers";

vi.hoisted(() => {
  window.history.replaceState(null, "", "/app/?shell=0");
});

// One chat in the owner's web app (item 331b, src/app/OneChat.tsx), the page a chat link opens in the browser: read only
// through the link's own route, which the API checks as any chat read; one card for a chat that is not there and one the
// person may not see; a signed-out visitor comes back to the same chat after signing in; Back and Copy link.

const CHAT = { workspace: OWNED.id, chat: "cht-mq3k9x2ab-7fd-1a2b3c4d" };
const w = s.oneChat;

function chatAnswer(next: string | null = null, messages = [
  { id: "m3", from: "owner", text: "Draft the LINE note", at: "2026-12-06T02:00:00.000Z" },
  { id: "m4", from: "buddy", text: "Here is a draft.", at: "2026-12-06T02:01:00.000Z", stopReason: "max_tokens" },
]): WebAnswer {
  return { status: 200, body: { thread: { id: CHAT.chat, title: "Songkran ideas", createdAt: "x", updatedAt: "x", messageCount: 4 },
    messages, next } };
}

function openAt(path: string, api: PilotApi, mode: "live" | "fake" = "live") {
  window.history.replaceState(null, "", path);
  return renderWithApi(<OwnerApp />, api, mode);
}

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("one chat a link opens", () => {
  it("reads the chat through the link's route and shows its messages, with Back and no tabs", async () => {
    const webChatByLink = vi.fn(async () => chatAnswer());
    openAt(appPath(CHAT), stubApi({
      webShops: async () => ({ signedIn: true, shops: [OWNED] }),
      webApprovals: async () => ({ status: 200, body: { requests: [] } }),
      webChatByLink,
    }));
    expect(await screen.findByRole("heading", { name: "Songkran ideas", level: 1 })).toBeTruthy();
    expect(webChatByLink).toHaveBeenCalledWith(CHAT.workspace, CHAT.chat, undefined);
    const list = screen.getByRole("list", { name: w.messages });
    expect(list.textContent).toContain("Draft the LINE note");
    expect(list.textContent).toContain("Here is a draft.");
    expect(list.textContent).toContain(w.cut);
    expect(screen.getByRole("link", { name: w.back }).getAttribute("href")).toBe("/app/");
    expect(screen.queryByRole("navigation")).toBeNull();
    // It only reads: nothing on the page answers, sends or approves.
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([w.copyLink]);
  });

  it("goes Back to the app's own pages without leaving it", async () => {
    openAt(appPath(CHAT), stubApi({
      webShops: async () => ({ signedIn: true, shops: [OWNED] }),
      webApprovals: async () => ({ status: 200, body: { requests: [] } }),
      webChatByLink: async () => chatAnswer(),
    }));
    await screen.findByRole("heading", { name: "Songkran ideas" });
    fireEvent.click(screen.getByRole("link", { name: w.back }));
    expect(window.location.pathname).toBe("/app/");
    expect(await screen.findByRole("navigation")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Songkran ideas" })).toBeNull();
  });

  it("copies the chat's link, the hand-off page's address, which grants nothing", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    openAt(appPath(CHAT), stubApi({
      webShops: async () => ({ signedIn: true, shops: [OWNED] }),
      webApprovals: async () => ({ status: 200, body: { requests: [] } }),
      webChatByLink: async () => chatAnswer(),
    }));
    fireEvent.click(await screen.findByRole("button", { name: w.copyLink }));
    await screen.findByText(w.copied);
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}${openPath(CHAT)}`);
    expect(writeText.mock.calls[0]![0]).not.toContain("Songkran");

    writeText.mockRejectedValueOnce(new Error("denied"));
    fireEvent.click(screen.getByRole("button", { name: w.copyLink }));
    expect(await screen.findByText(`${w.copyFailed} ${window.location.origin}${openPath(CHAT)}`)).toBeTruthy();
  });

  it("shows earlier messages on asking, through the same route", async () => {
    const webChatByLink = vi.fn(async (_shop: string, _thread: string, before?: string) => before === "m3"
      ? chatAnswer(null, [{ id: "m1", from: "owner", text: "First words", at: "2026-12-06T01:00:00.000Z" }])
      : chatAnswer("m3"));
    openAt(appPath(CHAT), stubApi({
      webShops: async () => ({ signedIn: true, shops: [OWNED] }),
      webApprovals: async () => ({ status: 200, body: { requests: [] } }),
      webChatByLink,
    }));
    fireEvent.click(await screen.findByRole("button", { name: w.earlier }));
    await screen.findByText("First words");
    expect(webChatByLink).toHaveBeenLastCalledWith(CHAT.workspace, CHAT.chat, "m3");
    expect(screen.queryByRole("button", { name: w.earlier })).toBeNull();
    const texts = [...screen.getByRole("list", { name: w.messages }).querySelectorAll("li")].map((li) => li.textContent ?? "");
    expect(texts[0]).toContain("First words");
  });

  it("shows the refusal when an earlier page comes back 404 because the chat is gone", async () => {
    openAt(appPath(CHAT), stubApi({
      webShops: async () => ({ signedIn: true, shops: [OWNED] }),
      webApprovals: async () => ({ status: 200, body: { requests: [] } }),
      webChatByLink: async (_shop: string, _thread: string, before?: string) => before === "m3"
        ? { status: 404, body: { error: "not_found" } }
        : chatAnswer("m3"),
    }));
    fireEvent.click(await screen.findByRole("button", { name: w.earlier }));
    expect(await screen.findByText(w.refusedBody)).toBeTruthy();
  });

  it("says offline or a failure plainly, and reads again on Try again", async () => {
    const webChatByLink = vi.fn<PilotApi["webChatByLink"]>()
      .mockRejectedValueOnce(new ApiError(0, "network"))
      .mockResolvedValueOnce({ status: 503, body: { error: "chat_unavailable" } })
      .mockResolvedValueOnce(chatAnswer());
    openAt(appPath(CHAT), stubApi({
      webShops: async () => ({ signedIn: true, shops: [OWNED] }),
      webApprovals: async () => ({ status: 200, body: { requests: [] } }),
      webChatByLink,
    }));
    expect(await screen.findByText(w.offlineBody)).toBeTruthy();
    // Nothing reloads the chat when the connection returns, so the words must send the person to the button, not promise it.
    expect(w.offlineBody).toBe("You're offline. Check your connection, then press Try again.");
    fireEvent.click(screen.getByRole("button", { name: s.tryAgain }));
    expect(await screen.findByText(w.failedBody)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: s.tryAgain }));
    expect(await screen.findByRole("heading", { name: "Songkran ideas" })).toBeTruthy();
  });
});

describe("nothing leaks", () => {
  it("shows one card with one message for a chat that is not there, one the person may not see, and a malformed link", async () => {
    const shown: string[] = [];
    for (const path of [appPath(CHAT), appPath({ ...CHAT, chat: "cht-000000000-000-00000000" }), `/app/chat/${CHAT.workspace}`,
      `/app/chat/${CHAT.workspace}/${CHAT.chat}/x`]) {
      const webChatByLink = vi.fn(async () => ({ status: 404, body: { error: "chat_not_found" } }));
      const view = openAt(path, stubApi({
        webShops: async () => ({ signedIn: true, shops: [OWNED] }),
        webApprovals: async () => ({ status: 200, body: { requests: [] } }),
        webChatByLink,
      }));
      const body = await screen.findByText(w.refusedBody);
      expect(screen.getByRole("heading", { name: w.refusedTitle })).toBeTruthy();
      expect(screen.getByRole("link", { name: w.goToChats }).getAttribute("href")).toBe("/app/");
      shown.push(body.closest("section")?.textContent ?? "");
      // A link of the wrong shape is never sent to the API at all.
      if (path.endsWith("/x") || !path.includes("cht-")) expect(webChatByLink).not.toHaveBeenCalled();
      view.unmount();
    }
    expect(new Set(shown).size).toBe(1);
  });

  it("reads a chat body field by field and refuses one it cannot read", () => {
    expect(chatReadOf({ thread: {}, messages: [] })).toBeNull();
    expect(chatReadOf(null)).toBeNull();
    expect(chatReadOf({ thread: { title: "t" }, messages: [{ id: "m1", from: "someone", text: "x", at: "y" }], next: 3 }))
      .toEqual({ title: "t", messages: [], next: null });
  });
});

describe("a link opened while signed out", () => {
  it("returns to the same chat after signing in (practice)", async () => {
    const api = createFakeApi({ pagePath: () => "/app/", pageSearch: () => "" });
    openAt(appPath(PRACTICE_CHAT), api, "fake");
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "fon@northlight.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText(`Practice mode: no email was sent. Your code is ${PRACTICE_SIGN_IN_CODE}.`);
    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: PRACTICE_SIGN_IN_CODE } });
    expect(await screen.findByRole("heading", { name: "Ideas for the Songkran weekend", level: 1 })).toBeTruthy();
    expect(window.location.pathname).toBe(appPath(PRACTICE_CHAT));
  });

  it("refuses the practice chat in the workspace the person only helps at, as one that is not there", async () => {
    const api = createFakeApi({ pagePath: () => "/app/", pageSearch: () => "" });
    openAt(appPath(PRACTICE_HELPED_CHAT), api, "fake");
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "fon@northlight.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText(`Practice mode: no email was sent. Your code is ${PRACTICE_SIGN_IN_CODE}.`);
    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: PRACTICE_SIGN_IN_CODE } });
    expect(await screen.findByText(w.refusedBody)).toBeTruthy();
  });

  it("shows the sign-in when the chat read says the sign-in ended, and keeps the address", async () => {
    let signedIn = true;
    openAt(appPath(CHAT), stubApi({
      webShops: async () => (signedIn ? { signedIn: true, shops: [OWNED] } : { signedIn: false, emailSignIn: true }),
      webApprovals: async () => ({ status: 200, body: { requests: [] } }),
      webChatByLink: async () => {
        signedIn = false;
        return { status: 401, body: { error: "signed_out", emailSignIn: true } };
      },
    }));
    expect(await screen.findByLabelText("Email")).toBeTruthy();
    await act(async () => undefined);
    await waitFor(() => expect(window.location.pathname).toBe(appPath(CHAT)));
  });
});

describe("a 401 while the session is still valid", () => {
  it("reopens the session and reads the chat again instead of showing the sign-in", async () => {
    let reads = 0;
    openAt(appPath(CHAT), stubApi({
      webShops: async () => ({ signedIn: true, shops: [OWNED] }),
      webApprovals: async () => ({ status: 200, body: { requests: [] } }),
      webChatByLink: async () => {
        reads += 1;
        return reads === 1 ? { status: 401, body: { error: "signed_out", emailSignIn: true } } : chatAnswer();
      },
    }));
    expect(await screen.findByText("Draft the LINE note")).toBeTruthy();
    expect(reads).toBe(2);
    expect(screen.queryByLabelText("Email")).toBeNull();
  });

  it("does not sign out on a second 401 once the session was confirmed", async () => {
    const onSignedOut = vi.fn();
    const api = stubApi({
      webShops: async () => ({ signedIn: true, shops: [OWNED] }),
      webChatByLink: async () => ({ status: 401, body: { error: "signed_out", emailSignIn: true } }),
    });
    renderWithApi(<OneChat api={api} chat={CHAT} s={s} onSignedOut={onSignedOut} />, api);
    expect(await screen.findByText(w.failedTitle)).toBeTruthy();
    expect(onSignedOut).not.toHaveBeenCalled();
  });
});

describe("a read still in flight when the page goes", () => {
  it("does not sign the person out over a chat opened since, when its 401 comes late", async () => {
    let late: (answer: WebAnswer) => void = () => undefined;
    const api = stubApi({
      // The stale 401 reaches the sign-out branch only when the session check also says signed out.
      webShops: async () => ({ signedIn: false, emailSignIn: true }),
      webChatByLink: () => new Promise<WebAnswer>((done) => { late = done; }),
    });
    const onSignedOut = vi.fn();
    const shown = renderWithApi(<OneChat api={api} chat={CHAT} s={s} onSignedOut={onSignedOut} />, api);
    shown.unmount();
    await act(async () => late({ status: 401, body: { error: "signed_out", emailSignIn: true } }));
    expect(onSignedOut).not.toHaveBeenCalled();
  });
});

describe("the mobile shell's view of a chat's address", () => {
  it("is Chat whatever the hash names, and the hash's own view for any other address", () => {
    for (const hash of ["", "#today", "#more", "#nonsense"]) expect(shellViewFor(hash, true)).toBe("chat");
    expect(shellViewFor("#more", false)).toBe("more");
    expect(shellViewFor("", false)).toBe("today");
  });
});

describe("a linked chat that ends the sign-in", () => {
  // The person's requests were read before the chat's 401. They must not wait in memory for whoever signs in next on the same tab:
  // if that person's own read fails, Needs you would otherwise show the first person's words.
  it("clears what was read, so the next person to sign in on the tab never sees it", async () => {
    const REPLY = "ขออภัยที่พัสดุล่าช้านะคะ";
    let signedIn = true;
    let asked = 0;
    let failReads = false;
    const api = stubApi({
      webShops: async () => (signedIn ? { signedIn: true, shops: [OWNED] } : { signedIn: false, emailSignIn: true }),
      webApprovals: async (_shop, state): Promise<WebAnswer> => {
        asked += 1;
        if (failReads) throw new ApiError(0, "offline");
        return state === "recent" ? listing("recent") : listing("open", approvalJson({ id: "bm-reply", createdAt: T0, detail: { actionId: "bm-reply",
          operationType: "line.message.push", targetResourceId: "bot", recipient: "U-c", text: REPLY } }));
      },
      webChatByLink: async () => {
        // The 401 arrives after the approvals were read and stored.
        await waitFor(() => expect(asked).toBeGreaterThan(1));
        await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
        signedIn = false;
        return { status: 401, body: { error: "signed_out", emailSignIn: true } };
      },
      requestEmailCode: async () => ({ sent: true as const, expiresIn: 600, resendIn: 60 }),
      webSignIn: async () => {
        signedIn = true;
        failReads = true;
      },
    });
    openAt(appPath(CHAT), api);
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "ton@northlight.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByRole("heading", { name: "Check your email" });
    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: "482915" } });
    await waitFor(() => expect(failReads).toBe(true));
    await act(async () => undefined);
    // Still the linked chat's address; Needs you, opened from its hash, shows nothing the first person read.
    window.history.pushState(null, "", "/app/#needs");
    await act(async () => void (window.dispatchEvent(new PopStateEvent("popstate")), window.dispatchEvent(new HashChangeEvent("hashchange"))));
    expect(document.body.textContent).not.toContain(REPLY);
    expect(document.body.textContent).not.toContain(REPLY);
  });
});

describe("a given-work line in a linked chat (item 383c5)", () => {
  it("parses valid buddy job messages in chatReadOf and ignores owner or malformed job shapes", () => {
    const read = chatReadOf({
      thread: { id: CHAT.chat, title: "Songkran post" },
      messages: [
        { id: "m1", from: "owner", text: "Draft a post", at: "2026-12-27T01:00:00Z", job: { kind: "social_post", member: "pim", taskId: "t-o" } },
        { id: "m2", from: "buddy", text: "", at: "2026-12-27T01:00:05Z", job: { kind: "social_post", member: "pim", taskId: "t-1" } },
        { id: "m3", from: "buddy", text: "", at: "2026-12-27T01:00:10Z", job: { kind: "", member: "pim" } },
      ],
      next: null,
    });
    expect(read?.messages).toHaveLength(3);
    expect(read?.messages[0]).not.toHaveProperty("job");
    expect(read?.messages[1]).toMatchObject({ id: "m2", job: { kind: "social_post", member: "pim", taskId: "t-1" } });
    expect(read?.messages[2]).not.toHaveProperty("job");
  });

  it("draws the given-work line read-only instead of an empty reply bubble, and still draws replies with words normally", async () => {
    openAt(appPath(CHAT), stubApi({
      webShops: async () => ({ signedIn: true, shops: [OWNED] }),
      webApprovals: async () => ({ status: 200, body: { requests: [] } }),
      webChatByLink: async () => chatAnswer(null, [
        { id: "m1", from: "owner", text: "Post about mangoes", at: "2026-12-27T01:00:00Z" },
        { id: "m2", from: "buddy", text: "", at: "2026-12-27T01:00:05Z", job: { kind: "social_post", member: "pim", taskId: "tsk-1" } } as never,
        { id: "m3", from: "buddy", text: "", at: "2026-12-27T01:00:06Z", job: { kind: "other", member: "constructor" } } as never,
        { id: "m4", from: "buddy", text: "Here is a normal answer.", at: "2026-12-27T01:00:10Z" },
      ]),
    }));
    const rows = await screen.findAllByTestId("one-chat-given");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("Manut gave this to Pim");
    expect(rows[1]!.textContent).toContain("Manut gave this to constructor");
    expect(screen.getByText("Here is a normal answer.")).toBeTruthy();
    // Read-only: Copy link remains the only button on the page.
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([w.copyLink]);
  });
});
