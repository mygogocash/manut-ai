// The shell's floating top over a chat (item 338, src/shell/MobileShell.tsx `float`): one blur behind the top, the notes
// floating with it, the top's measured height handed to the page, and nothing of it while the page is not a chat.
// MobileShell.test.tsx holds the rest of the shell.
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MobileHostProvider } from "../src/host";
import { MobileShell, type MobileShellProps, type ShellWords } from "../src/shell/MobileShell";

const words: ShellWords = { home: "Home", manut: "Manut", more: "More", back: "Back", menu: "Menu", tabs: "Sections", practice: "Practice", exitPractice: "Exit" };

function draw(over: Partial<MobileShellProps> = {}, children: ReactNode = <div className="pf-scroll">page</div>) {
  const props: MobileShellProps = { words, tab: "manut", onTab: vi.fn(), title: "Manut", keyboard: 0, wide: false, modal: false, children, ...over };
  return render(
    <MobileHostProvider host={{ YourMac: () => null }}>
      <MobileShell {...props} />
    </MobileHostProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the floating top", () => {
  it("draws one blur behind the top, hidden from a screen reader, only over a page that floats", () => {
    const { unmount } = draw({ float: true });
    expect(screen.getAllByTestId("shell-blur")).toHaveLength(1);
    expect(screen.getByTestId("shell-blur").getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByTestId("phone-frame").hasAttribute("data-float")).toBe(true);
    // the blur is behind the top in the page's order, and both are inside the page's main
    const blur = screen.getByTestId("shell-blur");
    expect(blur.nextElementSibling?.classList.contains("ps-top")).toBe(true);
    unmount();
    draw();
    expect(screen.queryByTestId("shell-blur")).toBeNull();
    expect(screen.getByTestId("phone-frame").hasAttribute("data-float")).toBe(false);
  });

  it("is one blur however long the page under it is", () => {
    const thread = (
      <div className="pf-scroll">
        {Array.from({ length: 200 }, (_, i) => (
          <p key={i}>message {i}</p>
        ))}
      </div>
    );
    draw({ float: true }, thread);
    expect(document.querySelectorAll(".ps-blur")).toHaveLength(1);
  });

  it("floats the notes with the top, so the page never starts under them", () => {
    draw({ float: true, notes: <p data-testid="note">Offline</p> });
    expect(screen.getByTestId("note").closest(".ps-top")).not.toBeNull();
  });

  it("leaves the notes under the top on a page that does not float", () => {
    draw({ notes: <p data-testid="note">Offline</p> });
    expect(screen.getByTestId("note").closest(".ps-top")).toBeNull();
  });

  it("hands the page the top's height as it changes, and takes it back when the page stops floating", () => {
    let seen: ResizeObserverCallback | null = null;
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          seen = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    let height = 72;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { height: this.classList.contains("ps-top") ? height : 0 } as DOMRect;
    });
    const { rerender } = draw({ float: true });
    const main = document.querySelector<HTMLElement>(".ps-main")!;
    expect(main.style.getPropertyValue("--ps-top-h")).toBe("72px");
    height = 109.4;
    (seen as unknown as () => void)();
    expect(main.style.getPropertyValue("--ps-top-h")).toBe("110px");
    rerender(
      <MobileHostProvider host={{ YourMac: () => null }}>
        <MobileShell words={words} tab="manut" onTab={vi.fn()} title="Manut" keyboard={0} wide={false} modal={false}>
          <div className="pf-scroll">page</div>
        </MobileShell>
      </MobileHostProvider>,
    );
    expect(disconnect).toHaveBeenCalled();
    expect(main.style.getPropertyValue("--ps-top-h")).toBe("");
  });
});
