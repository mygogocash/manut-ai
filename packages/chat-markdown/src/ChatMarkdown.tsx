// Shared Markdown and CodeCard renderer for Manut AI chat timelines.
// Accepts localized UI strings and an optional lazy syntax highlighter so this package
// carries zero runtime dependencies and stays usable in mobile-ui, web, and desktop alike.
import { Fragment, memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { parseMarkdown, type BlockNode, type InlineNode } from "./parse";

export interface MarkdownWords {
  readonly code: string;
  readonly copy: string;
  readonly copied: string;
  readonly copyFailed: string;
  readonly wrap: string;
  readonly unwrap: string;
}

export interface HighlightToken {
  readonly text: string;
  readonly role?: "kw" | "str" | "num" | "com" | "fn" | "type" | "op";
}

export type HighlightFn = (code: string, lang: string | null) => Promise<readonly HighlightToken[] | null>;

export interface CodeCardProps {
  readonly code: string;
  readonly lang: string | null;
  readonly closed?: boolean;
  readonly words: MarkdownWords;
  readonly highlight?: HighlightFn | undefined;
  readonly extraAction?: ReactNode;
}

function renderInline(nodes: readonly InlineNode[], disableLinks = false): ReactNode {
  return nodes.map((node, idx) => {
    switch (node.kind) {
      case "text":
        return <Fragment key={idx}>{node.text}</Fragment>;
      case "code":
        return <code key={idx}>{node.text}</code>;
      case "strong":
        return <strong key={idx}>{renderInline(node.children, disableLinks)}</strong>;
      case "em":
        return (
          <em key={idx} className={node.hangul ? "cmd-hangul" : undefined}>
            {renderInline(node.children, disableLinks)}
          </em>
        );
      case "strike":
        return <del key={idx}>{renderInline(node.children, disableLinks)}</del>;
      case "link":
        if (disableLinks) {
          return <span key={idx}>{renderInline(node.label, true)}</span>;
        }
        return (
          <a key={idx} href={node.href} target="_blank" rel="noopener noreferrer" className={node.bare ? "cmd-link-bare" : undefined}>
            {renderInline(node.label, false)}
          </a>
        );
    }
  });
}

/** Elevated fenced code block card with language label, wrap toggle, persistent copy action, and optional lazy syntax tokens. */
export const CodeCard = memo(function CodeCard({ code, lang, closed = true, words, highlight, extraAction }: CodeCardProps) {
  const [wrapped, setWrapped] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "done" | "failed">("idle");
  const [tokens, setTokens] = useState<readonly HighlightToken[] | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!highlight || !lang || !closed) {
      setTokens(null);
      return;
    }
    let alive = true;
    void highlight(code, lang)
      .then((res) => {
        if (alive) setTokens(res);
      })
      .catch(() => {
        if (alive) setTokens(null);
      });
    return () => {
      alive = false;
    };
  }, [code, lang, closed, highlight]);

  const onCopy = async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
        throw new Error("clipboard unavailable");
      }
      await navigator.clipboard.writeText(code);
      setCopyState("done");
    } catch {
      setCopyState("failed");
    }
    timerRef.current = setTimeout(() => setCopyState("idle"), 2000);
  };

  const label = lang ? lang.toLowerCase() : words.code;
  const copyLabel = copyState === "done" ? words.copied : copyState === "failed" ? words.copyFailed : words.copy;

  return (
    <div className={wrapped ? "cmd-code cmd-code-wrap" : "cmd-code"} data-testid="code-card" data-lang={lang ?? "plain"}>
      <div className="cmd-code-head">
        <span className="cmd-code-lang">{label}</span>
        <div className="cmd-code-acts">
          {extraAction}
          <button
            type="button"
            className="cmd-code-btn"
            aria-pressed={wrapped}
            onClick={() => setWrapped((w) => !w)}
            data-testid="code-card-wrap"
          >
            {wrapped ? words.unwrap : words.wrap}
          </button>
          <button
            type="button"
            className={copyState === "done" ? "cmd-code-btn done" : copyState === "failed" ? "cmd-code-btn failed" : "cmd-code-btn"}
            onClick={() => void onCopy()}
            data-testid="code-card-copy"
          >
            {copyLabel}
          </button>
        </div>
      </div>
      <pre className="cmd-code-pre">
        <code className="cmd-code-body">
          {tokens
            ? tokens.map((tok, i) =>
                tok.role ? (
                  <span key={i} className={`cmd-hl-${tok.role}`}>
                    {tok.text}
                  </span>
                ) : (
                  <Fragment key={i}>{tok.text}</Fragment>
                ),
              )
            : code}
        </code>
      </pre>
    </div>
  );
});

function renderBlock(block: BlockNode, idx: number, words: MarkdownWords, highlight?: HighlightFn, disableLinks = false): ReactNode {
  switch (block.kind) {
    case "heading": {
      const children = renderInline(block.children, disableLinks);
      if (block.level === 1) return <h1 key={idx} className="cmd-h1">{children}</h1>;
      if (block.level === 2) return <h2 key={idx} className="cmd-h2">{children}</h2>;
      if (block.level === 3) return <h3 key={idx} className="cmd-h3">{children}</h3>;
      return <h4 key={idx} className="cmd-h4">{children}</h4>;
    }
    case "paragraph":
      return (
        <p key={idx} className="cmd-p">
          {renderInline(block.children, disableLinks)}
        </p>
      );
    case "code":
      return <CodeCard key={idx} code={block.code} lang={block.lang} closed={block.closed} words={words} highlight={highlight} />;
    case "blockquote":
      return (
        <blockquote key={idx} className="cmd-quote">
          {block.blocks.map((b, bi) => renderBlock(b, bi, words, highlight, disableLinks))}
        </blockquote>
      );
    case "hr":
      return <hr key={idx} className="cmd-hr" />;
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      const hasTask = !block.ordered && block.items.some((it) => it.checked !== undefined);
      return (
        <Tag
          key={idx}
          className={hasTask ? "cmd-list cmd-task-list" : "cmd-list"}
          start={block.ordered && block.start !== 1 ? block.start : undefined}
        >
          {block.items.map((item, ii) => (
            <li key={ii} className={item.checked !== undefined ? "cmd-task-item" : "cmd-li"}>
              {item.checked !== undefined && (
                <input type="checkbox" className="cmd-task-box" checked={item.checked} readOnly aria-label={item.checked ? "Done" : "Pending"} />
              )}
              <span>{renderInline(item.children, disableLinks)}</span>
            </li>
          ))}
        </Tag>
      );
    }
    case "table":
      return (
        <div key={idx} className="cmd-table-wrap">
          <table className="cmd-table">
            <thead>
              <tr>
                {block.headers.map((h, hi) => (
                  <th key={hi} className={block.alignments[hi] ? `cmd-align-${block.alignments[hi]}` : undefined}>
                    {renderInline(h, disableLinks)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, ri) => (
                <tr key={ri}>
                  {row.map((cell, ci) => (
                    <td key={ci} className={block.alignments[ci] ? `cmd-align-${block.alignments[ci]}` : undefined}>
                      {renderInline(cell, disableLinks)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export interface ChatMarkdownProps {
  readonly text: string;
  readonly words: MarkdownWords;
  readonly highlight?: HighlightFn | undefined;
  readonly disableLinks?: boolean;
  readonly className?: string;
  readonly testId?: string;
}

export const ChatMarkdown = memo(function ChatMarkdown({ text, words, highlight, disableLinks = false, className, testId }: ChatMarkdownProps) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return (
    <div className={className ? `cmd-md ${className}` : "cmd-md"} data-testid={testId ?? "chat-markdown"}>
      {blocks.map((block, idx) => renderBlock(block, idx, words, highlight, disableLinks))}
    </div>
  );
});
