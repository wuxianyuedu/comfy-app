"use client";

// 工坊管线的全部业务逻辑：状态、草稿持久化、资源拉取、生图流程、派生进度。
// 视图层只消费这里返回的 controller，不持有任何业务规则。

import React from "react";
import { emitAppEvent } from "~/lib/app-events";
import { getActiveId } from "~/lib/project-canvas/canvas-store";

import type { ApiChannelsView } from "~/lib/workshop/api-channel-shared";
import { cancelLocalTask } from "~/lib/workshop/generation-client";
import { fetchProductionProgress } from "~/lib/production/production-client";
import { errorMessage } from "~/lib/error-message";
import { beginStaleRun } from "~/lib/stale-run";
import {
  useWorkshopBootstrapData,
  useWorkshopDraftRestore,
  useWorkshopTaskRecovery,
} from "./use-workshop-pipeline-effects";
import { useWorkshopGeneration, type ShotProgressMap } from "./use-workshop-generation";
import { useCharacterPortrait } from "./use-character-portrait";
import { useWorkshopModelSelections } from "./use-workshop-model-selections";
import { useWorkshopProductionSync } from "./use-workshop-production-sync";
import {
  DEFAULT_META,
  draftModelSelections,
  emptyWorkshopDraft,
  readWorkshopDraft as readDraft,
  writeWorkshopDraft as writeDraft,
  type WorkshopDraft,
} from "~/lib/workshop/draft-store";
import { auditDraftElements } from "~/lib/workshop/draft-integrity";
import type { Character, ProjectMeta, Scene, Shot, StyleRef } from "~/lib/workshop/types";
import {
  buildHealthSnapshot,
  buildMissingSummary,
  computeProgressPct,
  computeStageRatios,
  stagePrereq,
  STAGE_DEFS,
  STAGE_TITLES,
  type StageViewContext,
  type Tab,
} from "~/components/workshop/stage-config";

/* #6444 拆件：控制器 / 抽取会话类型住 `-types`、抽取 hook 住 `-extract`。
 * 这里按原路径转出，`~/components/workshop/hooks/use-workshop-pipeline` 的导入面零改动。 */
import { useExtractSession } from "./use-workshop-pipeline-extract";
import type { WorkshopPipelineController } from "./use-workshop-pipeline-types";

export { useExtractSession } from "./use-workshop-pipeline-extract";
export type {
  ExtractSession,
  ExtractSessionActions,
  WorkshopPipelineController,
} from "./use-workshop-pipeline-types";

/* ── 工坊草稿存储层（Phase 2：并入统一 proj_* 项目） ──
 *
 *  工坊不再是独立的多项目体系：当前项目 = 画布活跃 proj_*（getActiveId），
 *  草稿按 proj_* 各存一个键，服务端镜像 workshopDraft 也以 proj_* 为主键。
 *  项目的新建 / 切换 / 删除统一在首页（canvas-store）发生，工坊只跟随所在项目。 */

/* 工坊草稿的存储原语（WorkshopDraft 类型 / DEFAULT_META / readDraft / writeDraft /
 *  parseDraft / draftKeyFor / buildProductionPayload）已下沉到
 *  `~/lib/workshop/draft-store` 与 `~/lib/production/payload`——画布生成态回写
 *  （Phase 3c-2b）要写同一份按 proj_* 存的草稿，两侧必须共用同一套键规则与组装
 *  口径（§12.12 去重、§12.18 复用优先）。这里只留工坊恢复专用的两个本地转换。 */

/** 页面加载期间只读一次 localStorage（多个 state 惰性初始化器共用）。
 *  工坊当前项目 = 画布活跃 proj_*（getActiveId）；Phase 1 闸门保证进入工坊时
 *  已有活跃项目，异常无活跃项目时返回 null，state 落默认值。 */
let workshopDraftCache: WorkshopDraft | null | undefined;
function loadWorkshopDraftOnce(): WorkshopDraft | null {
  /* invalidateDraftCache() 卸载时把缓存置 null 标记「需从 localStorage 重读」，
   * 这里须用 ??=（null / undefined 都重读），否则重挂载读回旧缓存 → 切页签丢内容。 */
  const pid = getActiveId();
  if (pid === null || pid === "") {
    return null;
  }
  workshopDraftCache ??= readDraft(pid);
  return workshopDraftCache;
}

/* 进度类型随生成逻辑一起住在 `use-workshop-generation`；这里再导出一次，
   保持主管线的对外类型面不变（消费方仍从本文件取）。 */
export type { ShotProgressMap };

/** 工坊「从剧本提取」/工具类会话的界面状态。
 *  提取是长耗时异步流程：切走页签只卸载 stage 组件、controller 常驻，故
 *  busy/progress/status/error/channel/执行日志统一收在 controller 层 ——
 *  提取中切页签再切回，进度与日志不丢。 */
export type UseWorkshopPipelineOptions = {
  controlledTab?: Tab;
  onControlledTabChange?: (tab: Tab) => void;
};

/** 阶段游标的接管（自治 / 受控双模，ISSUE #4765）：游标状态与「最新 setTab /
 *  接管方式」的 ref 镜像都收在这里 —— 主管线只消费；只跑一次的挂载回填 effect
 *  经 ref 读当次值，不把受控位拖进依赖数组。 */
function useWorkshopStageCursor(options: UseWorkshopPipelineOptions): {
  controlledTabRef: React.RefObject<Tab | undefined>;
  setTab: (next: Tab) => void;
  setTabRef: React.RefObject<(next: Tab) => void>;
  tab: Tab;
} {
  const { controlledTab, onControlledTabChange } = options;
  const [internalTab, setInternalTab] = React.useState<Tab>("script");
  /* 受控优先：外层给了游标就全听外层的；自治模式用内部状态。 */
  const tab = controlledTab ?? internalTab;
  const setTab = React.useCallback(
    (next: Tab) => {
      setInternalTab(next);
      onControlledTabChange?.(next);
    },
    [onControlledTabChange],
  );
  const setTabRef = React.useRef(setTab);
  const controlledTabRef = React.useRef(controlledTab);
  React.useEffect(() => {
    setTabRef.current = setTab;
    controlledTabRef.current = controlledTab;
  });
  return { controlledTabRef, setTab, setTabRef, tab };
}

export function useWorkshopPipeline(
  options: UseWorkshopPipelineOptions = {},
): WorkshopPipelineController {
  const { tab, setTab, setTabRef, controlledTabRef } = useWorkshopStageCursor(options);
  const [meta, setMeta] = React.useState<ProjectMeta>(
    () => loadWorkshopDraftOnce()?.meta ?? DEFAULT_META,
  );
  const [scenes, setScenes] = React.useState<Array<Scene>>(
    () => loadWorkshopDraftOnce()?.scenes ?? [],
  );
  const [characters, setCharacters] = React.useState<Array<Character>>(
    () => loadWorkshopDraftOnce()?.characters ?? [],
  );
  const [shots, setShots] = React.useState<Array<Shot>>(() => loadWorkshopDraftOnce()?.shots ?? []);
  const [styles, setStyles] = React.useState<Array<StyleRef>>([]);
  /* 各生成入口的模型选择（#4834）：统一为测试模型级联的取值空间，随草稿持久化；
   * 状态与派生收在子 hook（§12.13）。旧草稿的 workflowId / videoWorkflowId 在
   * 这里映射成 `wf::<id>` 的本地模型选择，恢复不丢。 */
  const {
    modelSelections,
    setModelSelection,
    replaceAll: replaceModelSelections,
    workflowId,
    videoWorkflowId,
  } = useWorkshopModelSelections(
    draftModelSelections(loadWorkshopDraftOnce() ?? emptyWorkshopDraft()),
  );
  /* 镜头进度的节流闸门（见 `~/components/ui/use-throttled-progress`）。 */
  const [rendered, setRendered] = React.useState(false);
  const [apiChannels, setApiChannels] = React.useState<ApiChannelsView | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  // ── 提取会话收归 controller：切页签卸载只丢 stage 组件，此处常驻 ──
  const [characterExtract, characterExtractActions] = useExtractSession("local", "character");
  const [storyboardExtract, storyboardExtractActions] = useExtractSession("local", "storyboard");

  // 剧本内容默认为空，全部内容经 localStorage 草稿持久化
  // （防抖自动保存，挂载时惰性恢复）。
  const [scriptMarkdown, setScriptMarkdown] = React.useState(
    () => loadWorkshopDraftOnce()?.scriptMarkdown ?? "",
  );
  const [isScriptEditorOpen, setIsScriptEditorOpen] = React.useState(false);

  /* ── 所在项目：= 画布活跃 proj_*（Phase 2 并入统一项目）。工坊内不切项目，
   *  切换在首页发生 → 重挂载时按新的 getActiveId 读对应草稿。 ── */
  const [activeProjectId] = React.useState<string>(() => getActiveId() ?? "");

  // ── 角色定妆照会话（同提取会话：由 controller 常驻，切页签不丢进度；
  //    候选写在角色对象上，随草稿持久化）──
  const [characterPortrait, characterPortraitActions] = useCharacterPortrait({
    setCharacters,
    projectId: activeProjectId,
  });

  /** 当前全部可持久化内容（落盘、切换前保存都用它）。workflowId / videoWorkflowId
   *  是模型选择的派生兼容读数（本地工作流候选才非空），照旧落盘供旧读数。 */
  const currentDraft = React.useCallback(
    (): WorkshopDraft => ({
      meta,
      scriptMarkdown,
      scenes,
      characters,
      shots,
      workflowId,
      videoWorkflowId,
      modelSelections,
    }),
    [meta, scriptMarkdown, scenes, characters, shots, workflowId, videoWorkflowId, modelSelections],
  );

  /** 把一份草稿灌进所有受管 state（切换 / 删除项目后接手时调用）。 */
  const applyDraft = React.useCallback(
    (draft: WorkshopDraft) => {
      setMeta(draft.meta);
      setScenes(draft.scenes);
      setCharacters(draft.characters);
      setShots(draft.shots);
      replaceModelSelections(draftModelSelections(draft));
      setScriptMarkdown(draft.scriptMarkdown);
    },
    [replaceModelSelections],
  );

  /* 写穿与挂载对账（#5147 / #4023）沉在 `./use-workshop-production-sync`：
   * 自动保存只发相对挂载基线的差异、整份快照带版本凭据、挂载时采纳服务端更新的内容。
   * 主管线只消费它的三个 ref 与两个动作（§12.13 的函数长度闸）。 */
  /* 解构成局部名再消费（不整包透传）：`persistNow` / `settleRestore` 是稳定的
   * `useCallback`，可以直接进依赖数组；而整包对象每次渲染都是新的，进依赖会让
   * 卸载兜底那条 effect 每渲染跑一次。 */
  const {
    adoptServerProduction,
    dismissServerChanged,
    latestDraftRef,
    persistLatest,
    persistNow,
    restoreSettledRef,
    serverChanged,
    serverChangedSummary,
    settleRestore,
    stageRef,
  } = useWorkshopProductionSync({
    activeProjectId,
    applyDraft,
    currentDraft,
    setNotice,
    setDraftCache: (draft) => {
      workshopDraftCache = draft;
    },
    stage: tab,
    rendered,
  });
  /** 阶段游标的 ref 镜像（progress 恢复那条 effect 读它）。 */
  const tabRef = stageRef;
  /* 项目 id 的 ref 镜像（progress 恢复与草稿镜像对账都要读它）。 */
  const activeProjectRef = React.useRef(activeProjectId);
  React.useEffect(() => {
    activeProjectRef.current = activeProjectId;
  });

  /** 卸载时让模块级草稿缓存失效，避免组件重挂载时读回旧的当前项目草稿。 */
  const invalidateDraftCache = () => {
    workshopDraftCache = null;
  };

  /* 自动保存只写当前项目的键；因此这里不需要动 React state，也就不会自触发形成回环。 */
  React.useEffect(() => {
    /* 对账未落定不放行（#4023）：先等服务端比完「谁新」，再开始写穿。 */
    if (!restoreSettledRef.current) {
      return;
    }
    const timer = setTimeout(() => {
      persistNow(currentDraft());
    }, 600);
    return () => {
      clearTimeout(timer);
    };
  }, [activeProjectId, currentDraft, tab, rendered, persistNow, restoreSettledRef]);

  /* 卸载兜底保存：只靠 600ms 防抖，编辑后立刻切页签时定时器被 clear 来不及落盘；
   * 且模块级草稿缓存只在首次挂载读一次，重挂载会读到旧缓存 —— 两处叠加正是
   *「切页签后剧本内容丢失」的根因。卸载时立即落盘 + 让缓存失效；cleanup 经 ref
   * 取最新值，避免闭包捕获旧草稿。服务端写穿在对账未落定时不发（#4023）。 */
  React.useEffect(() => {
    return () => {
      persistLatest();
      invalidateDraftCache();
    };
    // 仅在卸载时执行一次
  }, [persistLatest]);

  /* 挂载回填的对账（#4023）沉在 `./use-workshop-pipeline-effects` 的
   * `useWorkshopDraftRestore`：本地为空、或服务端镜像比本地**新**（版本对账）时
   * 采用服务端内容；对账落定前不放行自动保存 / 卸载兜底的服务端写穿。 */
  useWorkshopDraftRestore({
    activeProjectRef,
    latestDraftRef,
    onAdopt: (draft) => {
      writeDraft(activeProjectRef.current, draft);
      applyDraft(draft);
      // 让模块级草稿缓存也指向恢复后的内容，避免再次重挂载读到旧空草稿。
      workshopDraftCache = draft;
    },
    onSettled: settleRestore,
  });

  /* Phase 4（设计 §7）：完成状态以 production 表的 progress 为单一持久来源。
   * 挂载时从持久化 progress 恢复 rendered —— 修「rendered 只在 React state、刷新即丢」；
   * 并在用户尚未导航（tab 仍是默认 script）时一并恢复阶段游标。服务端 progress 是本组件
   * 自己 push 上去的权威值，恢复不会覆盖进内容编辑；作废守卫用 beginStaleRun（规范 16 §16.2.4.34），
   * 卸载即 dispose、结论不落地。 */
  React.useEffect(() => {
    const activeId = activeProjectRef.current;
    if (!activeId) {
      return;
    }
    const guard = beginStaleRun();
    void (async () => {
      const progress = await fetchProductionProgress(activeId);
      if (!progress) {
        return;
      }
      guard.commit(() => {
        setRendered(progress.rendered);
        /* 游标恢复只属于自治模式：受控模式（项目页左列表）里用户点的是哪段
         * 就停在哪段，不由持久化进度把界面拽去别处（ISSUE #4765）。 */
        if (controlledTabRef.current === undefined && tabRef.current === "script") {
          setTabRef.current(progress.stage);
        }
      });
    })();
    return () => {
      guard.dispose();
    };
    /* 两个 ref 恒稳（镜像在 useWorkshopStageCursor 里逐帧更新），列进来只为
     * 过 exhaustive-deps：effect 仍只在挂载时跑一次。 */
  }, [controlledTabRef, setTabRef, tabRef]);

  /* 首挂载三路拉取（技能列表 / API 通道 / 工作流库清单）——沉在
   * `./use-workshop-pipeline-effects` 的 `useWorkshopBootstrapData`。 */
  useWorkshopBootstrapData({ setStyles, setApiChannels });

  /* 提示条不自动消失：写入 notice 的都是错误 / 门禁 / 「未生效」警告，
   * 4 秒自灭曾让失败原因来不及读（规范 10 §10.3.1 的可见出口要求）。
   * 消除走视图常驻的「关闭」按钮（dismissNotice）；新提示整条替换旧提示。 */

  /* 单镜生图的执行态与编排（generating / shotProgress / buildShotInput /
   * generateShot）已拆到 `use-workshop-generation` —— 它只服务「跑一次生成」，
   * 混在主管线里会让「草稿与六段状态」和「高频进度回写」每次改动互相碰到。 */
  const generation = useWorkshopGeneration({
    workflowId,
    characters,
    projectId: activeProjectId,
    setShots,
    notify: setNotice,
  });

  /* 镜头目标数从场景表派生（每场景至少算 1 镜，与导入时铺占位镜头的口径同源）；
   * 场景还没拆出来时它是 0 —— 此时「还差几镜」没有可信答案，清单就不报缺口。 */
  const shotTarget = scenes.reduce((sum, scene) => sum + Math.max(1, scene.shotCount), 0);

  /** 取消一个进行中的本机任务（生图 / 视频通用）。真正把界面收尾的是观察
   *  循环：task.cancel 把任务置 CANCELLED，SSE 的终态帧随后落定 —— 状态回
   *  failed、提示「已取消，可重新生成」。这里只负责发起取消并把失败原因
   *  说清（任务可能恰好已结束）。 */
  const cancelShotTask = React.useCallback(async (shot: Shot, target: "image" | "video") => {
    const taskId = target === "video" ? shot.clipTaskId : shot.taskId;
    if (taskId === undefined || taskId === "") {
      setNotice("该任务无法取消（非本机任务，或已经结束）");
      return;
    }
    try {
      await cancelLocalTask(taskId);
      setNotice("已发送取消请求，正在等待任务停止…");
    } catch (error: unknown) {
      setNotice(errorMessage(error, "取消失败（任务可能已经结束）"));
    }
  }, []);

  /* 恢复失联任务（刷新 / 切走页签后重挂载）——沉在
   * `./use-workshop-pipeline-effects` 的 `useWorkshopTaskRecovery`：查 task 表
   * 真值决定「直接回写产物 / 重订阅等终态 / 如实按失败收尾」。 */
  useWorkshopTaskRecovery({
    latestDraftRef,
    setShots,
    setNotice,
    watchShotTask: generation.watchShotTask,
  });

  const imageDoneCount = shots.filter(
    (item) => item.imageUrl !== undefined && item.imageUrl !== "",
  ).length;
  const clipDoneCount = shots.filter(
    (item) => item.clipUrl !== undefined && item.clipUrl !== "",
  ).length;
  const scriptReady = !!scriptMarkdown.trim() || scenes.length > 0;

  /* 草稿里「形状不认识但仍要留着」的那些元素（台账 F13″）。
   * 结论是**读时派生**的：`workshopDraft` 表一列一字段，DTO 上加个标记字段没有落库的家
   * （写进去就在下一次读时消失），而派生还顺带保证了「数据修好了标记就没了」不会失配。
   * 判据本体在 `~/lib/workshop/draft-integrity`（服务端镜像与本地缓存两扇门共用一份）。 */
  const integrity = React.useMemo(
    () => auditDraftElements({ scenes, characters, shots }),
    [scenes, characters, shots],
  );

  const viewContext: StageViewContext = React.useMemo(
    () => ({
      scriptReady,
      characterCount: characters.length,
      sceneCount: scenes.length,
      shotCount: shots.length,
      shotTarget,
      imageDoneCount,
      clipDoneCount,
    }),
    [
      scriptReady,
      characters.length,
      scenes.length,
      shots.length,
      shotTarget,
      imageDoneCount,
      clipDoneCount,
    ],
  );

  const missing = React.useMemo(() => buildMissingSummary(viewContext), [viewContext]);

  const stageRatios = computeStageRatios(viewContext, rendered);
  const progressPct = computeProgressPct(stageRatios);
  const prereq = stagePrereq(tab, viewContext);
  const health = buildHealthSnapshot(stageRatios, viewContext);
  const { title: stageTitle, desc: stageDesc } = STAGE_TITLES[tab];
  const stageIndex = STAGE_DEFS.findIndex((stage) => stage.id === tab) + 1;

  const openScriptEditor = React.useCallback(() => {
    setIsScriptEditorOpen(true);
  }, []);

  const closeScriptEditor = React.useCallback(() => {
    setIsScriptEditorOpen(false);
  }, []);

  const saveScriptEditor = React.useCallback(() => {
    setMeta((prev) => ({ ...prev, scriptMarkdown }));
    setIsScriptEditorOpen(false);
  }, [scriptMarkdown]);

  /* 切到全局的「模型适配」视图页签。走 `workspace:navigate` 这条已收口的广播
     （与 `WorkshopAside` 的「在资源库中打开」同一条、同一份载荷类型），不在这里
     穿两层 props 去够 workspace 的 `navigateTo`。 */
  const openModelAdapters = React.useCallback(() => {
    emitAppEvent("workspace:navigate", { view: "model-adapters" });
  }, []);

  /* 阶段⑥「去成片合成 MP4」出口：复用上一条广播，view 换成 "film"。 */
  const goToFilm = React.useCallback(() => {
    emitAppEvent("workspace:navigate", { view: "film" });
  }, []);

  const handleApiChannelsSaved = React.useCallback((channels: ApiChannelsView) => {
    setApiChannels(channels);
  }, []);

  const dismissNotice = React.useCallback(() => {
    setNotice(null);
  }, []);
  const showNotice = React.useCallback((message: string) => {
    setNotice(message);
  }, []);
  const markRendered = React.useCallback(() => {
    setRendered(true);
  }, []);

  return {
    tab,
    setTab,
    stageIndex,
    stageTitle,
    stageDesc,
    stageRatios,
    progressPct,
    prereq,
    health,
    viewContext,
    missing,

    meta,
    setMeta,
    scriptMarkdown,
    setScriptMarkdown,
    scenes,
    setScenes,
    characters,
    setCharacters,
    shots,
    setShots,
    styles,
    modelSelections,
    setModelSelection,
    workflowId,
    videoWorkflowId,
    apiChannels,
    imageDoneCount,
    clipDoneCount,
    rendered,

    generating: generation.generating,
    shotProgress: generation.shotProgress,
    isScriptEditorOpen,
    notice,
    serverChanged,
    serverChangedSummary,
    integrity,

    characterExtract,
    characterExtractActions,
    storyboardExtract,
    storyboardExtractActions,
    characterPortrait,
    characterPortraitActions,

    generateShot: generation.generateShot,
    cancelShotTask,
    openScriptEditor,
    closeScriptEditor,
    saveScriptEditor,
    openModelAdapters,
    handleApiChannelsSaved,
    adoptServerProduction,
    dismissServerChanged,
    dismissNotice,
    showNotice,
    markRendered,
    goToFilm,
    activeProjectId,
  };
}
