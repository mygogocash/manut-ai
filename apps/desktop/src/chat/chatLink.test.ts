// A chat link's shape (chatLink.ts, item 331b): the two ids and nothing else, held to the shapes the shell (chat_link.rs) and
// the web app (apps/web/src/open/chatLink.ts) take, and every malformed form refused.
import { describe, expect, it } from "vitest";
import { chatAppUrl, chatLinkUrl, isChatLinkRef, parseChatLink } from "./chatLink";

const CHAT = "cht-mq3k9x2ab-7fd-1a2b3c4d";
const REF = { workspace: "pilot:2b0c6f1e-7d3a-4c55-9e0f-1a2b3c4d5e6f", chat: CHAT };

describe("a chat link", () => {
  it("is the web app's hand-off page at the API's origin, with the two ids and nothing of the chat", () => {
    expect(chatLinkUrl("https://dev.manut.xyz", REF)).toBe(`https://dev.manut.xyz/open/chat/${REF.workspace}/${CHAT}`);
    expect(chatLinkUrl("https://dev.manut.xyz/some/path?x=1", REF)).toBe(`https://dev.manut.xyz/open/chat/${REF.workspace}/${CHAT}`);
    expect(chatAppUrl("https://dev.manut.xyz", REF)).toBe(`https://dev.manut.xyz/app/chat/${REF.workspace}/${CHAT}`);
  });

  it("is made for no id of another shape, and at no origin that is not http(s)", () => {
    expect(chatLinkUrl("https://dev.manut.xyz", { ...REF, chat: "chat-new-abc-1" })).toBeNull();
    expect(chatLinkUrl("https://dev.manut.xyz", { ...REF, workspace: "a/b" })).toBeNull();
    expect(chatLinkUrl("not a url", REF)).toBeNull();
    expect(chatLinkUrl("javascript:alert(1)", REF)).toBeNull();
    expect(chatAppUrl("file:///etc", REF)).toBeNull();
  });

  it("is read back from manut://chat/<workspace>/<chat> only, one trailing slash allowed", () => {
    expect(parseChatLink(`manut://chat/${REF.workspace}/${CHAT}`)).toEqual(REF);
    expect(parseChatLink(` manut://chat/shop_northlight/${CHAT}/ `)).toEqual({ workspace: "shop_northlight", chat: CHAT });
    for (const bad of [
      `manut://chat/shop/${CHAT}?x=1`,
      `manut://chat/shop/${CHAT}#x`,
      `manut://chat/shop/${CHAT}/x`,
      `manut://chat/shop/${CHAT}//`,
      `manut://chat/shop//${CHAT}`,
      `manut://chat/${CHAT}`,
      `manut://chat/../${CHAT}`,
      `manut://chat/.shop/${CHAT}`,
      `manut://chat/sh%2Fop/${CHAT}`,
      `manut://chat/${"a".repeat(129)}/${CHAT}`,
      "manut://chat/shop/cht-MQ3K9X2AB-7fd-1a2b3c4d",
      "manut://chat/shop/cht-mq3k9x2ab-7fd-1a2b3c4",
      `manut://terminal/shop/${CHAT}`,
      "manut://terminal/abcdefgh23",
      `https://chat/shop/${CHAT}`,
      "",
    ]) {
      expect(parseChatLink(bad), bad).toBeNull();
    }
    expect(parseChatLink(null)).toBeNull();
    expect(isChatLinkRef({ workspace: "shop", chat: CHAT, extra: 1 })).toBe(true);
    expect(isChatLinkRef("shop")).toBe(false);
  });
});
