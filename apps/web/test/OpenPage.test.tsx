import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DEMO_OPEN_TOKENS } from "../src/open/demo";
import { OpenPage } from "../src/open/OpenPage";
import { renderWithApi, stubApi } from "./helpers";

// The hand-off page (item 331, docs/design/redesign/flows/weblinks.md, "Open in the web app"): a practice page, drawn only for
// sample data, with one message for a chat that does not exist and one the visitor may not see.

function renderOpen(token: string) {
  return renderWithApi(<OpenPage token={token} />, stubApi({}), "fake");
}

describe("the hand-off page", () => {
  it("says it is opening Manut AI with a ring, and offers the browser at once, naming what is opening in the tab", () => {
    renderOpen(DEMO_OPEN_TOKENS.chat);
    const card = screen.getByRole("article", { name: "Opening Manut AI…" });
    expect(card.querySelector(".lc-ring")?.getAttribute("aria-hidden")).toBe("true");
    expect(within(card).getByText("If nothing happens:")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Use the browser instead" }).getAttribute("href")).toBe("/app/");
    expect(document.title).toBe("Opening December client update");
    expect(screen.getByRole("note").textContent).toBe("Practice mode. This page uses sample data and opens nothing.");
  });

  it("opens nothing: no script, no frame, no link to another scheme or origin", () => {
    const { container } = renderOpen(DEMO_OPEN_TOKENS.chat);
    expect(container.querySelector("iframe, script, meta[http-equiv=refresh]")).toBeNull();
    for (const link of screen.getAllByRole("link")) expect(link.getAttribute("href")).toMatch(/^\/[a-z]/);
  });
});

describe("a chat that does not exist or is not the visitor's", () => {
  it("is one card with one message, the same for a link that was never a chat", () => {
    const first = renderOpen(DEMO_OPEN_TOKENS.missing);
    const card = screen.getByRole("article", { name: "Can't open this" });
    expect(within(card).getByText("This chat doesn't exist or you can't see it.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to my chats" }).getAttribute("href")).toBe("/app/");
    expect(document.title).toBe("Can't open this");
    const shown = card.textContent;
    first.unmount();

    renderOpen("a-chat-that-never-was");
    expect(screen.getByRole("article", { name: "Can't open this" }).textContent).toBe(shown);
  });

  it("does not name the chat anywhere, in the card or in the tab", () => {
    renderOpen(DEMO_OPEN_TOKENS.missing);
    expect(document.body.textContent).not.toContain("December client update");
    expect(document.title).not.toContain("December client update");
  });

  it("does not take a name that an object inherits for a chat", () => {
    renderOpen("constructor");
    expect(screen.getByRole("article", { name: "Can't open this" })).toBeTruthy();
  });
});

describe("a terminal or a local file", () => {
  it("says to open it on the Mac, since the browser has neither", () => {
    renderOpen(DEMO_OPEN_TOKENS.mac);
    const card = screen.getByRole("article", { name: "Open on your Mac" });
    expect(within(card).getByText("Terminals and local files live on your Mac, so the browser cannot show them.")).toBeTruthy();
    expect(document.title).toBe("Open on your Mac");
    expect(screen.getAllByRole("heading")).toHaveLength(1);
  });
});
