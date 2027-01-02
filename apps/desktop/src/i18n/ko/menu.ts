import type { menu as en } from "../en/menu";

export const menu: Record<keyof typeof en, string> = {
  // the side menu and its pages (src/sidebar/Sidebar.tsx, src/pages/*Page.tsx): the design canvas's menu rows,
  // Recent, and each page's empty state
  "menu.label": "주 메뉴",
  "menu.needs": "확인 필요",
  "menu.needsAriaOne": "{label}, 1건 대기 중",
  "menu.needsAria": "{label}, {n}건 대기 중",
  "menu.team": "팀",
  "menu.code": "코드",
  "menu.artifacts": "결과물",
  "menu.customize": "맞춤 설정",
  "menu.history": "기록",
  "menu.budget": "{cap} 중 {spent}",
  "menu.budgetAria": "이번 달 AI 예산: {cap} 중 {spent}",
  "menu.plans": "코딩 도구 요금제",
  "menu.plansNote": "각 코딩 도구의 요금제를 얼마나 썼는지 이 컴퓨터에서 읽어 옵니다.",
  "menu.working": "작업 중",
  // the lanes listed in Recent's place while the code mode is open (item 167a): each project's list, for a screen reader
  "menu.lanesIn": "{project}의 레인",
  // the chat-first sidebar (item 323): the links, More and its entries (more.md "Open More"; Machines is named as
  // Settings names its page, which keeps the word in English in every language)
  "menu.newChat": "새 채팅",
  "menu.manut": "Manut",
  "menu.myTeam": "내 팀",
  "menu.more": "더 보기",
  "menu.activity": "활동",
  "menu.automations": "자동화",
  "menu.machines": "Machines",
  // the chats, by the day of their last message (chat.md "Rename, pin, share or delete a chat"), and what a row's dot says
  // to a screen reader, since its colour is not the only signal
  "menu.day.today": "오늘",
  "menu.day.yesterday": "어제",
  "menu.day.week": "이번 주",
  "menu.day.earlier": "이전",
  "menu.dotWorking": "팀원이 작업 중",
  "menu.dotWaits": "내 확인을 기다리는 중",
  "menu.chatsLoading": "채팅을 불러오는 중",
  "menu.recents": "최근 채팅",
  "menu.noChats": "아직 채팅이 없습니다. 새 채팅으로 시작하세요.",
  "menu.noChatsHelper": "여기에 채팅이 아직 없습니다. Manut와의 채팅은 워크스페이스 소유자만 시작할 수 있습니다.",
  "menu.moreChats": "다른 채팅",
  "menu.showMore": "{n}개 더 보기",
  // the team as rows (item 381a): what waits and what went wrong are whole lines, so each language keeps its own order of words; Now is
  // the time of a member at work; and Show more as a screen reader names it, beside the chats' own
  "menu.team.waiting": "답변 기다리는 중: {what}",
  "menu.team.look": "확인 필요: {why}",
  "menu.team.now": "지금",
  "menu.team.more": "내 팀에서 {n}개 더 보기",
  "menu.team.jobsFailed": "팀이 무엇을 하고 있는지 확인하지 못했어요",
  // the workspace's name at the top of the sidebar, which opens the switcher (account.md "Switch workspace")
  "menu.wsLabel": "워크스페이스: {name}",
  "menu.wsNew": "새 워크스페이스…",
  // the person's name at the foot, which opens the account menu (account.md "The Settings window")
  "menu.account": "계정",
  "menu.accountLabel": "계정: {name}",
  "menu.help": "도움말",
  "menu.signOut": "로그아웃…",
  "menu.report": "문제 신고…",
};
