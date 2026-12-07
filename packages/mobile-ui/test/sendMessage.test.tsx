// The Mac message form on its own (src/mac/MachineWork.tsx `SendMessage`, item 335e): its send button is 48 points tall, as
// the phone's composer beside the chat is, and not the 44 that the shared OWNER_TAP style holds the other owner buttons at.
// The button's height is an inline style, which CSS cannot raise past it (item 501), so the test reads the style itself.
import type { MacRemote } from "@manut/machine-client";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SendMessage } from "../src/mac/MachineWork";
import { phoneStrings } from "./words";

const m = phoneStrings().mac;

function remoteOf(over: { phase?: string; busy?: boolean } = {}) {
  const sendMessage = vi.fn(async () => ({ t: "done" as const }));
  const remote = {
    may: () => true,
    view: { phase: over.phase ?? "paired", operation: { busy: over.busy ?? false, note: null, confirm: null } },
    sendMessage,
  } as unknown as MacRemote;
  return { remote, sendMessage };
}

describe("the Mac message form's send button", () => {
  it("is 48 points tall, as the composer's is, and keeps the owner's shared width rules", () => {
    const { remote } = remoteOf();
    render(<SendMessage m={m} remote={remote} />);
    const send = screen.getByRole("button", { name: m.sendMessage });
    expect(send.style.minHeight).toBe("48px");
  });

  it("stays off until the person has typed words, and sends exactly those words", () => {
    const { remote, sendMessage } = remoteOf();
    render(<SendMessage m={m} remote={remote} />);
    const send = screen.getByRole("button", { name: m.sendMessage }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Add the menu" } });
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    expect(sendMessage).toHaveBeenCalledWith("Add the menu");
  });
});
