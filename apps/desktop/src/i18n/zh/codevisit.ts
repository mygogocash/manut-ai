import type { codevisit as en } from "../en/codevisit";

export const codevisit: Record<keyof typeof en, string> = {
  "codevisit.settings": "代码",
  "codevisit.project": "项目",
  "codevisit.projectHint": "添加这台 Mac 上的文件夹，或新建项目。",
  "codevisit.agent": "代理",
  "codevisit.agentHint": "选择首选代理。这不会启动代理或更改其设置。",
  "codevisit.dialHint": "选择 Kit 在这个项目中可以独自完成多少工作。",
  "codevisit.addFolder": "添加文件夹",
  "codevisit.bring": "导入 Claude Code 和 Codex 的工作",
  "codevisit.later": "以后可以在设置中更改",
  "codevisit.skip": "跳过",
  "codevisit.skipAll": "全部跳过",
  "codevisit.next": "下一步",
  "codevisit.done": "完成",
  "codevisit.needsProject": "添加项目后才能更改级别。在此之前，Kit 每次都会询问。",
  "codevisit.loadFailed": "无法读取代理。没有更改任何内容。",
  "codevisit.retry": "重试",
  "codevisit.noAgents": "没有找到代理。可以在设置 › 提供商中添加。",
  "codevisit.folderFailed": "无法添加文件夹。没有更改任何内容。请重试。",
  // the fourth card of the first visit, and the same choice as a row in Settings (item 251a)
  "codevisit.view": "你想看到 Kit 工作的哪些内容？",
  "codevisit.viewHint": "Kit 的说明会告诉你 Kit 做了什么，并带有一个用于下一步的按钮。选择同时查看代码，还会显示 Diff、预览和测试。无论怎么选，Kit 在做任何公开、花钱或无法撤销的事情之前都会先询问。",
  "codevisit.viewOwner": "Kit 的说明和一个按钮",
  "codevisit.viewDeveloper": "同时查看代码",
  "codevisit.showCode": "显示代码",
  "codevisit.showCodeHint": "关闭时显示 Kit 的说明和一个按钮。开启时同时显示代码，包括 Diff、预览和测试。这只改变你看到的内容，不会改变 Kit 可以做什么。",
};
