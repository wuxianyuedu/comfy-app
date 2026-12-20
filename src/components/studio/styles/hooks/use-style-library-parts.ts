"use client";

import { isRecord } from "~/lib/is-record";
import type { StyleDirection, StylePurpose } from "../style-draft";

/** 一条可用画风（skill 行的 UI 视图；tags 从 JSON 字符串解回）。 */
export type StyleItem = {
  description: string;
  name: string;
  negativePrompt?: string;
  promptTemplate: string;
  slug: string;
  tags: Array<string>;
};

/** 一格对比结果。taskId 只在本地工作流通道产生，远端通道没有可取消的任务行；
 *  远端通道把 url / 提示词 / 模型名留在结果里，供「加入资产库」复用（相关记录）。 */
export type StyleResult = {
  error?: string;
  /** 生成本次结果时的结构化参数快照（结果卡配方行读它）。 */
  generationParams?: Record<string, string>;
  modelName?: string;
  negativePrompt?: string;
  prompt?: string;
  status: "pending" | "cancelling" | "cancelled" | "done" | "failed";
  taskId?: string;
  url?: string;
};

/** 成品行的元数据：本地带 taskId，远端带模型 / 提示词 / 参数快照（结果卡配方行读它）。 */
export function doneMeta(
  taskId: string | undefined,
  generationParams: Record<string, string>,
  modelName: string,
  negativePrompt: string,
  prompt: string,
): Omit<StyleResult, "url"> {
  return taskId === undefined
    ? { generationParams, modelName, negativePrompt, prompt, status: "done" }
    : { status: "done", taskId };
}

/** 新建画风表单的字段（标识不在这里：由用途与名称派生，见 style-draft）。 */
export type NewStyleDraft = {
  description: string;
  direction: StyleDirection;
  name: string;
  negativePrompt: string;
  promptTemplate: string;
  purpose: StylePurpose;
  tags: string;
};

export const EMPTY_DRAFT: NewStyleDraft = {
  description: "",
  direction: "anime",
  name: "",
  negativePrompt: "",
  promptTemplate: "",
  purpose: "character",
  tags: "",
};

/** skill.list 的返回是 `{...record, tags: unknown}`；按 record 逐字段收窄，畸形行跳过。 */
export function parseStyles(raw: unknown): Array<StyleItem> {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.flatMap((item) => {
    if (!isRecord(item)) {
      return [];
    }
    const { description, name, negativePrompt, promptTemplate, slug, tags } = item;
    if (
      typeof description !== "string" ||
      typeof name !== "string" ||
      typeof promptTemplate !== "string" ||
      typeof slug !== "string"
    ) {
      return [];
    }
    const parsedTags = Array.isArray(tags)
      ? tags.filter((tag): tag is string => typeof tag === "string")
      : [];
    return [
      {
        description,
        name,
        promptTemplate,
        slug,
        tags: parsedTags,
        ...(typeof negativePrompt === "string" && negativePrompt !== "" ? { negativePrompt } : {}),
      },
    ];
  });
}
