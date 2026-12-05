// @vitest-environment jsdom
// What an answer about one of the team's jobs carries under it (item 325): a draft card that opens the draft in the canvas beside the
// chat, or See the steps, which opens the job's steps there. Opening is all either does.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { Bubble } from "../chat/parts/Bubble";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { getStore } from "../state/store";
import { MockHost, MockRuntime } from "../runtime/mock";
import { JobCard } from "./JobCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("the card under an answer about a job", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

  beforeEach(() => {
    setLang("en");
    getStore().actions.closeCanvas();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("shows a draft as a card named for its member, which opens the draft beside the chat", () => {
    act(() => root.render(<JobCard job={{ id: "teaser-post", draft: true }} who="Pim" />));
    const card = q("draft-card")!;
    expect(card.getAttribute("aria-label")).toBe("Open Pim's draft beside the chat");
    expect(card.textContent).toBe("Pim's draftRead the draft");
    act(() => card.click());
    expect(getStore().getState().ui.canvas).toEqual({ kind: "draft", job: "teaser-post" });
  });

  it("offers See the steps for an answer about work, which opens the job's steps", () => {
    act(() => root.render(<JobCard job={{ id: "weekend-replies", draft: false }} who="Nam" />));
    expect(q("draft-card")).toBeNull();
    act(() => q("answer-see-steps")!.click());
    expect(getStore().getState().ui.canvas).toEqual({ kind: "job", job: "weekend-replies" });
  });
});

describe("the card under an answer, as the chat draws it", () => {
  const answer = { kind: "assistant" as const, text: "Nam drafted a reply." };
  it("names the draft's writer when the job says who it is, not the member the chat is with (Connected: Nam's draft in Manut's thread)", () => {
    setLang("en");
    const out = renderToStaticMarkup(<Bubble item={{ ...answer, job: { id: "worker-task-nam", draft: true, who: "Nam" } }} bot="buddy" who="Manut" />);
    expect(out).toContain('aria-label="Open Nam&#x27;s draft beside the chat"');
    expect(out).not.toContain("Manut&#x27;s draft");
  });

  it("names the chat's member when the job does not say", () => {
    const out = renderToStaticMarkup(<Bubble item={{ ...answer, job: { id: "teaser-post", draft: true } }} bot="pim" who="Pim" />);
    expect(out).toContain('aria-label="Open Pim&#x27;s draft beside the chat"');
  });
});

describe("Practice's chats about the team's jobs", () => {
  it("tag Pim's spring launch teaser as the draft of its job, and Nam's answer about the client replies as that job's", async () => {
    const rt = new MockRuntime(new MockHost());
    await rt.connect();
    const pim = await rt.request("chat.open", { bot: "pim" });
    expect(pim.messages.filter((m) => m.job)).toEqual([expect.objectContaining({ role: "assistant", job: { id: "teaser-post", draft: true } })]);
    const nam = await rt.request("chat.open", { bot: "nam" });
    expect(nam.messages.filter((m) => m.job).map((m) => m.job)).toEqual([{ id: "weekend-replies", draft: false }]);
    // the job the card opens is one the runtime holds, with the draft the card promises
    expect((await rt.request("jobs.get", { job: "teaser-post" })).draft).toMatch(/^The spring portfolio is almost here/);
    expect((await rt.request("jobs.get", { job: "late-parcels" })).draft).toBeUndefined();
  });
});
