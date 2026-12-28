/* workflow 路由的写操作 procedures（从 workflow.ts 拆出）。
 * #6444 拆件：更新 / 恢复 / 从 JSON 更新三件住 `-update` / `-restore`，共用件住 `-shared`；
 * 本文件留新建 / 删除 / 启停三件与 `workflowMutationProcedures` 的拼装，
 * procedure 的名字与形状一字未变。 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import type { WorkflowTemplate } from "~/server/db/schema";
import { db } from "~/lib/db";
import { authedProcedure } from "~/server/api/trpc";

import { workflowModelTagRepository, workflowTemplateRepository } from "~/lib/core/repository";
import { invalidateWorkflowDetailCache } from "~/lib/comfyui/workflow-detail";
import { persistEnrichedWorkflowIO } from "~/lib/comfyui/workflow-detail-io";
import type { WorkflowIORawEntry } from "~/lib/comfyui/workflow-detail-io-types";
import {
  getWorkflowType,
  normalizeTaskType,
  parseModesJson,
  serializeModesJson,
} from "~/lib/workflow/workflow-types";
import { parseWorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { parseJsonColumn, parseNullableJsonColumn } from "~/server/db/json-columns";
import { workflowParamMapInputSchema } from "~/lib/workflow/workflow-param-map";
import { isPlainRecord, isUnknownArray } from "~/lib/is-record";
import { definedPropsOf } from "~/server/lib/defined-props";
import { normalizePromptDialect } from "~/lib/workshop/prompt-dialect";

import { assertOfficialWritable, syncOfficialFirmware } from "./workflow-official-guard.server";
import { uniqueConflict } from "./unique-conflict";
import { isPositionMap, modeClashOf, workflowUpdateMutex } from "./workflow-mutations-shared";

type UpdateWorkflowInput = {
  defaultMode?: string | null | undefined;
  groups?: unknown;
  mergePositions?: boolean | undefined;
  modelTags?: Array<string> | undefined;
  modes?: Array<string> | undefined;
  notes?: unknown;
  positions?: Record<string, unknown> | null | undefined;
  promptDialect?: string | null | undefined;
  resetPositionsScope?: string | undefined;
  taskType?: string | undefined;
  workflowIO?: unknown;
};

function computeModelTagUniqueness(
  input: Pick<UpdateWorkflowInput, "modelTags" | "modes">,
  existing: WorkflowTemplate,
): { effectiveModes: Array<string>; tagName: string } | undefined {
  if (input.modelTags === undefined) {
    return undefined;
  }
  const wanted = [
    ...new Set(input.modelTags.map((name) => name.trim()).filter((name) => name !== "")),
  ];
  if (wanted.length > 1) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "一个工作流只能绑定一个模型标签",
    });
  }
  const tagName = wanted[0];
  if (tagName === undefined) {
    return undefined;
  }
  const modes = input.modes ?? parseModesJson(existing.modes);
  const effectiveModes = modes.length > 0 ? modes : existing.taskType ? [existing.taskType] : [];
  return { effectiveModes, tagName };
}

function workflowIOPatch(workflowIO: unknown, existing: WorkflowTemplate) {
  if (workflowIO === undefined) {
    return undefined;
  }
  const parsed = parseWorkflowIOMap(workflowIO);
  const rawEntries: Record<string, WorkflowIORawEntry> = {};
  for (const [key, entry] of Object.entries(parsed)) {
    const { modeOverrides, type, ...rest } = entry;
    rawEntries[key] = {
      ...rest,
      ...(type === undefined ? {} : { type }),
      ...(modeOverrides === undefined ? {} : { modeOverrides }),
    };
  }
  return persistEnrichedWorkflowIO(
    isPlainRecord(existing.rawJson) ? existing.rawJson : null,
    rawEntries,
  );
}

function applyScalarPatch(
  patch: Partial<WorkflowTemplate>,
  input: Pick<UpdateWorkflowInput, "defaultMode" | "modes" | "promptDialect" | "taskType">,
): void {
  if (input.taskType !== undefined) {
    patch.taskType = normalizeTaskType(input.taskType);
  }
  if (input.modes !== undefined) {
    patch.modes = serializeModesJson(input.modes);
  }
  if (input.defaultMode !== undefined) {
    patch.defaultMode = input.defaultMode;
  }
  if (input.promptDialect !== undefined) {
    patch.promptDialect = normalizePromptDialect(input.promptDialect);
  }
}

function positionsAfterReset(
  existing: WorkflowTemplate,
  scope: string,
): Record<string, unknown> | null {
  const cur = isPlainRecord(existing.positions) ? existing.positions : {};
  const next: Record<string, unknown> = {};
  if (scope) {
    const prefix = `${scope}:`;
    for (const [key, value] of Object.entries(cur)) {
      if (key.startsWith("grp:bpin:")) {
        continue;
      }
      const inner = key.startsWith(prefix) ? key.slice(prefix.length) : "";
      if (inner && !inner.includes(":")) {
        continue;
      }
      next[key] = value;
    }
  } else {
    for (const [key, value] of Object.entries(cur)) {
      if (key.startsWith("grp:bpin:") || !key.includes(":")) {
        continue;
      }
      next[key] = value;
    }
  }
  return Object.keys(next).length > 0 ? next : null;
}

function applyNodePositions(nodes: Array<unknown>, posMap: Record<string, [number, number]>): void {
  for (let i = 0; i < nodes.length; i += 1) {
    const nd = nodes[i];
    if (typeof nd !== "object" || nd === null) {
      continue;
    }
    const rawId =
      /* SAFETY: 类型断言已复核 */
      "id" in nd ? (nd as { id?: unknown }).id : undefined;
    const pid = typeof rawId === "string" ? rawId : typeof rawId === "number" ? String(rawId) : "";
    if (pid !== "" && posMap[pid] !== undefined) {
      nodes[i] = { ...nd, pos: posMap[pid] };
    }
  }
}

function mergedPositions(
  existing: WorkflowTemplate,
  positions: Record<string, unknown> | null | undefined,
  mergePositions: boolean | undefined,
): Record<string, unknown> | undefined {
  if (mergePositions !== true) {
    return isPositionMap(positions) ? positions : undefined;
  }
  return {
    ...(isPositionMap(existing.positions) ? existing.positions : {}),
    ...(isPositionMap(positions) ? positions : {}),
  };
}

function buildRawPatch(
  existing: WorkflowTemplate,
  input: Pick<UpdateWorkflowInput, "mergePositions" | "positions" | "resetPositionsScope">,
  groups: unknown,
  notes: unknown,
): {
  positions: Record<string, unknown> | undefined;
  rawJson: Record<string, unknown>;
  writePositions: boolean;
} | null {
  const nextRawJson = isPlainRecord(existing.rawJson) ? existing.rawJson : null;
  const writePositions = input.positions !== undefined && input.resetPositionsScope === undefined;
  if (!writePositions && groups === undefined && notes === undefined) {
    return null;
  }
  const writable = nextRawJson ? { ...nextRawJson } : {};
  const rawNodes: unknown = writable.nodes;
  const nodes: Array<unknown> = isUnknownArray(rawNodes) ? [...rawNodes] : [];
  if (writePositions) {
    const posMap = isPositionMap(input.positions) ? input.positions : {};
    applyNodePositions(nodes, posMap);
  }
  if (groups !== undefined) {
    writable.groups = groups;
  }
  if (notes !== undefined) {
    writable.notes = notes;
  }
  if (nodes.length > 0) {
    writable.nodes = nodes;
  }
  const positions = writePositions
    ? mergedPositions(existing, input.positions, input.mergePositions)
    : undefined;
  return { rawJson: writable, positions, writePositions };
}

function hasDefinedPatch(patch: Partial<WorkflowTemplate>): boolean {
  const entries: Array<[string, unknown]> = Object.entries(patch);
  return entries.some(([, value]) => value !== undefined);
}

/* PATCH /api/workflows/[id] —— 局部更新 */
export const updateWorkflowMutation = authedProcedure
  .input(
    z.object({
      id: z.string(),
      name: z.string().min(1).max(200).optional(),
      rawJson: z
        .unknown()
        .optional()
        .transform((value) =>
          value === undefined
            ? undefined
            : parseJsonColumn("workflowTemplate.rawJson", value, "workflow-update"),
        ),
      /* 走 `paramMap` 列的**权威入参 schema**（`~/lib/workflow/workflow-param-map`）：
       * 与 `workflow.list` 出口、视图声明同一份形状。此前这里是 `z.unknown()`
       * ——「相当于无校验」，而 `generate` 那边是 `z.record(z.string(),
       * z.string())`，两者表达不了同一个形状（ISSUE #1460）。 */
      paramMap: workflowParamMapInputSchema,
      positions: z
        .unknown()
        .optional()
        .transform((value) =>
          value === undefined
            ? undefined
            : parseNullableJsonColumn("workflowTemplate.positions", value, "workflow-update"),
        ),
      workflowIO: z.unknown().optional(),
      taskType: z.string().optional(),
      modes: z.array(z.string()).optional(),
      defaultMode: z.string().nullable().optional(),
      promptDialect: z.enum(["tag", "natural", "video"]).nullable().optional(),
      modelTags: z.array(z.string()).optional(),
      mergePositions: z.boolean().optional(),
      /** 「重置布局」用：删掉该命名空间下的全部坐标覆盖，让节点回到工作流
       *  自带的原始布局。空串表示顶层；子图视图传宿主链（`4` / `4:5`）。
       *  与 `positions` 互斥（重置是删除，不是写回）。 */
      resetPositionsScope: z.string().optional(),
      groups: z.unknown().optional(),
      notes: z.unknown().optional(),
    }),
  )
  .mutation(async ({ ctx, input }) => {
    /* 整段「读 → 合并 → 写」收进按模板 id 的互斥（ISSUE #3870）。 */
    return workflowUpdateMutex.run(input.id, async () => {
      const existing = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.id);
      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Workflow not found",
        });
      }
      await assertOfficialWritable(existing);

      /* 模型标签绑定唯一性：一条工作流只能绑一个模型标签，且同「标签 × 模式」
       * 不能跨工作流占用；查重移进下方 immediate 事务串行化。 */
      const modelTagUniqueness = computeModelTagUniqueness(input, existing);

      // patch 为显式字段构造（不含 ...rest 展开），故 mergePositions / groups /
      // notes 无需在此排除——它们的读取走下方具名变量。
      const { id, modelTags, groups, notes, ...rest } = input;
      const workflowIO = workflowIOPatch(rest.workflowIO, existing);
      const patch: Partial<WorkflowTemplate> = definedPropsOf({
        name: rest.name,
        taskType: rest.taskType,
        defaultMode: rest.defaultMode,
        promptDialect: rest.promptDialect,
        rawJson: rest.rawJson,
        paramMap: rest.paramMap,
        positions: rest.positions,
        /* 保存 IO 映射时把类型 / 默认值固化进库（fix 4）：用图里当前字面量补全
         * 缺失的 type / defaultValue，离线也能做，不依赖 object_info 重算。 */
        workflowIO,
      });

      applyScalarPatch(patch, input);
      /* 「重置布局」= 清除本视图的坐标覆盖；只删当前命名空间（子图只清
       * `<host>:<inner>`，顶层保留子图坐标、清掉裸 id 与 `grp:bpin:*`）。 */
      if (input.resetPositionsScope !== undefined) {
        patch.positions = positionsAfterReset(existing, input.resetPositionsScope);
      }
      // 位置的合并 / 替换，以及把分组与便签写回 rawJson
      const rawPatch = buildRawPatch(existing, input, groups, notes);
      if (rawPatch !== null) {
        patch.rawJson = rawPatch.rawJson;
        if (rawPatch.writePositions && rawPatch.positions !== undefined) {
          patch.positions = rawPatch.positions;
        }
      }

      // drizzle 的 set() 遇到全 undefined 的 patch 会抛 "No values to set"。
      const hasColumnPatch = hasDefinedPatch(patch);
      /* 三段写收进同一 immediate 事务（ISSUE #3870）：模板列、标签 upsert、
       * 标签关联重挂原先各自提交，后段失败会留下「模板已改、标签仍旧」的半态。
       * 改名撞 `wt_user_name_uniq`（#3934）在这里转成业务 409，不裸 500。 */
      let template;
      /* 事务回调里读外层 let 变量过不了 TS 收窄：进事务前固化成 const。 */
      const uniqueness = modelTagUniqueness;
      try {
        template = await db.transaction(
          async (tx) => {
            /* 「标签 × 模式」占用查重（#4474）：与落库同一 immediate 事务、
             * 持写锁执行（执行者传 tx），并发跨模板绑定在此串行化。 */
            if (uniqueness !== undefined) {
              const occupied = await workflowModelTagRepository.listBindingsByTagName(
                ctx.user.id,
                uniqueness.tagName,
                id,
                tx,
              );
              for (const other of occupied) {
                const clash = modeClashOf(other.modes, uniqueness.effectiveModes);
                if (clash !== undefined) {
                  throw new TRPCError({
                    code: "CONFLICT",
                    message:
                      `模型标签「${uniqueness.tagName}」的「${getWorkflowType(clash)?.label ?? clash}」模式` +
                      `已被工作流「${other.workflowName}」占用 —— 同一模型的同一模式只能由一条工作流绑定`,
                  });
                }
              }
            }
            const updated = hasColumnPatch
              ? await workflowTemplateRepository.update(id, patch, tx)
              : existing;
            // modelTags：把用户级的全局标签库转成关联集合
            if (modelTags !== undefined) {
              // 批量 upsert：逐个 `upsertByName` 是每个标签 2~3 次往返，
              // 标签一多保存工作流就明显变慢（见仓储层的 `upsertByNames`）。
              const tagIds = await workflowModelTagRepository.upsertByNames(
                ctx.user.id,
                modelTags,
                tx,
              );
              await workflowTemplateRepository.setModelTags(id, tagIds, tx);
            }
            return updated;
          },
          { behavior: "immediate" },
        );
      } catch (error) {
        /* 查重（#4474）在事务里抛的 CONFLICT 是业务错误，原样透传；
         * uniqueConflict 只负责把裸唯一约束（如改名撞 wt_user_name_uniq）
         * 翻译成 409，不认得 TRPCError。 */
        if (error instanceof TRPCError) {
          throw error;
        }
        throw uniqueConflict(error, [
          { columns: ["workflowTemplate.name"], message: "同名工作流已存在" },
        ]);
      }

      /* 服务端详情缓存必须在返回前清掉：它缓存的是富化后的 workflowIO，
       * TTL 30s。不清的话工作流库即使重新拉 detailFull 也会拿回旧默认值，
       * 表现为「IO 编辑里改了默认值，回库里还是旧的」。 */
      invalidateWorkflowDetailCache(ctx.user.id, id);

      /* 官方固件行在开发检出改完后写回版本库，让内容随版本库发布（#5869）。 */
      await syncOfficialFirmware(template);

      return { template };
    });
  });
