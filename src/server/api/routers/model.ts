import { z } from "zod";
import fs from "node:fs";
import { TRPCError } from "@trpc/server";
import { createTRPCRouter, authedProcedure } from "~/server/api/trpc";
import { modelRepository, workflowTemplateRepository } from "~/lib/core/repository";
import { syncModels, modelCountsByFolder } from "~/lib/models";
import { listModelFolders, comfyBase } from "~/lib/comfyui/client";
import { probeBaseOnce } from "~/lib/comfyui/probe";
import {
  enrichModelFiles,
  findModelFile,
  modelScopedProbe,
  resolveModelFileRoots,
} from "~/lib/comfyui/model-files.server";
import { folderMeta, isModelFolder } from "~/lib/model-types";
import { getSettingsSync } from "~/lib/app-settings/app-settings.server";
import { revealPathInFileManager } from "~/lib/shell/reveal-path";

export const modelRouter = createTRPCRouter({
  /* GET /api/models —— 读：public model list */
  list: authedProcedure
    .input(z.object({ type: z.string().optional(), q: z.string().optional() }).optional())
    .query(async ({ input }) => {
      const { rows, total } = await modelRepository.list(input ?? {});
      /* 路径 / 体积来自磁盘（模型库的权威清单只有文件名，见 model-files.server.ts）。
       * 定位失败不影响列表：该行三项为 null，详情显示「—」。 */
      const models = await enrichModelFiles(rows, getSettingsSync().comfyuiPath);
      /* total 随响应透出（#4049）：rows 封顶 300，超限时调用方能表达「还有更多」。 */
      return { models, total };
    }),

  /* 模型详情里的引用清单（#5817）：被哪些在线工作流的 rawJson 引用。 */
  references: authedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ input }) => {
      const row = await modelRepository.findById(input.id);
      if (row === null) {
        throw new TRPCError({ code: "NOT_FOUND", message: "模型不存在" });
      }
      const workflows = await workflowTemplateRepository.listReferencingModel(row.fileName);
      return { workflows };
    }),

  /* 在文件管理器里打开 / 定位模型路径（#5817）。不能复用 setting.revealPath：
   * 那条的白名单是「检出目录内」，模型在 ComfyUI 安装目录会一律被拒；这里用
   * 模型根做白名单（`modelScopedProbe`），越界仍然默认拒绝。 */
  reveal: authedProcedure
    .input(z.object({ path: z.string().min(1).max(4096) }))
    .mutation(async ({ input }) => {
      const roots = await resolveModelFileRoots(getSettingsSync().comfyuiPath);
      return revealPathInFileManager(input.path, modelScopedProbe(roots));
    }),

  /* 删除模型（#5817）：先查引用，有引用一律拒绝；无引用时删磁盘文件再删库行。
   * 文件已不存在（外部删过 / 共享目录移走）时只删库行 —— 这里的目标是「模型库
   * 里不再出现它」，而不是把一次缺失当成失败。 */
  delete: authedProcedure.input(z.object({ id: z.string().min(1) })).mutation(async ({ input }) => {
    const row = await modelRepository.findById(input.id);
    if (row === null) {
      throw new TRPCError({ code: "NOT_FOUND", message: "模型不存在" });
    }
    const workflows = await workflowTemplateRepository.listReferencingModel(row.fileName);
    if (workflows.length > 0) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: `该模型被 ${String(workflows.length)} 个工作流引用，先解除引用再删除`,
      });
    }
    const location = await findModelFile(
      await resolveModelFileRoots(getSettingsSync().comfyuiPath),
      row.folder,
      row.fileName,
    );
    let deletedFile = false;
    if (location.filePath !== null) {
      try {
        await fs.promises.rm(location.filePath, { force: true });
        deletedFile = true;
      } catch {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "删除模型文件失败" });
      }
    }
    await modelRepository.delete(row.id);
    return { ok: true, deletedFile };
  }),

  /* POST /api/models/sync —— 新建：rescan model folders */
  sync: authedProcedure.mutation(async () => {
    const count = await syncModels();
    return { ok: true, count };
  }),

  /* GET /api/models/config —— 读：ComfyUI 的目录清单（全部目录默认启用）。
   * 非模型用途的目录在这里同刀排除（判据与同步共用 `isModelFolder`，ISSUE #3368
   * —— 否则「Custom Nodes」会以 count=0 挂在目录列上）。
   * `comfyuiPathConfigured` 让模型库空态能区分「没配路径」与「已配置但没模型」；
   * 可达性走全库唯一口径 `probeBaseOnce`（连上即存活，见 ISSUE #685）。 */
  configList: authedProcedure.query(async () => {
    const [comfyFoldersRaw, counts] = await Promise.all([
      listModelFolders(),
      modelCountsByFolder(),
    ]);
    const comfyFolders = comfyFoldersRaw.filter(isModelFolder);
    const folders = [...new Set(comfyFolders)].sort().map((folder) => ({
      folder,
      type: folder,
      label: folderMeta(folder).label,
      count: counts[folder] ?? 0,
    }));
    const comfyReachable = (await probeBaseOnce(comfyBase())) !== null;
    /* 设置文件 JSON.parse 后可显式写 null，运行期值不在类型里，故先落到 `unknown` 再窄化。 */
    const configuredPath: unknown = getSettingsSync().comfyuiPath;
    const comfyuiPathConfigured =
      typeof configuredPath === "string" && configuredPath.trim().length > 0;
    return { folders, comfyReachable, comfyuiPathConfigured };
  }),
});
