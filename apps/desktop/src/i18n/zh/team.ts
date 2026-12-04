import type { team as en } from "../en/team";

export const team: Record<keyof typeof en, string> = {
  "team.stuck": "未能完成",
  "team.emptyTitle": "还没有团队",
  "team.emptyText": "应用连接到 Manut 和团队后，会显示在这里。",
  // Pause everyone, on the Team page (src/pages/TeamPage.tsx)
  "team.paused": "已暂停",
  // a member's line on the Team page: what they are doing, what waits for them, or why they are not at work
  "team.line.working": "正在工作",
  "team.line.pausedSince": "自 {since} 起已暂停，不会开始新工作。",
  "team.line.paused": "已暂停，不会开始新工作。",
  "team.line.stuck": "上一项工作中途停了下来。",
  "team.line.idleLast": "现在没有要做的事。上一项工作：{when}。",
  "team.line.idle": "现在没有要做的事。",
  "team.members.addTitle": "添加到团队",
  "team.members.addLead": "不会替你预先添加任何成员。添加店里需要的成员，随时都可以移除。任何公开、花钱或无法撤销的事，每位成员都会先问你。",
  "team.members.add": "添加{name}",
  "team.members.added": "{name}已加入团队。",
  "team.members.remove": "从团队移除",
  "team.members.removeQ": "要把{name}从团队移除吗？",
  "team.members.removeBody": "{name}将停止为店铺工作。其例行任务会保留，并在你再次添加{name}之前跳过运行。之前做过的事不会被删除。",
  "team.members.removeYes": "移除{name}",
  "team.members.keep": "保留{name}",
  "team.members.removed": "已把{name}从团队移除。",
  "team.members.alreadyOn": "这位成员已经在团队里了。",
  "team.members.notOn": "这位成员已不在团队里。",
  "team.members.expired": "确认等待太久了。请再操作一次来移除这位成员。",
  // My team's tiles (item 327; the redesign's team flow, "See the team"): each status in the flow's word, how a tile reads
  // as one sentence, and the banner when the app is offline
  "team.s.working": "工作中",
  "team.s.waiting": "等你处理",
  "team.s.look": "需要查看",
  "team.s.paused": "已暂停",
  "team.s.offline": "未连接",
  "team.s.checking": "检查中…",
  "team.s.free": "空闲",
  "team.join": "，",
  "team.offline.last": "已离线。显示的是最后一次得知的团队状态。",
  "team.offline.asOf": "已离线。显示的是 {time} 时的团队状态。",
};
