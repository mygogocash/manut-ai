// A leaf module: it imports nothing from the app. `isMacPlatform` lived in `power.ts`, which made `notify.ts` and
// `computer.ts` import `power.ts`, and `power.ts` reaches back into `notify.ts` and `sessions.ts`: a ring of import
// cycles. Both sides now import this file instead.
export const isMacPlatform = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
