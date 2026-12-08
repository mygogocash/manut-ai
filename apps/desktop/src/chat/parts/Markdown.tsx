import { memo } from "react";
import { lazyModule, useLazyModule } from "../../lib/lazyModule";
import { t } from "../../i18n";

// react-markdown and remark-gfm (about 80 KiB) load when the first message needs them, not at start (item rfb3). Until
// they are in, the message's own text shows plainly in a paragraph that keeps its line breaks, so a bubble is never empty;
// if the load fails the text stays and "Try again" asks for the renderer again.
export const markdownRenderer = lazyModule(() => import("./MarkdownRender"));

/** The message as plain text: what shows while the renderer loads, and after a failed load (with a way to try again). */
export function PlainMarkdown({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <>
      <p className="md-plain" data-testid="md-plain" style={{ whiteSpace: "pre-wrap" }}>
        {text}
      </p>
      {onRetry && (
        <button type="button" className="md-plain-retry" data-testid="md-retry" onClick={onRetry}>
          {t("failed.retry")}
        </button>
      )}
    </>
  );
}

/** Bot markdown. Inside a MentionContext (the app), `@name` of a known bot opens that bot's chat. `drawingsBy`: a finished
 *  answer in a chat's timeline, whose html and svg blocks offer Show drawing by that member or agent (src/chat/drawing/);
 *  nowhere else does: an ask, an approval card, a task or a run's drawer never pass it. */
export const Markdown = memo(function Markdown({ text, drawingsBy }: { text: string; drawingsBy?: string }) {
  const r = useLazyModule(markdownRenderer);
  if (r.state === "ready") return <r.mod.MarkdownRender text={text} drawingsBy={drawingsBy} />;
  return <PlainMarkdown text={text} onRetry={r.state === "failed" ? r.retry : undefined} />;
});
