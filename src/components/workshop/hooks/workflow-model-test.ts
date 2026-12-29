/* sequential-await: 顺序依赖：逐张上传，失败不拖垮整批 */
// ── 「测试模型能力」本地工作流通道（#4080 评论 4）──────────────────────────
// 工作流提供的图片/视频模型（工作流库条目）也进测试页：选中后不走 API 中继，
// 而是走**工坊同款本地通道**（buildLibraryWorkflowInput 封装 → generate.generate
// 入队 → SSE 观察任务流）。本模块只放这一次测试的执行编排（无 React 状态）；
// 表单状态与候选派生仍在 use-model-test（第②层）。
// 与工坊生成（use-workshop-generation / VideoStudio）的分工：那边把结果回写
// 镜头/草稿，这里把结果交给测试页的产物区 —— 封装、上传、观察、取消的口径
// 全部复用同一批既有出口，不另写第二套。

import {
  buildLibraryWorkflowInput,
  cancelLocalTask,
  fetchTaskSnapshot,
  LOCAL_TASK_TIMEOUT_MS,
  prepareLocalInputImage,
  startLocalGenerate,
  watchTask,
  type GenerateInput,
  type RelayDebugSink,
  type TaskLogEntry,
  type WorkshopWorkflowOption,
} from "~/lib/workshop/generation-client";
import { debugBodyOf, type ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import { isWantedOutput } from "~/lib/workshop/output-filter";
import { sceneFromMode } from "~/lib/media/size-presets";
import {
  pruneEmptyExposedValues,
  describeUnmatchedInputs,
  type WorkshopExposedValues,
} from "~/lib/workshop/workflow-encapsulation";
import { withTimeoutResult } from "~/lib/with-timeout";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";

import { isSeedLike } from "~/components/ui/seed-mode-button";
import {
  fromComfySeedMode,
  isSeedMode,
  toComfySeedMode,
  type SeedMode,
} from "~/lib/workflow/seed-mode";

import {
  numericValue,
  SEED_MODE_VALUE_KEY,
  seedValue,
  workflowSupportsMode,
  type ModelTestValues,
} from "../model-test-config";
import { buildNativeWorkflowInputs, missingNativeRequiredLabels } from "../model-test-native";
import { sizeValuesToSpec } from "../model-test-size";

/** 一次本地工作流测试的产物（与测试页既有产物形状对齐：图片 / 视频 URL）。
 *  另带回本次**实际用的 seed**（执行侧落库的真实值）与**实际生效的四态**，供运行
 *  记录如实显示（ISSUE #6602）：随机 / 递增 / 递减 时真实 seed 与输入值不同，四态
 *  取下发到 seed 节点的 `control_after_generate` 反解值；拿不到则留空由记录侧回落。 */
export type WorkflowTestResult = {
  actualSeed?: string;
  kind: "image" | "video";
  seedMode?: SeedMode;
  url: string;
};

/** workflowInputs 的单项形状（对齐 workflowInputSchema）。 */
type WorkflowInputEntry = { name: string; nodeId: string; value?: unknown };

/** 从最终下发的 workflowInputs 反解「本次实际生效的四态」：读 seed 节点上的
 *  `control_after_generate` 值经 `fromComfySeedMode` 折回前端词表。没落这一格
 *  （工作流没连 seed 口 / 沿图内默认）→ `undefined`，记录侧据此判「未显式设定」。 */
export function readSentSeedMode(
  inputs: Array<WorkflowInputEntry> | undefined,
): SeedMode | undefined {
  const cag = inputs?.find((i) => i.name === "control_after_generate");
  return cag === undefined ? undefined : fromComfySeedMode(cag.value);
}

/** 把用户选的 seed「控件后行为」四态覆盖到封装已落好的 control_after_generate 落点（#6458）。
 *  落点优先取已有 cag 项（build 已按条目 / 契约连到 seed 节点），其次取 seed 值项；两者都没有
 *  （工作流没连 seed 口）时原样返回，不臆造落点。非法 / 未选四态同样原样返回。 */
export function applySeedModeOverride(
  inputs: Array<WorkflowInputEntry> | undefined,
  rawSeedMode: string | undefined,
): Array<WorkflowInputEntry> | undefined {
  if (!isSeedMode(rawSeedMode) || inputs === undefined) {
    return inputs;
  }
  const seedNode =
    inputs.find((i) => i.name === "control_after_generate") ??
    inputs.find((i) => isSeedLike({ name: i.name }));
  if (seedNode === undefined) {
    return inputs;
  }
  return [
    ...inputs.filter((i) => i.name !== "control_after_generate"),
    {
      name: "control_after_generate",
      nodeId: seedNode.nodeId,
      value: toComfySeedMode(rawSeedMode),
    },
  ];
}

function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

/** 参考图 / 首帧都是 data URL，本地通道的图片口吃**已上传文件名** —— 逐张经
 *  prepareLocalInputImage 传进 ComfyUI 输入目录（与定妆照参考图同一通道）。
 *  单张失败不拖垮整次生成：跳过并计数，由调用方决定是否提示（规范 10 §10.3.1）。 */
async function uploadToLocalInputs(
  targets: ReadonlyArray<string>,
  signal: AbortSignal,
): Promise<{ failedCount: number; failedIndexes: Array<number>; files: Array<string> }> {
  const files: Array<string> = [];
  const failedIndexes: Array<number> = [];
  for (const [index, url] of targets.entries()) {
    if (isAborted(signal)) {
      throw new Error("已取消生成");
    }
    try {
      const filename = await prepareLocalInputImage(url);
      files.push(filename);
    } catch {
      if (isAborted(signal)) {
        throw new Error("已取消生成");
      }
      failedIndexes.push(index);
    }
  }
  return { failedCount: failedIndexes.length, failedIndexes, files };
}

type WorkflowModelTestArgs = {
  /** 当前模式**生效的契约口清单**（ModeContract.inputs）：作者自定义口要真的
   *  落下去必须传（见 buildLibraryWorkflowInput 的 contractIds）。 */
  contractIds?: ReadonlyArray<string>;
  /** 视频首帧（data URL；图片用途不需要）。 */
  firstFrameDataUrl?: string;
  kind: "image" | "video";
  mode: string;
  /** 原生 IO 模式（仅本地工作流候选）：直接按 workflowIO 表单值组装
   *  workflowInputs，不经模式契约 / 适配器映射。不传 = 统一输入链路。 */
  native?: {
    io: WorkflowIOMap;
    seedModes: Record<string, string>;
    values: Record<string, unknown>;
  };
  onDebug: RelayDebugSink;
  /** 本地任务的执行日志（SSE log 帧）：测试页的「执行日志」区块消费。 */
  onLog?: (entry: TaskLogEntry) => void;
  /** 「给了值却没落进端口」这类提示（unmatched 翻译）与上传失败计数的出口。 */
  onNotice?: (text: string) => void;
  /** 任务进度（SSE state 帧；整百分比变化才上报，避免逐帧重渲）。
   *  value/max 是 ComfyUI progress 帧里的采样步数，带了就透给进度面板
   *  算「553/8196 · it/s」。 */
  onProgress?: (progress: { label?: string; max?: number; pct: number; value?: number }) => void;
  /** 本地提交行（封装算出的 workflowInputs 落点清单）：发起前先上抛给
   *  请求详情的「本地提交」行（#4080 评论 8 / 评论 13）。 */
  onSubmissionRow?: (row: ApiCallDebugRow) => void;
  /** 本地任务 id（入队后即回抛）：测试页据此打开「大屏查看日志」弹窗。 */
  onTaskId?: (taskId: string) => void;
  /** 参考图组（data URL，已按「多张参考图，否则单图行」归并）。 */
  referenceImages: ReadonlyArray<string>;
  /** 契约上标了 required 的输入口（valueKey）：参考图口（image）上传失败时中止。 */
  requiredInputKeys?: ReadonlyArray<string>;
  signal: AbortSignal;
  values: ModelTestValues;
  workflow: WorkshopWorkflowOption;
};

type WorkflowSubmission = {
  startInput: GenerateInput;
  submissionBody: Record<string, unknown>;
};

function failedReferenceIndexes(indexes: ReadonlyArray<number>): string {
  return indexes.map((index) => `第 ${String(index + 1)} 张`).join("、");
}

function buildNativeSubmission(input: {
  kind: "image" | "video";
  mode: string;
  native: NonNullable<WorkflowModelTestArgs["native"]>;
  workflow: WorkshopWorkflowOption;
}): WorkflowSubmission {
  const { kind, mode, native, workflow } = input;
  const missing = missingNativeRequiredLabels(native.io, native.values, mode);
  if (missing.length > 0) {
    throw new Error(`请填写必备输入：${missing.join("、")}`);
  }
  const workflowInputs = buildNativeWorkflowInputs(native.io, native.values, native.seedModes);
  return {
    startInput: { workflow: workflow.id, workflowInputs },
    submissionBody: {
      kind,
      debug: true,
      workflow: workflow.name,
      mode,
      inputMode: "native",
      workflowInputs,
    },
  };
}

async function uploadUnifiedInputs(args: WorkflowModelTestArgs): Promise<{
  uploadedFirstFrame: Awaited<ReturnType<typeof uploadToLocalInputs>>;
  uploadedRefs: Awaited<ReturnType<typeof uploadToLocalInputs>>;
}> {
  const refs = args.referenceImages.map((s) => s.trim()).filter((s) => s !== "");
  const firstFrame = args.firstFrameDataUrl?.trim() ?? "";
  const uploadedRefs = await uploadToLocalInputs(refs, args.signal);
  const uploadedFirstFrame =
    firstFrame === ""
      ? { failedCount: 0, failedIndexes: [] as Array<number>, files: [] as Array<string> }
      : await uploadToLocalInputs([firstFrame], args.signal);
  return { uploadedFirstFrame, uploadedRefs };
}

function assertUploadsUsable(
  args: WorkflowModelTestArgs,
  uploadedRefs: Awaited<ReturnType<typeof uploadToLocalInputs>>,
  uploadedFirstFrame: Awaited<ReturnType<typeof uploadToLocalInputs>>,
): void {
  if (uploadedFirstFrame.failedCount > 0) {
    throw new Error("首帧图上传失败，本次生成已中止 —— 请检查图片格式与 ComfyUI 输入目录后重试。");
  }
  if ((args.requiredInputKeys ?? []).includes("image") && uploadedRefs.failedCount > 0) {
    const indexes = failedReferenceIndexes(uploadedRefs.failedIndexes);
    throw new Error(`必填参考图上传失败（${indexes}），本次生成已中止 —— 请检查图片后重试。`);
  }
  if (uploadedRefs.failedCount > 0) {
    const indexes = failedReferenceIndexes(uploadedRefs.failedIndexes);
    args.onNotice?.(
      `参考图上传失败：${indexes}未能上传，本次生成未使用它们，结果可能与预期不符；建议移除失败图片后重试。`,
    );
  }
}

function exposedUnifiedValues(input: {
  kind: "image" | "video";
  mode: string;
  uploadedFirstFrame: Awaited<ReturnType<typeof uploadToLocalInputs>>;
  uploadedRefs: Awaited<ReturnType<typeof uploadToLocalInputs>>;
  values: ModelTestValues;
}): WorkshopExposedValues {
  const { kind, mode, uploadedFirstFrame, uploadedRefs, values } = input;
  return pruneEmptyExposedValues({
    prompt: values.prompt?.trim(),
    negativePrompt: values.negative?.trim(),
    ...(sceneFromMode(mode) === "image" ? { size: sizeValuesToSpec(values) } : {}),
    ...(uploadedRefs.files.length > 0 ? { referenceImages: uploadedRefs.files } : {}),
    ...(uploadedFirstFrame.files[0] === undefined
      ? {}
      : { firstFrame: uploadedFirstFrame.files[0] }),
    ...(kind === "video" && numericValue(values.duration) !== undefined
      ? { duration: numericValue(values.duration) }
      : {}),
    ...(seedValue(values.seed) === undefined ? {} : { seed: seedValue(values.seed) }),
  });
}

async function prepareUnifiedSubmission(args: WorkflowModelTestArgs): Promise<WorkflowSubmission> {
  const { kind, mode, values, workflow } = args;
  /* 未封装的工作流驱动不起来（提示词口没有落点）：入口就拦，别等任务失败。 */
  if (!workflow.encapsulationReady) {
    throw new Error(
      "该工作流还没有完成工坊封装（对外参数未连线）—— 先到工作流库的「工坊封装」把提示词口连上，再回来测试",
    );
  }

  /* 统一输入 → 本地通道对外值。图片口吃文件名：参考图组与首帧先上传。
   * 尺寸只在图片场景下发（视频工作流的尺寸口由工作流图内默认值承担，与
   * VideoStudio 同口径）；时长按秒给（落在作者连的时长口上）。 */
  const { uploadedFirstFrame, uploadedRefs } = await uploadUnifiedInputs(args);
  assertUploadsUsable(args, uploadedRefs, uploadedFirstFrame);
  const exposed = exposedUnifiedValues({
    kind,
    mode,
    uploadedFirstFrame,
    uploadedRefs,
    values,
  });

  const built = await buildLibraryWorkflowInput(workflow.id, exposed, mode, args.contractIds);
  /* 用户在 seed 行选了「控件后行为」四态：把 buildLibraryWorkflowInput 已按
   * 「条目 > 契约」落好的 control_after_generate 覆盖成用户选择（最高优先）。 */
  built.input.workflowInputs = applySeedModeOverride(
    built.input.workflowInputs,
    values[SEED_MODE_VALUE_KEY],
  );
  const unmatchedWarning = describeUnmatchedInputs(built.unmatched);
  if (unmatchedWarning !== null && unmatchedWarning !== "") {
    args.onNotice?.(unmatchedWarning);
  }
  return {
    startInput: built.input,
    submissionBody: {
      kind,
      debug: true,
      workflow: workflow.name,
      mode,
      prompt: exposed.prompt ?? "",
      /* 完整的落点清单（口 → 节点 → 值）：尺寸等输入有没有真的进提交参数，
       * 在这里逐条可见；没落进端口的口在 unmatched 里如实列出。 */
      workflowInputs: built.input.workflowInputs ?? [],
      ...(built.unmatched.length > 0 ? { unmatched: built.unmatched } : {}),
      ...(uploadedRefs.files.length > 0 ? { referenceImages: uploadedRefs.files } : {}),
      ...(uploadedFirstFrame.files[0] === undefined
        ? {}
        : { firstFrame: uploadedFirstFrame.files[0] }),
    },
  };
}

/** 跑一次「工作流提供能力的图片/视频模型」测试（工坊本地 ComfyUI 通道）。
 *
 *  失败一律抛错（由调用方 runAsyncAction 落到错误条）；取消经 `signal`
 *  传播到 SSE 订阅与任务本身（cancelLocalTask），与点生成那侧的
 *  cancelGenerate 同一句柄。 */
export async function runWorkflowModelTest(
  args: WorkflowModelTestArgs,
): Promise<WorkflowTestResult> {
  const { kind, mode, signal, workflow } = args;
  if (!workflowSupportsMode(workflow, mode)) {
    throw new Error(
      `该工作流不支持 ${mode} 模式（可跑：${
        [...workflow.modes, workflow.taskType ?? ""]
          .filter((m, i, arr) => m !== "" && arr.indexOf(m) === i)
          .join("、") || "未声明"
      }）`,
    );
  }

  const { startInput, submissionBody } = args.native
    ? buildNativeSubmission({ kind, mode, native: args.native, workflow })
    : await prepareUnifiedSubmission(args);

  const startedAt = Date.now();
  /* 本地提交行（与 relay 行同形）：发起前先上抛，请求详情的「本地提交」行
   * 用它显示完整的落点清单。 */
  args.onSubmissionRow?.({
    body: debugBodyOf(submissionBody),
    durationMs: null,
    endpoint: "generate.generate（本地 ComfyUI）",
    excerpt: null,
    ok: true,
    phase: "relay",
    status: null,
  });

  const taskId = await startLocalGenerate(startInput);
  /* 任务 id 先上抛再订阅：测试页的「大屏查看日志」按钮靠它挂弹窗（弹窗自己
   * 会按 taskId 重连 SSE，与这里的订阅互不影响）。 */
  args.onTaskId?.(taskId);
  /* 本次实际生效的四态：从**最终下发**的 workflowInputs 反解（含 #6458 的用户覆盖），
   * 与实际发到 ComfyUI 的那一格同源，不再另算一份（#6602）。 */
  const seedMode = readSentSeedMode(startInput.workflowInputs);
  let closer: () => void = () => undefined;
  let detachAbort: () => void = () => undefined;
  let lastPct = -1;
  const result = await withTimeoutResult<WorkflowTestResult | null>(
    new Promise<WorkflowTestResult>((resolve, reject) => {
      let settled = false;
      /* 首个想要的产物先记下，到**终态**才收尾：执行侧 finalize 是在写库产物与真实
       * seed 之后才发终态帧，故 onSettled 之后回读 `task.seed` 一定已落库（#6602）。
       * 图片测试只要图片、视频测试只要视频（#4596，全库唯一判据 isWantedOutput）。 */
      let producedUrl: string | null = null;
      /* 取消（abort）本身也要走 settle：此前的 `!signal.aborted` 守卫把取消
       * 路径自己拦死了 —— 点击取消生成毫无效果、要等 30 分钟超时（#4080
       * 评论 12）。终态只判 `settled`；「取消后不再接受产物/失败收尾」由
       * 调用处用 settleUnlessAborted 表达。 */
      const settle = (fn: () => void) => {
        if (!settled) {
          settled = true;
          detachAbort();
          fn();
        }
      };
      const settleUnlessAborted = (fn: () => void) => {
        if (!signal.aborted) {
          settle(fn);
        }
      };
      closer = watchTask(taskId, {
        /* 执行日志逐条上抛（SSE log 帧）：测试页的「执行日志」区块展示，
         * 卡住时能直接看到任务停在哪个节点。 */
        onLog: (entry) => {
          args.onLog?.(entry);
        },
        onProgress: (pct, node) => {
          const whole = Math.floor(pct);
          if (whole === lastPct) {
            return;
          }
          lastPct = whole;
          args.onProgress?.({
            pct,
            ...(node?.label === undefined ? {} : { label: node.label }),
            ...(node === undefined ? {} : { value: node.value, max: node.max }),
          });
        },
        onOutput: (out) => {
          if (producedUrl === null && isWantedOutput(kind, out)) {
            producedUrl = out.url;
          }
        },
        onSettled: (r) => {
          if (r.ok && producedUrl !== null) {
            settleUnlessAborted(() => {
              resolve({ kind, url: producedUrl ?? "" });
            });
            return;
          }
          settleUnlessAborted(() => {
            reject(new Error(r.ok ? "任务完成但没有可用产物" : (r.message ?? "本地任务失败")));
          });
        },
      });
      /* 取消（#3949 需求 5 同一句柄）：断开 SSE 并取消服务端任务（CANCELLED
       * 终态会让 ComfyUI 侧停止），错误条落「已取消生成」。 */
      const onAbort = () => {
        settle(() => {
          closer();
          void cancelLocalTask(taskId).catch(() => undefined);
          reject(new Error("已取消生成"));
        });
      };
      detachAbort = () => {
        signal.removeEventListener("abort", onAbort);
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }),
    LOCAL_TASK_TIMEOUT_MS,
    null,
    {
      onTimeout: () => {
        /* 安全阀：超时退订并取消服务端任务（与取消路径同一句），不留幽灵任务占队列。 */
        detachAbort();
        closer();
        void cancelLocalTask(taskId).catch(() => undefined);
      },
    },
  );
  if (result === null) {
    throw new Error("本地生成任务超时（30 分钟无响应），已停止等待");
  }
  /* 实际使用的 seed：执行侧 finalize 把 `task.seed` 写成真实执行值，任务到终态后
   * 回读快照即可拿到（随机 / 递增 时与用户输入的初始值不同）。读不到（任务失联 /
   * 老数据）留空，运行记录据此回落输入值。尽力而为，不阻断产物展示。 */
  let actualSeed: string | undefined;
  try {
    actualSeed = (await fetchTaskSnapshot(taskId))?.seed;
  } catch {
    actualSeed = undefined;
  }
  args.onDebug([
    {
      body: {
        actualSeed,
        kind,
        mode,
        seedMode,
        taskId,
        workflow: workflow.name,
      },
      durationMs: Date.now() - startedAt,
      endpoint: `本地任务 ${taskId.slice(0, 8)}`,
      excerpt: result.url,
      ok: true,
      phase: "local-task",
      status: 200,
    },
  ]);
  return {
    kind: result.kind,
    url: result.url,
    ...(seedMode === undefined ? {} : { seedMode }),
    ...(actualSeed === undefined ? {} : { actualSeed }),
  };
}
