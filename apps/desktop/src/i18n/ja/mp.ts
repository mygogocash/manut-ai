import type { mp as en } from "../en/mp";

export const mp: Record<keyof typeof en, string> = {
  "mp.title": "モデルと推論",
  "mp.pick": "モデルを選択",
  "mp.search": "モデルを検索",
  "mp.makers": "モデルの提供元",
  "mp.all": "すべて",
  "mp.other": "その他",
  "mp.offline": "{bot} はオフラインです",
  "mp.loading": "モデルを読み込み中…",
  "mp.none": "一致するモデルはありません",
  "mp.noAccount": "{bot} にはまだ AI アカウントがありません。チャットの下でサインインすると、ここにモデルが表示されます。",
  "mp.reasoning": "考える深さ",
  "mp.inHermes": "まだここでは変更できません",
  "mp.appliesChat": "このチャットに適用 · {link}",
  "mp.botSettings": "メンバーの設定",
  "mp.price": "100万トークンあたり 入力 {input} · 出力 {output}",
  "mp.teamWide": "このチームの Manut とのチャットすべてがこのモデルを使います。メッセージごとに月の上限に数えられます。",
  "mp.teamUnknown": "Manut はそのモデルを提供していないため、何も変わっていません。",
};
