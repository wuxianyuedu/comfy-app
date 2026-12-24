// 漫剧推荐包目录与显式下载导入（与只读本地候选扫描并列；不自动种固件、不自动下模型）。
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { safeFetch } from "~/lib/network/outbound-url.server";
import { errorText } from "~/lib/error-message";

import { authedProcedure } from "~/server/api/trpc";
import { workflowTemplateRepository, projectRepository } from "~/lib/core/repository";
import { productionRepository } from "~/lib/core/repository-production";
import { checksum, parseWorkflowContent } from "~/lib/comfyui/import-source";
import {
  ANIME_RECOMMENDED_PACKS,
  checkAnimePackReadiness,
  recommendedAnimePackById,
  type AnimePackRole,
} from "~/lib/workshop/anime-workflow-pack";
import {
  mergeWorkflowDefaults,
  normalizeProjectWorkflowDefaults,
} from "~/lib/production/workflow-defaults";
import { collectAnimePackReadinessContext } from "~/server/anime-pack-readiness.server";
import {
  createImportedOrConflict,
  resolveImportedTaskType,
  resolveWorkflowName,
} from "./workflow-mutations-shared";

const MAX_PACK_BYTES = 5_000_000;
const PACK_TIMEOUT_MS = 30_000;

const DEFAULT_FIELD_BY_ROLE: Record<AnimePackRole, string> = {
  image: "imageWorkflowId",
  lipSync: "lipSyncWorkflowId",
  tts: "ttsWorkflowId",
  video: "videoWorkflowId",
};

async function downloadPackText(url: string): Promise<string> {
  let response: Response;
  try {
    response = await safeFetch(url, {
      scenario: "remote-media",
      timeoutMs: PACK_TIMEOUT_MS,
    });
  } catch (error) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: errorText(error, "下载推荐包失败"),
    });
  }
  if (!response.ok) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: `下载推荐包失败：远端返回 HTTP ${response.status}`,
    });
  }
  const text = await response.text();
  if (text.length > MAX_PACK_BYTES) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "推荐包 JSON 超过 5MB 上限，已拒绝导入" });
  }
  return text;
}

async function setProjectDefault(
  userId: string,
  projectId: string,
  role: AnimePackRole,
  workflowId: string,
): Promise<void> {
  const project = await projectRepository.findById(projectId);
  if (project?.userId !== userId) {
    throw new TRPCError({ code: "NOT_FOUND", message: "项目不存在" });
  }
  const existing = await productionRepository.getForUser(userId, projectId);
  const current = existing
    ? normalizeProjectWorkflowDefaults(existing.workflowDefaults)
    : normalizeProjectWorkflowDefaults(null);
  const field = DEFAULT_FIELD_BY_ROLE[role];
  const defaults = mergeWorkflowDefaults(current, { [field]: workflowId });
  await productionRepository.upsertForUser(userId, { id: projectId, workflowDefaults: defaults });
}

export const workflowAnimeProcedures = {
  /** 推荐包目录 + 当前本机 local_check（可跑性 / 缺节点 / 缺模型 / 显存 / 磁盘 / 安装指引）。 */
  animePackCatalog: authedProcedure.query(async () => {
    const ctx = await collectAnimePackReadinessContext();
    return {
      packs: ANIME_RECOMMENDED_PACKS.map((pack) => ({
        ...pack,
        local_check: checkAnimePackReadiness(pack, ctx),
      })),
    };
  }),

  /** 显式下载 → 解析 → 落工作流库；可选同一步写进项目默认工作流。 */
  importAnimePack: authedProcedure
    .input(
      z.object({
        id: z.string().min(1),
        projectId: z.string().min(1).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const pack = recommendedAnimePackById(input.id);
      if (!pack) {
        throw new TRPCError({ code: "NOT_FOUND", message: "推荐包不存在" });
      }
      if (input.projectId !== undefined) {
        const project = await projectRepository.findById(input.projectId);
        if (project?.userId !== ctx.user.id) {
          throw new TRPCError({ code: "NOT_FOUND", message: "项目不存在" });
        }
      }
      const text = await downloadPackText(pack.downloadUrl);
      const digest = checksum(text);
      let tpl = await workflowTemplateRepository.findBySourceChecksum(ctx.user.id, digest);
      if (!tpl) {
        let parsed: Awaited<ReturnType<typeof parseWorkflowContent>>;
        try {
          parsed = await parseWorkflowContent(text, {
            defaultName: pack.name,
            preferredTaskType: pack.mode ?? "",
          });
        } catch (error) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: errorText(error, "推荐包解析失败"),
          });
        }
        const mode = pack.mode ?? undefined;
        tpl = await createImportedOrConflict({
          userId: ctx.user.id,
          name: resolveWorkflowName(pack.name, pack.name),
          taskType: resolveImportedTaskType(mode ?? parsed.taskType),
          rawJson: parsed.rawJson,
          positions: parsed.positions,
          sourceChecksum: digest,
          modes: mode ? [mode] : undefined,
          defaultMode: mode ?? null,
        });
      }
      let projectDefaults: unknown = undefined;
      if (input.projectId !== undefined) {
        await setProjectDefault(ctx.user.id, input.projectId, pack.role, tpl.id);
        const row = await productionRepository.getForUser(ctx.user.id, input.projectId);
        projectDefaults = row ? normalizeProjectWorkflowDefaults(row.workflowDefaults) : null;
      }
      return {
        id: tpl.id,
        name: tpl.name,
        taskType: tpl.taskType,
        projectDefaults,
        role: pack.role,
      };
    }),
};
