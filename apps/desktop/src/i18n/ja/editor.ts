// AI-translated entries below (item 383p; not yet read by a native speaker)
import type { editor as en } from "../en/editor";

export const editor: Record<keyof typeof en, string> = {
  "editor.open": "{name} で開く",
  "editor.openAny": "エディタで開く",
  "editor.openProject": "プロジェクトを {name} で開く",
  "editor.openSession": "このセッションのフォルダを {name} で開く",
  "editor.project.title": "プロジェクトごとのエディタ",
  "editor.project.hint": "プロジェクトごとに別のエディタで開けます。「すべてのプロジェクトと同じ」を選ぶと、上の設定に従います。この Mac にのみ保存されます。",
  "editor.project.pick": "プロジェクト",
  "editor.project.none": "プロジェクトがまだありません。コーディングチャットを開くとここに並びます。",
  "editor.project.asAll": "すべてのプロジェクトと同じ ({value})",
  "editor.project.full": "この Mac に設定を保存できませんでした。個別エディタは最大 100 プロジェクトまで保存でき、ストレージが満杯かブロックされている可能性があります。",
  "editor.title": "エディタ",
  "editor.hint": "「エディタで開く」がフォルダを開くアプリです。自動では、このコンピュータで最初に見つかったものを次の順で使います: Visual Studio Code、Cursor、Windsurf、Zed、Xcode（Macのみ）。",
  "editor.auto": "自動",
  "editor.none": "このコンピュータにエディタが見つからないため、「エディタで開く」は表示されません。Visual Studio Code、Cursor、Windsurf、Zed、Xcode（Macのみ）を探します。",
  "editor.gone": "{name} がこのコンピュータに見つからないため、最初に見つかったエディタを使います。",
  "editor.fail.gone": "フォルダがなくなっているため、開けませんでした。",
  "editor.fail.folder": "フォルダではないため、開けませんでした。",
  "editor.fail.missing": "このコンピュータにエディタが見つからないため、何も開きませんでした。",
  "editor.fail.other": "エディタを開けませんでした。何も変更していません。",
};
