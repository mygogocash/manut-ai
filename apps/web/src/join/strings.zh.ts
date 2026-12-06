import type { JoinStrings } from "./strings";

/// The join page, and the sign-in steps it shares, in Simplified Chinese: the English meaning, translated.
export const zh: JoinStrings = {
  documentTitle: "加入工作区",
  practiceMode: "练习模式。此页面使用示例数据，不会发送邮件。",
  practiceCode: (code) => `练习模式：没有发送邮件。你的验证码是 ${code}。`,

  inviteTitle: "你被邀请在 Manut AI 上协助一个工作区",
  inviteBody: "请使用收到邀请的邮箱登录，之后你会看到这是谁的工作区。",
  emailLabel: "邮箱",
  emailHelp: "我们会通过邮件发送 6 位验证码，无需密码。",
  sendCode: "发送验证码",
  sendingCode: "正在发送验证码",

  codeTitle: "请查收邮件",
  codeSentTo: (masked, life) => `我们已向 ${masked} 发送验证码，有效期 ${life}。`,
  newCodeSent: "我们已发送新的验证码，之前的验证码不再有效。",
  codeLabel: "6 位验证码",
  signIn: "登录",
  signingIn: "正在登录",
  resendIn: (clock) => `${clock} 后可再次获取验证码。`,
  resend: "重新发送验证码",
  resending: "正在重新发送验证码",
  anotherEmail: "使用其他邮箱",

  wrongCode: (triesLeft) =>
    triesLeft === null
      ? "验证码不正确。请查看 Manut AI 发来的最新邮件。"
      : triesLeft <= 0
        ? "验证码不正确，且无法再次尝试。请重新发送验证码。"
        : `验证码不正确，还可尝试 ${triesLeft} 次。请查看 Manut AI 发来的最新邮件。`,
  codeEnded: "此验证码已失效。验证码有效期为 10 分钟，输错 5 次即失效。请重新发送验证码。",
  tooManyCodes: (wait) => `此邮箱获取验证码的次数过多。请在 ${wait} 后重试。`,
  tooManyTries: (wait) => `此网络的尝试次数过多。请在 ${wait} 后重试。`,
  offline: "你已离线，或无法连接到 Manut AI。请检查网络连接后重试。",
  badAddress: "Manut AI 不接受该邮箱地址。请检查后重试。",
  badCode: "Manut AI 不接受该验证码。请检查后重试。",
  failed: "Manut AI 出了点问题。请稍后重试。",
  minutes: (n) => `${n} 分钟`,
  hours: (n) => `${n} 小时`,

  offTitle: "暂时还不能通过邮箱加入",
  offBody: "Manut AI 暂时还不能使用邮箱验证码登录，因此今天无法使用这个邀请。请让工作区的所有者稍后再试。",

  signedInAs: (email) => `已登录为 ${email}`,
  checking: "正在检查你的链接…",
  sessionEnded: "你的登录在加入之前已结束。请重新登录。",
  joinFailedTitle: "无法检查此链接",
  joinFailed: "无法确认你是否已加入。请检查网络连接后重试。",
  tryAgain: "重试",

  joinedTag: "已加入",
  joinedTitle: (shop) => `你已加入 ${shop}。`,
  joinedBody: (owner) =>
    `${owner} 邀请你来协助。你可以批准给顾客的消息和回复。涉及金钱、公开发布的内容及其他事项，仍需等待 ${owner} 批准。`,
  nextTitle: "接下来",
  nextBody: (email, shop) => `在 Mac 上打开 Manut AI，并用 ${email} 登录。${shop} 会出现在列表中，可直接打开。`,
  joinedHint: "此页面已将你退出登录，可以关闭它了。",
  continueInBrowser: "在浏览器中继续",

  wrongEmailTitle: (shop) => `${shop} 的这份邀请发给了另一个邮箱地址`,
  wrongEmailHint: (owner) => `请使用收到 ${owner} 邀请的邮箱登录，或向 ${owner} 索取新的邀请。`,
  wrongLineTitle: (shop) => `${shop} 的这份邀请发给了一个 LINE 账号`,
  wrongLineHint: (owner) => `Manut AI 暂时还不能用 LINE 登录。请让 ${owner} 改为邀请你的邮箱地址。`,
  switchAccount: "切换账号",

  expiredTitle: "此邀请已过期",
  expiredBody: "请向工作区的所有者索取新的邀请。邀请的有效期为 7 天。",
  revokedTitle: "此邀请已被取消",
  revokedBody: "工作区的所有者已取消该邀请。如果你仍然需要，请向他们索取新的邀请。",
  usedTitle: "此邀请已被使用",
  usedBody:
    "每份邀请只能使用一次。如果你已用它加入，请在 Mac 上打开 Manut AI 并用该邮箱登录。否则，请向工作区的所有者索取新的邀请。",
  openManut: "打开 Manut AI",
  fullTitle: "这个工作区已有 3 位帮手",
  fullBody: "一个工作区最多可以有 3 位帮手。请让所有者移除一位，然后再次打开此链接。",
  unknownTitle: "此邀请链接无法使用",
  unknownBody: "链接可能被截断或被改动。请让工作区的所有者重新发送。",
};
