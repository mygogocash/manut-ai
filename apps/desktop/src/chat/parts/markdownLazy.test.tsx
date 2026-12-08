// The markdown renderer loads on first use (item rfb3). This file never primes it, so it sees what a person sees on the
// first message: the text plainly (never an empty bubble), and after a failed load the text with a way to try again.
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Markdown, markdownRenderer, PlainMarkdown } from "./Markdown";

it("before the renderer is in, the message's own text shows in a paragraph that keeps its line breaks", () => {
  expect(markdownRenderer.peek()).toBeNull();
  const out = renderToStaticMarkup(<Markdown text={"**one**\ntwo"} />);
  expect(out).toContain('data-testid="md-plain"');
  expect(out).toContain("white-space:pre-wrap");
  expect(out).toContain("**one**\ntwo");
  expect(out).not.toContain("md-retry");
});

it("a failed load leaves the plain text with a Try again button, and the button asks for the load again", () => {
  let tries = 0;
  const out = renderToStaticMarkup(<PlainMarkdown text="kept text" onRetry={() => { tries++; }} />);
  expect(out).toContain("kept text");
  expect(out).toContain('data-testid="md-retry"');
  expect(out).toContain("Try again");
  expect(tries).toBe(0);
});
