import type { menu as en } from "../en/menu";

export const menu: Record<keyof typeof en, string> = {
  // the side menu and its pages (src/sidebar/Sidebar.tsx, src/pages/*Page.tsx): the design canvas's menu rows,
  // Recent, and each page's empty state
  "menu.label": "主菜单",
  "menu.needs": "需要你处理",
  "menu.needsAriaOne": "{label}，1 项等待处理",
  "menu.needsAria": "{label}，{n} 项等待处理",
  "menu.team": "团队",
  "menu.code": "代码",
  "menu.artifacts": "成果",
  "menu.customize": "自定义",
  "menu.history": "历史记录",
  "menu.budget": "{spent} / {cap}",
  "menu.budgetAria": "本月 AI 预算：已用 {spent}，共 {cap}",
  "menu.plans": "编程工具的套餐",
  "menu.plansNote": "每个编程工具的套餐用了多少，从这台电脑读取。",
  "menu.working": "进行中",
  // the lanes listed in Recent's place while the code mode is open (item 167a): each project's list, for a screen reader
  "menu.lanesIn": "{project} 的泳道",
  // the chat-first sidebar (item 323): the links, More and its entries (more.md "Open More"; Machines is named as
  // Settings names its page, which keeps the word in English in every language)
  "menu.newChat": "新聊天",
  "menu.manut": "Manut",
  "menu.myTeam": "我的团队",
  "menu.more": "更多",
  "menu.activity": "活动",
  "menu.automations": "自动化",
  "menu.machines": "Machines",
  // the chats, by the day of their last message (chat.md "Rename, pin, share or delete a chat"), and what a row's dot says
  // to a screen reader, since its colour is not the only signal
  "menu.day.today": "今天",
  "menu.day.yesterday": "昨天",
  "menu.day.week": "本周",
  "menu.day.earlier": "更早",
  "menu.dotWorking": "有团队成员正在处理",
  "menu.dotWaits": "等你处理",
  "menu.chatsLoading": "正在加载聊天",
  "menu.recents": "最近聊天",
  "menu.noChats": "还没有聊天。用“新聊天”开始一个。",
  "menu.noChatsHelper": "这里还没有聊天。只有工作区所有者可以开始与 Manut 的聊天。",
  "menu.moreChats": "更多聊天",
  "menu.showMore": "再显示 {n} 个",
  // the team as rows (item 381a): what waits and what went wrong are whole lines, so each language keeps its own order of words; Now is
  // the time of a member at work; and Show more as a screen reader names it, beside the chats' own
  "menu.team.waiting": "等你处理：{what}",
  "menu.team.look": "需要查看：{why}",
  "menu.team.now": "现在",
  "menu.team.more": "再显示 {n} 个团队成员",
  "menu.team.jobsFailed": "无法确认团队正在做什么",
  // the workspace's name at the top of the sidebar, which opens the switcher (account.md "Switch workspace")
  "menu.wsLabel": "工作区：{name}",
  "menu.wsNew": "新建工作区…",
  // the person's name at the foot, which opens the account menu (account.md "The Settings window")
  "menu.account": "账户",
  "menu.accountLabel": "账户：{name}",
  "menu.help": "帮助",
  "menu.signOut": "退出登录…",
  "menu.report": "报告问题…",
};
