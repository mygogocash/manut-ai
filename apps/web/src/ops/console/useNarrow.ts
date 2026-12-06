import { useEffect, useState } from "react";

/// Phone width, in CSS pixels: under it the shops table is drawn as a list of cards with the same four facts. The breakpoint is
/// the width at which the side menu has already wrapped above the page and a table's four columns would not fit beside a
/// shop's name.
export const NARROW_PX = 640;

const QUERY = `(max-width: ${NARROW_PX}px)`;

function read(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(QUERY).matches;
}

/// Whether the screen is phone width, kept current while the page is open. It is chosen in script, not by hiding one of two
/// layouts with CSS, so a screen reader is given a real table or a real list and never both. A browser that cannot tell is
/// given the table.
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(QUERY);
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return narrow;
}
