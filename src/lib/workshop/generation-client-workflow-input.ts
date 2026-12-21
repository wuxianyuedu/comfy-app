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
  /** 指定模式（缺省 = 工作流的默认模式）。
   *
   *  多模式工作流（文生图 / 图生图…）在**封装页签的流程测试**里要能逐个模式跑：
   *  两个模式的契约口与落点通常不同，只能测默认模式等于只能验一条链路。工坊
   *  正跑生成时仍走缺省口径（用工作流的默认模式）。 */
  requestedMode?: string | null,
  /** 该模式**生效的契约口清单**（`modeContractEntries(...)` 的 id）。
   *
   *  不传时按内置默认契约组载荷 —— 作者在「模式契约」里新增的自定义口不在
   *  其中，给它的值就落不下去（如实进 `unmatched`，不静默丢）。能拿到契约
   *  注册表的调用方（封装页签的流程测试）必须传。 */
  contractIds?: ReadonlyArray<string>,
): Promise<LibraryWorkflowBuildResult> {
  const detail = await vanillaApi.workflow.detailFull.query({ id: workflowId });
  const io = detail.workflowIO;
  const modes = Array.isArray(detail.availableModes)
    ? detail.availableModes.filter((mode): mode is string => typeof mode === "string")
    : [];
  /* `taskType` 是必填列（可能为空串）：空串时再回落到首个可选模式 —— 用显式
   * 空串判，不用 `??`，那是「值为 null」的口径，套在字符串上判不出东西。 */
  const fallbackMode = detail.taskType === "" ? (modes[0] ?? null) : detail.taskType;
  const mode =
    requestedMode !== null && requestedMode !== undefined && requestedMode.trim() !== ""
      ? requestedMode
      : (detail.defaultMode ?? fallbackMode);
  /* 契约口清单（#4355）：调用方没点名时取**生效注册表**（成品配置 + 本机覆盖，
   * 含作者自定义口）里该模式那一条 —— 作者在模式契约里改过的口径（如加参考图
   * 槽）在工坊链路真的生效；注册表读不到时回落内置默认契约（不阻断生成）。
   * 封装页签的流程测试仍以显式入参优先。 */
  const effectiveContractIds = contractIds ?? (await loadEffectiveContract(mode))?.inputs;
  /* 参考图挂载节点（ISSUE #4534 / #4856）：按 image_0..N 规律展开出的参考图口
   * （按槽位序）——作者没连线的槽位自动接线到这些口上，不必逐口手连。
   * 先于封装计算：挂载容量要参与「参考图丢失」的补报判定（超出契约口数但仍在
   * 挂载容量内的参考图不算丢，见 buildEncapsulatedInputs 的 mountReferenceCapacity）。 */
  const mountPorts = mountImagePortsForNodes({
    graphImagePorts: detail.imageInputPorts,
    mountNodeIds: referenceLoaderMountNodes(detail.paramMap),
  });
  const { workflowInputs, unmatched, resolved, blocked } = buildEncapsulatedInputs({
    io,
    paramMap: detail.paramMap,
    mode,
    values,
    contractIds: effectiveContractIds,
    /* 宽高按**本机生效的那份**尺寸表算（ISSUE #3972）：设置里改过的表要真的
     * 改变下发给 ComfyUI 的宽高，而不是只改界面显示。水合前的快照是默认表，
     * 与旧行为一致（不劣化）。 */
    table: getSizePresetTable(),
    mountReferenceCapacity: mountReferenceCapacityOf(mountPorts),
  });
  /* 尺寸比例口的候选列表拿不到（object_info 不可达且两层缓存都没有）：拦下入队
   * —— 发一个猜出来的短标签（"16:9"）必被服务端校验拒收（表现为「工作流校验
   * 未通过」），把这种必错提交挡在创建任务行之前，文案对齐现有校验失败格式。 */
  if (blocked.length > 0) {
    throw new Error(
      `工作流校验未通过，已拦下入队，请修正后重新执行：\n${describeBlockedComboInputs(blocked)}`,
    );
  }
  /* 参考图装载计划（#4376）：绑定了装载预设 / 追加端口的参考图槽位，把文件名
   * 扇出到全部目标端口，并给执行期下发「端点 → 预设」计划（计划随任务行自含）。
   * 预设清单现取一次（清单很小）；取不到 → 不下发计划，相关入口回落裸
   * LoadImage（与契约注册表取不到时回落内置契约同一口径，不阻断生成）。 */
  let finalInputs = workflowInputs;
  let referenceLoaderPlan: GenerateInput["referenceLoaderPlan"];
  const loaderBindings = referenceLoaderBindingsForMode(detail.paramMap, mode);
  /* 参考图上限（ISSUE #4537）：装载计划的文件名与组载荷同一份截断口径——
   * 超出上限的参考图不参与装载。 */
  const referenceCap = referenceLoaderMax(detail.paramMap);
  const cappedReferenceImages =
    referenceCap === null
      ? (values.referenceImages ?? [])
      : (values.referenceImages ?? []).slice(0, referenceCap);
  if (
    (Object.keys(loaderBindings).length > 0 || mountPorts.length > 0) &&
    cappedReferenceImages.length > 0
  ) {
    try {
      const { presets } = await vanillaApi.referenceLoader.presetsGet.query();
      const { plan, extraInputs } = buildReferenceLoaderPlan({
        bindings: loaderBindings,
        filenames: cappedReferenceImages,
        /* 挂载口常落在未暴露的张量口上（#4405）：mountImagePortsForNodes
         * 已按全图图片族连线口现收，按对象传入，本层不再查暴露面。 */
        mountPorts,
        io,
        presets,
        resolved,
      });
      if (extraInputs.length > 0) {
        finalInputs = [...workflowInputs, ...extraInputs];
      }
      if (Object.keys(plan).length > 0) {
        referenceLoaderPlan = plan;
      }
    } catch {
      /* catch-ignore: 预设清单取不到 → 不下发计划（裸 LoadImage 兜底），不阻断生成。 */
    }
  }
  /* seed「控件后行为」四态 → `control_after_generate`（ISSUE #6514）。工坊 / 测试模型
   * 这条本地通道此前只下发 seed 值、从不下发 control_after_generate。现在按两级口径补上：
   *   ① 工作流 IO 里作者给这一 seed 口自己配了 seedMode、或原图自带
   *      control_after_generate（defaultSeedMode）→ 以工作流为准；
   *   ② 否则取该模式**生效契约**的 seedMode（契约级默认，默认 random）。
   * 只有当 seed 口确实连到了某个节点（`resolved.seed` → io 里的 nodeId）时才下发，
   * 且值合法才发；读不到契约 / 没连 seed 口 / 四态非法 → 不发（沿用工作流图内自带的
   * control_after_generate，不阻断生成）。落点由执行侧 `applyRawOverrides` 写进 seed 后
   * 的哨兵槽，与画布 / 库预览的 `seedModeOverrides` 同一份折算（`toComfySeedMode`）。 */
  const seedIoKey = resolved.seed;
  const seedEntry = typeof seedIoKey === "string" && seedIoKey !== "" ? io[seedIoKey] : undefined;
  const seedNodeId = seedEntry === undefined ? undefined : seedEntry.nodeId;
  if (seedEntry !== undefined && typeof seedNodeId === "string" && seedNodeId !== "") {
    const entrySeedMode = resolveEntrySeedMode(seedEntry, mode);
    const ownSeedMode: SeedMode | undefined = isSeedMode(entrySeedMode) ? entrySeedMode : undefined;
    const contractSeedMode = ownSeedMode ?? (await loadEffectiveContract(mode))?.seedMode;
    if (isSeedMode(contractSeedMode)) {
      finalInputs = [
        ...finalInputs,
        {
          name: "control_after_generate",
          nodeId: seedNodeId,
          value: toComfySeedMode(contractSeedMode),
        },
      ];
    }
  }
  /* 尺寸**不**再带 `size`（"WxH"）兼容字段：尺寸只以「比例 + 分辨率」或
   *  「比例 + 百万像素 + 倍数」表达，逐端口落进 `workflowInputs`；
   *  目标工作流要 width/height 时由封装层按场景尺寸表现算（见
   *  `buildEncapsulatedInputs`）。历史里那一串 "768x1024" 就是这条兼容字段。 */
  const input: GenerateInput = {
    workflow: workflowId,
    ...(values.prompt === undefined ? {} : { prompt: values.prompt }),
    ...(values.negativePrompt === undefined ? {} : { negative: values.negativePrompt }),
    ...(values.firstFrame === undefined ? {} : { firstFrame: values.firstFrame }),
    ...(values.lastFrame === undefined ? {} : { lastFrame: values.lastFrame }),
    // 视频时长：帧数走内置字段，秒数由 workflowInputs 里的时长口落下去。
    ...(values.frames === undefined ? {} : { frames: values.frames }),
    /* 参考图清单随任务落库（ISSUE #4910）：任务行 `referenceImages` 列与
     * `params.referenceImages` 都由它来 —— 历史详情的参考图墙、工坊参数的
     * 参考图口都读这两处。此前只把文件名折进 workflowInputs 的 pin 值，
     * 这份清单没进入参，详情里参考图永远是「未提供」。画布通路
     * （generate-payload 的 collectReferenceImages）一直带，这里补齐工作流库 /
     * 工坊通路；与装载计划同一份截断口径（cappedReferenceImages）。 */
    ...(cappedReferenceImages.length > 0 ? { referenceImages: cappedReferenceImages } : {}),
    ...(finalInputs.length > 0 ? { workflowInputs: finalInputs } : {}),
    ...(referenceLoaderPlan ? { referenceLoaderPlan } : {}),
  };
  return {
    input,
    unmatched,
    mode,
    modes,
    usesFirstFrame: modeUsesFirstFrame(mode),
    usesLastFrame: modeUsesLastFrame(mode),
  };
}

/** 进度事件附带的节点级信息（ComfyUI progress 消息里的当前节点与步数）。 */
