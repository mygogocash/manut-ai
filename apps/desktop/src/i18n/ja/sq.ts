import type { sq as en } from "../en/sq";

export const sq: Record<keyof typeof en, string> = {
  // steer queue
  "sq.sendNow": "今すぐ送信",
  "sq.sendNowTip": "今の回答を止めて、これを次に送ります",
  "sq.steer": "Steer",
  "sq.steerTip": "止めずに今の回答に渡します",
  "sq.edit": "編集",
  "sq.editTip": "入力欄に戻します",
  "sq.delete": "削除",
  "sq.deleteTip": "送信しません",
  "sq.unknown": "すでに回答に入っているかもしれません",
  "sq.unused": "使われませんでした · 回答が先に止まりました",
  "sq.send": "送信",
  "sq.sendTip": "新しいメッセージとして送信します",
  "sq.queued": "順番待ち: {name} が終わったら送信します",
  "sq.labelSteer": "順番待ち · ↵ で止めずに今の回答へ追加",
  "sq.labelNow": "順番待ち · ↵ で今の回答を止めて次に送信",
  "sq.labelHanded": "エージェントに渡済み · 次に実行されます",
  "sq.unknownDetail": "届いたか不明です。上の回答を確認してから ↵ 送信を押すか、削除してください。",
  "sq.unusedDetail": "前の回答が先に止まったため送信されませんでした。↵ 送信で新しく送るか、削除してください。",
  "sq.turnEnded": "前の回答が先に終わりました。送信前に確認できるよう入力欄へ戻しました。",
  "sq.target.steer": "宛先 {target}: Enter で止めずに今の回答へ追加 ({mod}Enter で順番待ち)",
  "sq.target.queue": "宛先 {target}: Enter で今の回答の完了後に送信 ({mod}Enter で止めずに追加)",
  "sq.target.noSteer": "宛先 {target}: 今の回答を止めずに完了後に送信 (Enter または {mod}Enter)",
  "sq.target.compare": "{target} ({option})",
};
