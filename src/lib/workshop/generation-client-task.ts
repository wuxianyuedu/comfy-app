"use client";

/* ── 本地生成任务：提交 / 取消 / 快照（`generation-client` 的拆分件）──
 *
 * 本份装 ComfyUI 本地链路的「任务读写」三件事：提交一次 `generate` mutation、
 * 取消一条在跑的任务、按 id 拉一次任务快照（看门狗对账用）。都是 tRPC 薄壳，
 * 没有 SSE、没有入参折算 —— 与另两份各自变化。
 *
 * 同样只跑在浏览器（`vanillaApi` 走浏览器 tRPC 口），首行 `"use client"`。
 */

import type { RouterInputs } from "~/trpc/react";
import { isRecord } from "~/lib/is-record";
import { extractSavedOutputs, type SavedOutput } from "./api-channel-shared";
import { vanillaApi } from "~/trpc/vanilla";

export type GenerateInput = RouterInputs["generate"]["generate"];

/* 创建一个本地 ComfyUI 生成任务；resolve 出任务 id。 */
/**
 * 给一次生成补上**归属**：属于哪个项目、为哪一镜跑的。
 *
 * 为什么单独一个出口：工坊有三条按镜生成的路径（分镜段的单镜生图、镜头生图段、
 * 视频段各一条），三处都要往同一份入参上挂这一对字段。各写一遍就会各漂一次，
 * 而「这一镜出过图吗」以后只能由这两个字段回答。
 *
 * 空的 `projectId` **不写成空串**：「没有归属」与「归属是空串」在库里必须能区分，
 * 否则统计会把两者并成一类，历史行（从没写过归属的那批）也会污染结论。
 */
export function withGenerationAttribution(
  input: GenerateInput,
  attribution: { projectId?: string | null; shotId?: string | null },
): GenerateInput {
  return {
    ...input,
    ...(attribution.projectId ? { projectId: attribution.projectId } : {}),
    ...(attribution.shotId ? { shotId: attribution.shotId } : {}),
  };
}

export async function startLocalGenerate(input: GenerateInput): Promise<string> {
  const res = await vanillaApi.generate.generate.mutate(input);
  if (!res.taskId) {
    throw new Error("本地生成任务创建失败");
  }
  return res.taskId;
}

/** 取消一个本地任务（tRPC task.cancel）：任务状态置 CANCELLED，正在观察它的
 *  SSE 会收到终态帧并落定（产物被丢弃，镜头状态回 failed + 提示「已取消」）。
 *  任务不存在 / 已结束由服务端报错，调用方把错误原样给提示条。 */
export async function cancelLocalTask(taskId: string): Promise<void> {
  await vanillaApi.task.cancel.mutate({ id: taskId });
}

/** 批量生成的并发档：本地 ComfyUI 按队列串行执行，2 = 「一条在跑、一条排队
 *  预热」，消除「上一条落定 → 再提交下一条」之间的空转；API 通道保守取 2，
 *  不试探远端限流。三个批量循环（镜头生图 / 视频生成 / 分镜批量）共用这一档。 */
export const WORKSHOP_BATCH_CONCURRENCY = 2;

/** 本地 ComfyUI 单个任务的统一安全阀（30 分钟无响应即判超时）。
 *  生图 / 视频 / 分镜批量三处的观察循环共用同一份常量 —— 哪一处漏配，
 *  批量循环就会永久卡死在一条沉默的 SSE 流上。 */
export const LOCAL_TASK_TIMEOUT_MS = 30 * 60 * 1000;

/** 重挂载恢复要用的任务真值快照（task 表 + 已落盘产物）。
 *
 *  SSE 流对「订阅前就已终态」的任务只回放日志与一条 state 帧 —— 成功终态
 *  既不带产物也不发 done 帧（产物只随 live 的 done 帧下发），订阅一个已经
 *  成功的任务拿不到 imageUrl。所以「刷新后恢复失联任务」必须先查这份真值：
 *  已终态直接回写，仍在跑才去重订阅等 done 帧。 */
export type TaskSnapshot = {
  /** 终态失败时的原因（任务表 error 列）。 */
  error?: string;
  /** 已落盘产物（本地任务 imageUrl / clipUrl 的真值来源）。 */
  outputs: Array<SavedOutput>;
  /** 本次实际使用的 seed（执行侧 finalize 落 `actualSeed ?? reqSeed`，见
   *  `executor-finalize.ts`）。随机 / 递增 / 递减 时与用户输入的初始值不同，
   *  固定时相同；老任务 / 没跑采样节点 → 缺省。测试模型运行记录回读它显示
   *  「实际使用的 seed」（ISSUE #6602）。 */
  seed?: string;
  /** 任务表里的状态原文（SUCCEEDED / FAILED / CANCELLED / RUNNING / QUEUED…）。 */
  status: string;
};

/** 查一个本地任务的状态与产物快照；任务不存在 / 查询失败返回 null
 *（调用方按「任务失联」如实收尾，不假装它还在跑）。 */
export async function fetchTaskSnapshot(taskId: string): Promise<TaskSnapshot | null> {
  try {
    const task: unknown = await vanillaApi.task.detail.query({ id: taskId });
    if (!isRecord(task)) {
      return null;
    }
    const status = task["status"];
    if (typeof status !== "string" || status === "") {
      return null;
    }
    return {
      status,
      ...(typeof task["error"] === "string" && task["error"] ? { error: task["error"] } : {}),
      ...(typeof task["seed"] === "string" && task["seed"] !== "" ? { seed: task["seed"] } : {}),
      outputs: extractSavedOutputs(task["images"]),
    };
  } catch {
    return null;
  }
}

/** 一次封装结果 + 该工作流在库里的模式信息（供调用方按模式做提示/校验）。 */
