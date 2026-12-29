import { z } from "zod";
import { remoteModelEntrySchema } from "~/lib/llm/remote-model-schema";
import {
  LLM_API_FORMATS,
  MODEL_CAPABILITIES,
  MODEL_INPUT_TYPES,
  MODEL_OUTPUT_TYPES,
  isMediaEndpointKind,
  resolveApiFormat,
  resolveMediaEndpointPath,
} from "~/lib/llm/provider-types";
import { EXTRA_BODY_TEXT_MAX, isExtraBodyJsonObject } from "~/lib/llm/extra-body";
import { isBuiltinModelId, isBuiltinProviderId } from "~/lib/llm/builtin-providers";
import { ensureBuiltinProviders } from "~/lib/llm/builtin-providers.server";
import { isHttpUrl } from "~/lib/url-scheme";
import {
  llmProviderRepository,
  parseAdaptersDocJson,
  remoteModelRepository,
} from "~/lib/core/repository";
import type { LlmProvider, RemoteModel } from "~/server/db/schema";
import { isCustomContractInputId, isModeContractInputId } from "~/lib/workshop/model-mode-contract";
import { isSeedMode } from "~/lib/workflow/seed-mode";
import { isSizeSource } from "~/lib/workflow/workflow-size-source";
import { WORKSHOP_INPUT_TYPES } from "~/lib/workshop/remote-model-adapter";
import { KeyedAsyncMutex } from "~/lib/async/async-mutex";
import { isDevCheckout } from "~/lib/shell/dev-checkout.server";

/* workshopAdapters 文档的「读整份 → 合并 → 整份写回」按模型名串行化（ISSUE #3871）：
 * 「接口端点」（modelSave）与「模型适配」（workshopAdaptersSave）两处都基于各自
 * 读到的旧 doc 整份覆盖，并发保存时后写者把先写者的字段抹掉。写入方全在本进程，
 * 进程内互斥即可闭合；读-改-写三步都在锁内，慢 IO 不在其中。 */

export const workshopAdaptersMutex = new KeyedAsyncMutex();

/** 适配器输入行：统一输入类型 → 请求体字段名 */
export const adapterInputSchema = z.object({
  /* zod v4 的 `z.enum` 带 `const T extends readonly string[]`：直接吃同一份
   * 词表派生的数组即可，字面量联合原样保留，无需断言成元组。 */
  type: z.enum(WORKSHOP_INPUT_TYPES.map((t) => t.type)),
  field: z.string().min(1),
});
/* 端点路径不在适配器行里（ISSUE #3622）：它是模型本身的配置、与模式无关，
 * 存档升成模型级 envelope（workshopAdaptersSave 的入参带 endpointPath 一格，
 * 所有模式共用）。 */
export const adapterSchema = z.object({
  /* 固定值字段（#3590/#5765）：每次请求原样带上的键值；value 保留 JSON 类型。 */
  constants: z
    .array(
      z.object({
        field: z.string().min(1),
        value: z.union([
          z.string(),
          z.number(),
          z.boolean(),
          z.null(),
          z.array(z.unknown()),
          z.record(z.string(), z.unknown()),
        ]),
      }),
    )
    .optional(),
  mode: z.string().min(1),
  inputs: z.array(adapterInputSchema).min(1),
  outputField: z.string().optional(),
});

/** 合法的任务类型 key（用于温度覆盖）。与 `TASK_TYPES`（~/lib/llm/types.ts）对齐——
 *  这里是「写入侧」白名单，漏了某个 key 的症状是：设置页能显示该档（读侧遍历
 *  TASK_TYPES）、保存时却被 zod 拒成 BAD_REQUEST。 */
/* SAFETY: 类型断言已复核 */
export const taskTypeKeys = ["txt2img", "img2video", "chat", "code", "creative", "review"] as const;

/** 候选模型条目：兼容旧纯名字字符串与新对象（远端条目可带独立接口 / 密钥）。
 *  对象那一半的形状**不在这里定义** —— 它与弹窗草稿写回的那一枚条目是同一份
 *  真相（`~/lib/llm/remote-model-schema` 的 `remoteModelEntrySchema`，含 `kind`
 *  的词表）。在这里再抄一份行内枚举，就是「弹窗能选、服务端不认」那种漂移的起点。 */
export const extraModelsSchema = z.array(z.union([z.string(), remoteModelEntrySchema]));

/** 供应商入参（#3501）：Base URL 必须是 http/https（与 configSave 同一判据）。
 *  `apiKey` 三态：缺键 = 不动既有、`null`/空白 = 清空、非空串 = 写入新值。
 *  `apiFormat` 自 #3517 起下移到模型级，这里省略 = 不动既有（历史供应商的协议
 *  不该被一次「改个名字」的保存改回默认）。 */
export const providerInputSchema = z.object({
  apiFormat: z.enum(LLM_API_FORMATS).optional(),
  apiKey: z.string().nullish(),
  baseUrl: z.string().refine(isHttpUrl, { message: "Base URL 必须为 http/https" }),
  id: z.string().min(1).optional(),
  name: z.string().trim().min(1, "供应商名称不能为空"),
});

/** 模型入参（#3501）：窗口 / 输出上限必须是正整数（0 与负数在上游都无意义）。
 *  `apiFormat` 是模型级接口格式（#3517）：省略 = 跟随供应商（历史行）。 */
export const modelInputSchema = z.object({
  apiFormat: z.enum(LLM_API_FORMATS).nullish(),
  apiKey: z.string().nullish(),
  /* 与供应商级 / configSave 级同一校验（#4049）：模型行的坏 baseUrl 会在运行期
   * 按「模型级 → 供应商级」覆盖好值。空值放行（nullish = 未配置 / 清空）。 */
  baseUrl: z.string().refine(isHttpUrl, { message: "Base URL 必须为 http/https" }).nullish(),
  capabilities: z.array(z.enum(MODEL_CAPABILITIES)).nullish(),
  contextWindow: z.number().int().positive().nullish(),
  /** 图像 / 视频模型的接口端点动作路径（#3656）：写侧按行用途白名单收窄。 */
  endpointPath: z.string().nullish(),
  enabled: z.boolean().optional(),
  id: z.string().min(1).optional(),
  inputTypes: z.array(z.enum(MODEL_INPUT_TYPES)).nullish(),
  outputTypes: z.array(z.enum(MODEL_OUTPUT_TYPES)).nullish(),
  kind: z.enum(["chat", "image", "video"]).optional(),
  maxOutputTokens: z.number().int().positive().nullish(),
  name: z.string().trim().min(1, "模型名称不能为空"),
  /** 额外请求体字段（#3626）：raw JSON 对象文本；空串 = 合法（未配置、不发送）。
   *  与客户端 `validateModelForm` 同一判据（~/lib/llm/extra-body）。 */
  extraBody: z
    .string()
    .trim()
    .max(EXTRA_BODY_TEXT_MAX, `额外请求体字段超过 ${EXTRA_BODY_TEXT_MAX} 字符`)
    .refine(isExtraBodyJsonObject, {
      message: '额外请求体字段必须是 JSON 对象（如 {"response_format":{"type":"json_object"}}）',
    })
    .nullish(),
  providerId: z.string().min(1),
  reasoningLevels: z.array(z.string()).nullish(),
  reasoningParamMapping: z
    .object({ param: z.string(), values: z.record(z.string(), z.string()) })
    .nullish(),
  smartConfig: z.boolean().optional(),
});

/** 供应商下发给客户端的形状：密钥只报「有没有配」。 */
export function providerView(p: LlmProvider) {
  return {
    id: p.id,
    name: p.name,
    baseUrl: p.baseUrl,
    apiFormat: p.apiFormat,
    /** 供应商总开关（#5891）：关掉后其下模型不进测试候选与工坊下拉。 */
    enabled: p.enabled,
    hasApiKey: typeof p.apiKey === "string" && p.apiKey !== "",
    /** 代码库预置（ISSUE #5660）：稳定 id 前缀判定，不新增数据库列。 */
    builtIn: isBuiltinProviderId(p.id),
  };
}

/** 模型下发给客户端的形状：密钥只报「有没有配」（供应商级密钥不在这里重复报）。
 *  `apiFormat` 下发的是**生效值**（模型自己的 → 供应商默认 → chat-completions）：
 *  设置页的模型行与编辑弹窗都按它显示，不再各自回落一次。
 *  指向已删除供应商的行 `find` 自然取不到，格式回落默认值，不因一条孤儿行报错。
 *  `endpointPath`（#3656）同口径，来源是模型级适配器存档（`workshopAdapters`
 *  envelope 的模型级端点一格，#3622/#3659）：图像 / 视频行下发生效值（存档值
 *  按用途白名单收窄 → 缺省回落用途默认第一项），文本行恒 null。 */
export function modelView(m: RemoteModel, providers: ReadonlyArray<LlmProvider>) {
  const provider = providers.find((p) => p.id === m.providerId);
  const doc = parseAdaptersDocJson(m.workshopAdapters);
  return {
    id: m.id,
    providerId: m.providerId,
    name: m.name,
    kind: m.kind,
    enabled: m.enabled,
    builtIn: isBuiltinModelId(m.id),
    baseUrl: m.baseUrl,
    apiFormat: resolveApiFormat(m.apiFormat, provider?.apiFormat),
    endpointPath: isMediaEndpointKind(m.kind)
      ? resolveMediaEndpointPath(m.kind, doc.endpointPath)
      : null,
    hasApiKey: typeof m.apiKey === "string" && m.apiKey !== "",
    contextWindow: m.contextWindow,
    maxOutputTokens: m.maxOutputTokens,
    inputTypes: m.inputTypes,
    outputTypes: m.outputTypes,
    capabilities: m.capabilities,
    reasoningLevels: m.reasoningLevels,
    reasoningParamMapping: m.reasoningParamMapping,
    smartConfig: m.smartConfig,
    /* 额外请求体字段（#3626）：原文下发（raw JSON 对象文本），弹窗原样回填；
     * 读取端（运行时）各自按需解析，坏行按「未配置」处理。 */
    extraBody: m.extraBody ?? "",
  };
}

/** 供应商 + 模型全量视图（每条写操作都回这一份，前端不必自己拼状态）。
 *
 *  `ensureBuiltins` 只在 `providersGet`（读）那一跳默认打开（ISSUE #5660）：写操作
 *  返回状态时不重复补种，既少几条 INSERT，也让写路径的返回值只反映用户配置。
 *  界面每次写操作之后都会 refetch `providersGet`，补种仍会发生。 */
export async function readProviderState(options: { ensureBuiltins?: boolean } = {}) {
  /* 历史遗留模型先归入默认供应商：这一步幂等，且必须在 list 之前 ——
   * 否则首次打开设置页会看到一组「无主」模型，用户不知道该挂到哪个供应商下。
   * 也必须排在预置补种**之前**：迁移会取「已有供应商里的第一个」当默认供应商，
   * 预置先落库的话孤儿模型会被挂到 Agnes 名下（而不是「默认供应商」）。 */
  await llmProviderRepository.ensureLegacyProvider();
  if (options.ensureBuiltins !== false) {
    await ensureBuiltinProviders();
  }
  const [providers, models] = await Promise.all([
    llmProviderRepository.list(),
    remoteModelRepository.list(),
  ]);
  return {
    providers: providers.map(providerView),
    models: models.map((m) => modelView(m, providers)),
    /* 「保存为预置」只在开发检出可写（ISSUE #5880）：正式包没有源码基线，
     * 界面据此藏起那颗按钮。判据与写入侧同一条 isDevCheckout，不各写一份。 */
    presetEditable: isDevCheckout(),
  };
}

/** 一条模式契约的入参形状（本机保存与「保存为项目默认」共用同一份，ISSUE #3396）。
 *  口 id 由 isModeContractInputId 做类型守卫（zod 随之把入参窄化成契约口）；
 *  写入侧各自的归一化（`parseModeContracts`）再做一次。
 *
 *  **没有「输出类别」这一格**（ISSUE #4072）：模式已按类别区分，再让用户挑一次
 *  是重复选择。zod 默认剥掉未声明的键 ⇒ 存量客户端仍带着 `output` 提交也不会
 *  被打回，落盘时那一格也不再进契约（归一化侧同口径）。 */
export const modeContractsInputSchema = z.object({
  contracts: z.array(
    z.object({
      mode: z
        .string()
        .min(1)
        .regex(/^[A-Za-z][A-Za-z0-9_-]*$/, "模式码须以字母开头，只含字母 / 数字 / _ / -"),
      /** 中文展示名（改名 / 新建模式时写入；缺省回落工作流类型表）。 */
      label: z.string().trim().min(1).max(40).optional(),
      /** 模式所属类别（新建模式必填；缺省回落工作流类型表）。 */
      category: z.enum(["image", "video", "audio"]).optional(),
      // 契约口是工坊对用户的统一口径（尺寸 / 参考图…），**不是**适配器侧的
      // 输入类型（aspect-ratio / megapixels…）。曾误用 WORKSHOP_INPUT_TYPES
      // 校验，保存含「尺寸」的契约直接被 zod 打回（Invalid option …）。
      inputs: z
        .array(
          z.string().refine(isModeContractInputId, {
            message:
              "契约口必须是 prompt|negative|size|duration|reference-image|first-frame|last-frame（第 2 张起的参考图带序号，如 reference-image-2）、或自定义口 custom-text-1 / custom-image-2 / custom-number-3",
          }),
        )
        .min(1),
      /* 该模式的必备口（缺了它这条流在工坊里驱动不起来）。缺省 =
       * 没配过 → 由 requiredInputsFor 回落内置默认（提示词）。 */
      required: z.array(z.string().refine(isModeContractInputId)).optional(),
      /* seed 口的「控件后行为」四态（ISSUE #6514）：合法值之一才收。没有 seed 口时
       * 带上它由归一化侧（`parseModeContracts`）丢弃，入参这里只把词表卡死。 */
      seedMode: z
        .string()
        .refine(isSeedMode, { message: "seedMode 必须是 fixed|increment|decrement|random 之一" })
        .optional(),
      /* 尺寸来源（模式级默认）：本模式的生成尺寸由哪张输入图决定。词表与
       *  `~/lib/workflow/workflow-size-source` 同一份；来源口不在 inputs 里由
       *  归一化侧（`parseModeContracts`）丢弃，入参这里只把词表卡死。 */
      sizeSource: z
        .string()
        .refine(isSizeSource, {
          message: "sizeSource 必须是 first-frame|last-frame|reference-image 之一",
        })
        .optional(),
      /* 作者自定义的口：名字由作者填，类型是「简单类型」之一（决定工坊
       *  控件形态与它接受哪一族端口）。归一化（丢弃无定义的口）在
       *  `parseModeContracts` 里再做一次。 */
      customInputs: z
        .array(
          z.object({
            id: z.string().refine(isCustomContractInputId, {
              message: "自定义口 id 形如 custom-text-1 / custom-image-2",
            }),
            label: z.string().min(1),
            kind: z.enum(["text", "image", "number"]),
          }),
        )
        .optional(),
    }),
  ),
});
