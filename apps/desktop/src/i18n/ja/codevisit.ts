import type { codevisit as en } from "../en/codevisit";

export const codevisit: Record<keyof typeof en, string> = {
  "codevisit.settings": "コード",
  "codevisit.project": "プロジェクト",
  "codevisit.projectHint": "このMacのフォルダを追加するか、新しいプロジェクトを作成します。",
  "codevisit.agent": "エージェント",
  "codevisit.agentHint": "優先するエージェントを選びます。起動や設定の変更は行いません。",
  "codevisit.dialHint": "このプロジェクトでKitがひとりで行う範囲を選びます。",
  "codevisit.addFolder": "フォルダを追加",
  "codevisit.bring": "Claude CodeとCodexの作業を取り込む",
  "codevisit.later": "後で設定から変更できます",
  "codevisit.skip": "スキップ",
  "codevisit.skipAll": "すべてスキップ",
  "codevisit.next": "次へ",
  "codevisit.done": "完了",
  "codevisit.needsProject": "レベルを変更するにはプロジェクトを追加してください。それまではKitは毎回確認します。",
  "codevisit.loadFailed": "エージェントを読み込めませんでした。何も変更されていません。",
  "codevisit.retry": "再試行",
  "codevisit.noAgents": "エージェントが見つかりません。設定 › プロバイダーで追加できます。",
  "codevisit.folderFailed": "フォルダを追加できませんでした。何も変更されていません。再試行してください。",
  // the fourth card of the first visit, and the same choice as a row in Settings (item 251a)
  "codevisit.view": "Kitの作業のうち、何を見たいですか？",
  "codevisit.viewHint": "Kitのメモには、Kitが行ったことが書かれ、次の手順に進むボタンが1つあります。コードも見ると、Diff、プレビュー、テストが加わります。どちらを選んでも、公開すること、費用がかかること、元に戻せないことの前には、Kitが必ず確認します。",
  "codevisit.viewOwner": "Kitのメモと1つのボタン",
  "codevisit.viewDeveloper": "コードも見る",
  "codevisit.showCode": "コードを表示",
  "codevisit.showCodeHint": "オフにするとKitのメモと1つのボタンを表示します。オンにするとコードも表示し、Diff、プレビュー、テストが加わります。表示が変わるだけで、Kitにできることは変わりません。",
};
