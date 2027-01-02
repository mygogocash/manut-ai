// AI-translated entries below (item 383p; not yet read by a native speaker)
import type { nextstep as en } from "../en/nextstep";

export const nextstep: Record<keyof typeof en, string> = {
  // the empty Code page's box (item 167g, Paradev's "What should we build next?"): English first, copied into ja, ko and zh
  "nextstep.title": "Kit に何を作らせますか？",
  "nextstep.text": "作りたいこと、直したいこと、説明してほしいことを伝えてください。Kit が専用ブランチとフォルダーでレーンを始め、あなたが承認するまで公開されません。",
  "nextstep.kit": "Kit",
  "nextstep.suggest": "提案",
  "nextstep.s.explain": "このプロジェクトの仕組みを説明する",
  "nextstep.s.explainAsk": "このプロジェクトの仕組みを説明してください。主な構成、開始箇所、このコンピューターでの実行方法、最初に読むべき箇所を教えてください。ファイルは変更しないでください。",
  "nextstep.s.bug": "小さな不具合を見つけて直す",
  "nextstep.s.bugAsk": "このプロジェクトで小さくてリスクの低い不具合を見つけて直してください。変更は小さく保ち、不具合の内容と確認方法を示してください。",
  "nextstep.s.tests": "足りないテストを追加する",
  "nextstep.s.testsAsk": "このプロジェクトでテストがなく最もリスクの高いコードを見つけ、既存のテスト方式に沿って絞ったテストを書いて実行してください。何をなぜカバーしたかも説明してください。",
  "nextstep.agent": "エージェント",
  "nextstep.agentTip": "{agent} がこのレーンで作業します。別を選ぶこともでき、送信するまで何も始まりません。",
  "nextstep.branch": "{branch} から",
  "nextstep.branchTip": "レーンは {branch} から、専用のブランチとフォルダーで始まります。あなたのフォルダーは {branch} のままです。",
  "nextstep.branchRemote": "「リモートから開始」がオンのときは、可能ならリモートの {branch} から始めます。",
  "nextstep.noBranch": "ブランチなし",
  "nextstep.noBranchTip": "このフォルダーは git リポジトリではないため、Kit は専用ブランチを作らずこのフォルダー内で作業します。",
  "nextstep.modeFoot": "新しいレーンは常に {agent} の Ask モードで始まります。レーンのチャットで変更できます。",
  "nextstep.levelFoot": "どのレーンでも {agent} は実行前に確認し、Kit のレベルが各リクエストを先に確認します。",
  // what opens in a new lane's draft, each with its key
  "nextstep.opens": "このレーンで開くもの",
  "nextstep.open.terminal": "ターミナルを開く",
  "nextstep.open.details": "詳細を開く",
  "nextstep.open.search": "コマンドパレットを開く",
};
