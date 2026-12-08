import { render } from "@testing-library/react";
import { expect, it, onTestFinished } from "vitest";
import { readMachine, type MachineInfo, type MacLink, type Timers } from "@manut/machine-client";
import { MachineTelemetry, practiceBackend, appEn as en } from "@manut/mobile-ui";

// Practice's pretend Mac (QA round 1, 5 Dec 2026): every line of its machine card reads as a sentence, and the sample
// chats and project say nothing a person reads as "shop" (the owner, 4 Dec 2026).

// PracticeBackend delays connect/request with timers to mimic real network pacing; instant timers keep the same async
// contract without sleeping 2.7s of wall clock across four unit tests.
const quickTimers: Timers = {
  set: (run) => setTimeout(run, 0),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

async function practiceLink(): Promise<{ link: MacLink; info: MachineInfo }> {
  const backend = practiceBackend({ paired: true, timers: quickTimers });
  await backend.relay();
  const [mac] = await backend.vault.list();
  const connected = await backend.connect(mac!);
  if (!connected.ok) throw new Error("practice did not connect");
  onTestFinished(() => connected.link.close());
  const status = await connected.link.request({ t: "status" });
  const info = status && readMachine(status);
  if (!info) throw new Error("practice sent no readable status");
  return { link: connected.link, info };
}

it("reports every line of the machine card, so none reads Not reported", async () => {
  const { info } = await practiceLink();
  const { container } = render(<MachineTelemetry m={en.mac} info={info} lastSeen={null} live road="relay" />);
  expect(container.textContent).not.toContain("Not reported");
  expect(container.textContent).toContain("Agents: Claude Code: installed On, enabled On, signed in On");
});

it("still shows Not reported for a live Mac that reports nothing", () => {
  const bare: MachineInfo = { binding: "b", grant: { level: "answer", terminal: false, manage: false }, requests: ["status"],
    status: { name: "Mini", atOnce: 1, working: 0, waiting: 0, disk: { level: "ok", free: 1e9 }, agents: [{ id: "claude", name: "Claude Code", ready: true }] } };
  const { container } = render(<MachineTelemetry m={en.mac} info={bare} lastSeen={null} live />);
  expect(container.textContent).toContain("Not reported");
});

it("names no sample chat, folder or project with the word shop", async () => {
  const { link } = await practiceLink();
  const chats = await link.request({ t: "list" });
  const projects = await link.request({ t: "projects" });
  expect(JSON.stringify(chats)).not.toMatch(/shop/i);
  expect(JSON.stringify(projects)).not.toMatch(/shop/i);
  const opened = await link.request({ t: "open", chat: "launch" });
  expect(JSON.stringify(opened)).not.toMatch(/shop/i);
});

it("counts the open asks from the chats, so the card falls as each is answered", async () => {
  const { link, info } = await practiceLink();
  expect(info.status.asks).toBe(2);
  for (const ask of ["broadcast", "day"]) await link.request({ t: "reply", chat: "launch", ask, answer: "x" });
  const after = await link.request({ t: "status" });
  expect(after && readMachine(after)?.status.asks).toBe(0);
});
