/* 在线行转本地编辑副本：同名冲突检查、差异、显式
 * `block` / `overwrite` / `rename` 三分支与落盘导入。从 `workflow-mutations`
 * 拆出以保持 router 文件体量；调用方负责 `workflowUpdateMutex`。 */
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { TRPCError } from "@trpc/server";

import { AsyncMutex } from "~/lib/async/async-mutex";
import { workflowTemplateRepository } from "~/lib/core/repository";
import { importFromLocalPath } from "~/lib/comfyui/import-source";
import { invalidateWorkflowDetailCache } from "~/lib/comfyui/workflow-detail";
import { isPlainRecord, isUnknownArray } from "~/lib/is-record";
import { serializeModesJson } from "~/lib/workflow/workflow-types";
import { parseWorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { workflowLocalDiff, type LocalWorkflowSnapshot } from "~/lib/workflow/workflow-local-diff";
import { isLocalDiskWorkflowName, uniqueWorkflowName } from "~/lib/workflow/workflow-name-conflict";
import type { WorkflowTemplate } from "~/server/db/schema";

import { getLocalWorkflowRoots } from "./workflow-local-roots";

/** 进程内串行化转本地，避免两个在线来源同名时交叠产生两条磁盘行。 */
const localConversionMutex = new AsyncMutex();

/** Node `wx` 独占创建的 EEXIST 判据（沿 cause 链，跨平台 errno / code 都认）。 */
function isEexist(error: unknown): boolean {
  if (error === null || typeof error !== "object") {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return code === "EEXIST";
}

/** 转本地冲突处理；缺省由调用方 / 本函数回落 `block`。 */
export type LocalEditConflictMode = "block" | "overwrite" | "rename";

/** 把存库列抽成可比快照。 */
function snapshotOf(template: WorkflowTemplate): LocalWorkflowSnapshot {
  return {
    defaultMode: template.defaultMode,
    modes: parseModesColumn(template.modes),
    name: template.name,
    paramMap: template.paramMap,
    rawJson: template.rawJson,
    taskType: template.taskType,
    workflowIO: parseWorkflowIOMap(template.workflowIO),
  };
}

/** 库内 modes 列（JSON 文本，空列 "[]"）→ 数组（建行入参形状）。 */
function parseModesColumn(value: unknown): Array<string> {
  const parsed: unknown = typeof value === "string" && value !== "" ? JSON.parse(value) : value;
  return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
}

/** 转本地前查同名冲突：本地磁盘行（sourcePath 非空）同名、排除自己，返回差异。 */
export async function findLocalConflicts(userId: string, id: string) {
  const source = await workflowTemplateRepository.findByIdForUser(userId, id);
  if (!source) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Workflow not found" });
  }
  const nameKey = source.name.trim();
  const sameName = await workflowTemplateRepository.findSameNameForUser(userId, nameKey);
  const sourceSnap = snapshotOf(source);
  const conflicts = sameName
    .filter((row) => row.id !== source.id && isLocalDiskWorkflowName(row, nameKey))
    .map((row) => ({
      template: row,
      diff: workflowLocalDiff(snapshotOf(row), sourceSnap),
    }));
  return { name: nameKey, conflicts, hasConflicts: conflicts.length > 0 };
}

/** 在线行一键转本地：落盘 + 导入 + 建/更新本地行；调用方包 `workflowUpdateMutex`。 */
export async function runExportForLocalEdit(args: {
  id: string;
  mode?: LocalEditConflictMode | undefined;
  userId: string;
}) {
  return localConversionMutex.run(async () => {
    const { id, mode = "block", userId } = args;
    const template = await workflowTemplateRepository.findByIdForUser(userId, id);
    if (!template) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Workflow not found" });
    }
    if (template.sourcePath !== null) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "本地工作流已跟踪磁盘文件，无需转副本",
      });
    }
    if (!isPlainRecord(template.rawJson) || !isUnknownArray(template.rawJson.nodes)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "这条工作流没有 RAW 原件，无法导出",
      });
    }
    const roots = getLocalWorkflowRoots();
    const rootDir = roots[0];
    if (rootDir === undefined) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "未找到 ComfyUI 用户工作流目录：请先在设置里配置 ComfyUI 路径",
      });
    }

    /* ── 转本地同名冲突 ──
     * 本机磁盘工作流允许与在线行同名，但不得同名再落第二条磁盘行；
     * 默认 `block` 有同名本地行就拒绝；`overwrite` 更新既有本地行；
     * `rename` 另存为唯一新名。同 checksum 幂等仍保留。 */
    const nameKey = template.name.trim();
    const sameNameRows = await workflowTemplateRepository.findSameNameForUser(userId, nameKey);
    const localTwins = sameNameRows.filter(
      (row) => row.id !== template.id && isLocalDiskWorkflowName(row, nameKey),
    );

    const allRows = await workflowTemplateRepository.listForUser(userId);
    let finalName = nameKey;
    let overwriteTarget: WorkflowTemplate | null = null;
    if (mode === "rename") {
      const taken = allRows.filter((row) => row.id !== template.id).map((row) => row.name);
      finalName = uniqueWorkflowName(nameKey, taken);
    } else if (mode === "overwrite") {
      overwriteTarget = localTwins[0] ?? null;
    } else if (localTwins.length > 0) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `本地已存在同名工作流「${nameKey}」——请选择覆盖 / 另存为新名 / 取消（不无脑重复落盘）`,
      });
    }

    /* 文件名与 exportForAppMode 同一份拼法：前缀让导出副本在用户工作流目录里
     * 一眼可辨，id 短码防同名相撞。overwrite 时优先写回既有本地文件。 */
    const idShort = template.id.replaceAll(/[^a-zA-Z0-9]/g, "").slice(0, 8) || "wf";
    const safeName =
      finalName
        .replaceAll(/[:*?"<>|\s/]+/g, "_")
        .replaceAll(/^_+|_+$/g, "")
        .slice(0, 40) || "workflow";
    const fileName = `ComfyAPP-${idShort}-${safeName}.json`;
    const target = overwriteTarget?.sourcePath ?? path.join(rootDir, fileName);
    const text = JSON.stringify(template.rawJson, null, 2);
    await mkdir(path.dirname(target), { recursive: true });
    /* overwrite 是显式的原地改写：先留原内容，DB 失败时回滚，避免「磁盘已是新文件、
     * DB 仍指向旧校验和」这种下次导入报「被外部改过」的半截状态（#6062）。 */
    const original =
      overwriteTarget === null ? null : await readFile(target, "utf8").catch(() => null);
    /* 非 overwrite 一律「探测 + 创建」合成一步（#6062）：`flag: "wx"` 让并发写入
     * 只有一个能落地，后到者拿 EEXIST，而不是 `existsSync` + `writeFile` 两步之间
     * 被另一个转本地抢先覆盖。 */
    if (overwriteTarget === null) {
      try {
        await writeFile(target, text, { encoding: "utf8", flag: "wx" });
      } catch (error) {
        if (isEexist(error)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `目标文件已存在（${fileName}）——导出不覆盖既有文件，请先处理同名文件`,
          });
        }
        throw error;
      }
    } else {
      await writeFile(target, text, "utf8");
    }

    /* 写盘成功后，DB 那一步失败要撤销这次写盘（回滚或删除新文件），
     * 详见 #6062：否则磁盘领先 DB，下轮校验会误报「磁盘被外部改过」。 */
    try {
      const imported = await importFromLocalPath(target, { defaultName: finalName });

      /* overwrite：更新既有本地行指向本次来源，不创建第二条同名。 */
      if (overwriteTarget !== null) {
        await workflowTemplateRepository.update(overwriteTarget.id, {
          name: finalName,
          taskType: template.taskType,
          rawJson: template.rawJson,
          positions: template.positions,
          paramMap: template.paramMap,
          workflowIO: template.workflowIO,
          modes: serializeModesJson(parseModesColumn(template.modes)),
          defaultMode: template.defaultMode ?? "",
          sourcePath: imported.sourcePath,
          sourceChecksum: imported.sourceChecksum,
          sourceMtime: imported.sourceMtime,
        });
        invalidateWorkflowDetailCache(userId, overwriteTarget.id);
        const updated = await workflowTemplateRepository.findByIdForUser(
          userId,
          overwriteTarget.id,
        );
        return { created: false, template: updated ?? overwriteTarget, fileName };
      }

      /* 同内容校验和的本地行已存在 → 幂等：改挂新文件并返回既有行，不落第二条。
       * 显式 `rename` 是用户要求另存为新名，不被同 checksum 幂等吞掉。 */
      if (mode !== "rename" && imported.sourceChecksum) {
        const existing = await workflowTemplateRepository.findBySourceChecksum(
          userId,
          imported.sourceChecksum,
        );
        if (existing) {
          await workflowTemplateRepository.update(existing.id, {
            sourcePath: imported.sourcePath,
            sourceChecksum: imported.sourceChecksum,
            sourceMtime: imported.sourceMtime,
          });
          invalidateWorkflowDetailCache(userId, existing.id);
          return { created: false, template: existing, fileName };
        }
      }
      const created = await workflowTemplateRepository.createImported({
        userId,
        name: finalName,
        taskType: template.taskType,
        rawJson: template.rawJson,
        positions: template.positions,
        paramMap: template.paramMap,
        workflowIO: template.workflowIO,
        modes: parseModesColumn(template.modes),
        defaultMode: template.defaultMode,
        sourcePath: imported.sourcePath,
        sourceChecksum: imported.sourceChecksum,
        sourceMtime: imported.sourceMtime,
      });
      invalidateWorkflowDetailCache(userId, created.id);
      return { created: true, template: created, fileName };
    } catch (error) {
      /* 回滚写盘：overwrite 还原原内容；新建则删掉刚落的文件（只对本次新建的路径，
       * 不碰他人文件）。回滚本身失败不能盖掉原始错误。 */
      const rollback =
        overwriteTarget === null || original === null
          ? unlink(target)
          : writeFile(target, original, "utf8");
      await rollback.catch(() => undefined);
      throw error;
    }
  });
}
