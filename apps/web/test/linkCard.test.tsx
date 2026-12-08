import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ActionButton, ActionLink, BRAND, LinkActions, LinkCard, LinkNote, LinkPage, LinkSkeleton, safeActionHref } from "../src/ui/link";

/// The shell of the pages a link opens (item 331): the one card each of them is, and the page around it.

describe("the link page", () => {
  it("sets the tab's title and the page's language, and puts the language back when it goes", () => {
    document.documentElement.lang = "en";
    document.title = "before";
    const { rerender, unmount } = render(
      <LinkPage title="Pay Northlight Studio" locale="th">
        <LinkCard title="Pay Northlight Studio" />
      </LinkPage>,
    );
    expect(document.title).toBe("Pay Northlight Studio");
    expect(document.documentElement.lang).toBe("th");
    rerender(
      <LinkPage title="Paid" locale="zh">
        <LinkCard title="Paid" />
      </LinkPage>,
    );
    expect(document.title).toBe("Paid");
    expect(document.documentElement.lang).toBe("zh-CN");
    unmount();
    expect(document.documentElement.lang).toBe("en");
  });

  it("shows a practice note only in practice mode, and announces what changes in it politely", () => {
    const { container, rerender } = render(
      <LinkPage title="t" locale="en" practice="Practice mode.">
        <LinkCard title="Hello" />
      </LinkPage>,
    );
    expect(screen.getByRole("note").textContent).toBe("Practice mode.");
    expect(container.querySelector("[aria-live=polite] article")).not.toBeNull();
    rerender(
      <LinkPage title="t" locale="en" practice={null}>
        <LinkCard title="Hello" />
      </LinkPage>,
    );
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("has one main landmark, and the colour scheme the ui-kit styles", () => {
    const { container } = render(
      <LinkPage title="t" locale="en">
        <LinkCard title="Hello" />
      </LinkPage>,
    );
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(container.querySelector(".r.lp")?.getAttribute("data-t")).toMatch(/^(light|dark)$/);
  });
});

describe("the card", () => {
  it("is one article named by its one heading, with the mark and the name first", () => {
    render(
      <LinkCard title="You've joined Northlight Studio." tag={<span className="tag ok">Joined</span>}>
        <p>Fon invited you to help.</p>
      </LinkCard>,
    );
    const card = screen.getByRole("article", { name: "You've joined Northlight Studio." });
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("You've joined Northlight Studio.");
    // The name is the brand's, written as the product is everywhere.
    expect(BRAND).toBe("Manut AI");
    const top = card.firstElementChild as HTMLElement;
    expect(top.className).toBe("lc-top");
    expect(top.querySelector(".lc-brand")?.textContent).toBe("Manut AI");
    expect(top.querySelector(".lc-brand svg")).not.toBeNull();
    // The status word is at the end of the same row, so the card does not stack small lines before its heading.
    expect(top.querySelector(".lc-tag")?.textContent).toBe("Joined");
    expect(card.textContent).toBe("Manut AIJoinedYou've joined Northlight Studio.Fon invited you to help.");
  });

  it("says whose a card is in the brand's row, the shop first and the brand under it", () => {
    render(<LinkCard title="Sends a reply to Ploy on LINE." shop="Northlight Studio" />);
    const brand = document.querySelector(".lc-brand") as HTMLElement;
    expect(brand.textContent).toBe("Northlight StudioManut AI");
    expect(brand.querySelector(".lc-brand-sub")?.textContent).toBe("Manut AI");
    // The mark is the brand's own and the card still has one heading.
    expect(brand.querySelector("svg")).not.toBeNull();
    expect(screen.getAllByRole("heading")).toHaveLength(1);
  });

  it("gives two cards two different heading ids, so each is named by its own", () => {
    render(
      <>
        <LinkCard title="One" />
        <LinkCard title="Two" />
      </>,
    );
    const ids = screen.getAllByRole("heading").map((heading) => heading.id);
    expect(new Set(ids).size).toBe(2);
    expect(screen.getByRole("article", { name: "One" })).toBeTruthy();
    expect(screen.getByRole("article", { name: "Two" })).toBeTruthy();
  });

  it("turns a ring beside a heading that is waiting, hidden from a screen reader, and only then", () => {
    const { container, rerender } = render(<LinkCard title="Checking your link…" ring />);
    expect(container.querySelector(".lc-ring")?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByRole("heading", { name: "Checking your link…" })).toBeTruthy();
    rerender(<LinkCard title="Checking your link…" />);
    expect(container.querySelector(".lc-ring")).toBeNull();
  });

  it("shapes a skeleton like the card, and says in words that it is loading", () => {
    const { container } = render(<LinkSkeleton label="Loading" />);
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.textContent).toContain("Loading");
    expect(container.querySelectorAll(".skel").length).toBeGreaterThanOrEqual(2);
    expect(status.querySelector("svg")).not.toBeNull();
  });
});

describe("the buttons and links of a card", () => {
  it("draws each kind with the ui-kit's own classes", () => {
    render(
      <LinkActions>
        <ActionButton kind="primary">Approve</ActionButton>
        <ActionButton>Not now</ActionButton>
        <ActionButton kind="danger">Delete forever</ActionButton>
        <ActionButton kind="quiet">Keep it</ActionButton>
      </LinkActions>,
    );
    expect(screen.getByRole("button", { name: "Approve" }).className).toBe("btn dark");
    expect(screen.getByRole("button", { name: "Not now" }).className).toBe("btn");
    expect(screen.getByRole("button", { name: "Delete forever" }).className).toBe("btn danger solid");
    expect(screen.getByRole("button", { name: "Keep it" }).className).toBe("btn ghost");
    // Never a submit: a button in a card answers a press and nothing else.
    for (const button of screen.getAllByRole("button")) expect(button.getAttribute("type")).toBe("button");
  });

  it("is as tall as a thumb needs, written on the element, for a button and for a link", () => {
    render(
      <>
        <ActionButton>Not now</ActionButton>
        <ActionLink href="/app/">Open Manut AI</ActionLink>
      </>,
    );
    expect((screen.getByRole("button", { name: "Not now" }) as HTMLElement).style.minHeight).toBe("44px");
    expect((screen.getByRole("link", { name: "Open Manut AI" }) as HTMLElement).style.minHeight).toBe("44px");
  });

  it("says it is working while busy, with the words for it, and says so to a screen reader", () => {
    const press = vi.fn();
    const { rerender } = render(
      <ActionButton kind="primary" onClick={press}>
        Approve
      </ActionButton>,
    );
    expect(screen.getByRole("button", { name: "Approve" }).getAttribute("aria-busy")).toBeNull();
    rerender(
      <ActionButton kind="primary" busy busyLabel="Approving" onClick={press}>
        Approve
      </ActionButton>,
    );
    const busy = screen.getByRole("button", { name: "Approving" });
    expect(busy.getAttribute("aria-busy")).toBe("true");
    // The pulse is for the eye only: hidden from a screen reader, which hears the label.
    const pulse = busy.querySelector("span[aria-hidden=true]") as HTMLElement | null;
    expect(pulse?.style.animation).toContain("pulse");
  });

  it("keeps a disabled button's reason with it, and takes no press", () => {
    const press = vi.fn();
    render(
      <>
        <ActionButton kind="danger" disabled aria-describedby="why" onClick={press}>
          Delete forever
        </ActionButton>
        <span id="why">Type the workspace's name to enable</span>
      </>,
    );
    const button = screen.getByRole("button", { name: "Delete forever" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-describedby")).toBe("why");
    fireEvent.click(button);
    expect(press).not.toHaveBeenCalled();
  });

  it("puts the focus on a link as it appears when asked to, which React does not do for a link", () => {
    const { rerender } = render(<ActionLink href="/app/">Open Manut AI</ActionLink>);
    expect(document.activeElement).toBe(document.body);
    rerender(
      <ActionLink href="/app/" autoFocus kind="primary">
        Open Manut AI
      </ActionLink>,
    );
    const link = screen.getByRole("link", { name: "Open Manut AI" });
    expect(document.activeElement).toBe(link);
    expect(link.getAttribute("href")).toBe("/app/");
    expect(link.className).toBe("btn dark");
    expect(link.hasAttribute("autofocus")).toBe(false);
  });

  it("puts the focus on a button that asks for it", () => {
    render(
      <ActionButton kind="primary" autoFocus>
        Switch account
      </ActionButton>,
    );
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Switch account" }));
  });

  it("sets a small note under the buttons", () => {
    render(<LinkNote>Not you? Just close this page.</LinkNote>);
    expect(screen.getByText("Not you? Just close this page.").className).toContain("hint");
  });

  it("rejects dangerous schemes and protocol-relative hrefs on ActionLink", () => {
    for (const bad of [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:text/html,<script>1</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "//evil.example/phish",
      "/\\evil.example",
      "https://user:pass@example.com/",
      "https://example.com/\nfoo",
    ]) {
      expect(safeActionHref(bad), bad).toBeNull();
    }
    expect(safeActionHref("/app/")).toBe("/app/");
    expect(safeActionHref("/app/?next=%2Freceipt%2F1")).toBe("/app/?next=%2Freceipt%2F1");
    expect(safeActionHref("https://manut.ai/help")).toBe("https://manut.ai/help");

    const { container } = render(
      <ActionLink href="javascript:alert(1)" autoFocus>
        Unsafe
      </ActionLink>,
    );
    const anchor = container.querySelector("a")!;
    expect(anchor.getAttribute("href")).toBeNull();
    expect(anchor.getAttribute("aria-disabled")).toBe("true");
  });
});
