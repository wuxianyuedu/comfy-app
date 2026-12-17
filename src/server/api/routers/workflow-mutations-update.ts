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
import {
  getWorkflowType,
  normalizeTaskType,
  parseModesJson,
  serializeModesJson,
} from "~/lib/workflow/workflow-types";
import { parseWorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { workflowParamMapInputSchema } from "~/lib/workflow/workflow-param-map";
import { isPlainRecord, isUnknownArray } from "~/lib/is-record";

import { assertOfficialWritable, syncOfficialFirmware } from "./workflow-official-guard.server";
import { uniqueConflict } from "./unique-conflict";
import { isPositionMap, modeClashOf, workflowUpdateMutex } from "./workflow-mutations-shared";

/* PATCH /api/workflows/[id] —— 局部更新 */
export const updateWorkflowMutation = authedProcedure
  .input(
    z.object({
      id: z.string(),
      name: z.string().min(1).max(200).optional(),
      rawJson: z.unknown().optional(),
      /* 走 `paramMap` 列的**权威入参 schema**（`~/lib/workflow/workflow-param-map`）：
       * 与 `workflow.list` 出口、视图声明同一份形状。此前这里是 `z.unknown()`
       * ——「相当于无校验」，而 `generate` 那边是 `z.record(z.string(),
       * z.string())`，两者表达不了同一个形状（ISSUE #1460）。 */
      paramMap: workflowParamMapInputSchema,
      positions: z.unknown().optional(),
      workflowIO: z.unknown().optional(),
      taskType: z.string().optional(),
      modes: z.array(z.string()).optional(),
      defaultMode: z.string().nullable().optional(),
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

      /* 模型标签绑定唯一性（ISSUE #4102）：① 一条工作流只绑**一个**模型标签；
       * ② 同一「标签 × 模式」只能被一条工作流占用 —— 例：A 工作流（文生图 + 图生图）
       * 已绑 z-image，则 B 工作流（文生图）再绑 z-image 会撞 A 已占用的文生图，
       * 拒绝并点名占用的工作流。模式取本次要改成的那份（同批改 modes 时按新值判），
       * 没改 modes 就用库里现值；两者都空（未配模式）时无模式可撞，放行。
       * 占用查重挪进下方 immediate 事务内执行（ISSUE #4474）：此前查重在事务外，
       * 与落库之间隔着一次提交——两个并发请求给**不同**模板绑同一「标签 × 模式」
       * 时，各自的查重都看不到对方未提交的绑定，双双放行打破唯一性。immediate
       * 事务 BEGIN 即取写锁，跨模板并发在事务里串行化：后到者在锁内看到先到者
       * 已提交的占用并拒绝，check-then-act 的窗口闭合。这里只做入参校验与
       * 「按哪些模式判」的计算，不碰库。 */
      let modelTagUniqueness: { effectiveModes: Array<string>; tagName: string } | undefined;
      if (input.modelTags !== undefined) {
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
        if (tagName !== undefined) {
          const modes = input.modes ?? parseModesJson(existing.modes);
          const effectiveModes =
            modes.length > 0 ? modes : existing.taskType ? [existing.taskType] : [];
          modelTagUniqueness = { effectiveModes, tagName };
        }
      }

      // patch 为显式字段构造（不含 ...rest 展开），故 mergePositions / groups /
      // notes 无需在此排除——它们的读取走下方具名变量。
      const { id, modelTags, mergePositions, groups, notes, ...rest } = input;
      const patch: Partial<WorkflowTemplate> = {
        name: rest.name,
        taskType: rest.taskType,
        defaultMode: rest.defaultMode,
        rawJson: rest.rawJson,
        paramMap: rest.paramMap,
        positions: rest.positions,
        /* 保存 IO 映射时把类型 / 默认值固化进库（fix 4）：用图里当前字面量补全
         * 缺失的 type / defaultValue，离线也能做，不依赖 object_info 重算。 */
        workflowIO:
          rest.workflowIO === undefined
            ? undefined
            : persistEnrichedWorkflowIO(
                /* IO 的类型 / 默认值从 RAW 原件的字面量与 object_info 富化，
                 * 存库不再有第二份可执行的 API 图。 */
                isPlainRecord(existing.rawJson) ? existing.rawJson : null,
                parseWorkflowIOMap(rest.workflowIO),
              ),
      };

      if (input.taskType !== undefined) {
        patch.taskType = normalizeTaskType(input.taskType);
      }
      if (input.modes !== undefined) {
        patch.modes = serializeModesJson(input.modes);
      }
      if (input.defaultMode !== undefined) {
        patch.defaultMode = input.defaultMode;
      }
      /* 「重置布局」= 清除本视图的坐标覆盖。不能「把快照写回去」：`detail.positions` 已是原始坐标
       *  与用户覆盖合并后的结果，客户端分不清哪个键是覆盖，照抄一遍等于把覆盖值当原始值再存（症状：
       *  重置后回不到原始布局）。故只删当前命名空间：顶层清裸 id 与 `grp:bpin:*`，子图只清
       *  `<host>:<inner>`（`4:5:1670` 属更深一层，靠 `4:` 前缀、与 `runtimeInnerId` 同口径）。 */
      if (input.resetPositionsScope !== undefined) {
        const scope = input.resetPositionsScope;
        /* 重置是「删除覆盖」这一件事本身，与写入互斥：同时传 positions 时
         *  以重置为准，否则刚清掉的键又被写回来，按钮看起来时灵时不灵。 */
        patch.positions = undefined;
        const cur = isPlainRecord(existing.positions) ? existing.positions : {};
        const next: Record<string, unknown> = {};
        if (scope) {
          const prefix = `${scope}:`;
          for (const [key, value] of Object.entries(cur)) {
            /* 导轨坐标 `grp:bpin:*` 不属于任何数据节点，但它是顶层画布的布局
             *  一部分：顶层重置要清掉，子图重置不能顺手抹掉（那是外层视图的
             *  布局）。 */
            if (key.startsWith("grp:bpin:")) {
              continue;
            }
            const inner = key.startsWith(prefix) ? key.slice(prefix.length) : "";
            /* 只保留「不属于本层」的键：不带前缀的裸键（原始/老数据）与更深一层
             *  的拼接键都要留着，「属于本层」的才丢。 */
            if (inner && !inner.includes(":")) {
              continue;
            }
            next[key] = value;
          }
        } else {
          for (const [key, value] of Object.entries(cur)) {
            if (key.startsWith("grp:bpin:")) {
              continue;
            }
            /* 顶层只清「裸 id」：保留的必须是带冒号的键 —— 子图内部节点的
             *  `host:inner` 坐标属于下钻视图，顶层重置不该动。 */
            if (!key.includes(":")) {
              continue;
            }
            next[key] = value;
          }
        }
        patch.positions = Object.keys(next).length > 0 ? next : null;
      }

      // 位置的合并 / 替换，以及把分组与便签写回 rawJson
      const nextRawJson: Record<string, unknown> | null = isPlainRecord(existing.rawJson)
        ? existing.rawJson
        : null;
      const writePositions =
        input.positions !== undefined && input.resetPositionsScope === undefined;
      if (writePositions || groups !== undefined || notes !== undefined) {
        const writable = nextRawJson ? { ...nextRawJson } : {};
        const rawNodes: unknown = writable.nodes;
        const nodes: Array<unknown> = isUnknownArray(rawNodes) ? [...rawNodes] : [];
        if (writePositions) {
          const posMap = isPositionMap(input.positions) ? input.positions : {};
          for (let i = 0; i < nodes.length; i++) {
            const nd = nodes[i];
            if (typeof nd !== "object" || nd === null) {
              continue;
            }
            const rawId =
              /* SAFETY: 类型断言已复核 */
              "id" in nd ? (nd as { id?: unknown }).id : undefined;
            const pid =
              typeof rawId === "string" ? rawId : typeof rawId === "number" ? String(rawId) : "";
            if (pid !== "" && posMap[pid] !== undefined) {
              nodes[i] = { ...nd, pos: posMap[pid] };
            }
          }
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
        patch.rawJson = writable;
        if (writePositions) {
          if (mergePositions === true) {
            // 合并进已有的 positions 列（从子图 / RAW 视图拖单个键时，
            // 不能把另一个命名空间一起抹掉）。
            patch.positions = {
              ...(isPositionMap(existing.positions) ? existing.positions : {}),
              ...(isPositionMap(input.positions) ? input.positions : {}),
            };
          } else {
            /* 整体替换同过 isPositionMap（#4473）：垃圾形状落 undefined
             *（该列不动、保留用户已有布局），与合并路径「非法来源按 {}
             * 处理」同口径——不再把垃圾值原样写进坐标列，让读侧把整列
             * 判成「无覆盖」而丢掉此前的布局覆盖。 */
            patch.positions = isPositionMap(input.positions) ? input.positions : undefined;
          }
        }
      }

      // drizzle 的 set() 遇到全 undefined 的 patch 会抛 "No values to set"——
      // 仅更新模型标签（modelTags-only）的请求不携带任何模板列，必须跳过
      // 行更新、直接进入下方标签关联写入（此前「更新模型标签失败」的根因）。
      const hasColumnPatch = Object.values(patch).some((v) => v !== undefined);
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
