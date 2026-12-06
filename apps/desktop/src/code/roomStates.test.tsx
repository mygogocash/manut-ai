// The Code room's own states (item 328, roomStates.tsx) in the flow's words, drawn by the kit's state patterns (item 321): Loading, the
// kit's skeleton shaped as two cards; Error, its bad banner with Try again; Offline, its warn banner; and the guard that puts Error in the
// room's place when drawing it threw. The guard is driven as ErrorBoundary.test.tsx drives the boundary, since a string render never
// catches. The kit's own tests hold its times and its live regions (packages/ui-kit/test); these hold what the room hands it.
import { Banner, Button, Skeleton, type BannerProps, type SkeletonProps } from "@manut/ui-kit";
import type { ReactElement, ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { RoomFailed, RoomGuard, RoomLoading, RoomLoadingCards, RoomOffline } from "./roomStates";

afterEach(() => setLang("en"));

const loading = () => RoomLoading() as ReactElement<SkeletonProps>;
const failed = (onRetry = vi.fn()) => RoomFailed({ onRetry }) as ReactElement<BannerProps>;
const offline = () => RoomOffline() as ReactElement<BannerProps>;

describe("Loading", () => {
  it("is the kit's skeleton, with the room's words for what is loading and the kit's slow line in the person's language", () => {
    const el = loading();
    expect(el.type).toBe(Skeleton);
    expect(el.props.label).toBe("Loading the Code room");
    expect(el.props.slow).toBe(t("ui.stillLoading"));
    expect(el.props.testId).toBe("room-loading");
  });

  it("draws nothing as it starts, as the kit's skeleton keeps its first 0.2s empty", () => {
    const html = renderToString(<RoomLoading />);
    expect(html).toContain('data-testid="room-loading"');
    expect(html).not.toContain("k-skel\"");
    expect(html).not.toContain("room-skel-card");
  });

  it("is two cards in the shape of what is coming, each a title, a tag and a line in the kit's skeleton blocks", () => {
    expect(loading().props.children).toEqual(<RoomLoadingCards />);
    const html = renderToString(<RoomLoadingCards />);
    expect(html.match(/class="room-skel-card"/g)).toHaveLength(2);
    expect(html.match(/<span class="k-skel" style="width:\d+%"><\/span>/g)).toHaveLength(6);
    expect(html).toContain('style="width:62%"');
  });
});

describe("Error", () => {
  it("says the room could not load and that Kit keeps working, in the kit's bad banner with the board's alert icon and Try again", () => {
    const el = failed();
    expect(el.type).toBe(Banner);
    expect(el.props.tone).toBe("bad");
    const html = renderToString(<RoomFailed onRetry={vi.fn()} />);
    expect(html).toMatch(/^<div class="k-banner" data-tone="bad" data-testid="room-error"><span class="k-banner-ic" aria-hidden="true"><svg /);
    expect(html).toContain('<span class="k-banner-text">Couldn&#x27;t load the Code room. Kit keeps working.</span>');
    expect(html).toContain('<span class="k-banner-act"><button type="button" data-testid="room-error-retry" class="k-btn">Try again</button></span>');
  });

  it("is heard at once, as an alert, since the room cannot be used until it is drawn again", () => {
    expect(failed().props.say).toBe(t("room.error"));
    expect(failed().props.urgent).toBe(true);
    expect(renderToString(<RoomFailed onRetry={vi.fn()} />)).toContain('<span role="alert" class="k-vh">');
  });

  it("draws the room again on Try again, and does nothing else", () => {
    const onRetry = vi.fn();
    const button = failed(onRetry).props.action as ReactElement<{ onClick: () => void }>;
    expect(button.type).toBe(Button);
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
  it("is the kit's warn banner, saying the window is offline and that Kit needs a connection", () => {
    expect(offline().type).toBe(Banner);
    expect(offline().props.tone).toBe("warn");
    expect(renderToString(<RoomOffline />)).toBe(
      '<div class="k-banner" data-tone="warn" data-testid="room-offline"><span class="k-banner-text">You are offline. Kit needs a connection to keep building.</span><span role="status" class="k-vh"></span></div>',
    );
  });

  it("is said once, politely, in the board's own short words", () => {
    expect(offline().props.say).toBe("Offline.");
    expect(offline().props.urgent).toBeUndefined();
  });
});

describe("in all four languages", () => {
  it("says each state in each dictionary's own words, the kit's slow line and \"Offline.\" among them", () => {
    const said = LANGS.map((lang) => {
      setLang(lang);
      const html = [renderToString(<RoomFailed onRetry={vi.fn()} />), renderToString(<RoomOffline />)].join("").replace(/&#x27;/g, "'");
      for (const key of ["room.error", "room.retry", "room.offline"] as const) expect(html, `${lang} ${key}`).toContain(t(key));
      expect(loading().props.label, lang).toBe(t("room.loading"));
      expect(loading().props.slow, lang).toBe(t("ui.stillLoading"));
      expect(offline().props.say, lang).toBe(t("states.offline.say"));
      return [t("room.loading"), t("room.error"), t("room.retry"), t("room.offline"), t("ui.stillLoading"), t("states.offline.say")].join("|");
    });
    expect(new Set(said).size).toBe(LANGS.length);
  });
});
