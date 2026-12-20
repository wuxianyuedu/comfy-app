"use client";

export type { CharacterDetailModalProps } from "./CharacterDetailModalParts";
export { CharacterDetailModal } from "./CharacterDetailModalParts-2";

/**
 * `CharacterDetailModal` — 角色详情弹窗（ISSUE #5009）：左侧立绘预览（含**全部**
 * 候选立绘切换与勾选删除），右侧档案：原型 / 性别 / 状态 / 完整描述 / 全部特征标签
 * + 生成历史（模型 / 工作流 / 状态 / 时间 / 提示词 / 错误）。
 * 操作：主操作行「重新生图（唯一实心）」「打分」「编辑」；危险操作区「删除角色」「删除 N 张候选立绘」
 * （两个删除对象不同，分置带分隔线的 danger 行，见 #5984）。
 * 纯展示组件：数据与回调由 CharacterLibrary 注入（规范 17 §17.2 第③层）。
 */
