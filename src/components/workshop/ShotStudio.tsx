"use client";
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */
import React from "react";
import { randomSeed } from "~/lib/comfyui/random-seed";
import { isWantedOutput } from "~/lib/workshop/output-filter";
import { useThrottledProgressMap } from "~/components/ui/use-throttled-progress";
import { EmptyState } from "~/components/ui/empty-state";
import { Button } from "~/components/ui/button";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { useItemAction } from "~/components/ui/use-item-action";
import type { Character, Scene, Shot, StyleRef } from "~/lib/workshop/types";
import { autoselectShot } from "~/lib/production/run-client";
import { reviewScoreMean } from "~/lib/production/review-types";
import { fixed } from "~/lib/number-format";
import { buildShotNegative, buildShotPrompt } from "~/lib/workshop/prompt-builder";
import {
  apiGenerateImage,
  buildLibraryWorkflowInput,
  WORKSHOP_BATCH_CONCURRENCY,
  LOCAL_TASK_TIMEOUT_MS,
  prepareShotReferences,
  remoteReferenceUrls,
  startLocalGenerate,
  withGenerationAttribution,
  observeTaskUntilSettled,
  type GenerateInput,
} from "~/lib/workshop/generation-client";
import { describeUnmatchedInputs } from "~/lib/workshop/workflow-encapsulation";
import { runWithConcurrency } from "~/lib/async-pool";
import type { ModelSelection } from "./ModelCascadeSelect";
import { useModelCatalog } from "./hooks/use-model-catalog";
import {
  parseShotSize,
  shotSizeToParam,
  shotSizeToRelay,
  type ShotSizeState,
} from "./shot-size-config";
import { ShotFilmStrip } from "./ShotFilmStrip";
import { ShotInspector } from "./ShotInspector";
import { errorMessage } from "~/lib/error-message";
import { paramString } from "~/lib/workshop/param-coerce";
import { ShotReviewDialog } from "~/components/agent-run/ShotReviewDialog";
import { omitKey } from "~/lib/omit-key";
import { ShotStudioToolbar } from "./ShotStudioToolbar";
import { charactersById, findSceneById, findStyleBySlug } from "./shot-studio-helpers";

type Props = {
  characters: Array<Character>;
  /** 本入口的模型选择（#4834 统一级联）：先模式（文生图 / 图像编辑…）再选模型；
   *  候选含本地工作流（`wf::<id>`）与远端 API 模型，生成时按此分流两条通道。 */
  modelSelection: ModelSelection;
  /** 取消一个进行中的本机任务（控制器统一出口）。 */
  onCancelShot: (shot: Shot) => void;
  onModelSelectionChange: (next: ModelSelection) => void;
  onNextStage: () => void;
  /** 写一条用户可见提示（错误 / 警告）：走控制器统一的提示条，不自建通道。 */
  onNotice: (message: string) => void;
  onOpenModelAdapters: () => void;
  /** 回到「场景分镜」阶段（空态动作 / 生成镜头来源）。 */
  onPrevStage: () => void;
  /** 镜头列表所有者（WorkshopPipeline setShots）—— 欢迎函数式补丁。 */
  onShotsChange: React.Dispatch<React.SetStateAction<Array<Shot>>>;
  /** 当前项目 id（空串 = 尚无活跃项目）：与镜头号一起写进任务行做归属。 */
  projectId: string;
  scenes: Array<Scene>;
  shots: Array<Shot>;
  styles: Array<StyleRef>;
};

/** 无镜头的空态（#5952）：是什么 / 下一步 / 可点动作三段齐。
 *  从主函数切出（§12.13 函数长度闸）。 */
const ShotStudioEmpty = ({ onPrevStage }: { onPrevStage: () => void }) => {
  return (
    <EmptyState
      action={
        <Button onClick={onPrevStage} size="xs" variant="primary-solid">
          去「场景分镜」生成镜头
        </Button>
      }
      className="py-10 text-sm"
      description="镜头由「场景分镜」阶段生成；生成后提示词会自动带入本阶段。"
      minHeightClass="min-h-40"
      title="还没有镜头"
      variant="page"
    />
  );
};

/** 解析高级种子的输入框值：空 / 非数字 → 每次一个新的随机 seed（默认随机）；
 *  有限数字 → 用该固定 seed（pin 住以复现）。 */
function resolveSeed(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return randomSeed();
  }
  const n = Number(trimmed);
  return Number.isFinite(n) ? Math.trunc(n) : randomSeed();
}

/** 自动预填：分镜输出 → 图片提示词。为空的镜头从场景 + 角色卡一次性填上；
 *  被用户手改过的（`editedRef`）不覆盖。
 *  `scenes` / `characters` / `styles` 走 ref 读最新值，触发源只留 `shots` ——
 *  否则父级每次重渲染都跑一遍 O(N) 扫描。 */
function useAutoFillPrompts(
  shots: Array<Shot>,
  inputs: { characters: Array<Character>; scenes: Array<Scene>; styles: Array<StyleRef> },
  onShotsChange: React.Dispatch<React.SetStateAction<Array<Shot>>>,
  editedRef: React.RefObject<Set<string>>,
): void {
  const inputsRef = React.useRef(inputs);
  React.useEffect(() => {
    inputsRef.current = inputs;
  });
  React.useEffect(() => {
    const needsFill = shots.some((s) => !s.prompt.trim() && !editedRef.current.has(s.id));
    if (!needsFill) {
      return;
    }
    const { scenes, characters, styles } = inputsRef.current;
    onShotsChange((prev) =>
      prev.map((shot) => {
        if (shot.prompt.trim() || editedRef.current.has(shot.id)) {
          return shot;
        }
        const scene = findSceneById(scenes, shot.sceneId);
        const chars = charactersById(characters, shot.characterIds);
        const style = findStyleBySlug(styles, shot.skillSlug);
        return {
          ...shot,
          prompt: buildShotPrompt(shot, scene, chars, style),
          negativePrompt: shot.negativePrompt || buildShotNegative(chars, style),
        };
      }),
    );
  }, [shots, onShotsChange, editedRef]);
}

/**
 * 镜头生图 stage：消费「场景分镜」的镜头列表（空的提示词从场景 + 角色卡回填），
 * 在本地 ComfyUI 链或配置的 API 通道上生成每镜图片，写回 Shot.imageUrl
 * 供视频 stage / FinalComposer 消费。
 */
/** 远端模型直连（#4834 / I2I #5470）：与本地工作流分支分开，保持 ShotStudio 主函数
 *  不越过 400 行硬闸。I2I 只传可访问 URL 整组 `images`，不传单 `image`（上游两者同时收到会 500）。 */
async function generateRemoteShot(input: {
  characters: Array<Character>;
  modelSelection: ModelSelection;
  seedInput: string;
  selectedCandidate: { name: string };
  shot: Shot;
  shotSize: ShotSizeState;
}): Promise<string> {
  const { characters, modelSelection, selectedCandidate, seedInput, shot, shotSize } = input;
  const mode = modelSelection.mode === "" ? "T2I" : modelSelection.mode;
  const referenceUrls = mode === "I2I" ? remoteReferenceUrls(shot, characters) : [];
  return apiGenerateImage({
    prompt: shot.prompt,
    negative: shot.negativePrompt || undefined,
    size:
      shot.params.size !== undefined && shot.params.size !== ""
        ? paramString(shot.params.size, shotSizeToParam(shotSize))
        : shotSizeToParam(shotSize),
    model: selectedCandidate.name,
    mode,
    ...(referenceUrls.length > 0 ? { images: referenceUrls } : {}),
    seed: resolveSeed(seedInput),
    ...shotSizeToRelay(shotSize),
  });
}

export const ShotStudio = ({
  shots,
  scenes,
  characters,
  styles,
  modelSelection,
  onModelSelectionChange,
  projectId,
  onOpenModelAdapters,
  onShotsChange,
  onNotice,
  onCancelShot,
  onNextStage,
  onPrevStage,
}: Props) => {
  /* 模型候选目录（#4834）：与测试模型页同一份读数；按选中模型分流本地 / 远端。 */
  const catalog = useModelCatalog("image", modelSelection.mode);
  const selectedCandidate = catalog.resolveCandidate(modelSelection.model);
  const isLocal = selectedCandidate?.workflow !== undefined;
  const channelLabel = selectedCandidate === null ? "未选模型" : isLocal ? "本地" : "API";
  /** 高级 · 种子输入（空 = 每次自动随机；数字 = pin 住复现）。 */
  const [seedInput, setSeedInput] = React.useState("");
  /** 全镜头共用的「比例 + 像素 + 对齐」尺寸三段状态（issue #145 需求 3）。
   * 初值取第一条镜头已带的 WxH 参数反解，历史尺寸不丢。 */
  const [shotSize, setShotSize] = React.useState<ShotSizeState>(() =>
    parseShotSize(shots[0]?.params.size ?? undefined),
  );
  /* 多镜头同时在跑时的**按条目**进度表（节流 + 同值短路 + 卸载守卫都收在
   * 出口里，规范 16 §16.2.4.68）。此前这一行在两个文件里逐字相同。 */
  const { progress, report: reportProgress, flush: flushProgress } = useThrottledProgressMap();
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  /* 批处理的忙碌位走唯一出口（规范 16 §16.2.4.71）：它此前复位写在循环之后，
   * 循环里抛错就永远停在「批处理中」。 */
  const batch = useBusyAction();
  /** 提示词被用户手改过的镜头 —— 自动预填不得覆盖。 */
  const editedRef = React.useRef<Set<string>>(new Set());

  const busyCount = React.useMemo(
    () => shots.filter((s) => s.status === "running").length,
    [shots],
  );
  const doneCount = React.useMemo(
    () => shots.filter((s) => s.imageUrl !== undefined && s.imageUrl !== "").length,
    [shots],
  );
  const failedCount = React.useMemo(
    () => shots.filter((s) => s.status === "failed").length,
    [shots],
  );
  const pending = React.useMemo(
    () =>
      shots.filter(
        (s) =>
          (s.imageUrl === undefined || s.imageUrl === "") &&
          (s.status === "idle" || s.status === "failed"),
      ),
    [shots],
  );

  // ── 自动预填：分镜输出 → 图片提示词（逻辑收在 useAutoFillPrompts）──
  useAutoFillPrompts(shots, { scenes, characters, styles }, onShotsChange, editedRef);

  function patchShot(id: string, p: Partial<Shot>) {
    onShotsChange((prev) => prev.map((s) => (s.id === id ? { ...s, ...p } : s)));
  }

  function setShotError(id: string, message: string | undefined) {
    setErrors((prev) => {
      if (message !== undefined && message !== "") {
        return { ...prev, [id]: message };
      }
      return omitKey(prev, id);
    });
  }

  /** 等一个本地 ComfyUI 任务；SSE 流落定后 resolve。
   *
   * 安全阀走 `observeTaskUntilSettled` 的无响应看门狗（#4597）：进展帧续期，
   * 连续 30 分钟静默才触发；触发时先查任务真值对账——其实已成功就采纳产物。 */
  async function runLocalTask(shotId: string, taskId: string): Promise<void> {
    return new Promise<void>((resolve) => {
      observeTaskUntilSettled({
        taskId,
        timeoutMs: LOCAL_TASK_TIMEOUT_MS,
        onProgress: (p) => {
          reportProgress(shotId, p);
        },
        onOutput: (out) => {
          /* 只收图片产物（#4596）：「排除另一种」会把后到的 text/other 产物
           * 覆盖进 imageUrl（工作流带 ShowText 类输出节点时很常见）。 */
          if (isWantedOutput("image", out)) {
            patchShot(shotId, { imageUrl: out.url });
          }
        },
        onSettled: (r) => {
          /* 落定即写终值（见 VideoStudio 同处注释）。 */
          flushProgress(shotId, 100);
          patchShot(shotId, { status: r.ok ? "done" : "failed" });
          if (!r.ok) {
            setShotError(shotId, r.message ?? "生成失败");
          }
          resolve();
        },
        onIdleTimeout: (snapshot) => {
          const out =
            snapshot?.status === "SUCCEEDED"
              ? (snapshot.outputs.find((o) => o.kind === "image") ?? snapshot.outputs[0])
              : undefined;
          if (out) {
            flushProgress(shotId, 100);
            patchShot(shotId, { status: "done", imageUrl: out.url });
          } else {
            patchShot(shotId, { status: "failed" });
            setShotError(shotId, "任务超时（30 分钟无进展）");
          }
          resolve();
        },
      });
    });
  }

  /** 返回本机任务的 taskId（抽卡优选要收集候选；API 直连与门禁早退为 null）。 */
  async function generateShot(shot: Shot): Promise<string | null> {
    if (!shot.prompt.trim()) {
      setShotError(shot.id, "提示词为空,请先填写或完成上一阶段提取");
      return null;
    }
    /* 门禁放在入口（#4834）：没选模型（或选中候选已下架）不带空 workflow id
     * 去拉详情，也不落到按「通道设置里最后一个模型」的旧回落。 */
    if (selectedCandidate === null) {
      setShotError(shot.id, "请先选择图片模型（先选模式：文生图 / 图像编辑…，再选模型）");
      return null;
    }
    setShotError(shot.id, undefined);
    patchShot(shot.id, { status: "running" });
    try {
      if (selectedCandidate.workflow !== undefined) {
        /* 本地模型 = 工作流库工作流（`wf::<id>`）：走与画布一致的本地链路。 */
        const localWorkflowId = selectedCandidate.workflow.id;
        /* 镜头存的是尺寸表达（老数据可能是"832x1216"，回读时归一）——
         * 尺寸只表达一次，两种目标形状都由它现算。 */
        const sizeSpec = parseShotSize(
          shot.params.size !== undefined && shot.params.size !== "" ? shot.params.size : shotSize,
        );
        /* 参考图（流程 §4 的口径，#4355）：镜头级多选（首张为主图）优先，
         * 留空回落出场角色的定妆照；没连参考图口的工作流会经 unmatched 提示，
         * 上传失败只提示失败数。 */
        const refs = await prepareShotReferences(shot, characters);
        if (refs.failedCount > 0) {
          onNotice(`${refs.failedCount} 张参考图上传失败，本次生成未使用它们`);
        }
        /* 没有内置模板作为回落：本地通道必须先在工作流库选好一个生图工作流
         *（封装口径只暴露 提示词 / 尺寸 / 参考图，其余走工作流默认值），否则
         * 没有可执行的图。见 generateShot 入口的门禁。 */
        /* 角色 LoRA（FR-QA-02③ · #2622）：出场角色里第一个绑定的生效
         * （多角色链式加载另立）；工作流没连 lora 口 → unmatched 提示。 */
        const characterIds = new Set(shot.characterIds);
        const loraChar = characters
          .filter((c) => characterIds.has(c.id))
          .find((c) => c.loraName !== undefined && c.loraName !== "");
        const loraName = loraChar?.loraName;
        const loraStrength = loraChar?.loraStrength;
        const built = await buildLibraryWorkflowInput(localWorkflowId, {
          prompt: shot.prompt,
          negativePrompt: shot.negativePrompt || undefined,
          size: sizeSpec,
          ...(loraName !== undefined && loraName !== ""
            ? {
                loraName,
                ...(loraStrength === undefined ? {} : { loraStrength }),
              }
            : {}),
          // 高级 · 种子：默认随机（留空每次新 seed），填数字则 pin 住（见 resolveSeed）。
          seed: resolveSeed(seedInput),
          ...(refs.files.length > 0 ? { referenceImages: refs.files } : {}),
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
        patchShot(shot.id, { taskId, status: "running" });
        await runLocalTask(shot.id, taskId);
        return taskId;
      }
      const url = await generateRemoteShot({
        shot,
        characters,
        selectedCandidate,
        modelSelection,
        shotSize,
        seedInput,
      });
      patchShot(shot.id, { status: "done", imageUrl: url });
      return null;
    } catch (error: unknown) {
      patchShot(shot.id, { status: "failed" });
      setShotError(shot.id, errorMessage(error, "生成失败"));
      return null;
    }
  }

  /** 抽卡优选（FR-QA-04④ · #2612）：连发 N 次单镜生成收集候选任务号，
   *  服务端逐张视觉评审选均分最高者；赢家 imageUrl / taskId / 评审判定
   *  patch 回镜头草稿（草稿自动保存落 production）。仅本地通道有任务行可评。
   *  忙标记走 useItemAction（P37 出口），不自己养一条「某一条在忙」。 */
  const gachaAction = useItemAction();
  const gachaShot = (shot: Shot, count: number): Promise<void> =>
    gachaAction.run(shot.id, async () => {
      const taskIds: Array<string> = [];
      for (let i = 0; i < count; i++) {
        // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
        const tid = await generateShot(shot);
        if (tid !== null && tid !== "") {
          taskIds.push(tid);
        }
      }
      if (taskIds.length < 2) {
        onNotice("有效候选不足 2 张（生成失败或无任务行），无法优选");
        return;
      }
      try {
        const res = await autoselectShot(projectId, shot.id, taskIds);
        patchShot(shot.id, {
          taskId: res.winnerTaskId,
          imageUrl: res.winnerImageUrl,
          status: "done",
        });
        const summary = res.candidates
          .map((c) => {
            const mean = c.verdict ? reviewScoreMean(c.verdict) : null;
            return `${c.taskId.slice(-4)}：${mean === null ? "无产物" : (fixed(mean, 1) ?? "?")}`;
          })
          .join(" / ");
        onNotice(`优选完成：…${res.winnerTaskId.slice(-4)} 胜出（${summary}）`);
      } catch (error: unknown) {
        onNotice(errorMessage(error, "优选失败"));
      }
    });

  /* 当前检查器里的镜头（ISSUE #5324）：缺省落在第一镜，删镜后回落到新的第一镜。
   * 胶片条只负责选中，不再「滚动到卡片」——属性都在右侧检查器里。 */
  const [selectedShotId, setSelectedShotId] = React.useState<string | null>(null);
  const selectedShot = shots.find((shot) => shot.id === selectedShotId) ?? shots[0] ?? null;
  /* AI 评审 / 人工裁决复用既有弹窗（网络在 useShotReview 里），这里只管打开哪一镜。 */
  const [reviewShotId, setReviewShotId] = React.useState<string | null>(null);
  const reviewShot = shots.find((shot) => shot.id === reviewShotId) ?? null;

  async function generateBatch() {
    if (pending.length === 0) {
      return;
    }
    await batch.run(() =>
      /* 有界并发（见 WORKSHOP_BATCH_CONCURRENCY）：在跑的与排队的同存，
       * 不再「await 一条到底再提交下一条」地空转。 */
      runWithConcurrency([...pending], WORKSHOP_BATCH_CONCURRENCY, async (shot) => {
        // 每轮重新检查存活 —— 用户可能在运行中编辑 / 删除。
        if (shot.status === "running" || (shot.imageUrl !== undefined && shot.imageUrl !== "")) {
          return;
        }
        await generateShot(shot);
      }),
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <ShotStudioToolbar
        batchBusy={batch.busy}
        batchReady={selectedCandidate !== null}
        busyCount={busyCount}
        doneCount={doneCount}
        failedCount={failedCount}
        modelSelection={modelSelection}
        onGenerateBatch={() => {
          void generateBatch();
        }}
        onJumpToFailure={() => {
          const failed = shots.find((shot) => shot.status === "failed");
          if (failed !== undefined) {
            setSelectedShotId(failed.id);
          }
        }}
        onModelSelectionChange={onModelSelectionChange}
        onOpenModelAdapters={onOpenModelAdapters}
        onSeedChange={setSeedInput}
        onShotSizeChange={setShotSize}
        pendingCount={pending.length}
        seedInput={seedInput}
        shotSize={shotSize}
        totalCount={shots.length}
      />
      {shots.length === 0 ? (
        <ShotStudioEmpty onPrevStage={onPrevStage} />
      ) : (
        /* 镜头板 + 属性检查器（ISSUE #5324）：左列用可扫的镜头板总览进度，
         * 右列检查器承载选中镜头的全部可编辑属性，按语义分区折叠。 */
        <div className="grid min-w-0 items-start gap-3 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="flex min-w-0 flex-col gap-2">
            <ShotFilmStrip
              layout="grid"
              onJump={(shot) => {
                setSelectedShotId(shot.id);
              }}
              selectedId={selectedShot?.id}
              shots={shots}
            />
            <p className="text-ink-soft text-2xs">
              点选镜头查看与编辑属性；镜头板上的状态条显示成图 / 失败 / 评审进度。
            </p>
          </div>
          {selectedShot !== null && (
            <ShotInspector
              allShots={shots}
              busyCount={busyCount}
              channelLabel={channelLabel}
              characters={characters}
              error={errors[selectedShot.id]}
              gachaBusy={gachaAction.isBusy(selectedShot.id)}
              isLocal={isLocal}
              modelReady={selectedCandidate !== null}
              onAnchorsChange={(id, anchors) => {
                patchShot(id, { anchors });
              }}
              onCancel={(s) => {
                onCancelShot(s);
              }}
              onCoverageChange={(id, patch) => {
                patchShot(id, patch);
              }}
              onGacha={(s, n) => {
                void gachaShot(s, n);
              }}
              onGenerate={(s) => {
                void generateShot(s);
              }}
              onOpenReview={(s) => {
                setReviewShotId(s.id);
              }}
              onPromptChange={(id, prompt) => {
                editedRef.current.add(id);
                patchShot(id, { prompt });
              }}
              onReferenceImagesChange={(id, images) => {
                patchShot(id, { referenceImages: images });
              }}
              onRolesChange={(id, roles) => {
                patchShot(id, { referenceRoles: roles });
              }}
              onSegmentsChange={(id, segments) => {
                patchShot(id, { segments });
              }}
              progress={progress[selectedShot.id] ?? 0}
              scenes={scenes}
              shot={selectedShot}
            />
          )}
        </div>
      )}

      {/* 收尾行：状态与阶段导航同级但不同权重——导航是 ghost，真正的本段主操作在列表之上。 */}
      <div className="border-border-subtle flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <p className="text-ink-muted text-2xs">
          {shots.length > 0
            ? `已生成 ${doneCount}/${shots.length} 镜 — 图片会自动作为下一阶段「视频生成」的首帧;缺失镜头仍可回上一阶段补齐。`
            : "镜头就绪后可在上方批量出图。"}
        </p>
        <Button onClick={onNextStage} size="sm" variant="ghost">
          下一阶段 →
        </Button>
      </div>

      {reviewShot !== null && (
        <ShotReviewDialog
          onOpenChange={(open) => {
            if (!open) {
              setReviewShotId(null);
            }
          }}
          open
          projectId={projectId}
          shot={{
            id: reviewShot.id,
            name: reviewShot.sceneHeading || `镜头 ${reviewShot.index + 1}`,
          }}
        />
      )}
    </div>
  );
};
