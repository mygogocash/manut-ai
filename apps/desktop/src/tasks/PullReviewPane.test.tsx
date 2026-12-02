import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { ReviewCommentsView } from "./PullReviewPane";
import type { PullComments } from "./pullReview";
import { withoutComments } from "../testkit/html";

const c = (id: string, body: string) => ({ id, body, author: "noi", created: 1, url: "", kind: "comment" as const, state: "" });
const data: PullComments = { threads: [
  { id: "resolved", path: "old.ts", line: 1, resolved: true, comments: [c("done", "Fixed already")], more: false },
  { id: "open", path: "cart.ts", line: 12, resolved: false, comments: [c("a", "Check the total"), c("b", "And the tax")], more: false },
], comments: [c("general", "Keep the tests")], more: false };
const draw = (current = 0, opened: ReadonlySet<string> = new Set()) => renderToString(<ReviewCommentsView data={data} current={current} opened={opened} onOpen={() => {}} onMove={() => {}} />);

describe("the read-only threads", () => {
  it("puts open threads first with their replies, and folds resolved ones", () => {
    const html = draw();
    expect(html.indexOf('data-thread="open"')).toBeLessThan(html.indexOf('data-thread="resolved"'));
    expect(withoutComments(html)).toContain("cart.ts:L12");
    expect(html).toContain("Check the total");
    expect(html).toContain("And the tax");
    expect(html).not.toContain("Fixed already");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Keep the tests");
    expect(html).not.toMatch(/<textarea|Resolve thread|Reply to/);
  });
  it("unfolds a navigated resolved comment, marks it current, and disables navigation at either end", () => {
    expect(draw()).toMatch(/data-testid="prs-comment-prev" disabled/);
    const html = draw(2, new Set(["resolved"]));
    expect(html).toContain("Fixed already");
    expect(html).toContain('data-comment-key="resolved:done" data-current="true"');
    expect(draw(3)).toMatch(/data-testid="prs-comment-next" disabled/);
    expect(draw(1, new Set(["open"]))).not.toContain("And the tax");
  });
  it("draws external markup as text and masks credentials in a comment or location", () => {
    const fake = `ghp_${"A".repeat(36)}`;
    const html = renderToString(<ReviewCommentsView data={{ ...data, threads: [{ ...data.threads[1], path: fake, comments: [c("fake", `<img src=x onerror=alert(1)> ${fake}`)] }] }} current={0} opened={new Set()} onOpen={() => {}} onMove={() => {}} />);
    expect(html).not.toContain(fake);
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
});


it("offers only ask-opening controls when a write handler is present, including unresolve on an opened resolved thread", () => {
  const html = renderToString(<ReviewCommentsView data={data} current={0} opened={new Set(["resolved"])} onOpen={() => {}} onMove={() => {}} onAction={() => {}} />);
  expect(html).toContain("Reply to thread");
  expect(html).toContain("Resolve thread");
  expect(html).toContain("Reopen thread");
  expect(html).toContain("Each action asks you first.");
  expect(html).not.toContain("Yes, this once");
});
