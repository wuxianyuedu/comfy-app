import { z } from "zod";
import { writeOutcomeOf } from "~/server/workshop/write-outcome";

/** 写工具的乐观并发入参：调用方上次读到的 updatedAt（workshop_get_session 回包）。 */
export const expectedUpdatedAtSchema = z
  .string()
  .optional()
  .describe(
    "可选：上次读到的会话 updatedAt（来自 workshop_get_session）。不传时只回 stale 读数；与当前不一致时服务端按对象做三方合并，同对象双方都改则回 CONFLICT 并点名冲突对象与对方改动",
  );

export type WriteCallOptions = { expectedUpdatedAt: string };

/** 只在调用方传了 expectedUpdatedAt 时追加第三参，保持既有 2 参调用形状。 */
export function writeOptionsFor(expectedUpdatedAt?: string): [] | [WriteCallOptions] {
  return expectedUpdatedAt === undefined ? [] : [{ expectedUpdatedAt }];
}

/** 从 orchestrator 返回值上取回写结果读数（stale / updatedAt）。 */
export function writeMetaOf(value: unknown): Record<string, unknown> {
  const outcome = writeOutcomeOf(value);
  if (outcome === undefined) {
    return {};
  }
  return {
    stale: outcome.stale,
    ...(outcome.stale
      ? {
          staleHint:
            "库在该次读→写之间已被其他写者更新；可先调用 workshop_get_activity 查看变更流，再决定重读或覆盖",
        }
      : {}),
    ...(outcome.updatedAt === null ? {} : { updatedAt: outcome.updatedAt }),
  };
}

/** 对象形态的写回包：合并 stale / updatedAt；非对象或没有读数时原样返回。 */
export function withWriteMeta<T>(value: T): T {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return value;
  }
  return { ...value, ...writeMetaOf(value) };
}
