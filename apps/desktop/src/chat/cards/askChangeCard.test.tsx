// Which approval cards offer Change and Ask again (item 237n): only an ask whose runtime sent its words and revision offers Change, and
// only one that timed out and whose runtime can prepare it again offers Ask again. A Connected ask, a coding session's ask, an ask
// held in another window and one that ended any other way offer neither.
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../../i18n";
import type { ApprovalItem } from "../../state/store";
import { holdAsks, resetAskDisplay } from "../../windows/askDisplay";
import Cards from "./Cards.slot";

const reply: ApprovalItem = { kind: "approval", id: "approval-r1", ts: 1_795_396_200, request_id: "r1", title: "Send a reply to a client", command: 'Reply to Mali by email: "Soon."', choices: ["once", "session", "deny"], words: "Soon.", revision: 1, askAgain: true };

afterEach(() => {
  resetAskDisplay();
  setLang("en");
});

describe("Change", () => {
  it("is offered between the act and Not now on an ask whose runtime can change its words", () => {
    setLang("en");
    const html = renderToString(<Cards bot="nam" item={reply} />);
    expect(html).toMatch(/data-testid="card-change"[^>]*>Change</);
    // the act, Change, Not now, then the menu that holds the rest (item 380b), in the order drawn, which is that of Tab
    const places = ['data-choice="once"', 'data-testid="card-change"', 'data-choice="deny"', 'data-testid="card-more"'].map((s) => html.indexOf(s));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(html).not.toContain('data-choice="session"');
    expect(html).not.toContain("card-ask-again");
  });

  it("is not offered for an ask with no words or revision, one with no yes once, one held elsewhere, or one this app cannot answer", () => {
    setLang("en");
    const { words: _w, revision: _r, ...plain } = reply;
    expect(renderToString(<Cards bot="nam" item={plain} />)).not.toContain("card-change");
    expect(renderToString(<Cards bot="nam" item={{ ...reply, choices: ["deny"] }} />)).not.toContain("card-change");
    expect(renderToString(<Cards bot="nam" item={{ ...reply, outdated: true }} />)).not.toContain("card-change");
    holdAsks("nam");
    expect(renderToString(<Cards bot="nam" item={reply} />)).not.toContain("card-change");
  });

  it("is in each language", () => {
    for (const [lang, word] of [
      ["ja", "変更"],
      ["ko", "수정"],
      ["zh", "修改"],
    ] as const) {
      setLang(lang);
      expect(renderToString(<Cards bot="nam" item={reply} />)).toMatch(new RegExp(`data-testid="card-change"[^>]*>${word}<`));
    }
  });
});

describe("Ask again", () => {
  it("is offered under the line of an ask that timed out, which still says Timed out", () => {
    setLang("en");
    const html = renderToString(<Cards bot="nam" item={{ ...reply, expired: "timeout" }} />);
    expect(html).toContain("Timed out");
    expect(html).toMatch(/data-testid="card-ask-again"[^>]*>Ask again</);
    expect(html).not.toContain("card-change");
  });

  it("is not offered when the runtime cannot ask again, when it ended another way, or when it was answered", () => {
    setLang("en");
    expect(renderToString(<Cards bot="nam" item={{ ...reply, askAgain: undefined, expired: "timeout" }} />)).not.toContain("card-ask-again");
    expect(renderToString(<Cards bot="nam" item={{ ...reply, expired: "cancelled" }} />)).not.toContain("card-ask-again");
    expect(renderToString(<Cards bot="nam" item={{ ...reply, expired: "resolved" }} />)).not.toContain("card-ask-again");
    expect(renderToString(<Cards bot="nam" item={{ ...reply, resolved: "once" }} />)).not.toContain("card-ask-again");
    holdAsks("nam");
    expect(renderToString(<Cards bot="nam" item={{ ...reply, expired: "timeout" }} />)).not.toContain("card-ask-again");
  });
});
