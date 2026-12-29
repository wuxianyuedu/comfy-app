"use client";

/* ── 封装工作流的执行载荷组装（`generation-client` 的拆分件）──
 *
 * 本份装「把画布上的暴露值折成一次本地生成入参」：读工作流详情（IO / 模式 /
 * 参数图 / 参考图口），加上该模式生效的契约口清单，产出 `workflowInputs` 与
 * 未落到口的 `unmatched`。工坊三个视图（ShotStudio / VideoStudio /
 * Pipeline）与封装页签的流程测试共用同一条口径。
 *
 * 同样只跑在浏览器（`vanillaApi` 走浏览器 tRPC 口），首行 `"use client"`。
 */

import { getSizePresetTable } from "~/lib/media/size-preset-store";
import { isSeedMode, toComfySeedMode, type SeedMode } from "~/lib/workflow/seed-mode";
import { resolveEntrySeedMode } from "~/lib/workflow/workflow-io-types";
import { modeUsesFirstFrame, modeUsesLastFrame } from "~/lib/workflow/workflow-exposed-params";
import { upperToken } from "~/lib/upper-token";
import { vanillaApi } from "~/trpc/vanilla";
import type { ModeContract } from "./model-mode-contract";
import {
  referenceLoaderBindingsForMode,
  referenceLoaderMax,
  referenceLoaderMountNodes,
} from "./reference-loader-binding";
import {
  buildReferenceLoaderPlan,
  mountImagePortsForNodes,
  mountReferenceCapacityOf,
} from "./reference-loader-plan";
import {
  buildEncapsulatedInputs,
  describeBlockedComboInputs,
  type WorkshopExposedValues,
} from "./workflow-encapsulation";
import type { GenerateInput } from "./generation-client-task";

export type LibraryWorkflowBuildResult = {
  input: GenerateInput;
  /** 本次实际使用的模式码（服务端默认模式，缺省回退 taskType / modes[0]）。 */
  mode: string | null;
  /** 该工作流可跑的全部模式码。 */
  modes: Array<string>;
  /** 用户给了值、但落不到任何端口的口（未连线 / 断开 / 端口已消失）。
   *  键是**契约口 id**（`prompt` / `size-width`…），不是工作流里的端口名。 */
  unmatched: Array<string>;
  /** 本次生成会用到首帧 / 尾帧图（按模式判定，供调用方决定要不要预传图）。 */
  usesFirstFrame: boolean;
  usesLastFrame: boolean;
  /** 非阻断性提醒（如角色 LoRA 槽位不足被截断）；调用方应展示给用户。 */
  warnings?: Array<string>;
};

/** 该模式**生效的那份契约**（成品配置 + 本机覆盖合并后的注册表，含作者自定义口
 *  与 seed 口四态）。注册表读不到（接口缺失 / 查询失败）→ `undefined`，调用方回落
 *  内置默认（口清单走 `derivedModeContract`，seed 四态不额外下发）—— 生成链路不因
 *  注册表不可用而阻断。 */
async function loadEffectiveContract(mode: string | null): Promise<ModeContract | undefined> {
  try {
    const rows = await vanillaApi.llm.modeContractsGet.query();
    return rows.contracts.find((c) => c.mode === upperToken(mode));
  } catch {
    return undefined;
  }
}

type WorkflowDetail = Awaited<ReturnType<typeof vanillaApi.workflow.detailFull.query>>;
type WorkflowInputs = NonNullable<GenerateInput["workflowInputs"]>;

function availableModesOf(detail: WorkflowDetail): Array<string> {
  return Array.isArray(detail.availableModes)
    ? detail.availableModes.filter((mode): mode is string => typeof mode === "string")
    : [];
}

function resolveModeForRequest(
  detail: WorkflowDetail,
  modes: Array<string>,
  requestedMode: string | null | undefined,
): string | null {
  const requested = requestedMode?.trim() ?? "";
  if (requested !== "") {
    return requested;
  }
  const fallbackMode = detail.taskType === "" ? (modes[0] ?? null) : detail.taskType;
  return detail.defaultMode ?? fallbackMode;
}

function buildGenerateInput(args: {
  cappedReferenceImages: Array<string>;
  finalInputs: WorkflowInputs;
  referenceLoaderPlan?: GenerateInput["referenceLoaderPlan"];
  values: WorkshopExposedValues;
  workflowId: string;
}): GenerateInput {
  const { values } = args;
  return {
    workflow: args.workflowId,
    ...(values.prompt === undefined ? {} : { prompt: values.prompt }),
    ...(values.negativePrompt === undefined ? {} : { negative: values.negativePrompt }),
    ...(values.firstFrame === undefined ? {} : { firstFrame: values.firstFrame }),
    ...(values.lastFrame === undefined ? {} : { lastFrame: values.lastFrame }),
    ...(values.frames === undefined ? {} : { frames: values.frames }),
    ...(args.cappedReferenceImages.length > 0
      ? { referenceImages: args.cappedReferenceImages }
      : {}),
    ...(args.finalInputs.length > 0 ? { workflowInputs: args.finalInputs } : {}),
    ...(args.referenceLoaderPlan ? { referenceLoaderPlan: args.referenceLoaderPlan } : {}),
  };
}

async function applyReferenceLoaderPlan(args: {
  detail: WorkflowDetail;
  io: NonNullable<WorkflowDetail["workflowIO"]>;
  mode: string | null;
  mountPorts: ReturnType<typeof mountImagePortsForNodes>;
  resolved: Record<string, string | null>;
  values: WorkshopExposedValues;
  workflowInputs: WorkflowInputs;
}): Promise<{
  cappedReferenceImages: Array<string>;
  finalInputs: WorkflowInputs;
  referenceLoaderPlan?: GenerateInput["referenceLoaderPlan"];
}> {
  const loaderBindings = referenceLoaderBindingsForMode(args.detail.paramMap, args.mode);
  const referenceCap = referenceLoaderMax(args.detail.paramMap);
  const rawRefs = args.values.referenceImages ?? [];
  const cappedReferenceImages = referenceCap === null ? rawRefs : rawRefs.slice(0, referenceCap);
  const hasPlanSource = Object.keys(loaderBindings).length > 0 || args.mountPorts.length > 0;
  if (!hasPlanSource || cappedReferenceImages.length === 0) {
    return { cappedReferenceImages, finalInputs: args.workflowInputs };
  }
  try {
    const { presets } = await vanillaApi.referenceLoader.presetsGet.query();
    const { plan, extraInputs } = buildReferenceLoaderPlan({
      bindings: loaderBindings,
      filenames: cappedReferenceImages,
      mountPorts: args.mountPorts,
      io: args.io,
      presets,
      resolved: args.resolved,
    });
    return {
      cappedReferenceImages,
      finalInputs:
        extraInputs.length > 0 ? [...args.workflowInputs, ...extraInputs] : args.workflowInputs,
      ...(Object.keys(plan).length > 0 ? { referenceLoaderPlan: plan } : {}),
    };
  } catch {
    /* catch-ignore: 预设清单取不到 → 不下发计划（裸 LoadImage 兜底），不阻断生成。 */
    return { cappedReferenceImages, finalInputs: args.workflowInputs };
  }
}

async function seedControlInputs(args: {
  io: NonNullable<WorkflowDetail["workflowIO"]>;
  mode: string | null;
  resolved: Record<string, string | null>;
}): Promise<WorkflowInputs> {
  const seedIoKey = args.resolved["seed"];
  const seedEntry =
    typeof seedIoKey === "string" && seedIoKey !== "" ? args.io[seedIoKey] : undefined;
  const seedNodeId = seedEntry === undefined ? undefined : seedEntry.nodeId;
  if (seedEntry === undefined || typeof seedNodeId !== "string" || seedNodeId === "") {
    return [];
  }
  const entrySeedMode = resolveEntrySeedMode(seedEntry, args.mode);
  const ownSeedMode: SeedMode | undefined = isSeedMode(entrySeedMode) ? entrySeedMode : undefined;
  const contractSeedMode = ownSeedMode ?? (await loadEffectiveContract(args.mode))?.seedMode;
  if (!isSeedMode(contractSeedMode)) {
    return [];
  }
  return [
    {
      name: "control_after_generate",
      nodeId: seedNodeId,
      value: toComfySeedMode(contractSeedMode),
    },
  ];
}

/** 用选定的工作流库工作流封装一次生成请求。
 *
 *  ISSUE #145：工坊对外只暴露「提示词 / 尺寸 / 参考图(首帧)」，其余 IO 参数
 *  一律用工作流图内的默认值。这里拉取工作流详情（含 enrich 过的 workflowIO 与
 *  作者的连线表 `paramMap`），交给 `buildEncapsulatedInputs` 按工作流的模式码
 *  组装成 `workflowInputs` 三元组 —— **落点只认作者在库里连的线**。
 *
 *  返回的 input 可直接交给 `startLocalGenerate`；没连线 / 断开的对外口会出现在
 *  `unmatched` 里（由调用方决定是否提示用户）。 */
export async function buildLibraryWorkflowInput(
  workflowId: string,
  values: WorkshopExposedValues,
  requestedMode?: string | null,
  contractIds?: ReadonlyArray<string>,
): Promise<LibraryWorkflowBuildResult> {
  const detail = await vanillaApi.workflow.detailFull.query({ id: workflowId });
  const io = detail.workflowIO;
  const modes = availableModesOf(detail);
  const mode = resolveModeForRequest(detail, modes, requestedMode);
  /* 契约读两份读数：口清单（调用方给了就用它的）与尺寸来源（模式级默认）。
   * 契约读不到时都回落 —— 不因注册表不可用阻断生成。 */
  const effectiveContract = await loadEffectiveContract(mode);
  const effectiveContractIds = contractIds ?? effectiveContract?.inputs;
  const mountPorts = mountImagePortsForNodes({
    graphImagePorts: detail.imageInputPorts,
    mountNodeIds: referenceLoaderMountNodes(detail.paramMap),
  });
  const { workflowInputs, unmatched, resolved, blocked, warnings } = buildEncapsulatedInputs({
    io,
    paramMap: detail.paramMap,
    mode,
    values,
    contractIds: effectiveContractIds,
    ...(effectiveContract?.sizeSource === undefined
      ? {}
      : { contractSizeSource: effectiveContract.sizeSource }),
    table: getSizePresetTable(),
    mountReferenceCapacity: mountReferenceCapacityOf(mountPorts),
  });
  if (blocked.length > 0) {
    throw new Error(
      `工作流校验未通过，已拦下入队，请修正后重新执行：
${describeBlockedComboInputs(blocked)}`,
    );
  }
  const [plan, seedInputs] = await Promise.all([
    applyReferenceLoaderPlan({
      detail,
      io,
      mode,
      mountPorts,
      resolved,
      values,
      workflowInputs,
    }),
    seedControlInputs({ io, mode, resolved }),
  ]);
  const input = buildGenerateInput({
    cappedReferenceImages: plan.cappedReferenceImages,
    finalInputs: [...plan.finalInputs, ...seedInputs],
    referenceLoaderPlan: plan.referenceLoaderPlan,
    values,
    workflowId,
  });
  return {
    input,
    unmatched,
    mode,
    modes,
    usesFirstFrame: modeUsesFirstFrame(mode),
    usesLastFrame: modeUsesLastFrame(mode),
    ...(warnings === undefined || warnings.length === 0 ? {} : { warnings }),
  };
}

/** 进度事件附带的节点级信息（ComfyUI progress 消息里的当前节点与步数）。 */
