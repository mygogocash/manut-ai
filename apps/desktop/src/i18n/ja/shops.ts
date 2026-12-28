import type { shops as en } from "../en/shops";

export const shops: Record<keyof typeof en, string> = {
  // the switcher in the account row, and what is said when the person's place in a workspace ends (docs/several-shops.md)
  "shops.switch": "ワークスペースを切り替える",
  "shops.menu": "あなたのワークスペース",
  "shops.owner": "オーナー",
  "shops.helper": "ヘルパー",
  "shops.roleBy": "{role} · {owner}",
  "shops.roleByNth": "{role} · {owner} #{n}",
  "shops.roleNth": "{role} #{n}",
  "shops.switchFailed": "{name} を開けませんでした。",
  "shops.switchFailedUnknown": "そのワークスペースを開けませんでした。",
  "shops.aShop": "あるワークスペース",
  "shops.yourShop": "あなたのワークスペース",
  "shops.dismiss": "閉じる",
  "shops.separateNote": "ワークスペースごとにチーム、記憶、予算は別々に保たれます。",
  "shops.left.removed": "{shop} にはもう入れません。{date} に {owner} さんがあなたを外しました。間違いなら {owner} さんに聞いてください",
  "shops.left.removedNoDate": "{shop} にはもう入れません。{owner} さんがあなたを外しました。間違いなら {owner} さんに聞いてください",
  "shops.left.unlinked": "{shop} にはもう入れません。{date} にあなたのアカウントとこのワークスペースのつながりが外されました",
  "shops.left.unlinkedNoDate": "{shop} にはもう入れません。あなたのアカウントとこのワークスペースのつながりが外されました",
  "shops.left.gone": "{shop} はもうあなたのワークスペースの一覧にありません",
};
