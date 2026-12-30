/**
 * `providerProcedures` —— `llm` 路由按域拆出的过程块。供应商与远程模型的新增 / 改名 / 启停 / 删除
 *
 * 「预置一键落地」那条路径（`providerSavePreset`）也在这一族里。
 *
 * 过程体逐字来自拆分前那份 887 行的 `llm.ts`；入参 schema 与视图投影在
 * `./llm-schemas`，装配在 `./llm`。
 */

import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { authedProcedure } from "~/server/api/trpc";
import { definedPropsOf } from "~/server/lib/defined-props";
import {
  LLM_API_FORMATS,
  MODEL_CAPABILITIES,
  MODEL_INPUT_TYPES,
  MODEL_OUTPUT_TYPES,
  isMediaEndpointKind,
  isMediaEndpointPath,
} from "~/lib/llm/provider-types";
import { isHttpUrl } from "~/lib/url-scheme";
import { llmProviderRepository, remoteModelRepository } from "~/lib/core/repository";
import {
  builtinModelId,
  builtinProviderId,
  isBuiltinModelId,
  isBuiltinProviderId,
} from "~/lib/llm/builtin-providers";
import {
  readBuiltinProviders,
  saveBuiltinProviderPreset,
} from "~/lib/llm/builtin-providers-presets.server";
import {
  modelInputSchema,
  providerInputSchema,
  readProviderState,
  workshopAdaptersMutex,
} from "./llm-schemas";

export const providerProcedures = {
  /** 供应商 + 模型全量清单（#3501「远程模型」页的数据源）。 */
  providersGet: authedProcedure.query(async () => readProviderState()),

  /** 新建 / 更新供应商；返回全量视图（前端不必自己拼状态）。 */
  providerSave: authedProcedure.input(providerInputSchema).mutation(async ({ input }) => {
    await llmProviderRepository.save(input);
    return readProviderState({ ensureBuiltins: false });
  }),

  /** 「保存为预置」（ISSUE #5880）：把**界面上这一条**供应商（含还没失焦落库的
   *  草稿）写进入库基线 `src/lib/llm/builtin-providers.json`，随后由人随代码提交。
   *
   *  与 `providerSave`（落 DB = 本机配置）刻意分开：这是**开发期显式动作**，
   *  只有开发检出可写（正式包大声失败，判据与出口在 `saveBuiltinProviderPreset`）。
   *  写完现读即生效（`readBuiltinProviders` 现读磁盘），不必重启。
   *
   *  入参是**整条供应商**（名称 / Base URL / 模型清单及其差异字段），不是 id +
   *  局部 patch：界面上这一屏就是它的定义，服务端不该再猜哪些格子该跟着变。
   *  稳定 id 由 slug + 模型名派生（`builtinProviderId` / `builtinModelId`），
   *  改名也认得出是同一条预置。 */
  providerSavePreset: authedProcedure
    .input(
      z.object({
        baseUrl: z.string().refine(isHttpUrl, { message: "Base URL 必须为 http/https" }),
        apiFormat: z.enum(LLM_API_FORMATS).optional(),
        id: z.string().min(1),
        models: z
          .array(
            z.object({
              apiFormat: z.enum(LLM_API_FORMATS).nullish(),
              capabilities: z.array(z.enum(MODEL_CAPABILITIES)).nullish(),
              contextWindow: z.number().int().positive().nullish(),
              enabled: z.boolean().optional(),
              inputTypes: z.array(z.enum(MODEL_INPUT_TYPES)).nullish(),
              kind: z.enum(["chat", "image", "video"]),
              maxOutputTokens: z.number().int().positive().nullish(),
              name: z.string().trim().min(1),
              outputTypes: z.array(z.enum(MODEL_OUTPUT_TYPES)).nullish(),
              reasoningLevels: z.array(z.string()).nullish(),
              reasoningParamMapping: z
                .object({
                  param: z.string().min(1),
                  values: z.record(z.string(), z.string()),
                })
                .nullish(),
            }),
          )
          .min(1),
        name: z.string().trim().min(1, "供应商名称不能为空"),
      }),
    )
    .mutation(async ({ input }) => {
      /* 生效档里找这一条（开发检出 = 盘上那份，所以连续保存两次也认得自己）。 */
      const current = await readBuiltinProviders();
      const existing = current.find((entry) => entry.id === input.id);
      if (!existing) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "这条供应商不在预置基线里：只有预置供应商可以保存为预置。",
        });
      }
      const slug = input.id.startsWith("builtin:provider:")
        ? input.id.slice("builtin:provider:".length)
        : "";
      if (slug === "") {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "预置供应商 id 形态不成立。" });
      }
      /* 模型 id 一律按 slug + 名字重算：界面上改了名的那一行换一个新 id，
       * 而写进基线的永远是「基线里的这一条」，不从入参接 id。 */
      const models = input.models.map((model) => ({
        contextWindow: model.contextWindow ?? null,
        enabled: model.enabled ?? true,
        id: builtinModelId(slug, model.name),
        inputTypes: model.inputTypes ?? ["text"],
        kind: model.kind,
        maxOutputTokens: model.maxOutputTokens ?? null,
        name: model.name,
        ...(model.apiFormat === null || model.apiFormat === undefined
          ? {}
          : { apiFormat: model.apiFormat }),
        ...(model.capabilities === null || model.capabilities === undefined
          ? {}
          : { capabilities: model.capabilities }),
        ...(model.outputTypes === null || model.outputTypes === undefined
          ? {}
          : { outputTypes: model.outputTypes }),
        ...(model.reasoningLevels === null || model.reasoningLevels === undefined
          ? {}
          : { reasoningLevels: model.reasoningLevels }),
        ...(model.reasoningParamMapping === null || model.reasoningParamMapping === undefined
          ? {}
          : { reasoningParamMapping: model.reasoningParamMapping }),
      }));
      const saved = await saveBuiltinProviderPreset({
        id: builtinProviderId(slug),
        name: input.name,
        baseUrl: input.baseUrl,
        apiFormat: input.apiFormat ?? existing.apiFormat,
        models,
      });
      return { relPath: saved.relPath };
    }),

  /** 供应商总开关（#5891）：只翻 enabled，不碰其下模型行。返回全量视图。 */
  providerSetEnabled: authedProcedure
    .input(z.object({ enabled: z.boolean(), id: z.string().min(1) }))
    .mutation(async ({ input }) => {
      await llmProviderRepository.setEnabled(input.id, input.enabled);
      return readProviderState({ ensureBuiltins: false });
    }),

  /** 删除供应商及其名下模型。 */
  providerDelete: authedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ input }) => {
      if (isBuiltinProviderId(input.id)) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "预置供应商不可删除；不需要时可停用该供应商",
        });
      }
      await llmProviderRepository.delete(input.id);
      return readProviderState({ ensureBuiltins: false });
    }),

  /** 新建 / 更新供应商下的一条模型。 */
  modelSave: authedProcedure.input(modelInputSchema).mutation(async ({ input }) => {
    /* 图像 / 视频的接口端点（#3656）落**模型级适配器存档**（workshopAdapters
     * envelope 的 endpointPath 一格，#3622/#3659 的同一份存储），不另开列。
     * `null`（文本行 / 弹窗重置）= 清空该格；白名单外的值折成空串 = 按用途
     * 默认第一项（读侧 `resolveMediaEndpointPath` 统一回落）。省略 = 不动既有
     * （旧调用方不带这格）。
     *
     * endpointPath 与模型行**同一条语句**落库（#4232）：原先两段独立提交——
     * 第二段失败时模型行已是新值、端点存档仍旧值（§08 8.12② 的失败窗口）。
     * 现在读-合并-写整体在 keyed mutex 内完成（并发保存的串行化不变），
     * 合并好的整份 doc 折进 saveModel 的同一条 INSERT/UPDATE。 */
    const modelInput: Parameters<typeof remoteModelRepository.saveModel>[0] = {
      name: input.name,
      providerId: input.providerId,
      ...definedPropsOf({
        apiFormat: input.apiFormat,
        apiKey: input.apiKey,
        baseUrl: input.baseUrl,
        capabilities: input.capabilities,
        contextWindow: input.contextWindow,
        enabled: input.enabled,
        extraBody: input.extraBody,
        id: input.id,
        inputTypes: input.inputTypes,
        kind: input.kind,
        maxOutputTokens: input.maxOutputTokens,
        outputTypes: input.outputTypes,
        reasoningLevels: input.reasoningLevels,
        reasoningParamMapping: input.reasoningParamMapping,
        smartConfig: input.smartConfig,
      }),
    };
    if (input.endpointPath === undefined) {
      await remoteModelRepository.saveModel(modelInput);
      return readProviderState({ ensureBuiltins: false });
    }
    await workshopAdaptersMutex.run(input.name.trim(), async () => {
      const doc = await remoteModelRepository.getWorkshopAdaptersDoc(input.name.trim());
      const endpointPath =
        isMediaEndpointKind(input.kind) &&
        typeof input.endpointPath === "string" &&
        isMediaEndpointPath(input.kind, input.endpointPath)
          ? input.endpointPath
          : "";
      const merged = endpointPath === doc.endpointPath ? doc : { ...doc, endpointPath };
      await remoteModelRepository.saveModel(modelInput, { workshopAdapters: merged });
    });
    return readProviderState({ ensureBuiltins: false });
  }),

  /** 删除一条模型。 */
  modelDelete: authedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ input }) => {
      if (isBuiltinModelId(input.id)) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "预置模型不可删除；不需要时停用即可",
        });
      }
      await remoteModelRepository.deleteModel(input.id);
      return readProviderState({ ensureBuiltins: false });
    }),

  /** 启用 / 停用一条模型（停用的模型不下发给工坊下拉）。 */
  modelToggle: authedProcedure
    .input(z.object({ enabled: z.boolean(), id: z.string().min(1) }))
    .mutation(async ({ input }) => {
      await remoteModelRepository.setEnabled(input.id, input.enabled);
      return readProviderState({ ensureBuiltins: false });
    }),
};
