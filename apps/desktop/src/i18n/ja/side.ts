import type { side as en } from "../en/side";

export const side: Record<keyof typeof en, string> = {
  "side.noBot": "「{q}」という名前のチームメンバーはありません",
  "side.noSession": "「{q}」に一致するチャットはありません",
  // spacing: the BOTS | TERMINALS divider
  "side.split": "チームメンバーとターミナルの高さを変える",
  "side.splitTip": "ドラッグでチームメンバーかターミナルを広げます。ダブルクリックで自動に戻ります。",
  "side.hide": "サイドメニューを隠す",
  "side.show": "サイドメニューを表示",
  "side.resize": "サイドメニューの幅",
  "side.resizeTip": "ドラッグで幅を変えます。ダブルクリックで元に戻します。",
};
