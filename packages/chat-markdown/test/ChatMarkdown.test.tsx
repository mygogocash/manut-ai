// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatMarkdown, type MarkdownWords } from "../src/ChatMarkdown";

const WORDS: MarkdownWords = {
  code: "Code",
  copy: "Copy",
  copied: "Copied",
  copyFailed: "Copy failed",
  wrap: "Wrap",
  unwrap: "Unwrap",
};

afterEach(cleanup);

describe("ChatMarkdown", () => {
  it("renders a CodeCard with language badge, wrap toggle, copy action, and lazy syntax tokens", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const highlight = vi.fn().mockResolvedValue([{ text: "const", role: "kw" }, { text: " x = 1;" }]);

    render(<ChatMarkdown text={"```ts\nconst x = 1;\n```"} words={WORDS} highlight={highlight} />);

    expect(screen.getByTestId("code-card").getAttribute("data-lang")).toBe("ts");
    await waitFor(() => expect(highlight).toHaveBeenCalledWith("const x = 1;", "ts"));
    expect(document.querySelector(".cmd-hl-kw")?.textContent).toBe("const");

    fireEvent.click(screen.getByTestId("code-card-wrap"));
    expect(screen.getByTestId("code-card").className).toContain("cmd-code-wrap");

    fireEvent.click(screen.getByTestId("code-card-copy"));
    await waitFor(() => expect(screen.getByTestId("code-card-copy").textContent).toBe("Copied"));
    expect(writeText).toHaveBeenCalledWith("const x = 1;");
  });

  it("renders raw HTML as escaped text and blocks javascript: URLs", () => {
    const { container } = render(
      <ChatMarkdown text={'<img src=x onerror="alert(1)"> [bad](javascript:alert(1))'} words={WORDS} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("<img");
    expect(container.textContent).toContain("bad");
  });
});
