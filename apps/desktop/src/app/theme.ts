import { useEffect, useState } from "react";
import type { Look, Theme } from "../state/store";

const query = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null);

export function resolveTheme(theme: Theme): "dark" | "light" {
  if (theme !== "system") return theme;
  return query()?.matches ? "light" : "dark";
}

/** The theme in force, live: under "system" it changes when the OS goes light or dark, so what is drawn from it
 *  (a session terminal's colours) follows the page instead of keeping the theme the app started in. */
export function useResolvedTheme(theme: Theme): "dark" | "light" {
  const [, bump] = useState(0);
  useEffect(() => {
    if (theme !== "system") return;
    const mq = query();
    const on = () => bump((n) => n + 1);
    mq?.addEventListener("change", on);
    return () => mq?.removeEventListener("change", on);
  }, [theme]);
  return resolveTheme(theme);
}

/** Synchronously writes the look attributes onto <html data-bubbles|data-text|data-chat-width|data-faces|data-font>.
 *  Called both at window start (before first paint) and whenever the look changes so the 13px floor and any saved font
 *  choice take effect without a frame of unstyled sizing. */
export function applyLookAttributes(
  look: Pick<Look, "bubbles" | "text" | "width" | "faces" | "font">,
  doc: Document | undefined = typeof document === "undefined" ? undefined : document,
): void {
  if (!doc) return;
  const d = doc.documentElement.dataset;
  d.bubbles = look.bubbles;
  d.text = look.text;
  d.chatWidth = look.width;
  d.faces = look.faces;
  d.font = look.font;
}

/** Writes the look (bubble style, text size, chat width, whether the faces move) to <html data-bubbles|data-text|
 *  data-chat-width|data-faces|data-font>. The colours are src/theme/apply.ts's: it writes data-palette with the theme it draws, which
 *  is the brand's when the one saved is gone. `data-faces="still"` stands every face on its still drawing
 *  (@manut/faces/faces.css). */
export function useLookAttributes(look: Look) {
  const { bubbles, text, width, faces, font } = look;
  useEffect(() => {
    applyLookAttributes({ bubbles, text, width, faces, font });
  }, [bubbles, text, width, faces, font]);
}

const motionQuery = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null);

/** Whether the system asks for less motion, live: it changes when the person turns Reduce Motion on or off while the app is
 *  open (the Faces move switch shows off and cannot be turned on while it is). */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => !!motionQuery()?.matches);
  useEffect(() => {
    const mq = motionQuery();
    if (!mq) return;
    const on = () => setReduced(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** Writes the resolved theme to <html data-theme>; "system" follows the OS live. */
export function useThemeAttribute(theme: Theme) {
  useEffect(() => {
    const apply = () => {
      document.documentElement.dataset.theme = resolveTheme(theme);
    };
    apply();
    if (theme !== "system") return;
    const mq = query();
    mq?.addEventListener("change", apply);
    return () => mq?.removeEventListener("change", apply);
  }, [theme]);
}
