import type { phone as en } from "../en/phone";

export const phone: Record<keyof typeof en, string> = {
  // The iPhone app's frame (item 330): the same meaning as the English, for when the app follows the phone's language.
  // the top bar and the drawer
  "phone.menu": "菜单",
  "phone.closeMenu": "关闭菜单",
  "phone.newChat": "新聊天",
  "phone.manut": "Manut",
  "phone.needsYou": "需要你处理",
  "phone.needsYouCount": "需要你处理，{count} 项等待中",
  "phone.more": "其他",
  "phone.today": "今天",
  "phone.yesterday": "昨天",
  "phone.earlier": "更早",
  "phone.onMachine": "在 {machine} 上",
  "phone.practice": "练习",
  "phone.practiceNote": "练习中：用的是模拟的 Mac。不会有任何内容离开这部手机。",
  // the shell (item 336)
  "phone.home": "主页",
  "phone.back": "返回",
  "phone.tabs": "栏目",
  "phone.exitPractice": "退出",
  // Manut's page
  "phone.morning": "早上好",
  "phone.afternoon": "下午好",
  "phone.evening": "晚上好",
  "phone.waitingOne": "有 1 件事在等你。",
  "phone.waitingMany": "有 {count} 件事在等你。",
  "phone.allClear": "没有需要你处理的事",
  "phone.allClearBody": "团队在做某件事之前先问你时，问题会显示在这里。",
  "phone.recent": "最近的聊天",
  "phone.greetNamed": "{greeting},{name}",
  "phone.homeAsk": "今天想做什么?",
  "phone.deck": "此刻",
  "phone.askAnything": "随便问",
  "phone.cannotStart": "这部手机可以查看和回复,但暂时还不能发起聊天。",
  // the chat
  "phone.boxLocked": "请在 Mac 上发送消息。这部手机可以查看和回答。",
  "phone.showAll": "显示全部",
  "phone.showLess": "收起",
  "phone.backOnline": "已恢复联网。",
  "phone.sending": "正在发送",
  "phone.queued": "排队中",
  "phone.notSent": "未发送",
  "phone.tryAgain": "重试",
  // the approval's sheet
  "phone.answerLater": "稍后回答",
};
