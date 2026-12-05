import type { wfstep as en } from "../en/wfstep";

export const wfstep: Record<keyof typeof en, string> = {
  // item 273: steps that ask, wait or choose, and a workflow's own level
  "wfstep.ask": "询问你：{text}",
  "wfstep.wait.one": "等待 1 分钟。",
  "wfstep.wait.many": "等待 {n} 分钟。",
  "wfstep.if": "如果智能体的上一个回答包含“{has}”，转到{yes}；否则转到{no}。",
  "wfstep.to.step": "第 {n} 步",
  "wfstep.to.end": "结束",
  "wfstep.level": "Kit 可独自完成的范围",
  "wfstep.level.note": "不会超过本项目自己的档位，也不使用已保存的规则",
  "wfstep.live.ask": "第 {step} 步（共 {steps} 步）在询问你：{text}",
  "wfstep.live.wait": "等待至 {at}，第 {step} 步（共 {steps} 步）",
  "wfstep.go": "继续",
  "wfstep.end": "结束运行",
  "wfstep.lane.ask": "工作流在第 {step} 步等你：{text} 请在设置 › 工作流的卡片上点“继续”或“结束运行”。",
  "wfstep.careful.level": "工作流文件可以为其通道指定更高的级别，最高到“编辑”和安全命令；此时通道使用该级别与项目自己档位中较低的一个，且不使用已保存的规则。",
  "wfstep.lane.level": "此通道运行工作流“{name}”。Kit 在这里可独自完成的范围由文件指定，不会超过本项目自己的档位，也不适用已保存的规则。",
};
