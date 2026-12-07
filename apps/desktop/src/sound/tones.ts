// The finish sound's choices: Default (the synthesized chime in recipes.ts) and five tones from the Android Open Source
// Project, bundled as AAC (.m4a) files so WKWebView and Chromium decode them natively at a fraction of the PCM WAV size
// (src/assets/sounds/, AndroidSoundSources.json says where each came from).
import type { Key } from "../i18n";

export const TONES = ["default", "heaven", "highwire", "iridium", "krypton", "kzurbSonar"] as const;
export type ToneId = (typeof TONES)[number];

/** The words each choice shows. */
export const TONE_LABEL: Record<ToneId, Key> = {
  default: "sounds.tone.default",
  heaven: "sounds.tone.heaven",
  highwire: "sounds.tone.highwire",
  iridium: "sounds.tone.iridium",
  krypton: "sounds.tone.krypton",
  kzurbSonar: "sounds.tone.kzurbSonar",
};

/** Where each tone's file is served from (Vite gives each a hashed address in the build). Default has none. */
export const TONE_URL: Record<Exclude<ToneId, "default">, string> = {
  heaven: new URL("../assets/sounds/Tone-Heaven.m4a", import.meta.url).href,
  highwire: new URL("../assets/sounds/Tone-Highwire.m4a", import.meta.url).href,
  iridium: new URL("../assets/sounds/Tone-Iridium.m4a", import.meta.url).href,
  krypton: new URL("../assets/sounds/Tone-Krypton.m4a", import.meta.url).href,
  kzurbSonar: new URL("../assets/sounds/Tone-KzurbSonar.m4a", import.meta.url).href,
};
