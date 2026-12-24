/* workflow 路由的写操作 procedures（从 workflow.ts 拆出）。
 * #6444 拆件：本文件按「新建 / 删除 / 启停」与「更新 / 恢复 / 从 JSON 更新」分开，
 * 共用件（互斥锁与三个归一 helper）住 `-shared`；`workflowMutationProcedures` 的
 * 导出形状与各 procedure 的名字一字未变。 */
import { KeyedAsyncMutex } from "~/lib/async/async-mutex";
import { isPlainRecord } from "~/lib/is-record";
import { workflowTemplateRepository } from "~/lib/core/repository";
import { logger } from "~/server/lib/logger";
import { VALID_TASK_TYPE_CODES, normalizeTaskType } from "~/lib/workflow/workflow-types";

import { uniqueConflict } from "./unique-conflict";

/* 保存同一工作流的并发写按模板 id 串行化（ISSUE #3870）：positions / rawJson
 * （groups / notes）的合并都基于「本次读到的 existing」，两个页签 / 自动保存
 * 并发提交时后写者会把先写者的坐标 / 分组 / 便签覆盖回旧值。写入方全在本进程，
 * 进程内按模板 id 互斥即可闭合；合并是纯内存计算，锁内不做慢 IO。
 * 导出为共享实例：workflow-app-mode 的读回写与这里的 update / resync 写
 * 同模板时必须排在同一把锁后面，不能各开一把锁。 */
export const workflowUpdateMutex = new KeyedAsyncMutex();

/** 建模板：撞 `(userId, name)` 唯一索引（wt_user_name_uniq，#3934）时把裸约束
 *  错误翻译成业务 409，本地导入与粘贴 JSON 两条路径共用这一个出口。 */
export async function createImportedOrConflict(
  input: Parameters<typeof workflowTemplateRepository.createImported>[0],
) {
  try {
    return await workflowTemplateRepository.createImported(input);
  } catch (error) {
    throw uniqueConflict(error, [
      { columns: ["workflowTemplate.name"], message: "同名工作流已存在" },
    ]);
  }
}

/** 坐标覆盖表形状：`Record<string, [number, number]>`（positions 的库内 JSON blob）。
 * 形状不符时调用点按「没有覆盖」处理 —— 合法输入结果与旧断言一致，非法形状不再
 * 把垃圾值原样写进节点坐标。 */
export function isPositionMap(value: unknown): value is Record<string, [number, number]> {
  if (!isPlainRecord(value)) {
    return false;
  }
  return Object.values(value).every(
    (v) =>
      Array.isArray(v) && v.length === 2 && typeof v[0] === "number" && typeof v[1] === "number",
  );
}

/**
 * 两个导入分支共用的 name 归一（#4049）：trim、空串回落 fallback、上限与
 * 入参 schema 的 200 对齐——此前本地导入分支不截断、粘贴 JSON 分支静默截 80
 * 且放行空串，同一工作流走不同入口落库名不一致。
 */
export function resolveWorkflowName(raw: unknown, fallback: string): string {
  const name = typeof raw === "string" ? raw.trim() : "";
  return (name || fallback).slice(0, 200);
}

/**
 * 两个导入分支共用的 taskType 归一出口（#4472）：defaultMode / 文件识别结果
 * 一律过同一份 normalizeTaskType，未知码同走一条「放行自定义」日志。此前本地
 * 文件导入分支把 defaultMode 原样落库、粘贴 JSON 分支才归一，同一工作流走
 * 不同入口落库的 taskType 不一致（fl2v vs FLF2V）。
 */
export function resolveImportedTaskType(raw: string | undefined | null): string {
  const taskType = raw ? normalizeTaskType(raw) : "";
  if (taskType && !VALID_TASK_TYPE_CODES.has(taskType)) {
    logger.info(`[workflow] Unknown taskType "${taskType}", allowing as custom type`);
  }
  return taskType;
}

/** 「标签 × 模式」占用判据（#6444 抽成具名函数）：并发写入时不只看标签名，还要看
 *  模式重叠 —— 命中即由调用方转 409。抽出来是为了让事务回调少一层嵌套（`max-nested-callbacks`）。 */
export function modeClashOf(
  modes: ReadonlyArray<string>,
  effectiveModes: ReadonlyArray<string>,
): string | undefined {
  return modes.find((code) => effectiveModes.includes(code));
}
