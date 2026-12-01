import type { second as en } from "../en/second";

export const second: Record<keyof typeof en, string> = {
  "second.loadingTitle": "表示を準備しています",
  "second.loadingNote": "メインウインドウから届くのを待っています。少しお待ちください。",
  "second.disconnectedTitle": "メインウインドウを待っています",
  "second.disconnectedNote": "このウインドウは今、メインウインドウに接続できません。接続を試み続け、つながり次第、表示を戻します。",
  "second.failedTitle": "この表示はここでは見られません",
  "second.failedNote": "このウインドウを閉じて、メインウインドウからもう一度お試しください。",
};
