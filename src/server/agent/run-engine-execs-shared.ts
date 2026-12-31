/**
 * run 引擎的**执行器共享形状**（ISSUE #6455 从 `run-engine.ts` 拆出）：执行器返回值、
 * 项目元信息（喂给提示词的那一份），以及 `row.shots` 的运行期判据。三样都被两个执行器族
 * 与循环本体读，所以单独成一份，谁都不必反向 import 谁。
 */

import type { ProductionRun } from "~/lib/production/run-types";
import { isProjectType, type Shot } from "~/lib/workshop/types";
import type { Production } from "~/server/db/schema";

/** 执行器的统一返回：失败原因 / 是否成功 / 应写回的 run / 日志摘要。 */
export type ExecResult = {
  error?: string;
  ok: boolean;
  /** 执行后应写回的 run（多数动作不改 run，返回 undefined 表示沿用原 run）。 */
  run?: ProductionRun;
  /** 该步只是等待（如出片未就绪），不追加执行日志，避免每拍刷屏。 */
  skipLog?: boolean;
  /** 人读产出摘要（写进执行日志），如「已生成剧本（1234 字）」。 */
  summary?: string;
  /** 该步仍在等异步产物（如逐镜视频生成中）：引擎按拍休眠，按等待预算而非步数预算收口。 */
  waiting?: boolean;
};

/** 喂给提示词的项目元信息（标题 / 类型 / 基调 / 一句话梗概 / 视觉圣经 / 负面清单）。 */
export function projectMeta(row: Production) {
  return {
    /* type 列是外来值（DB 文本列）：不在词表回落 "other"（只喂 prompt 拼装，
     * 语义中性档；此前是盲断言，垃圾值会原样进 prompt）。 */
    type: isProjectType(row.type) ? row.type : "other",
    tone: row.tone,
    logline: row.logline,
    title: row.title,
    visualBible: row.visualBible,
    negativeExtra: row.negativeExtra,
  };
}

/** 执行日志的时间戳（本引擎的唯一出口）。 */
export const nowIso = () => new Date().toISOString();

/** `row.shots` 的运行期判据：只判「是数组」这一层（写入端=本引擎，见 execImages 内注释）。 */
export function isShotArray(v: unknown): v is Array<Shot> {
  return Array.isArray(v);
}
