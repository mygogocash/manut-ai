import { ready } from "../i18n";
import { startMain } from "./main";

// The start of a page with no shell (a dev server, a browser test), run as a script of the page itself so that the load event has not
// fired before it has run. `src/main.tsx` says why a page with no shell is started this way and the one with a shell is not.
// The chosen language's dictionary is in place before the first render (src/i18n/index.ts, `ready`).
await ready;
startMain();
