// The MobileHost (src/host.tsx, item 335b): the frame draws the host's Your Mac page where it drew the web's tab before,
// handing it the frame's own list of Macs, and a view drawn with no host says so at once. A stand-in host and a backend
// with no Mac paired stand for the platform, as the boundary asks (no app is imported here).
import { Machines, memoryVault, systemTimers, type MacBackend } from "@manut/machine-client";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MobileHostProvider, useMobileHost, type MobileHost, type YourMacProps } from "../src";
import { PhoneFrame } from "../src/frame";
import { phoneStrings, phoneWords } from "./words";

/** A backend with no Mac paired: the frame opens on the pairing screen, which is the host's page. */
function nobody(): MacBackend {
  return {
    vault: memoryVault(),
    timers: systemTimers,
    now: () => Date.now(),
    passkeys: { available: false, create: () => Promise.reject(new Error("none")), get: () => Promise.reject(new Error("none")) },
    relay: async () => "on",
    pair: async () => ({ ok: false, why: "bad_link" }),
    connect: async () => ({ ok: false, end: { why: "refused" } }),
  };
}

function standIn(): { host: MobileHost; seen: YourMacProps[] } {
  const seen: YourMacProps[] = [];
  function YourMac(props: YourMacProps) {
    seen.push(props);
    return <p data-testid="stand-in-your-mac">{props.chats === false ? "without chats" : "with chats"}</p>;
  }
  return { host: { YourMac }, seen };
}

describe("MobileHost", () => {
  it("is where the frame's pairing screen comes from, given the frame's own list of Macs and clock", async () => {
    const { host, seen } = standIn();
    const clock = () => 1_000;
    // The instance the frame starts is the one the host's page must be handed, or a second session would open.
    const started = vi.spyOn(Machines.prototype, "start");
    render(
      <MobileHostProvider host={host}>
        <PhoneFrame s={phoneStrings()} words={phoneWords} backend={nobody()} practice={false} clock={clock} unpaired={<p>try</p>} />
      </MobileHostProvider>,
    );
    expect(await screen.findByTestId("stand-in-your-mac")).toHaveProperty("textContent", "with chats");
    expect(screen.getByText("try")).toBeTruthy();
    // The bare frame's title is the product's name, and the page under it is the host's alone.
    expect(screen.getByTestId("phone-frame").textContent).toContain("Manut AI");
    const last = seen.at(-1)!;
    expect(last.now).toBe(clock);
    expect(started).toHaveBeenCalledTimes(1);
    expect(last.machines).toBe(started.mock.contexts[0]);
    started.mockRestore();
    // Practice mode is the host's to say: the frame shows no Practice tag on the bare frame.
    expect(screen.queryByTestId("phone-practice-tag")).toBeNull();
  });

  it("refuses a view drawn outside a host, rather than drawing half of it", () => {
    function Reader() {
      useMobileHost();
      return null;
    }
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<Reader />)).toThrow(/outside MobileHostProvider/);
    quiet.mockRestore();
  });
});
