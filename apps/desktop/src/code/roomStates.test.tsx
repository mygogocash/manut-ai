// The Code room's own states (item 328, roomStates.tsx) in the flow's words: Loading, which draws nothing but a screen reader's words for
// its first 300 ms; Error, with Try again; Offline; and the guard that puts Error in the room's place when drawing it threw. The guard is
// driven as ErrorBoundary.test.tsx drives the boundary, since a string render never catches.
import type { ReactElement, ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { LOADING_AFTER_MS, RoomFailed, RoomGuard, RoomLoading, RoomOffline } from "./roomStates";

afterEach(() => setLang("en"));

describe("Loading", () => {
  it("draws nothing for its first 300 ms but the words a screen reader is given, as the design system's Skeleton does", () => {
    expect(LOADING_AFTER_MS).toBe(300);
    const html = renderToString(<RoomLoading />);
    expect(html).toBe('<div class="room-skel" role="status" aria-busy="true" data-testid="room-loading"><span class="vh">Loading the Code room</span></div>');
  });

  it("is two cards in the shape of what is coming once it is shown, hidden from a screen reader, which has its words", () => {
    const html = renderToString(<RoomLoading after={0} />);
    expect(html).toMatch(/data-testid="room-loading" data-shown="true"/);
    expect(html.match(/class="room-skel-card" aria-hidden="true"/g)).toHaveLength(2);
    // each a title, a tag and a line, moving with the loading move that motion.css names
    expect(html.match(/class="skel mo-loading"/g)).toHaveLength(6);
    expect(html).toMatch(/style="--w:62%"/);
  });
});

describe("Error", () => {
  it("says the room could not load and that Kit keeps working, as an alert, with Try again", () => {
    const html = renderToString(<RoomFailed onRetry={vi.fn()} />);
    expect(html).toMatch(/^<div class="banner err" role="alert" data-testid="room-error"><span class="grow">Couldn&#x27;t load the Code room. Kit keeps working.<\/span><button type="button" class="btn" data-testid="room-error-retry">Try again<\/button><\/div>$/);
  });

  it("draws the room again on Try again, and does nothing else", () => {
    const onRetry = vi.fn();
    const button = (RoomFailed({ onRetry }) as ReactElement<{ children: ReactNode[] }>).props.children[1] as ReactElement<{ onClick: () => void }>;
    button.props.onClick();
    expect(onRetry).toHaveBeenCalledOnce();
  });
});

describe("the room's guard", () => {
  /** The boundary the guard draws, made as React would make it. */
  function boundary(children: ReactNode) {
    const el = RoomGuard({ children }) as ReactElement<ConstructorParameters<typeof ErrorBoundary>[0]>;
    expect(el.type).toBe(ErrorBoundary);
    const b = new ErrorBoundary(el.props);
    b.setState = ((s: { error: Error | null }) => {
      b.state = s;
    }) as typeof b.setState;
    return { b, props: el.props };
  }

  it("draws the room as it is while nothing threw", () => {
    const { b } = boundary(<p data-testid="the-room" />);
    expect(renderToString(b.render() as ReactElement)).toBe('<p data-testid="the-room"></p>');
  });

  it("puts the flow's words and Try again in the room's place when drawing it threw, and draws the room again on Try again", () => {
    const { b, props } = boundary(<p data-testid="the-room" />);
    expect(props.source).toBe("page");
    b.state = ErrorBoundary.getDerivedStateFromError(new Error("a lane's row was not what it should be"));
    const failed = b.render() as ReactElement;
    const html = renderToString(failed);
    expect(html).toContain('data-testid="room-error"');
    expect(html).toContain(t("room.error").replace(/'/g, "&#x27;"));
    // the error's own words are kept for Report a problem, never shown in the room
    expect(html).not.toContain("not what it should be");
    // Try again clears the error, and the room is drawn once more
    (failed.props as { onRetry: () => void }).onRetry();
    expect(b.state.error).toBeNull();
    expect(renderToString(b.render() as ReactElement)).toBe('<p data-testid="the-room"></p>');
  });
});

describe("Offline", () => {
  it("is a line that says the window is offline and that Kit needs a connection, as a status", () => {
    expect(renderToString(<RoomOffline />)).toBe('<p class="banner room-offline" role="status" data-testid="room-offline">You are offline. Kit needs a connection to keep building.</p>');
  });
});

describe("in all four languages", () => {
  it("says each state in each dictionary's own words", () => {
    const keys = ["room.loading", "room.error", "room.retry", "room.offline"] as const;
    const said = LANGS.map((lang) => {
      setLang(lang);
      const html = [renderToString(<RoomLoading />), renderToString(<RoomFailed onRetry={vi.fn()} />), renderToString(<RoomOffline />)].join("").replace(/&#x27;/g, "'");
      for (const key of keys) expect(html, `${lang} ${key}`).toContain(t(key));
      return keys.map((k) => t(k)).join("|");
    });
    expect(new Set(said).size).toBe(LANGS.length);
  });
});
