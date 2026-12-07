// The Settings sheet's budget group (item 305c) in a real browser engine at phone sizes, with the figures `GET /v1/budget` gives
// a workspace that waits to be counted in and spends within the free allowance (`?free=1`), or a counted-in one (no `free`).
// Practice mode keeps a paying workspace's budget, since no practice workspace waits, so this page is where the free allowance's
// row is seen. `?lang=ja|ko|zh` takes the words from the desktop's dictionaries, as the phone app does; English is the web's own
// table. Nothing here reads or writes anywhere.
import "@manut/ui-kit/app.css";
import "@manut/ui-kit/controls.css";
import "@manut/ui-kit/motion.css";
import { macEn } from "@manut/mobile-ui";
import { SettingsSheet, settingsWordsOf, type SettingsWords } from "@manut/mobile-ui/shell";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { phone as ja } from "../../desktop/src/i18n/ja/phone";
import { phone as ko } from "../../desktop/src/i18n/ko/phone";
import { phone as zh } from "../../desktop/src/i18n/zh/phone";
import { appEn as en } from "@manut/mobile-ui";

const params = new URLSearchParams(location.search);
const free = params.get("free") === "1";
const lang = params.get("lang");
const words: SettingsWords = lang === "ja" ? settingsWordsOf(ja) : lang === "ko" ? settingsWordsOf(ko) : lang === "zh" ?
  settingsWordsOf(zh) : en.settings;

document.documentElement.dataset.t = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";

// The free allowance the design proposes (2,000 satang, ฿20), or a paying workspace's default month (฿200), in integer satang.
const budget = free ? { spentSatang: 1_275, capSatang: 2_000, freeCap: true as const } : { spentSatang: 1_275, capSatang: 20_000 };

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SettingsSheet words={words} m={macEn} host={{ version: "1.0.0", budget }} machines={null} close={() => undefined} />
  </StrictMode>,
);
