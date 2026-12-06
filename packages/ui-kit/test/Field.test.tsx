// The field: a visible label, one line of help or error, the error only once the person has left the field, and a
// limit counted near its end and refused in words past it, never by cutting what was typed.
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { charCount, Field, type FieldProps } from "../src/Field";
import { ENGLISH, KitWordsProvider } from "../src/words";

function Typed(p: Omit<FieldProps, "value" | "onChange"> & { start?: string }) {
  const [value, setValue] = useState(p.start ?? "");
  return <Field {...p} value={value} onChange={setValue} />;
}

const lineOf = (input: HTMLElement) =>
  (input.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent)
    .filter(Boolean);

describe("Field", () => {
  it("is named by its visible label, and the placeholder is only an example", () => {
    render(<Typed label="Shop name" placeholder="บ้านขนมแดง" help="Customers see this on LINE." />);
    const input = screen.getByLabelText("Shop name");
    expect(input.tagName).toBe("INPUT");
    expect(input.getAttribute("placeholder")).toBe("บ้านขนมแดง");
    expect(lineOf(input)).toEqual(["Customers see this on LINE."]);
    expect(input.hasAttribute("aria-invalid")).toBe(false);
  });

  it("waits until the person leaves the field before it shows the error, then reads it in place of the help", () => {
    render(<Typed label="Email" help="We write to it once." error="Add the part after @, like fai@baandang.co." start="fai@" />);
    const input = screen.getByLabelText("Email");
    fireEvent.change(input, { target: { value: "fai@b" } });
    expect(input.hasAttribute("aria-invalid")).toBe(false);
    expect(lineOf(input)).toEqual(["We write to it once."]);
    fireEvent.blur(input);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(lineOf(input)).toEqual(["Add the part after @, like fai@baandang.co."]);
    // the line is a polite live region already on the page, so the error replacing the help is read once
    expect(document.getElementById(input.getAttribute("aria-describedby") ?? "")?.getAttribute("aria-live")).toBe("polite");
    // it keeps what was typed
    expect((input as HTMLInputElement).value).toBe("fai@b");
  });

  it("shows the error at once when the form asks", () => {
    render(<Typed label="Email" error="Add the part after @." showError />);
    expect(screen.getByLabelText("Email").getAttribute("aria-invalid")).toBe("true");
  });

  it("counts what is left near the limit, and past it refuses in words without cutting", () => {
    const { container } = render(<Typed label="Post title" limit={10} start="abcdefg" />);
    const input = screen.getByLabelText("Post title");
    expect(container.querySelector(".k-count")).toBeNull();
    fireEvent.change(input, { target: { value: "abcdefgh" } });
    expect(container.querySelector(".k-count")?.textContent).toBe("2 left");
    expect(lineOf(input)).toEqual(["2 left"]);
    fireEvent.change(input, { target: { value: "abcdefghijkl" } });
    expect((input as HTMLInputElement).value).toBe("abcdefghijkl");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(lineOf(input)).toEqual(["Up to 10 characters."]);
    expect(container.querySelector(".k-count")).toBeNull();
  });

  it("says its own words in the language the host hands over", () => {
    render(
      <KitWordsProvider words={{ ...ENGLISH, left: (n) => `เหลือ ${n}` }}>
        <Typed label="Title" limit={5} start="abcd" />
      </KitWordsProvider>,
    );
    expect(lineOf(screen.getByLabelText("Title"))).toEqual(["เหลือ 1"]);
  });

  it("counts an emoji as one character, as a person does", () => {
    expect(charCount("เค้ก🎂")).toBe(5);
    expect(charCount("🎂🎂")).toBe(2);
  });

  it("turns a ring at its end while it checks, and says what it is checking", () => {
    render(<Typed label="Shop name" busy busyLabel="Checking the name" start="Nok" />);
    expect(screen.getByLabelText("Shop name").getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("status", { name: "Checking the name" }).className).toContain("ui-spin");
  });

  it("is a text area in the same box when it is many lines, and passes the person's keys on", () => {
    const onKeyDown = vi.fn();
    render(<Typed label="Reply" multiline rows={4} onKeyDown={onKeyDown} />);
    const box = screen.getByLabelText("Reply");
    expect(box.tagName).toBe("TEXTAREA");
    expect(box.className).toBe("k-in");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });

  it("is unavailable as a whole when disabled", () => {
    const { container } = render(<Typed label="Name" disabled />);
    expect(screen.getByLabelText("Name").hasAttribute("disabled")).toBe(true);
    expect(container.querySelector(".k-field")?.hasAttribute("data-disabled")).toBe(true);
  });
});
