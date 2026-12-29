/**
 * `workshopProcedures` —— `llm` 路由按域拆出的过程块。工坊侧的「模式契约」与「模型适配」两族
 *
 * 契约是「每种模式的统一输入」的注册表；适配是「统一输入 → 各接口字段」的映射文档。
 *
 * 过程体逐字来自拆分前那份 887 行的 `llm.ts`；入参 schema 与视图投影在
 * `./llm-schemas`，装配在 `./llm`。
 */

import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { authedProcedure } from "~/server/api/trpc";
import { definedPropsOf } from "~/server/lib/defined-props";
import { parseAdaptersDocJson, remoteModelRepository } from "~/lib/core/repository";
import { parseRemoteModeAdapters } from "~/lib/workshop/remote-model-adapter";
import {
  loadModeContractLayers,
  resetModeContractOverride,
  saveModeContractDefaults,
  saveModeContracts,
} from "~/lib/workshop/mode-contract.server";
import {
  effectiveModelAdaptersDoc,
  mergeModelAdapterDefaultDocs,
  readModelAdapterDefaultDocs,
  saveModelAdaptersAsOfficial,
} from "~/lib/workshop/model-adapter-defaults.server";
import { isDevCheckout } from "~/lib/shell/dev-checkout.server";
import { adapterSchema, modeContractsInputSchema, workshopAdaptersMutex } from "./llm-schemas";

type ModeContractInput = z.infer<typeof modeContractsInputSchema>["contracts"];

function saveableModeContracts(contracts: ModeContractInput) {
  return contracts.map((contract) => ({
    inputs: contract.inputs,
    mode: contract.mode,
    ...(contract.category === undefined ? {} : { category: contract.category }),
    ...(contract.customInputs === undefined ? {} : { customInputs: contract.customInputs }),
    ...(contract.label === undefined ? {} : { label: contract.label }),
    ...(contract.required === undefined ? {} : { required: contract.required }),
    ...(contract.seedMode === undefined ? {} : { seedMode: contract.seedMode }),
    ...(contract.sizeSource === undefined ? {} : { sizeSource: contract.sizeSource }),
  }));
}

type AdapterTestDebugRow = {
  body?: unknown;
  endpoint?: string;
  excerpt?: unknown;
  status?: number | null;
};

function errorTextOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function classifyAdapterTestError(message: string, status: number | null): string {
  if (status === 401 || status === 403 || /鉴权|unauthorized|forbidden|api key/i.test(message)) {
    return "鉴权";
  }
  if (status === 404 || /未配置|endpoint|base url|ENOTFOUND|ECONN|连接|地址/i.test(message)) {
    return "端点";
  }
  if (status === 400 || status === 422 || /请求体|字段|参数|invalid|required/i.test(message)) {
    return "请求体";
  }
  if (/未找到图片|未找到.*产物|提取|outputField|b64/i.test(message)) {
    return "产物提取";
  }
  if (status !== null && status >= 500) {
    return "响应结构";
  }
  if (/json|解析|响应结构|unexpected/i.test(message)) {
    return "响应结构";
  }
  return status === null ? "端点" : "响应结构";
}

function adapterTestOkOf(
  kind: "image" | "video",
  row: AdapterTestDebugRow | undefined,
  fallbackResponse: unknown,
  extracted: string | null,
) {
  return {
    ok: true as const,
    kind,
    endpoint: row?.endpoint ?? null,
    status: row?.status ?? null,
    requestBody: row?.body ?? null,
    response: row?.excerpt ?? fallbackResponse,
    extracted,
  };
}

function adapterTestErrorOf(error: unknown, row: AdapterTestDebugRow | undefined) {
  const message = errorTextOf(error);
  return {
    ok: false as const,
    error: message,
    errorKind: classifyAdapterTestError(message, row?.status ?? null),
    endpoint: row?.endpoint ?? null,
    status: row?.status ?? null,
    requestBody: row?.body ?? null,
    response: row?.excerpt ?? null,
  };
}

export const workshopProcedures = {
  /** 模式契约注册表：每种模式的统一输入。
   *
   *  下发**两层**：`configured` = 成品配置（项目默认基线，开发检出里现读磁盘，
   *  改了基线即生效不必重启）；`contracts` = 生效注册表（成品配置逐模式压上本机
   *  覆盖）。界面读 `contracts` 显示与编辑，读 `configured` 判「已改」——
   *  两层各给一份，省得界面自己再合一次（合的规则只有一处：`mode-contract-registry`）。
   *  项目默认那份入库 JSON 运行期只读不写（ISSUE #5001）：改它走改代码 / 提 PR。 */
  modeContractsGet: authedProcedure.query(async () => {
    const { configured, contracts } = await loadModeContractLayers();
    return { configured, contracts, devCheckout: isDevCheckout() };
  }),

  modeContractsSave: authedProcedure.input(modeContractsInputSchema).mutation(async ({ input }) => {
    // 口 id 由 isModeContractInputId 做类型守卫（zod 随之把入参窄化成契约口），
    // saveModeContracts 内部再做一次契约归一化。
    await saveModeContracts(saveableModeContracts(input.contracts));
    // 返回**保存后的生效注册表**（覆盖落盘 → 重读三层），界面据此刷新，
    // 不用再等一次查询往返。
    const { contracts } = await loadModeContractLayers();
    return { contracts };
  }),

  /** 「交回代码库」的落盘半步：把生效注册表压成基线全文写回**本机检出**的
   *  基线文件（正式包没有源码，服务端明确报错）。读取侧现读磁盘，写完即生效；
   *  返回写回后的基线与生效注册表，界面据此把「与基线不同」的读数清零。 */
  modeContractDefaultsSave: authedProcedure
    .input(modeContractsInputSchema)
    .mutation(async ({ input }) => {
      const { contracts: configured } = await saveModeContractDefaults(
        saveableModeContracts(input.contracts),
      );
      const { contracts } = await loadModeContractLayers();
      return { configured, contracts };
    }),

  /** 「还原默认」：把一个模式从本机覆盖里移除（生效值回落成品配置）。
   *  返回移除后的生效注册表与该模式的生效契约（界面直接拿它刷新草稿）。 */
  modeContractReset: authedProcedure
    .input(z.object({ mode: z.string().min(1) }))
    .mutation(async ({ input }) => {
      const { effective } = await resetModeContractOverride(input.mode);
      const { contracts } = await loadModeContractLayers();
      return { contracts, effective };
    }),

  /** 读取某条远端模型的工坊适配器存档（模型级：端点路径 + 各模式适配器）。
   *  返回的是**生效档**（ISSUE #3951）：项目默认（跟代码走的基线）与 DB 存档
   *  逐模式合并 —— 编辑器播种看到「基线 + 本机已改」，改完可另存回项目默认。 */
  workshopAdaptersGet: authedProcedure
    .input(z.object({ name: z.string().min(1) }))
    .query(async ({ input }) => {
      return effectiveModelAdaptersDoc(
        input.name,
        await remoteModelRepository.getWorkshopAdaptersDoc(input.name),
      );
    }),

  /** 保存某条远端模型的工坊适配器存档（整份覆盖；端点路径模型级共用）。
   *  端点路径**不由「模型适配」页编辑**（#3631：它已在设置页「接口端点」
   *  下拉配置）—— 入参省略这格 = 保住既有值不被冲掉；显式带上（设置侧
   *  modelSave 与旧调用方）= 原语义（trim 后整格覆盖）。 */
  workshopAdaptersSave: authedProcedure
    .input(
      z.object({
        /* 模型级端点路径（拼在条目 Base URL 后）：空 = 未配置，请求侧按
         * 产物类别推导（ISSUE #3622）。省略 = 不动既有（#3631）。 */
        endpointPath: z.string().optional(),
        name: z.string().min(1),
        adapters: z.array(adapterSchema),
      }),
    )
    .mutation(async ({ input }) => {
      const normalized = input.adapters.map((a) => ({ ...a, mode: a.mode.toUpperCase() }));
      const adapters = parseRemoteModeAdapters(normalized);
      const requestedModes = new Set<string>();
      for (const adapter of normalized) {
        const mode = adapter.mode.trim();
        if (mode) {
          requestedModes.add(mode);
        }
      }
      const savedModes = new Set(adapters.map((a) => a.mode));
      const droppedModes = [...requestedModes].filter((mode) => !savedModes.has(mode));
      if (droppedModes.length > 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `适配器保存失败：模式 ${droppedModes.join("、")} 缺少有效输入映射（每个模式至少保留一条）`,
        });
      }
      /* 读-改-写收进按模型名的互斥（ISSUE #3871）：与 modelSave 的 endpointPath
       * 合并同锁，互相不再覆盖。 */
      return workshopAdaptersMutex.run(input.name, async () => {
        const existing = await remoteModelRepository.getWorkshopAdaptersDoc(input.name);
        return remoteModelRepository.saveWorkshopAdaptersDoc(input.name, {
          endpointPath:
            input.endpointPath === undefined
              ? existing.endpointPath
              : (input.endpointPath ?? "").trim(),
          adapters,
        });
      });
    }),

  /** 「保存为官方预制」（ISSUE #5401）：把当前编辑的适配器写进入库的
   *  `model-adapter-defaults.json`，成为应用自带的官方基线（与工作流库的
   *  「官方」来源同一档 —— 随代码走、每个检出与桌包都带）。
   *
   *  与「保存适配器」（落 DB = 云端用户存档）刻意分开：这是**开发期显式动作**，
   *  只有开发检出可写（正式包大声失败，判据与出口在 `saveModelAdaptersAsOfficial`）；
   *  写完现读即生效，不必重启。写入的提示要带「随代码提交」，因为它不进用户库。
   *  端点路径与 `workshopAdaptersSave` 同口径：省略 = 取生效档现值。 */
  workshopAdaptersSaveOfficial: authedProcedure
    .input(
      z.object({
        endpointPath: z.string().optional(),
        name: z.string().min(1),
        adapters: z.array(adapterSchema),
      }),
    )
    .mutation(async ({ input }) => {
      const adapters = parseRemoteModeAdapters(
        input.adapters.map((a) => ({ ...a, mode: a.mode.toUpperCase() })),
      );
      return workshopAdaptersMutex.run(input.name, async () => {
        const effective = await effectiveModelAdaptersDoc(
          input.name,
          await remoteModelRepository.getWorkshopAdaptersDoc(input.name),
        );
        return saveModelAdaptersAsOfficial(input.name, {
          endpointPath:
            input.endpointPath === undefined
              ? effective.endpointPath
              : (input.endpointPath ?? "").trim(),
          adapters,
        });
      });
    }),

  /** #5764：预览当前适配器会发出的请求体（不实际发送到上游生图，只做解析+组装）。 */
  workshopAdaptersPreview: authedProcedure
    .input(
      z.object({
        model: z.string().min(1),
        mode: z.string().min(1),
        prompt: z.string().optional(),
        values: z.record(z.string(), z.string()).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const { previewImageRequestViaApi, previewVideoSubmitViaApi } =
        await import("~/lib/workshop/api-channel.server");
      const { isVideoMode } = await import("~/lib/workflow/workflow-exposed-params");
      const values = input.values ?? {};
      const n = (k: string) => {
        const v = values[k]?.trim() ?? "";
        const num = Number(v);
        return v !== "" && Number.isFinite(num) ? num : undefined;
      };
      const s = (k: string) => {
        const v = values[k]?.trim() ?? "";
        return v === "" ? undefined : v;
      };
      const negative = s("negative");
      const aspectRatio = s("aspect-ratio");
      const megapixels = s("megapixels");
      const resolution = s("resolution");
      const multiple = n("multiple");
      const image = s("image");
      const seed = n("seed");
      const imageRequest = {
        model: input.model,
        mode: input.mode,
        prompt: input.prompt ?? s("prompt") ?? "test",
        ...definedPropsOf({
          negative,
          aspectRatio,
          megapixels,
          resolution,
          multiple,
          image,
          seed,
        }),
      };
      try {
        const row = isVideoMode(input.mode)
          ? await previewVideoSubmitViaApi({
              model: input.model,
              mode: input.mode,
              prompt: input.prompt ?? s("prompt") ?? "test",
              negative: s("negative"),
              imageDataUrl: s("first-frame") ?? s("image"),
              duration: n("duration"),
              seed: n("seed"),
            })
          : await previewImageRequestViaApi(imageRequest);
        return { ok: true as const, row };
      } catch (error) {
        return {
          ok: false as const,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }),

  /** #5764：真实测试当前适配器（发一次最小请求，不写历史/不落正式产物）。 */
  workshopAdaptersTest: authedProcedure
    .input(
      z.object({
        model: z.string().min(1),
        mode: z.string().min(1),
        prompt: z.string().optional(),
        values: z.record(z.string(), z.string()).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const { generateImageViaApi, submitVideoViaApi } =
        await import("~/lib/workshop/api-channel.server");
      const { isVideoMode } = await import("~/lib/workflow/workflow-exposed-params");
      const values = input.values ?? {};
      const n = (k: string) => {
        const v = values[k]?.trim() ?? "";
        const num = Number(v);
        return v !== "" && Number.isFinite(num) ? num : undefined;
      };
      const s = (k: string) => {
        const v = values[k]?.trim() ?? "";
        return v === "" ? undefined : v;
      };
      const debugRows: Array<{
        body?: unknown;
        endpoint?: string;
        excerpt?: unknown;
        status?: number | null;
      }> = [];
      const prompt = input.prompt ?? s("prompt") ?? "test";
      const negative = s("negative");
      const aspectRatio = s("aspect-ratio");
      const megapixels = s("megapixels");
      const resolution = s("resolution");
      const multiple = n("multiple");
      const image = s("image");
      const seed = n("seed");
      const imageRequest = {
        model: input.model,
        mode: input.mode,
        prompt,
        ...definedPropsOf({
          negative,
          aspectRatio,
          megapixels,
          resolution,
          multiple,
          image,
          seed,
        }),
      };
      try {
        if (isVideoMode(input.mode)) {
          const res = await submitVideoViaApi(
            {
              model: input.model,
              mode: input.mode,
              prompt,
              negative: s("negative"),
              imageDataUrl: s("first-frame") ?? s("image"),
              duration: n("duration"),
              seed: n("seed"),
            },
            { debug: (row) => debugRows.push(row) },
          );
          return adapterTestOkOf(
            "video",
            debugRows.at(-1),
            res,
            res.url ?? res.remoteTaskId ?? null,
          );
        }
        const url = await generateImageViaApi(imageRequest, {
          debug: (row) => debugRows.push(row),
        });
        return adapterTestOkOf("image", debugRows.at(-1), null, url);
      } catch (error) {
        return adapterTestErrorOf(error, debugRows.at(-1));
      }
    }),

  /** 各模型的适配器概览（哪些模型配了、各配了几个模式）——「模型适配」页
   *  的模型清单标「已配」用，免得逐模型拉全量存档。按**生效档**数（#3951）：
   *  项目默认（跟代码走）里配了的模型同样标「已配」—— 生成链路真的会用到它。 */
  workshopAdaptersSummary: authedProcedure.query(async () => {
    const rows = await remoteModelRepository.list();
    /* 基线是同一份 JSON：一次读盘后逐模型只做内存合并（#5199）。原先每行
     * effectiveModelAdaptersDoc 都现读一次盘，模型数 = 完整读盘往返次数；
     * 合并本身零 IO，结果按 rows 原序拼回，归因仍靠模型名。 */
    const defaults = await readModelAdapterDefaultDocs();
    /* 来源两档（ISSUE #5401，与工作流库「官方 / 云端」同一口径）：official =
     * 入库基线里配了（跟代码走）；cloud = 本机 DB 存档里配了。生效档是两者
     * 逐模式合并的结果，这里把两个来源分别下发，界面才能标出「这条适配器来自
     * 哪一格」—— 此前只有「已配」一个总标，看不出官方预制在不在。 */
    const models: Array<{
      cloud: boolean;
      modes: Array<string>;
      name: string;
      official: boolean;
    }> = [];
    for (const row of rows) {
      const dbDoc = parseAdaptersDocJson(row.workshopAdapters);
      const doc = mergeModelAdapterDefaultDocs(row.name, dbDoc, defaults);
      if (doc.adapters.length > 0) {
        models.push({
          cloud: dbDoc.adapters.length > 0,
          modes: doc.adapters.map((a) => a.mode),
          name: row.name,
          official: (defaults[row.name]?.adapters.length ?? 0) > 0,
        });
      }
    }
    /* 官方预制（跟代码走）只在开发检出可写：正式包没有源码基线，界面据此
     * 藏起那颗按钮（ISSUE #5401）。判据与写入侧同一条 isDevCheckout，不各写一份。 */
    return { models, officialEditable: isDevCheckout() };
  }),
};
