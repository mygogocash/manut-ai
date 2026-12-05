// Settings › Artifacts (item 83): whether this Mac offers publishing an HTML or Markdown page as a public link at all. Saved on this
// computer in `localStorage`, like Settings › Source control's choices (`lib/sourceControl.ts`).
//
// Off by default. A link can be opened by anyone who has it, so a person turns this on knowing that. While it is off, the Artifacts
// page offers nothing and the runtime sends nothing about links (src/runtime/http/artifacts.ts), neither a read nor a change: links
// made before stay open until they are removed, which needs the switch on again. With it on, every publish and every removal is
// still asked first (src/runtime/artifactAsks.ts): the switch never publishes anything by itself.
//
// A second switch, Allow sharing skills by link (item 84), also off by default, covers skills: publishing a bundle of the person's
// own skills as a link, and installing skills from someone else's link (Settings › MCP and Skills). A skill tells a coding agent
// what to do, so sharing pages does not turn it on: while it is off no bundle is read, published or fetched.
//
// A third switch, Allow sharing chats by link (gap-share-chat), also off by default, covers a conversation with Buddy shared as a
// read-only link for seven days: while it is off, Share… in a chat's menu offers nothing and no chat link is read or made.
import { useSyncExternalStore } from "react";
import { changes } from "./changes";

export interface ArtifactSettings {
  /** Allow publishing public artifact links. */
  publish: boolean;
  /** Allow sharing skills by link: publishing skills and installing skills from a link. */
  skills: boolean;
  /** Allow sharing chats by link: Share… in a chat's menu, and Settings › Sharing's chat links (gap-share-chat). */
  chats: boolean;
}

export const ARTIFACT_DEFAULTS: ArtifactSettings = { publish: false, skills: false, chats: false };

const KEY = "manut.artifacts";

function read(): string | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** The saved settings; anything that is not exactly `true` is off. */
export function parseArtifactSettings(text: string | null): ArtifactSettings {
  try {
    const v: unknown = text ? JSON.parse(text) : {};
    const saved = !!v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    return { publish: saved.publish === true, skills: saved.skills === true, chats: saved.chats === true };
  } catch {
    return ARTIFACT_DEFAULTS;
  }
}

const listeners = changes();
let cache: { text: string | null; value: ArtifactSettings } | null = null;

export function artifactSettings(): ArtifactSettings {
  const text = read();
  if (!cache || cache.text !== text) cache = { text, value: parseArtifactSettings(text) };
  return cache.value;
}

export function setArtifactSettings(patch: Partial<ArtifactSettings>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...artifactSettings(), ...patch }));
  } catch {
    /* no storage: the switch stays as it was */
  }
  listeners.emit();
}

/** Tell `listener` each time the switches are saved on this computer (a page that shows them, and the share cards of item 246,
 *  which are taken back when publishing goes off); the returned function stops it. */
export function onArtifactSettings(listener: () => void): () => void {
  return listeners.subscribe(listener);
}

export function useArtifactSettings(): ArtifactSettings {
  return useSyncExternalStore(onArtifactSettings, artifactSettings, artifactSettings);
}
