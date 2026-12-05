import "@manut/ui-kit/app.css";
import "@manut/ui-kit/controls.css";
import "../../web/src/app.css";
// The brand's fonts, from the app itself: its content policy loads fonts from nowhere else, where the web app links them
// from Google Fonts (apps/web/src/fonts.ts). The desktop app bundles the same files.
import "../../desktop/src/theme/fonts.css";
// The moves the kit's controls and the frame name (docs/motion.md), once, from the desktop's one sheet of them: the curve,
// each move's time and keyframes, the Press, and reduced motion, which ends every move at once. The kit's controls draw
// with these and the type scale (src/frame/frame.css), which a host provides.
import "../../desktop/src/theme/motion.css";
import { createRoot } from "react-dom/client";
import { PhoneApp } from "./PhoneApp";
import { phoneSetup, VaultWatch } from "./setup";
import { phoneStrings, phoneWords } from "./strings";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");

// The spike build (`VITE_PHONE_SPIKE=1`) runs item 240's checks in place of the app, and the tour build
// (`VITE_PHONE_TOUR=1`) drives the app for the Simulator's screenshots (scripts/ios-sim.mjs). Vite writes each variable
// into the build as a constant, so in any other build those branches and their code are left out of the bundle.
if (import.meta.env.VITE_PHONE_SPIKE === "1") {
  void import("../spike/main").then(({ runSpike }) => runSpike(root));
} else {
  const s = phoneStrings();
  const watch = new VaultWatch();
  const setup = phoneSetup({
    apiOrigin: import.meta.env.VITE_API_ORIGIN,
    label: s.mac.passkeyName,
    reason: phoneWords.unlockReason,
    userAgent: navigator.userAgent,
    watch,
  });
  createRoot(root).render(<PhoneApp s={s} words={phoneWords} setup={setup} watch={watch} />);
  if (import.meta.env.VITE_PHONE_TOUR === "1") void import("./tour").then(({ runTour }) => runTour(root, s, phoneWords));
}
