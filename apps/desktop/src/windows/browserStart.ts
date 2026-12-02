import { startMain } from "./main";

// The start of a page with no shell (a dev server, a browser test), run as a script of the page itself so that the load event has not
// fired before it has run. `src/main.tsx` says why a page with no shell is started this way and the one with a shell is not.
startMain();
