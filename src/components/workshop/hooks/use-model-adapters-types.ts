"use client";

// 工坊「模型适配」的公开数据类型（纯类型叶子）。原 hook 与拆出的状态 / 动作
// 子 hook 共同引用，住叶子避免互相成环；本文件不含运行时代码。

export type AdapterCandidate = {
  baseUrl: string | null;
  kind: "image" | "video" | "chat";
  name: string;
};

/** 概览条目：哪些模型配了适配器、各配了哪些模式（清单「已配」标记用）。
 *  official / cloud 是两种来源（与工作流库「官方 / 云端」同一档）：
 *  official = 入库基线（跟代码走），cloud = 本机 DB 存档。两者可同时为真。 */
export type AdapterSummary = {
  /** 本机 DB 存档里配了（云端用户编辑）。 */
  cloud: boolean;
  modes: Array<string>;
  name: string;
  /** 入库官方基线里配了（开发期预制，跟代码走）。 */
  official: boolean;
};

export type AdapterPendingAction = { kind: "switch"; name: string } | { kind: "reset" };
