import type { cmp as en } from "../en/cmp";

export const cmp: Record<keyof typeof en, string> = {
  "cmp.skillHint": "{bot} のスキル一覧がありません。先頭に名前をすべて入力します。例: {example}",
  "cmp.skillSigil": "スキルはメッセージのどこでも $ で入力します。例: {example}。/ コマンドはそのまま {bot} に送られます。",
  "cmp.removeReply": "返信先を外す",
  "cmp.remove": "外す",
  "cmp.offline": "{bot} はオフラインです",
  "cmp.replyThere": "そこに投稿する内容を {bot} に伝えてください",
  "cmp.asking": "上で回答するか、入力して返信",
  "cmp.message": "{bot} にメッセージ",
  "cmp.stop": "停止",
  "cmp.send": "送信",
  "cmp.regen": "再生成",
  "cmp.regenTip": "最後のメッセージをもう一度送って、新しい回答を作ります",
  // The box's offline and server-trouble chips, length counter and + menu (item 324, 237v)
  "cmp.away": "オフライン · 下書きとして保存",
  "cmp.trouble": "Manut AI に問題が発生中 · 下書きとして保存",
  "cmp.count": "{n} / {max}",
  "cmp.countSay": "{max} 文字中 {n} 文字",
  "cmp.tooLong": "メッセージにできる長さ（{max} 文字）を超えています。ファイルとして添付してください。",
  "cmp.asFile": "ファイルとして添付",
  "cmp.leftOut": "テキストが長すぎて下書きに残せなかったため、最後の部分は含まれていません。",
  "cmp.plus.files": "ファイル",
  "cmp.plus.teammate": "チームメンバー",
  "cmp.plus.skills": "スキル",
  "cmp.plus.actions": "アクション",
};
