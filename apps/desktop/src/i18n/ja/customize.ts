import type { customize as en } from "../en/customize";

export const customize: Record<keyof typeof en, string> = {
  "customize.automations": "チームが決まった時間に行う作業",
  "customize.allRoutines": "すべてのルーティン",
  "customize.plugins": "チームのメンバーが使えるスキルとツール",
  "customize.emptyTitle": "まだ覚えていることはありません",
  "customize.emptyText": "チームがあなたのビジネスについて知ったことが、ここに表示されます。",
  // カスタマイズ › 接続：このMacをワークスペースのアウトポストに
  "customize.tab.memory": "記憶とルーティン",
  "customize.tab.connections": "接続",
  "customize.rules.title": "ビジネスのルール",
  "customize.rules.hint": "現在は、このパソコンに保存されます。チームルールの同期がつながると、チーム全員に自動で適用されます。",
  "customize.rules.add": "ルールを追加",
  "customize.rules.label": "チームのルール",
  "customize.rules.placeholder": "例: 確認なしで値引きしない",
  "customize.rules.empty": "このパソコンに保存されたビジネスのルールはまだありません。チームルールの同期がつながったときにすぐ使えるよう追加しておけます。",
  "customize.rules.edit": "編集",
  "customize.rules.remove": "削除",
  "customize.rules.removeAsk": "このルールをこのパソコンから削除しますか？いつでも追加し直せます。",
  "customize.rules.removeYes": "削除する",
  "customize.rules.guard": "先に確認が必要な操作はルールで変えられません。送信、投稿、支払い、削除は毎回確認します。",
  "customize.rules.duplicate": "このルールはすでにあります。",
  "customize.rules.tooLong": "ルールは{max}文字以内で入力してください。",
  "customize.rules.saveFailed": "このパソコンにルールを保存できませんでした。変更はいま残っていますが、アプリを閉じると消えることがあります。",
};
