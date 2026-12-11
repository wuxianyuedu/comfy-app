"use client";
import React from "react";
import { useThrottledProgressMap } from "~/components/ui/use-throttled-progress";
import { EmptyState } from "~/components/ui/empty-state";
import { VideoQualityPanel, hasBlockingQcFailure } from "./VideoQualityPanel";
import {
  planRework,
  selectReworkTargets,
  reworkKindLabel,
  type ReworkKind,
} from "~/lib/workshop/controlled-rework";
import { recordReworkVersion } from "~/lib/workshop/controlled-rework-store";
import { getContentVersionSnapshot, recordVersion } from "~/lib/workshop/content-version-store";
import { versionStackOf } from "~/lib/workshop/content-version";
import { nextId } from "~/lib/unique-id";
import { ReworkRegionPicker } from "./ReworkRegionPicker";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { useViewTabActive } from "~/components/ui/view-tab-active";
import type { Shot } from "~/lib/workshop/types";
import { isWantedOutput } from "~/lib/workshop/output-filter";
import {
  apiPollVideo,
  apiSubmitVideo,
  buildLibraryWorkflowInput,
  WORKSHOP_BATCH_CONCURRENCY,
  LOCAL_TASK_TIMEOUT_MS,
  prepareLocalInputImage,
  startLocalGenerate,
  withGenerationAttribution,
  observeTaskUntilSettled,
  type GenerateInput,
} from "~/lib/workshop/generation-client";
import { describeUnmatchedInputs } from "~/lib/workshop/workflow-encapsulation";
import { runWithConcurrency } from "~/lib/async-pool";
import { ModelCascadeSelect, type ModelSelection } from "./ModelCascadeSelect";
import { useModelCatalog } from "./hooks/use-model-catalog";
import { ShotCard } from "./VideoStudio.parts";
import { framesFor, videoPrompt } from "./video-studio-utils";
import { errorMessage, errorText } from "~/lib/error-message";
import { sleep } from "~/lib/with-timeout";
import { Button } from "~/components/ui/button";
import { FieldLabel } from "~/components/ui/field";
import { SelectMenu } from "~/components/ui/select-menu";
import { Icon } from "~/components/ui/icon";

type Props = {
  /** 本入口的模型选择（#4834 统一级联）：先模式（文生视频 / 图生视频…）再选
   *  模型；候选含本地工作流（`wf::<id>`）与远端 API 模型，按此分流两条通道。 */
  modelSelection: ModelSelection;
  /** 取消一个进行中的本机视频任务（控制器统一出口）。 */
  onCancelShot: (shot: Shot) => void;
  onModelSelectionChange: (next: ModelSelection) => void;
  onNextStage: () => void;
  /** 写一条用户可见提示（错误 / 警告）：走控制器统一的提示条，不自建通道。 */
  onNotice: (message: string) => void;
  onOpenModelAdapters: () => void;
  onPrevStage: () => void;
  onShotsChange: React.Dispatch<React.SetStateAction<Array<Shot>>>;
  /** 当前项目 id（空串 = 尚无活跃项目）：与镜头号一起写进任务行做归属。 */
  projectId: string;
  shots: Array<Shot>;
};

/**
 * 异步视频轮询对「请求这一拍失败」的容忍上限（ISSUE #4608）：轮询是幂等 GET，
 * 上游 5xx / 429 / 网络抖动属于瞬态错误，不该让整条镜头失败。连续 N 拍都失败才
 * 落 failed；成功一拍（含 pending）即清零。总预算仍由 `pollApiVideo` 的 deadline
 * 罩住，退避就是循环里既有的 3s 间隔（规范 §8.10 的「有界次数 + 墙钟预算」）。
 */
const API_VIDEO_POLL_MAX_CONSECUTIVE_ERRORS = 3;

/** 帧率档（原 ChannelSwitch 内置；#4834 通道切换退场后随模型选择栏内联）。 */
const FPS_OPTIONS = ["8", "12", "16", "24"];

/**
 * 视频生成 stage：消费上游镜头图片（自动用作 I2V 首帧）与运动/时长（分镜预填）。
 * 本地通道跑 ComfyUI img2video/txt2video 工作流；API 通道中转到配置的端点
 *（同步 URL 或异步任务）。结果写回 Shot.clipUrl，供成片合成。
 */

/** 生成结果（ISSUE #5506：返修产物版本用）。 */
export type GenerateClipResult = {
  newTaskId: string | null;
  ok: boolean;
  outputUrl: string | null;
};

/** 镜头是否处于可返修失败态（失败 / 无产物 / 质检不过）。 */
function isReworkFailedShot(shot: Shot): boolean {
  const hasClip = shot.clipStatus === "done" && Boolean(shot.clipUrl);
  return shot.clipStatus === "failed" || !hasClip || hasBlockingQcFailure([shot]);
}

type ReworkDeps = {
  /** 返回 `undefined` 表示这一镜没有产物（失败 / 跳过）；**不用** `void` ——
   *  `void` 只该出现在返回位置（`typescript/no-invalid-void-type`）。 */
  generate: (shot: Shot) => Promise<GenerateClipResult | undefined>;
  onNotice: (message: string) => void;
  runBatch: (fn: () => Promise<void>) => Promise<void>;
  shots: Array<Shot>;
};

/**
 * 受控返修（ISSUE #5506 G-QA-REDO）：仅重跑失败镜。
 * 判据走 controlled-rework：不覆盖原产物、产出新任务 + parentId 可追溯、参数继承原快照；
 * 实际生成复用既有 generateClip 任务链，原任务 / 原产物只读、不被改写。
 */
/**
 * 单镜受控返修（ISSUE #5506）：指定动作。
 * `local-redraw` 的 `region` 归一 0~1；`reseed`/`swap-model` 的 overrides 只动 seed/model、保留构图/参考图/模式；
 * 不覆盖原产物；先 `planRework` → `recordReworkVersion` 落 G-QA-VER 新版本 → 复用 `generate`。
 */
async function reworkOneImpl(
  deps: ReworkDeps,
  shot: Shot,
  kind: ReworkKind,
  opts: {
    overrides?: Record<string, unknown>;
    reason?: string;
    region?: { height: number; width: number; x: number; y: number };
  } = {},
): Promise<void> {
  const { onNotice, generate } = deps;
  const originalVersion = versionStackOf(getContentVersionSnapshot().versions, "shot", shot.id).at(
    0,
  )?.version;
  const plan = planRework({
    kind,
    shotId: shot.id,
    originalTaskId: shot.taskId ?? null,
    originalSnapshot: shot,
    newTaskId: nextId("rework-"),
    newVersionId: nextId("ver-rework-"),
    createdAt: new Date().toISOString(),
    reason: opts.reason ?? reworkKindLabel(kind),
    scope: "single-shot",
    entityId: shot.id,
    ...(originalVersion === undefined ? {} : { originalVersion }),
    ...(opts.overrides === undefined ? {} : { overrides: opts.overrides }),
    ...(opts.region === undefined ? {} : { region: opts.region }),
  });
  recordReworkVersion(plan); // 返修请求版本（父=原版本）
  if (shot.clipStatus === "running") {
    onNotice(`受控返修：${reworkKindLabel(kind)}「${shot.id}」已落返修版本；生成中`);
    return;
  }
  const result = await generate(shot);
  /* 返修**产物**版本：在不覆盖原产物前提下，产物作为新版本追加（父=返修请求版本）。 */
  if (result?.ok === true) {
    const parentVersion = versionStackOf(getContentVersionSnapshot().versions, "shot", shot.id).at(
      0,
    )?.version;
    recordVersion({
      kind: "shot",
      entityId: shot.id,
      reason: `${reworkKindLabel(kind)} 返修产物`,
      snapshot: {
        ...shot,
        ...opts.overrides,
        ...(opts.region === undefined ? {} : { region: opts.region }),
        ...(result.outputUrl === null ? {} : { clipUrl: result.outputUrl }),
        ...(result.newTaskId === null
          ? {}
          : { taskId: result.newTaskId, clipTaskId: result.newTaskId }),
      },
      ...(parentVersion === undefined ? {} : { parentVersion }),
    });
  }
  onNotice(
    `受控返修：${reworkKindLabel(kind)}「${shot.id}」；不覆盖原产物，已落新任务 + G-QA-VER 返修请求版本${result?.ok === true ? " + 返修产物版本" : ""}`,
  );
}

async function reworkFailedOnlyImpl(deps: ReworkDeps): Promise<void> {
  const { shots, onNotice, runBatch, generate } = deps;
  const failedShots = shots.filter(isReworkFailedShot);
  if (failedShots.length === 0) {
    onNotice("没有可返修的失败镜");
    return;
  }
  const targetIds = selectReworkTargets(
    "failed-only",
    shots.map((shot) => ({ id: shot.id, failed: isReworkFailedShot(shot) })),
  );
  const targets = targetIds
    .map((id) => shots.find((shot) => shot.id === id))
    .filter((shot): shot is Shot => shot !== undefined);
  /* 先产出受控返修计划（纯函数，不改原 shot）；真实新任务交由 generate。 */
  const plans = targets.map((shot) =>
    planRework({
      kind: "rerun",
      shotId: shot.id,
      originalTaskId: shot.taskId ?? null,
      originalSnapshot: shot,
      newTaskId: nextId("rework-"),
      newVersionId: nextId("ver-rework-"),
      createdAt: new Date().toISOString(),
      reason: "仅重跑失败镜",
      scope: "failed-only",
      entityId: shot.id,
    }),
  );
  /* 不覆盖原产物：每个返修产物落 G-QA-VER 新版本（父=原版本），不抹历史。 */
  for (const plan of plans) {
    recordReworkVersion(plan);
  }
  /* 逐镜捕获真实产物；`results` 与 `targets` 对齐。 */
  const results: Array<GenerateClipResult | null> = targets.map(() => null);
  await runBatch(() =>
    runWithConcurrency(targets, WORKSHOP_BATCH_CONCURRENCY, async (shot, index) => {
      if (shot.clipStatus === "running") {
        return;
      }
      const result = await generate(shot);
      results[index] = result ?? null;
    }),
  );
  /* 返修**产物**版本：与 `reworkOneImpl` 同口径，不覆盖原产物、不抹历史。 */
  for (let index = 0; index < targets.length; index += 1) {
    const shot = targets[index];
    const result = results[index];
    if (shot === undefined || result?.ok !== true) {
      continue;
    }
    const parentVersion = versionStackOf(getContentVersionSnapshot().versions, "shot", shot.id).at(
      0,
    )?.version;
    recordVersion({
      kind: "shot",
      entityId: shot.id,
      reason: "仅重跑失败镜 返修产物",
      snapshot: {
        ...shot,
        ...(result.outputUrl === null ? {} : { clipUrl: result.outputUrl }),
        ...(result.newTaskId === null
          ? {}
          : { taskId: result.newTaskId, clipTaskId: result.newTaskId }),
      },
      ...(parentVersion === undefined ? {} : { parentVersion }),
    });
  }
  onNotice(
    `受控返修：${plans.length} 镜仅重跑失败镜；不覆盖原产物，原任务 parentId 可追溯（新任务/原任务变体口径见返修面板）`,
  );
}

/** 局部重绘框选区（ISSUE #5506）：渲染 `ReworkRegionPicker`；不发起 IO。 */
function ReworkRegionPickerSlot({
  onClose,
  onConfirmRegion,
  shotId,
  shots,
}: {
  onClose: () => void;
  onConfirmRegion: (
    shot: Shot,
    region: { height: number; width: number; x: number; y: number },
  ) => void;
  shotId: string | null;
  shots: Array<Shot>;
}) {
  if (shotId === null) {
    return null;
  }
  const shot = shots.find((item) => item.id === shotId);
  const src = shot?.clipUrl ?? shot?.imageUrl ?? "";
  if (shot === undefined || src === "") {
    return null;
  }
  return (
    <ReworkRegionPicker
      alt={shot.id}
      onCancel={onClose}
      onConfirm={(region) => {
        onConfirmRegion(shot, region);
      }}
      src={src}
    />
  );
}

/** 无镜头的空态（#5953）：是什么 / 下一步 / 可点动作三段齐。
 *  从主函数切出（§12.13 函数长度闸）。 */
function VideoStudioEmpty({ onPrevStage }: { onPrevStage: () => void }) {
  return (
    <EmptyState
      action={
        <Button onClick={onPrevStage} size="xs" variant="primary">
          去「场景分镜」生成镜头
        </Button>
      }
      className="py-10 text-sm"
      description="镜头由「场景分镜」阶段生成；时长与运动强度会自动带入本阶段。"
      minHeightClass="min-h-40"
      title="还没有镜头"
      variant="page"
    />
  );
}

export function VideoStudio({
  shots,
  modelSelection,
  onModelSelectionChange,
  projectId,
  onOpenModelAdapters,
  onShotsChange,
  onNotice,
  onCancelShot,
  onPrevStage,
  onNextStage,
}: Props) {
  /* 模型候选目录（#4834）：与测试模型页同一份读数；按选中模型分流本地 / 远端。 */
  const catalog = useModelCatalog("video", modelSelection.mode);
  const selectedCandidate = catalog.resolveCandidate(modelSelection.model);
  const isLocal = selectedCandidate?.workflow !== undefined;
  const channelLabel = selectedCandidate === null ? "未选模型" : isLocal ? "本地" : "API";
  const [fps, setFps] = React.useState(16);
  /* 多镜头同时在跑时的**按条目**进度表（节流 + 同值短路 + 卸载守卫都收在
   * 出口里，规范 16 §16.2.4.68）。此前这一行在两个文件里逐字相同。 */
  const { progress, report: reportProgress, flush: flushProgress } = useThrottledProgressMap();
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  /* 批处理的忙碌位走唯一出口（规范 16 §16.2.4.71）：复位此前写在循环之后，
   * 循环里抛错就永远停在「批处理中」。 */
  const batch = useBusyAction();
  /* 局部重绘框选：哪一镜在画矩形（ISSUE #5506 local-redraw region）。 */
  const [regionPickerShotId, setRegionPickerShotId] = React.useState<string | null>(null);

  /* 受控返修共享依赖（不持有额外 IO）。 */
  const reworkDeps: ReworkDeps = {
    shots,
    onNotice,
    runBatch: (fn) => batch.run(fn),
    generate: generateClip,
  };

  /* 生成期轮询的页签门控（ISSUE #4598）：轮询循环是跨渲染的 async 函数，
   * 读不到渲染期的 context 值——可见性走 ref（effect 内同步，不渲染期写 ref）。 */
  const isTabActive = useViewTabActive();
  const tabActiveRef = React.useRef(isTabActive);
  React.useEffect(() => {
    tabActiveRef.current = isTabActive;
  }, [isTabActive]);

  const doneCount = React.useMemo(
    () => shots.filter((s) => s.clipUrl !== undefined && s.clipUrl !== "").length,
    [shots],
  );
  const pending = React.useMemo(
    () =>
      shots.filter(
        (s) =>
          (s.clipUrl === undefined || s.clipUrl === "") &&
          (!s.clipStatus || s.clipStatus === "idle" || s.clipStatus === "failed"),
      ),
    [shots],
  );

  function patchShot(id: string, p: Partial<Shot>) {
    onShotsChange((prev) => prev.map((s) => (s.id === id ? { ...s, ...p } : s)));
  }

  function setShotError(id: string, message: string | undefined) {
    setErrors((prev) => {
      const next = { ...prev };
      if (message !== undefined && message !== "") {
        next[id] = message;
      } else {
        delete next[id];
      }
      return next;
    });
  }

  /** 等一个本地 ComfyUI 任务；SSE 流落定后 resolve。
   *
   * 安全阀走 `observeTaskUntilSettled` 的无响应看门狗（#4597）：进展帧续期，
   * 连续 30 分钟静默才触发；触发时先查任务真值对账——其实已成功就采纳产物。 */
  function runLocalTask(shotId: string, taskId: string): Promise<GenerateClipResult> {
    return new Promise<GenerateClipResult>((resolve) => {
      let outputUrl: string | null = null;
      observeTaskUntilSettled({
        taskId,
        timeoutMs: LOCAL_TASK_TIMEOUT_MS,
        onProgress: (p) => {
          reportProgress(shotId, p);
        },
        onOutput: (out) => {
          /* 只收视频产物（#4596）：「排除图片」会把后到的 audio/other 产物
           * 覆盖进 clipUrl，进而污染成片合成的镜头素材。 */
          if (isWantedOutput("video", out)) {
            outputUrl = out.url;
            patchShot(shotId, { clipUrl: out.url });
          }
        },
        onSettled: (r) => {
          /* 落定即写终值：节流窗口会在边界上丢掉最后一次读数，
           * 进度条停在 97% 而任务已完成的现场就是这么来的。 */
          flushProgress(shotId, 100);
          patchShot(shotId, { clipStatus: r.ok ? "done" : "failed" });
          if (!r.ok) {
            setShotError(shotId, r.message ?? "视频生成失败");
          }
          resolve({ ok: r.ok, newTaskId: taskId, outputUrl });
        },
        onIdleTimeout: (snapshot) => {
          const out =
            snapshot?.status === "SUCCEEDED"
              ? (snapshot.outputs.find((o) => o.kind === "video") ?? snapshot.outputs[0])
              : undefined;
          if (out) {
            flushProgress(shotId, 100);
            patchShot(shotId, { clipStatus: "done", clipUrl: out.url });
            outputUrl = out.url;
            resolve({ ok: true, newTaskId: taskId, outputUrl });
            return;
          }
          {
            patchShot(shotId, { clipStatus: "failed" });
            setShotError(shotId, "任务超时（30 分钟无进展）");
          }
          resolve({ ok: outputUrl !== null, newTaskId: taskId, outputUrl });
        },
      });
    });
  }

  /** 轮询异步 API 视频任务直到 resolve 或超时（约 10 分钟）。 */
  async function pollApiVideo(shotId: string, remoteTaskId: string): Promise<GenerateClipResult> {
    const deadline = Date.now() + 10 * 60 * 1000;
    let consecutiveErrors = 0;
    while (Date.now() < deadline) {
      /* 页签隐藏时只等不问（ISSUE #4598）：本循环生成期每 3s 打一次服务端，
       * 页签切走后照发就是纯网络税。挂起等待、切回再继续问；任务真终态另有
       * SSE / 看门狗兜底，不因这条等待而丢。 */
      if (!tabActiveRef.current) {
        // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
        await sleep(1000);
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
      await sleep(3000);
      let r;
      try {
        // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
        r = await apiPollVideo(remoteTaskId);
        consecutiveErrors = 0;
      } catch (error) {
        /* 请求级失败 ≠ 任务失败：远端任务可能还在正常生成。连续 N 拍都失败才认输，
           中途任何一拍成功（含 pending）都把计数清掉（ISSUE #4608）。 */
        consecutiveErrors += 1;
        if (consecutiveErrors >= API_VIDEO_POLL_MAX_CONSECUTIVE_ERRORS) {
          patchShot(shotId, { clipStatus: "failed" });
          setShotError(shotId, errorText(error, `API 视频轮询连续失败 ${consecutiveErrors} 次`));
          return { ok: false, newTaskId: remoteTaskId, outputUrl: null };
        }
        continue;
      }
      if (r.url !== undefined && r.url !== "") {
        patchShot(shotId, { clipStatus: "done", clipUrl: r.url });
        return { ok: true, newTaskId: remoteTaskId, outputUrl: r.url };
      }
      if (!r.pending) {
        patchShot(shotId, { clipStatus: "failed" });
        setShotError(shotId, "API 视频任务已结束但未返回视频");
        return { ok: false, newTaskId: remoteTaskId, outputUrl: null };
      }
    }
    patchShot(shotId, { clipStatus: "failed" });
    setShotError(shotId, "API 视频任务轮询超时");
    return { ok: false, newTaskId: remoteTaskId, outputUrl: null };
  }

  async function generateClip(shot: Shot): Promise<GenerateClipResult> {
    const prompt = videoPrompt(shot);
    if (!prompt.trim()) {
      setShotError(shot.id, "提示词为空,请先回上一阶段补全镜头信息");
      return { ok: false, newTaskId: null, outputUrl: null };
    }
    /* 门禁放在入口（#4834）：没选模型不带空 workflow id 去拉详情。 */
    if (selectedCandidate === null) {
      setShotError(shot.id, "请先选择视频模型（先选模式：文生视频 / 图生视频…，再选模型）");
      return { ok: false, newTaskId: null, outputUrl: null };
    }
    setShotError(shot.id, undefined);
    patchShot(shot.id, { clipStatus: "running" });
    const frames = framesFor(shot, fps);
    try {
      if (selectedCandidate.workflow === undefined) {
        /* 远端模型（#4834）：按级联选中的模型 + 模式直连（适配器字段映射在
         * 服务端翻译）。 */
        const submit = await apiSubmitVideo({
          prompt,
          negative: shot.negativePrompt || undefined,
          image: shot.imageUrl,
          frames,
          fps,
          model: selectedCandidate.name,
          mode: modelSelection.mode === "" ? "T2V" : modelSelection.mode,
        });
        if (submit.url !== undefined && submit.url !== "") {
          patchShot(shot.id, { clipStatus: "done", clipUrl: submit.url });
          return { ok: true, newTaskId: submit.remoteTaskId ?? null, outputUrl: submit.url };
        }
        if (submit.remoteTaskId !== undefined && submit.remoteTaskId !== "") {
          return await pollApiVideo(shot.id, submit.remoteTaskId);
        }
        return { ok: false, newTaskId: null, outputUrl: null };
      }
      /* 本地模型 = 工作流库工作流（`wf::<id>`）：走本地 ComfyUI 链路。 */
      const localWorkflowId = selectedCandidate.workflow.id;
      // 生成出的图片 → ComfyUI 输入目录，好让 LoadImage 节点能用它。
      const inputImage =
        shot.imageUrl !== undefined && shot.imageUrl !== ""
          ? await prepareLocalInputImage(shot.imageUrl)
          : undefined;
      /* 封装口径暴露 提示词 / 尺寸 / 首帧 / 时长，其余走工作流默认值。 */
      const built = await buildLibraryWorkflowInput(localWorkflowId, {
        prompt,
        negativePrompt: shot.negativePrompt || undefined,
        ...(inputImage !== undefined && inputImage !== "" ? { firstFrame: inputImage } : {}),
        ...(typeof shot.duration === "number" && shot.duration > 0
          ? { duration: shot.duration }
          : {}),
        frames,
      });
      /* 没落到任何端口的口本次不生效（工作流用图内默认值）—— 静默就是
       * 「改了没反应」（规范 10 §10.3.1），走控制器提示条说清楚。 */
      const unmatchedWarning = describeUnmatchedInputs(built.unmatched);
      if (unmatchedWarning !== null && unmatchedWarning !== "") {
        onNotice(unmatchedWarning);
      }
      const input: GenerateInput = built.input;

      const taskId = await startLocalGenerate(
        withGenerationAttribution(input, { projectId, shotId: shot.id }),
      );
      /* 任务 id 随草稿持久化：刷新 / 切页签后重挂载，控制器按它恢复失联任务
       * （与生图阶段的 taskId 同一机制）。 */
      patchShot(shot.id, { clipTaskId: taskId });
      return await runLocalTask(shot.id, taskId);
    } catch (error: unknown) {
      patchShot(shot.id, { clipStatus: "failed" });
      setShotError(shot.id, errorMessage(error, "视频生成失败"));
      return { ok: false, newTaskId: null, outputUrl: null };
    }
  }

  async function generateBatch() {
    if (pending.length === 0) {
      return;
    }
    await batch.run(() =>
      /* 有界并发（见 WORKSHOP_BATCH_CONCURRENCY）：同镜头生图批量。 */
      runWithConcurrency([...pending], WORKSHOP_BATCH_CONCURRENCY, async (shot) => {
        if ((shot.clipUrl !== undefined && shot.clipUrl !== "") || shot.clipStatus === "running") {
          return;
        }
        await generateClip(shot);
      }),
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* 模型选择（#4834 统一级联）：先选模式（文生视频 / 图生视频…）再选模型；
          本地 ComfyUI 工作流以「本地模型」组出现，生成时按候选分流两条通道。 */}
      <div className="flex flex-wrap items-center gap-2">
        <ModelCascadeSelect
          kind="video"
          onSelectionChange={onModelSelectionChange}
          selection={modelSelection}
        />
        <Button
          className="text-muted-foreground hover:text-ink bg-subtle hover:bg-surface-2 h-auto gap-1 rounded-lg px-3 py-1.5"
          onClick={onOpenModelAdapters}
          size="xs"
          variant="ghost"
        >
          <Icon data-icon="inline-start" name="settings" size={16} />
          模型适配
        </Button>
        <FieldLabel className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">帧率</span>
          <SelectMenu
            className="bg-subtle! border-border! text-xs"
            onChange={(v) => {
              setFps(Number(v) || 16);
            }}
            options={FPS_OPTIONS}
            placeholder="帧率"
            value={String(fps)}
          />
        </FieldLabel>
        <Button
          className="ml-auto h-auto rounded-lg px-3 py-1.5"
          disabled={batch.busy || pending.length === 0 || selectedCandidate === null}
          onClick={() => {
            void generateBatch();
          }}
          size="xs"
          variant="primary-solid"
        >
          {batch.busy ? "批量生成中…" : `批量生成视频 (${pending.length})`}
        </Button>
        <Button
          className="text-ink bg-subtle hover:bg-surface-2 h-auto rounded-lg px-3 py-1.5"
          disabled={hasBlockingQcFailure(shots)}
          onClick={onNextStage}
          size="xs"
          variant="secondary"
        >
          去合成 →
        </Button>
      </div>

      {shots.length === 0 ? (
        <VideoStudioEmpty onPrevStage={onPrevStage} />
      ) : (
        <div className="flex flex-col gap-3">
          {shots.map((shot) => (
            <ShotCard
              channelLabel={channelLabel}
              error={errors[shot.id]}
              fps={fps}
              key={shot.id}
              modelReady={selectedCandidate !== null}
              onCancel={() => {
                onCancelShot(shot);
              }}
              onGenerate={() => {
                void generateClip(shot);
              }}
              onPatch={(p) => {
                patchShot(shot.id, p);
              }}
              progress={progress[shot.id] ?? 0}
              shot={shot}
            />
          ))}
        </div>
      )}

      {shots.length > 0 && (
        <VideoQualityPanel
          onRework={(kind, shotId) => {
            const shot = shots.find((item) => item.id === shotId);
            if (shot === undefined) {
              return;
            }
            if (kind === "local-redraw") {
              setRegionPickerShotId(shot.id);
              return;
            }
            void reworkOneImpl(reworkDeps, shot, kind);
          }}
          onReworkFailed={() => {
            void reworkFailedOnlyImpl(reworkDeps);
          }}
          shots={shots}
        />
      )}
      <ReworkRegionPickerSlot
        onClose={() => {
          setRegionPickerShotId(null);
        }}
        onConfirmRegion={(shot, region) => {
          setRegionPickerShotId(null);
          void reworkOneImpl(reworkDeps, shot, "local-redraw", { region, reason: "局部重绘" });
        }}
        shotId={regionPickerShotId}
        shots={shots}
      />
      {shots.length > 0 && (
        <p className="text-muted-foreground text-2xs">
          已完成 {doneCount}/{shots.length} 片段 —
          片段与首帧会自动进入「成片合成」时间线;可随时回来重跑单个镜头。
        </p>
      )}
      {shots.length > 0 && (
        <Button
          className="text-muted-foreground hover:text-ink bg-subtle hover:bg-surface-2 h-auto rounded-lg px-3 py-1.5"
          onClick={onPrevStage}
          size="xs"
          variant="secondary"
        >
          ← 回镜头生图
        </Button>
      )}
    </div>
  );
}
