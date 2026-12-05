// The state patterns' pieces: the banner (a lasting state, heard once by its own short sentence), the empty state (a
// title, a line, at most one way to start) and the skeleton (nothing for 0.2s, heard after a second, a slow line after
// ten).
import { act, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Banner } from "../src/Banner";
import { EmptyState } from "../src/EmptyState";
import { SKELETON_DELAY_MS, SKELETON_SAY_MS, SKELETON_SLOW_MS, Skeleton } from "../src/Skeleton";

const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe("Banner", () => {
  it("is something to know unless it says otherwise, with its one button at the end", () => {
    const { container } = render(<Banner action={<button type="button">Try again</button>}>Couldn’t load the team. Your members are still working.</Banner>);
    const banner = container.querySelector(".k-banner")!;
    expect(banner.getAttribute("data-tone")).toBe("warn");
    expect(banner.querySelector(".k-banner-act button")?.textContent).toBe("Try again");
  });

  it("is heard once by its own short sentence, politely, put into a region already on the page", () => {
    render(
      <Banner tone="warn" say="Offline.">
        Offline. Messages will send when you’re back.
      </Banner>,
    );
    const region = screen.getByRole("status");
    expect(region.textContent).toBe("Offline.");
    expect(region.className).toBe("k-vh");
  });

  it("interrupts only when it blocks what the person is doing", () => {
    render(
      <Banner tone="bad" say="Everyone is paused." urgent>
        Everyone is paused. Nothing will be sent until you resume.
      </Banner>,
    );
    expect(screen.getByRole("alert").textContent).toBe("Everyone is paused.");
  });

  it("says nothing when it has no sentence to say", () => {
    render(<Banner tone="info">An update is ready.</Banner>);
    expect(screen.getByRole("status").textContent).toBe("");
  });
});

describe("EmptyState", () => {
  it("says the state kindly in a heading at the page's level, one line, and one way to start", () => {
    const html = renderToStaticMarkup(
      <EmptyState title="Nothing made yet" line="Ask for a post, a page or a price list and it lands here." level={3} action={<button type="button">New chat</button>} />,
    );
    expect(html).toBe(
      '<div class="k-empty"><h3 class="k-empty-title">Nothing made yet</h3><p class="k-empty-line">Ask for a post, a page or a price list and it lands here.</p><button type="button">New chat</button></div>',
    );
  });

  it("gives a member's face room, which no screen reader reads", () => {
    const html = renderToStaticMarkup(<EmptyState face={<svg />} title="Nothing needs you" line="Asks from your team land here." />);
    expect(html).toContain('<div class="k-empty-face" aria-hidden="true"><svg></svg></div><h2 class="k-empty-title">');
  });
});

describe("Skeleton", () => {
  it("shows nothing for its first 0.2s, so a fast load shows no skeleton, then blocks no screen reader reads", () => {
    vi.useFakeTimers();
    const { container } = render(<Skeleton lines={["100%", 120]} label="Loading the team." />);
    expect(container.querySelector(".k-skel")).toBeNull();
    wait(SKELETON_DELAY_MS - 1);
    expect(container.querySelector(".k-skel")).toBeNull();
    wait(1);
    const shapes = container.querySelector(".k-skel-shapes")!;
    expect(shapes.getAttribute("aria-hidden")).toBe("true");
    expect([...shapes.querySelectorAll<HTMLElement>(".k-skel")].map((s) => s.style.width)).toEqual(["100%", "120px"]);
  });

  it("is heard once it has taken a second, and shows a slow line after ten", () => {
    vi.useFakeTimers();
    const { container } = render(<Skeleton label="Loading the team." />);
    const region = screen.getByRole("status");
    expect(region.textContent).toBe("");
    wait(SKELETON_SAY_MS);
    expect(region.textContent).toBe("Loading the team.");
    expect(container.querySelector(".k-slow")).toBeNull();
    wait(SKELETON_SLOW_MS - SKELETON_SAY_MS);
    expect(container.querySelector(".k-slow")?.textContent).toBe("Still loading. You can leave this page.");
    expect(region.getAttribute("aria-atomic")).toBe("false");
  });

  it("says what is slow when its caller knows", () => {
    vi.useFakeTimers();
    const { container } = render(<Skeleton slow="Still loading from the Mac Studio." />);
    wait(SKELETON_SLOW_MS);
    expect(container.querySelector(".k-slow")?.textContent).toBe("Still loading from the Mac Studio.");
    expect(screen.getByRole("status").textContent).toContain("Loading.");
  });
});
