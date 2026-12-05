import type { wfstep as en } from "../en/wfstep";

export const wfstep: Record<keyof typeof en, string> = {
  // item 273: steps that ask, wait or choose, and a workflow's own level
  "wfstep.ask": "あなたに質問する: {text}",
  "wfstep.wait.one": "1 分待つ。",
  "wfstep.wait.many": "{n} 分待つ。",
  "wfstep.if": "エージェントの最後の答えに「{has}」が含まれていれば {yes} へ、そうでなければ {no} へ進む。",
  "wfstep.to.step": "ステップ {n}",
  "wfstep.to.end": "終了",
  "wfstep.level": "Kit が単独で行う範囲",
  "wfstep.level.note": "このプロジェクト自身のダイヤルを超えることはなく、保存済みのルールも使いません",
  "wfstep.live.ask": "ステップ {step} / {steps} があなたに質問しています: {text}",
  "wfstep.live.wait": "{at} まで待機中、ステップ {step} / {steps}",
  "wfstep.go": "続ける",
  "wfstep.end": "実行を終了",
  "wfstep.lane.ask": "ワークフローはステップ {step} であなたを待っています: {text} 設定 › ワークフローのカードで「続ける」か「実行を終了」を押してください。",
  "wfstep.careful.level": "ワークフローのファイルは、そのレーンにより高いレベルを「編集」と安全なコマンドまで指定できます。その場合、レーンはそれとプロジェクト自身のダイヤルの低いほうを使い、保存済みのルールは使いません。",
  "wfstep.lane.level": "このレーンはワークフロー「{name}」を実行します。Kit がここで単独で行う範囲はファイルが指定し、このプロジェクト自身のダイヤルを超えることはなく、保存済みのルールも適用されません。",
};
