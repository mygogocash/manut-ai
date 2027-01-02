// AI-translated entries below (item 383p; not yet read by a native speaker)
import type { nextstep as en } from "../en/nextstep";

export const nextstep: Record<keyof typeof en, string> = {
  // the empty Code page's box (item 167g, Paradev's "What should we build next?"): English first, copied into ja, ko and zh
  "nextstep.title": "想让 Kit 做什么？",
  "nextstep.text": "说说要开发、修复或解释什么。Kit 会在独立分支和文件夹中启动一条泳道，未经你批准不会上线任何内容。",
  "nextstep.kit": "Kit",
  "nextstep.suggest": "建议",
  "nextstep.s.explain": "解释这个项目的工作原理",
  "nextstep.s.explainAsk": "请解释这个项目的工作原理：主要模块、入口位置、如何在这台电脑上运行，以及我应该先读哪些文件。不要修改任何文件。",
  "nextstep.s.bug": "找出并修复一个小问题",
  "nextstep.s.bugAsk": "在这个项目中找一个较小且低风险的缺陷并修复它。保持改动精简，说明问题原因，并展示你是如何验证修复的。",
  "nextstep.s.tests": "补充缺失的测试",
  "nextstep.s.testsAsk": "找出这个项目中没有测试且风险最高的代码，按照项目现有的测试方式编写有针对性的测试并运行。说明你覆盖了什么以及原因。",
  "nextstep.agent": "智能体",
  "nextstep.agentTip": "{agent} 将在这条泳道中工作。你也可以换一个；在你发送前不会开始任何操作。",
  "nextstep.branch": "基于 {branch}",
  "nextstep.branchTip": "泳道会基于 {branch} 在独立分支和文件夹中启动，你的当前文件夹仍留在 {branch}。",
  "nextstep.branchRemote": "开启“从远程开始”后，条件允许时会基于远程的 {branch} 启动。",
  "nextstep.noBranch": "无分支",
  "nextstep.noBranchTip": "此文件夹不是 git 仓库，因此 Kit 会直接在这个文件夹内工作，不会创建独立分支。",
  "nextstep.modeFoot": "新泳道始终以 {agent} 的 Ask 模式启动，你可以在泳道聊天中更改。",
  "nextstep.levelFoot": "与每条泳道一样，{agent} 在行动前都会先询问，Kit 的级别会先审查每一项请求。",
  // what opens in a new lane's draft, each with its key
  "nextstep.opens": "此泳道中打开的内容",
  "nextstep.open.terminal": "打开终端",
  "nextstep.open.details": "打开详情",
  "nextstep.open.search": "打开命令面板",
};
