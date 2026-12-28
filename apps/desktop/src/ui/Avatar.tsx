// Every face in the app (item 322): a team member's (`Avatar`), a person's (`PersonFace`) and a look on its own
// (`DrawnFace`, the look editor's preview and choices), each the brand mark's silhouette drawn by @manut/faces in its box.
// Avatar is the one component every caller of a member's face goes through, so a change of look shows everywhere at once.
import { useEffect, useId, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { face, type FaceLook, type FaceState } from "@manut/faces";
import "@manut/faces/faces.css";
import { chatTarget, getStore } from "../state/store";
import { faceStateIn, lookIn, personFace, wearsDot } from "./face";
import "./face.css";

// The bot's own picture (Hermes keeps it in the profile as assets/avatar.*), fetched once per revision
// and shared by every <Avatar> of that bot. Keyed by the shop as well, since member ids repeat across shops and the API gives
// each shop its own revisions, so two shops can hold the same member at the same revision with different pictures.
const cache = new Map<string, Promise<string | null>>();
const ready = new Map<string, string | null>();

const pictureKey = (shop: string | null, bot: string, rev: number) => `${shop ?? ""}\n${bot}:${rev}`;

const SAFE_PICTURE_DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

/** Only local raster data URLs are allowed for a member's own picture: never remote URLs or `image/svg+xml`. */
export function isSafePictureDataUrl(v: unknown): v is string {
  return typeof v === "string" && SAFE_PICTURE_DATA_URL_RE.test(v);
}

function pictureOf(shop: string | null, bot: string, rev: number): Promise<string | null> {
  const key = pictureKey(shop, bot, rev);
  let p = cache.get(key);
  if (!p) {
    p = getStore()
      .actions.avatarOf(bot)
      .then((r) => (isSafePictureDataUrl(r.data) ? r.data : null))
      .catch(() => null)
      .then((d) => {
        // Only a picture that was read and passed raster data-URL validation is kept. A read that failed or answered none
        // for a revision that says there is a picture (the link was down, the face changed meanwhile) is forgotten, so the
        // next mount or the next revision asks again.
        if (d === null) cache.delete(key);
        else ready.set(key, d);
        return d;
      });
    cache.set(key, p);
  }
  return p;
}

/** The member's own picture when they have one, else null (the drawn face). */
function useOwnPicture(bot: string): string | null {
  // subscribe to this bot's picture revision only: a face beside every bubble must not re-render on
  // each streamed token the way a whole-store subscription does
  const st = getStore();
  const revOf = () => st.getSnapshot().bots.find((b) => b.name === bot)?.avatar_rev ?? null;
  const rev = useSyncExternalStore(st.subscribe, revOf, revOf);
  // The shop in view, so a switch to a shop with the same member at the same revision reads that shop's picture, not this one's.
  const shopNow = () => st.getSnapshot().shops.current;
  const shop = useSyncExternalStore(st.subscribe, shopNow, shopNow);
  const [own, setOwn] = useState<string | null>(rev === null ? null : ready.get(pictureKey(shop, bot, rev)) ?? null);
  useEffect(() => {
    if (rev === null) {
      setOwn(null);
      return;
    }
    let live = true;
    setOwn(ready.get(pictureKey(shop, bot, rev)) ?? null);
    void pictureOf(shop, bot, rev).then((d) => {
      if (live) setOwn(d);
    });
    return () => {
      live = false;
    };
  }, [shop, bot, rev]);
  return own;
}

/** The member's look and, when `live`, the state their face shows. Each is the same value until it changes (face.ts keeps
 *  them per store change), so a face re-renders when its member's look or state changes, never on a streamed token. */
function useFace(bot: string, live: boolean): { look: FaceLook; st: FaceState | null } {
  const s = getStore();
  const lookNow = () => lookIn(s.getSnapshot(), bot);
  const stNow = () => (live ? faceStateIn(s.getSnapshot(), bot) : null);
  const look = useSyncExternalStore(s.subscribe, lookNow, lookNow);
  const st = useSyncExternalStore(s.subscribe, stNow, stNow);
  return { look, st };
}

/** A face's markup, drawn again only when its look, state or size changes. Its clip and gradients are named after the
 *  component's own id, since two faces of one name in a page would draw from the first (and none at all from one in a
 *  hidden part of the page). */
function useFaceSvg(look: FaceLook, state: FaceState, size: number): string {
  const id = useId();
  return useMemo(() => face(look, state, size, { id }), [look, state, size, id]);
}

/** The classes of a face's box: round for a person, the ground-color ring when overlapping, and the dot for a state too
 *  small for its drawing to say. */
function boxClass(look: FaceLook, dot: boolean, className: string | undefined, ring = false): string {
  return `ui-av${look.round ? " round" : ""}${ring ? " ring" : ""}${dot ? " dot" : ""}${className ? ` ${className}` : ""}`;
}

/** A team member's face, `size` px square: the member's look (face.ts: the person's choice, the member's own default, or a
 *  colour no one else on the team has; Manut's is the logo), or their own picture on that shape when they have one. The box
 *  keeps exactly `size`, as the picture it replaced did, and nothing spills past it.
 *
 *  `live`: the face shows what the member is doing (face.ts `faceStateIn`, from the Team page's own status rule): it works,
 *  it asks, it is paused. Only where the status word is written beside the face, as the redesign asks ("Status is always a
 *  word, never only a colour"): the Team page, Home's lists (Needs you, At work now), and the Needs you page and list. Everywhere
 *  else (a message, History, Settings) it is the member's face at rest, so a chat of twenty replies never runs twenty moves.
 *  `state` sets the state outright, for a place that knows it better: the chat's waiting face asks, a member just added to
 *  the team joins, and the side menu's team (sidebar/TeamList.tsx) gives each face the status its row says, which counts the
 *  member's jobs too. Below 24px a state that has one shows its dot too, since the drawing is too small to say it. */
export function Avatar({ bot: key, size = 32, className, live = false, state, ring = false }: { bot: string; size?: number; className?: string; live?: boolean; state?: FaceState; ring?: boolean }) {
  // a thread's or a folder chat's key (`fold:<member>:<id>`, an ask from one) draws its member's face
  const bot = chatTarget(key).bot;
  const own = useOwnPicture(bot);
  const { look, st } = useFace(bot, live);
  const shown = state ?? st;
  const svg = useFaceSvg(look, shown ?? "idle", size);
  const attrs = { className: boxClass(look, wearsDot(shown, size, !!own), className, ring), style: { width: size, height: size }, "data-face": bot, "data-s": shown ?? undefined };
  if (own)
    return (
      <span {...attrs} data-own="1">
        <img className="ui-av-pic" src={own} alt="" draggable={false} />
      </span>
    );
  // static markup from @manut/faces (its own constants, colours read as #rrggbb only, an id of [\w-]): no user input
  return <span {...attrs} aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** A person's face (the owner when `id` is null, a helper or an invite by their id): the silhouette in a circle, wearing
 *  nothing, so nobody mistakes an AI member for a person. */
export function PersonFace({ id, size = 32, className, ring = false }: { id: string | null; size?: number; className?: string; ring?: boolean }) {
  const look = useMemo(() => personFace(id), [id]);
  const svg = useFaceSvg(look, "idle", size);
  // @manut/faces' own markup, as in Avatar: no user input
  return <span className={boxClass(look, false, className, ring)} style={{ width: size, height: size }} data-person={id ?? "owner"} aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** A look drawn on its own, not a member's (the look editor's preview and its choices). With `label` it is an image that a
 *  screen reader reads by those words; without, it is hidden from one, as a face beside its name is. */
export function DrawnFace({ look, state = "idle", size, label, className, testId, ring = false }: { look: FaceLook; state?: FaceState; size: number; label?: string; className?: string; testId?: string; ring?: boolean }) {
  const svg = useFaceSvg(look, state, size);
  return (
    <span
      className={boxClass(look, false, className, ring)}
      style={{ width: size, height: size }}
      data-s={state}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      data-testid={testId}
      // @manut/faces' own markup, as in Avatar: no user input
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

/** The face of a turn that waits on a card of its own (item 167b), in the place the working ring takes (ui/Live.tsx).
 *  Nothing is being worked on, so nothing turns and nothing breathes: a member's face (`children`) is drawn asking, its hand
 *  up and still, and over it, or over a coding session's agent mark, which has no hand to raise, sits the still amber dot
 *  of something that waits for the person. The status word is always beside it (the activity line says Needs you).
 *  `size`: the footprint's side in px. */
export function WaitingFace({ size, testId = "face-waiting", children }: { size: number; testId?: string; children: ReactNode }) {
  return (
    <span className="ui-ring-w ui-wait dot" data-s="ask" style={{ width: size, height: size }} data-testid={testId}>
      {children}
    </span>
  );
}
