import type { sessions as en } from "../en/sessions";

export const sessions: Record<keyof typeof en, string> = {
  // sessions (SESSIONS in the sidebar)
  "sessions.choose": "フォルダを選択…",
  "sessions.recent": "最近",
  "sessions.back": "戻る",
  "sessions.new": "新しいチャットかターミナル",
  "sessions.newBand": "このリストにチャットかターミナルを追加",
  "sessions.home": "ホーム",
  "sessions.start": "開始",
  "sessions.agent": "エージェント",
  "sessions.folder": "フォルダ",
  "sessions.firstSend": "最初のメッセージで {agent} が {folder} で始まります",
  "sessions.firstStart": "開始を押すと {agent} が {folder} のターミナルで開きます",
  "sessions.pressStart": "開始を押すと {agent} がターミナルで開きます",
  "sessions.findingHome": "ホームフォルダを探しています…",
  "sessions.notInstalled": "未インストール",
  "sessions.noProject": "No project (scratch folder)",
  "sessions.noProjectTip": "A new folder with git in your home folder, for a chat that is not about a project. Nothing is kept anywhere else.",
  "sessions.noProjectWhy": "The scratch folder could not be made: {why}",
  "sessions.scratchName": "プロジェクトなし、{when}",
  "sessions.keepProject": "プロジェクトとして残す",
};
