/**
 * FR-AL-04 资产「按参数一键重生成」计划（服务端）：把资产快照转成
 * 「测试模型」预填载荷，并用服务端入队同一条封装/未匹配判据
 * （`buildEncapsulatedInputs` + `describeUnmatchedInputs`）逐字段给出
 * 「快照里的值 → 将要使用的值」。
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";

import { assetRepository, taskRepository, workflowTemplateRepository } from "~/lib/core/repository";
import { logger } from "~/lib/core/logger";
import { errorText } from "~/lib/error-message";
import { DEFAULT_SIZE_PRESET_TABLE } from "~/lib/media/size-presets";
import { loadSizePresetTable } from "~/lib/media/size-preset-fs.server";
import { upperToken } from "~/lib/upper-token";
import { asRecord } from "~/lib/is-record";
import {
  getWorkflowType,
  normalizeTaskType,
  parseModesJson,
  resolveWorkflowMode,
} from "~/lib/workflow/workflow-types";
import { resolveEffectiveWorkflowIO } from "~/lib/workflow/workflow-io-effective";
import { loadModeContracts } from "~/lib/workshop/mode-contract.server";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import { buildAssetRegeneratePlan } from "~/lib/workshop/asset-regenerate";
import { authedProcedure } from "~/server/api/trpc";

async function safeModeContracts(): Promise<Array<ModeContract>> {
  try {
    return await loadModeContracts();
  } catch (error) {
    /* 契约注册表读不到时按内置契约兜底（与入队链路的回落口径一致）。 */
    logger.warn(
      { err: errorText(error, "读取模式契约失败") },
      "asset.regeneratePlan 读取模式契约失败，按内置契约兜底",
    );
    return [];
  }
}

async function safeSizeTable() {
  try {
    return await loadSizePresetTable();
  } catch (error) {
    /* 尺寸表读不到时回落编译进包的默认表（与入队链路的回落口径一致）。 */
    logger.warn(
      { err: errorText(error, "读取尺寸预设表失败") },
      "asset.regeneratePlan 读取尺寸预设表失败，按默认表兜底",
    );
    return DEFAULT_SIZE_PRESET_TABLE;
  }
}

function normalizedModeOf(value: string | null | undefined): string {
  const raw = value?.trim() ?? "";
  if (raw === "") {
    return "";
  }
  const normalized = normalizeTaskType(raw);
  return getWorkflowType(normalized) === undefined ? "" : upperToken(normalized);
}

type WorkflowTemplateRow = NonNullable<
  Awaited<ReturnType<typeof workflowTemplateRepository.findByIdForUser>>
>;
type TaskRow = NonNullable<Awaited<ReturnType<typeof taskRepository.findByIdForUser>>>;
type AssetRow = NonNullable<Awaited<ReturnType<typeof assetRepository.findOwned>>>;

function workflowIdOf(params: Record<string, unknown>): string | null {
  const raw = params["workflow"];
  return typeof raw === "string" && raw.trim() !== "" ? raw.trim() : null;
}

function templateModeOf(tpl: WorkflowTemplateRow | null): string {
  if (tpl === null) {
    return "";
  }
  return (
    resolveWorkflowMode({
      defaultMode: tpl.defaultMode,
      modes: parseModesJson(tpl.modes),
      taskType: tpl.taskType,
    }) ?? ""
  );
}

function resolveRegenerateModeOf(args: {
  asset: Pick<AssetRow, "mediaType">;
  sourceTask: TaskRow | null;
  tpl: WorkflowTemplateRow | null;
}): string {
  const fromTask = normalizedModeOf(args.sourceTask?.type);
  if (fromTask !== "") {
    return fromTask;
  }
  const fromTpl = normalizedModeOf(templateModeOf(args.tpl));
  if (fromTpl !== "") {
    return fromTpl;
  }
  return args.asset.mediaType === "video" ? "T2V" : "T2I";
}

function workflowMessageOf(workflowId: string | null, workflowFound: boolean): string | null {
  if (workflowFound) {
    return null;
  }
  if (workflowId === null) {
    return "快照没有记录工作流 id，无法定位原工作流；参数已带入测试模型，请重选模型后再生成";
  }
  return `工作流已不存在或不可用（${workflowId}）；参数已带入测试模型，请重选模型后再生成`;
}

function effectiveIoOf(tpl: WorkflowTemplateRow | null) {
  if (tpl === null) {
    return null;
  }
  return resolveEffectiveWorkflowIO({
    rawJson: tpl.rawJson,
    workflowIO: tpl.workflowIO,
  }).io;
}

async function loadRegenerateContext(
  userId: string,
  asset: AssetRow,
  params: Record<string, unknown>,
) {
  const workflowId = workflowIdOf(params);
  const [sourceTask, tpl, contracts, sizeTable] = await Promise.all([
    asset.sourceTaskId === null
      ? Promise.resolve(null)
      : taskRepository.findByIdForUser(userId, asset.sourceTaskId),
    workflowId === null
      ? Promise.resolve(null)
      : workflowTemplateRepository.findByIdForUser(userId, workflowId),
    safeModeContracts(),
    safeSizeTable(),
  ]);
  const mode = resolveRegenerateModeOf({ asset, sourceTask, tpl });
  const workflowFound = tpl !== null;
  const matchedContract = contracts.find(
    (contract) => upperToken(contract.mode) === upperToken(mode),
  );
  return {
    contractIds: matchedContract?.inputs,
    contractSizeSource: matchedContract?.sizeSource,
    contracts,
    io: effectiveIoOf(tpl),
    mode,
    paramMap: tpl?.paramMap ?? null,
    sizeTable,
    workflowFound,
    workflowId,
    workflowMessage: workflowMessageOf(workflowId, workflowFound),
    workflowName: tpl?.name ?? asset.workflowName,
  };
}

export const assetRegenerateProcedures = {
  /** 按资产保存的参数快照生成测试模型预填计划（同种子 / 换种子两份）。 */
  regeneratePlan: authedProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const asset = await assetRepository.findOwned(input.id, ctx.user.id);
      if (asset === null) {
        throw new TRPCError({ code: "NOT_FOUND", message: "资产不存在" });
      }
      const params = asRecord(asset.params) ?? {};
      return buildAssetRegeneratePlan({
        asset: {
          id: asset.id,
          mediaType: asset.mediaType,
          name: asset.name,
          negativePrompt: asset.negativePrompt,
          params: asset.params,
          prompt: asset.prompt,
          sourceTaskId: asset.sourceTaskId,
          workflowName: asset.workflowName,
        },
        context: await loadRegenerateContext(ctx.user.id, asset, params),
      });
    }),
};
