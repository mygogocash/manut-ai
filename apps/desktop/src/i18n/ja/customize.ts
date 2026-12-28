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
  "customize.rules.hint": "誰が担当しても、チーム全員がいつも守ります。",
  "customize.rules.add": "ルールを追加",
  "customize.rules.label": "チームのルール",
  "customize.rules.placeholder": "例: 確認なしで値引きしない",
  "customize.rules.empty": "ビジネスのルールはまだありません。全員が同じ基準で動けるよう追加してください。",
  "customize.rules.edit": "編集",
  "customize.rules.remove": "削除",
  "customize.rules.removeAsk": "このルールを削除しますか？チームはこのルールに従わなくなります。",
  "customize.rules.removeYes": "削除する",
  "customize.rules.guard": "先に確認が必要な操作はルールで変えられません。送信、投稿、支払い、削除は毎回確認します。",
  "customize.rules.duplicate": "このルールはすでにあります。",
};
