import type { ConsolePresetGroup } from "./console-preset-types";

/** 「AI 成片」动作型预设组：点击直接触发应用动作，不填命令、不进命令解析。 */
export const AI_FILM_PRESET_GROUP: ConsolePresetGroup = {
  id: "ai-film",
  label: "AI 成片",
  hint: "动作型预设：点击直接触发应用动作，不填命令、不进命令解析；run 在服务端推进，不受 10 分钟上限与切页回收影响",
  items: [
    {
      id: "ai-film-start",
      kind: "action",
      action: "ai-film-start",
      label: "发起自主成片",
      desc: "按上方表单里的项目、一句话创意与自动评审直接发起 run，并跳到项目主页操纵台看进度",
    },
    {
      id: "ai-film-open",
      kind: "action",
      action: "ai-film-open",
      label: "打开成片操纵台",
      desc: "打开上方所选项目的项目主页（AI 自主成片操纵台：进度、暂停、审批与成片）",
    },
  ],
};
