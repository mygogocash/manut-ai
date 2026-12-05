// The on/off switch and the checkbox: named by the thing that is on, changed by their own press or their label's, and,
// for the switch, the board's busy state and a reason it can't change.
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Checkbox } from "../src/Checkbox";
import { Switch } from "../src/Switch";

describe("Switch", () => {
  it("is a switch named by the thing that is on, and a press or its label turns it the other way", () => {
    const onChange = vi.fn();
    render(<Switch on={false} onChange={onChange} label="Faces move" testId="faces" />);
    const sw = screen.getByRole("switch", { name: "Faces move" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(sw.className).toBe("k-switch");
    fireEvent.click(sw);
    expect(onChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByText("Faces move"));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("reads its name without showing it twice when its row already does", () => {
    render(<Switch on onChange={() => {}} label="Morning brief" hideLabel />);
    const sw = screen.getByRole("switch", { name: "Morning brief" });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText("Morning brief")).toBeNull();
  });

  it("turns a ring beside itself while the change saves, and a press waits", () => {
    const onChange = vi.fn();
    const { container } = render(<Switch on onChange={onChange} label="Faces move" busy />);
    const sw = screen.getByRole("switch", { name: "Faces move" });
    expect(sw.getAttribute("aria-busy")).toBe("true");
    expect(container.querySelector(".k-switch-row > .ui-spin")).not.toBeNull();
    fireEvent.click(sw);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("with a reason, stays focusable, says why and does not change", () => {
    const onChange = vi.fn();
    render(<Switch on={false} onChange={onChange} label="Send replies" why="Connect LINE first" />);
    const sw = screen.getByRole("switch", { name: "Send replies" });
    expect(sw.hasAttribute("disabled")).toBe(false);
    expect(sw.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(sw.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Connect LINE first");
    expect(sw.title).toBe("Connect LINE first");
    fireEvent.click(sw);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("is the browser's own disabled when the reason is plain", () => {
    render(<Switch on onChange={() => {}} label="Faces move" disabled />);
    expect(screen.getByRole("switch", { name: "Faces move" }).hasAttribute("disabled")).toBe(true);
  });
});

describe("Checkbox", () => {
  it("is the browser's own checkbox, named by its label, changed by it", () => {
    const onChange = vi.fn();
    render(<Checkbox checked={false} onChange={onChange} label="Remember this shop" />);
    const box = screen.getByRole("checkbox", { name: "Remember this shop" });
    expect(box.className).toBe("k-check");
    fireEvent.click(screen.getByText("Remember this shop"));
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it("is unavailable as a whole when disabled", () => {
    const { container } = render(<Checkbox checked onChange={() => {}} label="Remember this shop" disabled />);
    expect(screen.getByRole("checkbox", { name: "Remember this shop" }).hasAttribute("disabled")).toBe(true);
    expect(container.querySelector(".k-check-row")?.hasAttribute("data-disabled")).toBe(true);
  });
});
