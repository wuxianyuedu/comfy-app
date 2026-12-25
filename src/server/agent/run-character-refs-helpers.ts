/**
 * 角色阶段执行器的纯派生辅助（从 run-character-refs.ts 拆出，守住函数长度 / 文件行数预算）：
 * 提示词元信息、待复核定妆照目标、主候选映射与摘要文案。
 */
import type { ProductionRun } from "~/lib/production/run-types";
import type { PromptMeta } from "~/lib/workshop/prompt-builder";
import type { Character } from "~/lib/workshop/types";
import type { Production } from "~/server/db/schema";

export function characterPromptMeta(run: ProductionRun, row: Production): PromptMeta {
  return {
    visualBible: run.visualBible || row.visualBible || "",
    negativeExtra: run.negativeExtra || row.negativeExtra || "",
  };
}

export function portraitCountOf(policy: { portraitCount: number | null }): number {
  return Math.max(1, policy.portraitCount ?? 1);
}

export function pendingPortraitTargets(characters: Array<Character>): Array<Character> {
  return characters.filter((character) => {
    const portrait = character.portraitUrl;
    return !(typeof portrait === "string" && portrait !== "");
  });
}

export function primaryPortraitsOf(made: Map<string, Array<string>>): Map<string, string> {
  const primary = new Map<string, string>();
  for (const [id, urls] of made) {
    const first = urls[0];
    if (first !== undefined) {
      primary.set(id, first);
    }
  }
  return primary;
}

export function hasCharacterWrites(
  made: Map<string, Array<string>>,
  performanceMade: Map<string, unknown>,
  performanceRepairs: Map<string, string>,
): boolean {
  return made.size > 0 || performanceMade.size > 0 || performanceRepairs.size > 0;
}

export function characterRefsSummary(
  targets: number,
  made: number,
  videoWorkflowId: string,
  performanceCount: number,
): string {
  if (targets === 0) {
    return "角色定妆照已齐";
  }
  const performanceNote =
    videoWorkflowId === ""
      ? "；未配视频工作流，跳过表演参考"
      : `；表演参考：${performanceCount} 条`;
  return `角色定妆照：${made}/${targets} 成功${performanceNote}`;
}
