import type { given as en } from "../en/given";

export const given: Record<keyof typeof en, string> = {
  "given.to": "{lead}がこの仕事を{who}に任せました",
  "given.working": "{who}が作業中です",
  "given.asks": "{who}があなたの返事を待っています",
  "given.drafted": "{who}の下書きができました",
  "given.done": "{who}の作業が終わりました",
  "given.failed": "{who}はこの仕事を終えられませんでした",
  "given.unconfirmed": "送信されたかどうか確認できませんでした",
  "given.stopped": "停止しました。何も送信されていません",
  "given.lost": "いま{who}が何をしているか確認できません",
  "given.pruned": "30日以上前の作業履歴は保存されていません",
  "given.why": "理由を見る",
};
