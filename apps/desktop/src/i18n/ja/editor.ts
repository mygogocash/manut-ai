import type { editor as en } from "../en/editor";

export const editor: Record<keyof typeof en, string> = {
  "editor.open": "{name} で開く",
  "editor.openAny": "エディタで開く",
  "editor.openProject": "プロジェクトを {name} で開く",
  "editor.openSession": "このセッションのフォルダを {name} で開く",
  "editor.project.title": "Editor for one project",
  "editor.project.hint": "A project can open in an editor of its own. Where it says as all projects, it follows the choice above. Kept on this Mac only.",
  "editor.project.pick": "Project",
  "editor.project.none": "No projects yet: they come from your coding chats.",
  "editor.project.asAll": "As all projects ({value})",
  "editor.project.full": "This Mac could not keep that choice. It keeps the own editors of at most 100 projects, and its storage may be full or blocked.",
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
