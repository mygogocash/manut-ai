import type { signin as en } from "../en/signin";

export const signin: Record<keyof typeof en, string> = {
  // Practice and Connected in an owner's words, one line each: what each means for the shop. They are said wherever the person
  // chooses between them (item 231): the first run's Welcome, Settings › General and Settings › Developer's Runtime. The
  // palette's Runtime row only flips the choice, in the titles alone, and is left as it was.
  "signin.practice": "可以在这台电脑上试用应用的示例工作区。这里的任何内容都不会发给真实的人。",
  "signin.connected": "你自己或你业务的真实账户。团队所做的工作会显示在这里，在你批准之前，不会发送、发帖或付款。",
  // Settings › General's Sign in group (src/settings/SignInPanel.tsx)
  "signin.group": "登录",
  "signin.on": "当前使用",
  "signin.noApi": "这台电脑还没有设置登录。要使用你的真实账户，请打开“设置”，在“开发者”页面选择“连接”。",
  // Sign-in polite announcement and Sign out ask (item 370, flows/account.md)
  "signin.announced": "已登录",
  "signin.signOut.title": "要在这台电脑上退出登录吗？",
  "signin.signOut.body": "团队会继续工作。退出登录只会影响这台电脑。",
  "signin.signOut.builds": "这台 Mac 上 Kit 的构建将会暂停。",
  "signin.signOut.stay": "留在这里",
  "signin.signOut.signingOut": "正在退出登录…",
};
