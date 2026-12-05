// The button's six kinds and the two states the kit owns: busy (the verb, the ring, the width kept by holding both
// faces) and unavailable with a reason (focusable, the reason read beside it, the press refused).
import { fireEvent, render, screen } from "@testing-library/react";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { Button, type WordButtonProps } from "../src/Button";

const Arrow = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 19V5M6 11l6-6 6 6" />
  </svg>
);

describe("Button", () => {
  it("draws each kind with its class, a secondary when none is named, and never submits a form by default", () => {
    render(
      <div>
        <Button kind="primary">Send it</Button>
        <Button>Change</Button>
        <Button kind="quiet">Not now</Button>
        <Button kind="danger">Delete</Button>
        <Button kind="icon" label="More">
          <Arrow />
        </Button>
        <Button kind="send" label="Send">
          <Arrow />
        </Button>
      </div>,
    );
    expect(screen.getByRole("button", { name: "Send it" }).className).toBe("k-btn k-primary");
    expect(screen.getByRole("button", { name: "Change" }).className).toBe("k-btn");
    expect(screen.getByRole("button", { name: "Not now" }).className).toBe("k-btn k-quiet");
    expect(screen.getByRole("button", { name: "Delete" }).className).toBe("k-btn k-danger");
    // the icon kinds are the kit's one icon button at the board's size, named by their label, shown as their tooltip
    const more = screen.getByRole("button", { name: "More" });
    expect(more.className).toBe("ui-ib k-icon");
    expect(more.title).toBe("More");
    expect(screen.getByRole("button", { name: "Send" }).className).toBe("ui-ib k-send");
    for (const b of screen.getAllByRole("button")) expect(b.getAttribute("type")).toBe("button");
  });

  it("calls its caller on a press, and only then", () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Change</Button>);
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("holds both faces from the start, so it is as wide busy as idle, and reads only the one it shows", () => {
    const { container, rerender } = render(
      <Button kind="primary" busyLabel="Sending…">
        Send it
      </Button>,
    );
    const faces = () => [...container.querySelectorAll(".k-faces > .k-face")];
    expect(faces()).toHaveLength(2);
    expect(faces().map((f) => f.getAttribute("aria-hidden"))).toEqual([null, "true"]);
    const idle = screen.getByRole("button", { name: "Send it" });
    expect(idle.hasAttribute("aria-busy")).toBe(false);

    rerender(
      <Button kind="primary" busy busyLabel="Sending…">
        Send it
      </Button>,
    );
    expect(faces()).toHaveLength(2);
    expect(faces().map((f) => f.getAttribute("aria-hidden"))).toEqual(["true", null]);
    // the same element, now named by the verb, with the ring before it
    const busy = screen.getByRole("button", { name: "Sending…" });
    expect(busy).toBe(idle);
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(faces()[1]?.querySelector(".ui-spin.k-spin-current")).not.toBeNull();
  });

  it("refuses a press while busy, and stays in the tab order so the focus is not lost", () => {
    const onClick = vi.fn();
    render(
      <Button kind="primary" busy busyLabel="Sending…" onClick={onClick}>
        Send it
      </Button>,
    );
    const b = screen.getByRole("button", { name: "Sending…" });
    fireEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
    expect(b.hasAttribute("disabled")).toBe(false);
    expect(b.getAttribute("aria-disabled")).toBe("true");
    b.focus();
    expect(document.activeElement).toBe(b);
  });

  it("with a reason, looks unavailable, says why beside itself and as its tooltip, and refuses the press", () => {
    const onClick = vi.fn();
    render(
      <Button kind="primary" why="Type a name first" onClick={onClick}>
        Save
      </Button>,
    );
    const b = screen.getByRole("button", { name: "Save" });
    expect(b.getAttribute("aria-disabled")).toBe("true");
    expect(b.hasAttribute("disabled")).toBe(false);
    expect(b.title).toBe("Type a name first");
    const reason = document.getElementById(b.getAttribute("aria-describedby") ?? "");
    expect(reason?.textContent).toBe("Type a name first");
    expect(reason?.className).toBe("k-vh");
    // read as the description, not as part of the name
    expect(b.contains(reason)).toBe(false);
    fireEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("does not submit its form while held for a reason", () => {
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button type="submit" why="Type a name first">
          Save
        </Button>
      </form>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("is the browser's own disabled when the reason is plain", () => {
    render(<Button disabled>Change</Button>);
    const b = screen.getByRole("button", { name: "Change" });
    expect(b.hasAttribute("disabled")).toBe(true);
    expect(b.hasAttribute("aria-disabled")).toBe(false);
  });

  it("gives the browser the `disabled` it was given, a false one too, and none while it is held by a reason or work", () => {
    const attr = (over: Partial<WordButtonProps>) => {
      const drawn = Button({ children: "Go", ...over }) as ReactElement<{ children: ReactNode[] }>;
      return (drawn.props.children[0] as ReactElement<Record<string, unknown>>).props.disabled;
    };
    expect(attr({ disabled: true })).toBe(true);
    expect(attr({ disabled: false })).toBe(false);
    expect(attr({})).toBeUndefined();
    // a busy button is held by the kit and stays in the tab order, so it is never the browser's own disabled
    expect(attr({ busy: true, busyLabel: "Going…", disabled: true })).toBeUndefined();
  });

  it("keeps the caller's own description beside its reason", () => {
    render(
      <div>
        <span id="note">Sends to every customer</span>
        <Button why="Pick a customer first" aria-describedby="note">
          Send
        </Button>
      </div>,
    );
    const ids = screen.getByRole("button", { name: "Send" }).getAttribute("aria-describedby")?.split(" ");
    expect(ids?.[0]).toBe("note");
    expect(ids).toHaveLength(2);
  });

  // The desktop's tests of a view walk the elements it returns and call each component as a plain function (`drawn`), which a hook
  // outside a render would throw in. `Button` is such a function, with no hook of its own: the one hook a reason needs, `useId`, is in
  // the component every button is drawn inside, and that component is not a function, so a walker passes over it to the button.
  it("is a plain function, with no hook, whether or not it gives a reason", () => {
    const plain = Button({ kind: "primary", testId: "go", children: "Go" }) as ReactElement<{ children: ReactNode[] }>;
    const host = (plain.props.children[0] as ReactElement<Record<string, unknown>>);
    expect(host.type).toBe("button");
    expect(host.props["data-testid"]).toBe("go");
    expect(host.props.className).toBe("k-btn k-primary");
    expect(plain.props.children[1]).toBeNull();
    // the component that holds the hook is not a function, so a walker that calls every function component never calls it outside a render
    expect(typeof plain.type).toBe("object");
    // a held button is still a plain function: busy and a plain `disabled` need no id either
    expect(() => Button({ busy: true, busyLabel: "Going…", children: "Go" })).not.toThrow();
    expect(() => Button({ kind: "icon", label: "More", disabled: true, children: <Arrow /> })).not.toThrow();
    // and so is one with a reason, which a render then gives its id
    expect(() => Button({ why: "Pick one first", children: "Go" })).not.toThrow();
    render(<Button why="Pick one first">Go</Button>);
    expect(screen.getByRole("button", { name: "Go" }).getAttribute("aria-describedby")).toBeTruthy();
  });

  // The desktop's walker (`drawn`, as KeptLanes.test.tsx has it): it calls an element's type when that is a function, keeps the host
  // elements, and goes on into the children of the rest. A button with a reason used to be a function component calling `useId`, which threw there.
  it("can be walked by a test that calls each function component as a plain function, with a reason too", () => {
    const walk = (node: ReactNode): ReactElement<Record<string, unknown>>[] => {
      if (Array.isArray(node)) return node.flatMap(walk);
      if (!isValidElement(node)) return [];
      const el = node as ReactElement<Record<string, unknown>>;
      if (typeof el.type === "function") return walk((el.type as (props: unknown) => ReactNode)(el.props));
      return [...(typeof el.type === "string" ? [el] : []), ...walk(el.props.children as ReactNode)];
    };
    for (const why of [undefined, "Pick one first"]) {
      const found = walk(Button({ testId: "go", why, children: "Go" }));
      expect(found.map((e) => e.type), String(why)).toEqual(["button"]);
      expect(found[0]?.props["data-testid"]).toBe("go");
    }
    const icon = walk(Button({ kind: "icon", label: "More", why: "Pick one first", children: <Arrow /> }));
    expect(icon.find((e) => e.type === "button")?.props["aria-label"]).toBe("More");
  });

  // A reason that appears or goes while the button has the focus must not take it away (CodeRabbit on #476). The button was drawn by one
  // component with a reason and by another without, so React unmounted it when `why` came or went, and the focus fell to the page.
  it("keeps the one button, and the focus on it, when a reason appears and when it goes", () => {
    const shapes: [string, (why?: string) => ReactElement][] = [
      ["a word button", (why) => <Button kind="primary" why={why}>Save</Button>],
      ["an icon button", (why) => <Button kind="icon" label="More" why={why}><Arrow /></Button>],
      ["one that keeps both faces", (why) => <Button busyLabel="Saving…" why={why}>Save</Button>],
    ];
    for (const [name, draw] of shapes) {
      const { rerender, unmount } = render(draw());
      const button = screen.getByRole("button");
      button.focus();
      expect(document.activeElement, name).toBe(button);
      expect(button.hasAttribute("aria-describedby"), name).toBe(false);

      rerender(draw("Type a name first"));
      expect(screen.getByRole("button"), `${name}, given a reason`).toBe(button);
      expect(document.activeElement, `${name}, given a reason`).toBe(button);
      const reason = document.getElementById(button.getAttribute("aria-describedby") ?? "");
      expect(reason?.textContent, `${name}, given a reason`).toBe("Type a name first");

      rerender(draw());
      expect(screen.getByRole("button"), `${name}, with the reason gone`).toBe(button);
      expect(document.activeElement, `${name}, with the reason gone`).toBe(button);
      expect(button.hasAttribute("aria-describedby"), name).toBe(false);
      expect(document.getElementById(reason?.id ?? "none"), name).toBeNull();
      unmount();
    }
  });

  it("draws a busy send as the ring, named by the verb", () => {
    render(
      <Button kind="send" label="Send" busy busyLabel="Sending…">
        <Arrow />
      </Button>,
    );
    const b = screen.getByRole("button", { name: "Sending…" });
    expect(b.querySelector(".ui-spin")).not.toBeNull();
    expect(b.querySelector("svg")).toBeNull();
    expect(b.getAttribute("aria-busy")).toBe("true");
  });
});
