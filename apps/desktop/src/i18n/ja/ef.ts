import type { ef as en } from "../en/ef";

export const ef: Record<keyof typeof en, string> = {
  // the effort card (item 132): the chip while it is open, the card's title with no levels, its buttons and the slider
  "ef.select": "考える深さを選択",
  "ef.standard": "標準",
  "ef.none": "このモデルには選べる考える深さがありません。",
  "ef.reset": "既定に戻す",
  "ef.chooseModel": "モデルを選ぶ",
  "ef.selectModel": "モデルを選択",
  "ef.back": "戻る",
  "ef.slider": "考える深さ",
  // the one-click Ultrathink row, Claude Code chats only: a visible line in the draft
  "ef.utTitle": "このメッセージを Ultrathink",
  "ef.utAdds": "このメッセージの先頭に「Ultrathink:」を加え、Claude Code にもっとじっくり考えてもらいます。",
  "ef.utTyped": "オフにするには、メッセージから「ultrathink」を消してください。",
  "ef.utSlash": "Claude Code はスラッシュコマンドの中の ultrathink を読みません。",
  "ef.hint.none": "追加の思考ステップなしで最速で返信します。同じモデルを使います。",
  "ef.hint.low": "思考を短くして速く返信し、使用量も抑えます。同じモデルを使います。",
  "ef.hint.medium": "考える時間、詳しさ、使用量のバランスが取れています。同じモデルを使います。",
  "ef.hint.high": "難しい作業のために長く考えます。時間がかかり、上限の消費も増えます。",
  "ef.hint.max": "最も難しい作業のために最も深く考えます。最も時間がかかり、上限の消費も最大です。",
  "ef.why.noLevels": "このモデルには選べる考える深さがないため、既定に戻せません。",
  "ef.why.cannotPick": "今は変更できません。今の返信が終わるのを待つか、先にチャットを始めてください。",
};
