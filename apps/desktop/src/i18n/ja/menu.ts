import type { menu as en } from "../en/menu";

export const menu: Record<keyof typeof en, string> = {
  // the side menu and its pages (src/sidebar/Sidebar.tsx, src/pages/*Page.tsx): the design canvas's menu rows,
  // Recent, and each page's empty state
  "menu.label": "メインメニュー",
  "menu.needs": "対応が必要",
  "menu.needsAriaOne": "{label}、1件待ち",
  "menu.needsAria": "{label}、{n}件待ち",
  "menu.team": "チーム",
  "menu.code": "コード",
  "menu.artifacts": "成果物",
  "menu.customize": "カスタマイズ",
  "menu.history": "履歴",
  "menu.budget": "{cap} のうち {spent}",
  "menu.budgetAria": "今月の AI 予算: {cap} のうち {spent}",
  "menu.plans": "コーディングツールのプラン",
  "menu.plansNote": "各コーディングツールのプランをどれだけ使ったか。このコンピューターから読み取ります。",
  "menu.working": "作業中",
  // the lanes listed in Recent's place while the code mode is open (item 167a): each project's list, for a screen reader
  "menu.lanesIn": "{project} のレーン",
  // the chat-first sidebar (item 323): the links, More and its entries (more.md "Open More"; Machines is named as
  // Settings names its page, which keeps the word in English in every language)
  "menu.newChat": "新しいチャット",
  "menu.manut": "Manut",
  "menu.myTeam": "マイチーム",
  "menu.more": "その他",
  "menu.activity": "アクティビティ",
  "menu.automations": "自動化",
  "menu.machines": "Machines",
  // the chats, by the day of their last message (chat.md "Rename, pin, share or delete a chat"), and what a row's dot says
  // to a screen reader, since its colour is not the only signal
  "menu.day.today": "今日",
  "menu.day.yesterday": "昨日",
  "menu.day.week": "今週",
  "menu.day.earlier": "それ以前",
  "menu.dotWorking": "チームのメンバーが作業中",
  "menu.dotWaits": "あなたの対応待ち",
  "menu.chatsLoading": "チャットを読み込んでいます",
  "menu.recents": "最近のチャット",
  "menu.noChats": "チャットはまだありません。「新しいチャット」で始められます。",
  "menu.noChatsHelper": "ここにはまだチャットがありません。Manut とのチャットはワークスペースのオーナーのみ開始できます。",
  "menu.moreChats": "ほかのチャット",
  "menu.showMore": "さらに {n} 件表示",
  // the team as rows (item 381a): what waits and what went wrong are whole lines, so each language keeps its own order of words; Now is
  // the time of a member at work; and Show more as a screen reader names it, beside the chats' own
  "menu.team.waiting": "あなたの返事待ち：{what}",
  "menu.team.look": "確認が必要：{why}",
  "menu.team.now": "いま",
  "menu.team.more": "マイチームをさらに {n} 件表示",
  "menu.team.jobsFailed": "チームの作業状況を確認できませんでした",
  // the workspace's name at the top of the sidebar, which opens the switcher (account.md "Switch workspace")
  "menu.wsLabel": "ワークスペース: {name}",
  "menu.wsNew": "新しいワークスペース…",
  // the person's name at the foot, which opens the account menu (account.md "The Settings window")
  "menu.account": "アカウント",
  "menu.accountLabel": "アカウント: {name}",
  "menu.help": "ヘルプ",
  "menu.signOut": "サインアウト…",
  "menu.report": "問題を報告…",
};
