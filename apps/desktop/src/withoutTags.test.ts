// The helper that reads a rendered string's text without a tag-stripping pattern (src/withoutTags.ts).
import { describe, expect, it } from "vitest";
import { withoutTags } from "./withoutTags";

describe("withoutTags", () => {
  it("turns each tag into a space, or into what it is told", () => {
    expect(withoutTags('<p class="a">One</p><b>two</b>')).toBe(" One  two ");
    expect(withoutTags("<p>One</p><b>two</b>", "")).toBe("Onetwo");
  });

  it("takes a server marker as a tag", () => {
    expect(withoutTags("a<!-- -->b", "")).toBe("ab");
  });

  it("leaves no tag start behind when tags are nested in one another", () => {
    expect(withoutTags("<<script>script>alert(1)<</script>/script>", "")).not.toContain("<script");
  });

  it("keeps a `<` that no `>` follows, and everything after it", () => {
    expect(withoutTags("a < b")).toBe("a < b");
    expect(withoutTags("<i>a</i> 1 <2")).toBe(" a  1 <2");
  });

  it("reads ordinary markup", () => {
    expect(withoutTags("")).toBe("");
    expect(withoutTags("plain")).toBe("plain");
    expect(withoutTags('<a href="x">y</a> z', "")).toBe("y z");
    expect(withoutTags("<ul><li>1</li><li>2</li></ul>", "")).toBe("12");
    expect(withoutTags("x<br/>y")).toBe("x y");
  });

  it("is quick on a long run of `<`", () => {
    const started = performance.now();
    withoutTags("<".repeat(200_000));
    expect(performance.now() - started).toBeLessThan(250);
  });
});
