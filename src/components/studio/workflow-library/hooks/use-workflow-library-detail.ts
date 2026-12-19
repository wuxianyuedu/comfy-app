"use client";
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */

// WorkflowLibraryDetail 的全部业务逻辑：详情拉取、格式 / 同步标志派生、页签
// 与源文件弹层开关。视图只消费这里返回的 controller，不持有任何业务规则。

import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import type { SourceModalData } from "~/components/studio/SourceModal";
import type { WorkflowIOMap } from "~/components/studio/workflow-io";
import type { WorkflowNote } from "~/components/studio/workflow-types";
import { useTRPC } from "~/trpc/react";
import {
  buildSourceData,
  DEFAULT_DETAIL_TAB,
  isDetailLoadingFor,
  normalizeWorkflowIO,
  type DetailTab,
  type WorkflowLibraryDetailProps,
} from "../workflow-library-detail-config";
import {
  deriveFormatFlags,
  deriveSyncFlags,
  isTechnicalName,
  sourceOf,
  type WorkflowRow,
} from "../workflow-library-config";
import { resolveWorkflowMode } from "~/lib/workflow/workflow-types";
import {
  resolveEffectiveWorkflowIO,
  type WorkflowIOSource,
} from "~/lib/workflow/workflow-io-effective";
import type { ModelTagSummary } from "~/lib/workflow/workflow-list-types";
import type { WorkflowImageInputPort } from "~/lib/comfyui/workflow-detail-raw";
import { isPlainRecord } from "~/lib/is-record";

/**
 * 「存为官方版 / 存为在线版」两颗按钮是否可见（#5664）。
 *
 * 两条都是**开发期维护**入口：把磁盘工作流复制成同名快照（SQLite INSERT/UPDATE，
 * 磁盘原文件一个字节不动）。正式分发包里没有源码基线可供这类快照操作，故只在
 * 开发构建显示。判据收在纯函数里便于单测；`process.env.NODE_ENV` 由 Next 在构建
 * 期内联成字面量，正式包这一步会被消掉（与同文件 `devTimeout` 同款）。
 */
export function snapshotActionsVisibleToDev(nodeEnv: string | undefined = process.env.NODE_ENV) {
  return nodeEnv === "development";
}

export type WorkflowLibraryDetailActions = {
  /** 磁盘转云端（原「转为在线」，#5394）。 */
  convert: () => void;
  /** 磁盘转官方（#5394）。 */
  convertOfficial: () => void;
  download: () => void;
  edit: () => void;
  exportLocal: () => void;
  /** 打开本机下载目录（#6221）。 */
  openDownloadDir: () => void;
  publish: () => void;
  remove: () => void;
  resync: () => void;
  /** 切换当前工作流的启用态（#5676）。 */
  toggleEnabled: (enabled: boolean) => void;
};

/** 类型 / 模型编辑器的派生数据与动作（规范 17 §17.2 第②层）。 */
export type MetaEditorController = {
  /** 全部可选模型标签（含模式占用明细，ISSUE #4102）。 */
  allModelTags: Array<ModelTagSummary>;
  busy: boolean;
  defaultMode: string;
  /** 已绑定的模型标签名（至多一个；历史数据可能残留多个，展示侧收敛为首项）。 */
  modelTags: Array<string>;
  /** 当前生效的 mode 集合（缺省回退 [taskType]，兼容旧行）。 */
  modes: Array<string>;
  /** 绑定模型标签。返回 `null` = 成功；否则为失败文案（唯一性冲突原因，
   *  ISSUE #4102），弹窗就地展示。 */
  patchModelTags: (names: Array<string>) => Promise<string | null>;
  patchModes: (modes: Array<string>, defaultMode: string) => Promise<void>;
  /** 持久化对外参数落点（预览面板拖圆点改落点 / 断开 / 恢复默认）。
   *  整列写回 `paramMap.source.mode:<模式>`，与编辑器画布同一份形状。 */
  patchParamMap: (next: Record<string, unknown>) => Promise<void>;
  /** 持久化某个 IO 参数的 seed「控件后行为」（fixed/increment/decrement/random）。
   *  写进 workflowIO 条目并整体落库，预览面板与画布运行时共用。 */
  patchSeedMode: (ioKey: string, mode: string) => Promise<void>;
};

export type WorkflowLibraryDetailController = {
  actions: WorkflowLibraryDetailActions;
  /** 详情共用的当前模式（画布卡片列按它渲染；「实际使用」同一份）。
   *  初值取默认模式（`resolveWorkflowMode`：defaultMode → modes[0] → taskType）。
   *  换工作流时重置回该工作流的默认模式。 */
  activeMode: string | null;
  activeTab: DetailTab;
  /** 「转为官方」进行中（按当前选中行判）。 */
  busyConvertOfficial: boolean;
  busyDownload: boolean;
  busyExport: boolean;
  busyPublish: boolean;
  busyResync: boolean;
  /** 启用开关请求在飞（#5676）。 */
  busyToggleEnabled: boolean;
  /** 仅磁盘工作流可另存为官方版（在线 / 未载入占位行不可）。 */
  canConvertOfficial: boolean;
  canExportLocal: boolean;
  canPublish: boolean;
  canResync: boolean;
  /** 画布预览那一份常驻实例是否该挂载（首次访问画布页签之后才为真）。
   *
   *  视图据此决定要不要渲染「编辑对外参数 / 实际使用」共用的那棵子树 ——
   *  默认页签就是画布页签（#5345），打开详情即挂载；一旦访问过就保持挂载
   *  （切回其它页签也不卸载），表单值与运行态才不会丢。 */
  canvasMounted: boolean;
  /** 开发版本机覆盖按工作流超时（#5386）：仅 `NODE_ENV=development` 提供。
   *  正式版不提供 —— 在线工作流的配置跟仓库走，仓库固件是权威。 */
  devTimeout?: {
    currentMs: number | null;
    patch: (ms: number) => Promise<void>;
  };
  /** 磁盘文件相对库里快照有改动（#6314）：对比页签据此决定要不要给「磁盘当前内容」目标。 */
  dirty: boolean;
  /** 当前工作流是否启用（#5676）；未选中时按启用处理。 */
  enabled: boolean;
  errorMessage: string | undefined;
  /** 图里全部 IMAGE / MASK 连线输入口（含未暴露的张量口，#4405）——
   *  参考图装载「追加端口」的候选。详情未排空时为空数组。 */
  imageInputPorts: Array<WorkflowImageInputPort>;
  /** 生效 IO 来源（#5666）：App Mode（`extra.linearData`）或应用内勾选。 */
  ioSource: WorkflowIOSource;
  isLoading: boolean;
  /** 名字是 ComfyUI 默认技术名（纯小写 + 下划线），改用等宽字体更易读。 */
  isTechnical: boolean;
  /** 类型 / 模型编辑器（缺省空实现，调用方可安全忽略）。 */
  metaEditor: MetaEditorController;
  missing: boolean;
  /** 工作流内 note 节点的说明清单（随 detailFull 富化到达，零新增请求）。
   *  「说明」页签用它逐条渲染原文并翻译；详情未排空时为空数组。 */
  notes: ReadonlyArray<WorkflowNote>;
  /** 模板 paramMap（`source.mode:<模式>` 的对外参数落点），画布节点页签据此
   *  标出每个对外参数与它落到的那一行。 */
  paramMap: Record<string, unknown>;
  /** IO 预览页签的整列落库（PATCH workflowIO + 失效 detail / detailFull 缓存）。 */
  patchWorkflowIO: (next: Record<string, unknown>) => Promise<void>;
  /** 切换当前模式（**只改查看/测试语境，不落库**）。
   *
   *  落「默认模式」是另一件事（画布节点卡片的模式下拉走 `patchModes`）：用户
   *  在封装页试着切模式跑一次流程测试，不该顺手改掉这条工作流的默认模式。 */
  setActiveMode: (mode: string) => void;
  setActiveTab: (tab: DetailTab) => void;
  sourceData: SourceModalData | null;
  /** 模板 workflowIO **原始 DB 列**（未经服务端富化）——工作流库 IO 预览页签
   *  以它为落库底稿，避免把富化出来的 label / type / defaultValue 写回库。 */
  storedIO: Record<string, unknown>;
  /** 有可执行图 —— 决定主 CTA 是否可点。 */
  usable: boolean;
  /** null = 左侧未选中工作流，视图据此渲染空态。 */
  workflow: WorkflowRow | null;
  workflowIO: WorkflowIOMap | null;
  /** 工作流**真实声明**的模式（不做 `[taskType]` 兜底）—— IO 预览页签与编辑器
   *  IO 面板同一口径：没配就是没配，如实显示「还没有配置模式」并给就地选模式
   *  的入口（ISSUE #3800）。兜底后的展示值仍走 `metaEditor.modes`（画布卡片 /
   *  封装面板等旧消费方不变）。 */
  workflowModes: Array<string>;
};

/** 生效模式：用户在这条工作流上切过就用切过的，否则用默认模式解析值。
 *  抽成纯函数而不是三元表达式的两个理由：① 判空顺序 —— 没选中时 `modeOverride`
 *  与 `workflow.id` 都为空，`modeOverride?.workflowId === workflow?.id` 会是
 *  `undefined === undefined`，从而去读空的 `modeOverride` 直接抛错；② 分支可单测，
 *  不必挂载整个详情面板。 */
export function resolveActiveMode(
  override: { mode: string | null; workflowId: string } | null,
  workflowId: string | null,
  defaultMode: string | null,
): string | null {
  if (workflowId === null || workflowId === "" || !override) {
    return defaultMode;
  }
  return override.workflowId === workflowId ? override.mode : defaultMode;
}

/** 画布那份常驻实例是否该挂载（ISSUE #4406 第 1 条）。
 *
 *  两个条件或起来：① **当前正停在画布页签**（canvas / use）—— 视图此刻就要显示它，
 *  无论 `canvasVisitedFor` 记的是谁；② 这条工作流此前访问过画布页签 —— 切回其它页签
 *  也不卸载，保住表单值 / 运行态。
 *
 *  此前只有条件②，切换工作流时 `activeTab` 不重置（仍停在画布页签），但新工作流的 id
 *  不等于 `canvasVisitedFor` 记的旧 id → 判成不挂载 → 常驻容器被卸载而其它页签又不匹配
 *  当前 tab → 整块内容空白，只有切回被记住的那条才显示。加上条件① 后：正显示的页签
 *  必然有内容，且 `key={workflow.id}` 保证换工作流时画布实例重建、不残留上一条的状态。 */
export function resolveCanvasMounted(
  activeTab: DetailTab,
  canvasVisitedFor: string | null,
  workflowId: string | null,
): boolean {
  if (workflowId === null || workflowId === "") {
    return false;
  }
  const isCanvasTab = activeTab === "canvas" || activeTab === "use";
  return isCanvasTab || canvasVisitedFor === workflowId;
}

export function useWorkflowLibraryDetail(
  props: WorkflowLibraryDetailProps,
): WorkflowLibraryDetailController {
  const trpc = useTRPC();
  const {
    workflow,
    allModelTags = [],
    onPatchModes,
    onPatchModelTags,
    onPatchWorkflowIO,
    onPatchParamMap,
    isBundleBusy,
    isConvertBusy,
    isExportBusy,
    isPublishBusy,
    isResyncBusy,
    isToggleEnabledBusy,
    onToggleEnabled,
    onEdit,
    onDelete,
    onDownload,
    onOpenDownloadDir,
    onResync,
    onConvertToOnline,
    onConvertToOfficial,
    onPublishToOnline,
    onExportForLocalEdit,
  } = props;

  /* 默认页签 = `DETAIL_TABS` 的第一项（编辑对外参数，#5345）——「默认是哪个」
   *  这条知识只在那张表里写一次，这里不另抄一个页签键，否则重排页签时默认值
   *  会偷偷留在旧档。 */
  const [activeTab, setActiveTab] = useState<DetailTab>(DEFAULT_DETAIL_TAB);
  /* 「画布预览那一份常驻实例该不该挂载」的判据：值为**已经访问过画布页签**的
   *  工作流 id（`null` = 还没访问过）。两页共用常驻实例（切页签不重建）。
   *  维护点在
   *  `setActiveTab`（唯一入口）：状态只由用户点页签触发，避免 effect 里 setState
   *  的循环风险；`selectTab` 把「切页签 + 记录访问」合成一个动作。 */
  const [canvasVisitedFor, setCanvasVisitedFor] = useState<string | null>(null);
  const isCanvasTab = (tab: DetailTab) => tab === "canvas" || tab === "use";
  const handleTabChange = useCallback(
    (tab: DetailTab) => {
      setActiveTab(tab);
      if (isCanvasTab(tab) && workflow) {
        setCanvasVisitedFor(workflow.id);
      }
    },
    [workflow],
  );
  /* 当前模式：初值 = 该工作流的默认模式；换工作流时重置（见 controller 的说明）。
   *  `null` = 用户主动切到了「自动（工作流默认）」——与「还没初始化」靠 workflow.id
   *  区分，故用一个「记住初值来自哪条工作流」的 ref 而不是 effect 里 setState。 */
  const [modeOverride, setModeOverride] = useState<{
    mode: string | null;
    workflowId: string;
  } | null>(null);
  const setActiveMode = useCallback(
    (mode: string) => {
      if (!workflow) {
        return;
      }
      setModeOverride({ workflowId: workflow.id, mode });
    },
    [workflow],
  );

  /* IO 预览页签的落库动作：整列写回，失败由 use-workflow-actions 的出口报出。
   * 与 metaEditor.patchSeedMode 走同一条 PATCH 通道（后者只改一个条目的
   * seedMode，这里整表下发）。 */
  const patchWorkflowIO = useCallback(
    async (next: Record<string, unknown>) => {
      if (!workflow || !onPatchWorkflowIO) {
        return;
      }
      await onPatchWorkflowIO(workflow.id, next);
    },
    [workflow, onPatchWorkflowIO],
  );

  /* 未选中工作流时不发请求（enabled:false）。hooks 顺序必须稳定，因此这里不
   * 做 early return —— 空态交给视图渲染。 */
  const detailQuery = useQuery(
    trpc.workflow.detail.queryOptions({ id: workflow?.id ?? "" }, { enabled: !!workflow }),
  );

  const template = detailQuery.data?.template;

  /* 富化 IO：workflow.detail 直读 DB 列 —— 没有 COMBO 候选表，模式默认值
   * 也可能是旧候选表时代写入的脏值（如简写 "16:9"），照原样渲染，用户
   * 无论怎么选提交的都是服务器不认的值。detailFull 走服务端富化（候选
   * 表解析 + 存量清洗），这里取它的 workflowIO 覆盖原始列；rawJson /
   * graph 等仍用轻量 template，patchSeedMode 也继续以原始列为底稿。 */
  const enrichedQuery = useQuery(
    trpc.workflow.detailFull.queryOptions({ id: workflow?.id ?? "" }, { enabled: !!workflow }),
  );

  /* 就绪条件：当前选中工作流已排空过一次详情请求的数据（或错误）。
   *  `detailQuery.isLoading` 在「换工作流」和「后台 refetch」两种情况下都为
   *  真，但两者都不该让右侧闪一屏占位——前者问的是上一个 key，后者是后台刷新。
   *  判定搬进 config 里的纯函数，本文件只负责喂值。 */
  const detailSettledId = detailQuery.data
    ? (workflow?.id ?? null)
    : detailQuery.error
      ? (workflow?.id ?? null)
      : null;
  const enrichedSettled = !!enrichedQuery.data || !!enrichedQuery.error;
  /* detailFull 是与 detail 并行的第二个请求；两者都排空才把表单交给预览，
   * 否则表单会先按空 IO 渲染再重排一次（左下「首次打开布局切换」）。 */
  const isDetailLoading =
    isDetailLoadingFor(workflow?.id ?? null, detailSettledId) || (!!workflow && !enrichedSettled);

  const workflowIO = useMemo(
    () =>
      normalizeWorkflowIO(enrichedQuery.data?.workflowIO) ??
      normalizeWorkflowIO(template?.workflowIO),
    [enrichedQuery.data, template],
  );

  const sourceData = useMemo(
    () => (workflow ? buildSourceData(workflow, template) : null),
    [workflow, template],
  );

  /* paramMap 只有「画布节点」页签的对外参数标注用得上：以轻量 template 为底
   * 稿（它直读 DB 列，没有富化改写），缺省空对象。 */
  const paramMap = useMemo<Record<string, unknown>>(() => {
    const raw = template?.paramMap;
    return isPlainRecord(raw) ? raw : {};
  }, [template]);

  /* 「存为官方 / 在线版」（#5664）：两条都是**开发期维护**入口 —— 把磁盘
   * 工作流复制成同名快照（SQLite INSERT/UPDATE，磁盘原文件一个字节不动）。
   * 正式分发包里没有源码基线可供这类快照操作，两颗按钮随 can* 恒 false 不渲染。
   * 判据走纯函数（可单测），NODE_ENV 由 Next 构建期内联、正式包分支被消掉。 */
  const canSnapshotToOnline = snapshotActionsVisibleToDev();

  /* 开发版本机覆盖（#5386）：Next 在构建期把 NODE_ENV 内联成字面量，正式包里
   * 这段分支会被消掉。写回走既有的 patchParamMap 整列透传，只替换 timeoutMs，
   * 不抹掉对外参数连线 / 模式默认值 / 多参考图端点。 */
  const devTimeout = useMemo(() => {
    if (process.env.NODE_ENV !== "development") {
      return undefined;
    }
    const raw = paramMap.timeoutMs;
    const currentMs = typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : null;
    return {
      currentMs,
      patch: async (ms: number) => {
        if (!workflow || !onPatchParamMap) {
          return;
        }
        await onPatchParamMap(workflow.id, { ...paramMap, timeoutMs: ms });
      },
    };
  }, [onPatchParamMap, paramMap, workflow]);

  /* 参考图装载「追加端口」的候选（#4405）：detailFull 从 rawJson 现算的
   * 全图图片族连线口；详情未到 / 旧缓存没有该字段时按空处理。 */
  const imageInputPorts = useMemo<Array<WorkflowImageInputPort>>(
    () => enrichedQuery.data?.imageInputPorts ?? [],
    [enrichedQuery.data],
  );

  /** IO 预览页签的落库底稿：与 paramMap 同源（轻量 template 直读 DB 列）。
   *  富化后的 workflowIO 只用于显示，不能拿去整列写回（见 storedIO 类型说明）。
   *  App Mode 为准时（#5666）底稿是**映射后的**暴露面 —— 引脚来自
   *  `extra.linearData`，同名条目的作者元数据从库里保留；否则仍是原始 DB 列。 */
  const ioResolution = useMemo(
    () =>
      resolveEffectiveWorkflowIO({
        rawJson: template?.rawJson,
        workflowIO: template?.workflowIO,
      }),
    [template?.rawJson, template?.workflowIO],
  );
  const ioSource = ioResolution.source;
  const storedIO = useMemo<Record<string, unknown>>(() => ({ ...ioResolution.io }), [ioResolution]);

  const formatFlags = useMemo(
    () => (workflow ? deriveFormatFlags(workflow) : { hasRaw: false, usable: false }),
    [workflow],
  );

  const syncFlags = useMemo(
    () =>
      workflow ? deriveSyncFlags(workflow) : { dirty: false, missing: false, canResync: false },
    [workflow],
  );

  const actions = useMemo<WorkflowLibraryDetailActions>(
    () => ({
      toggleEnabled: (enabled: boolean) => {
        if (workflow) {
          void onToggleEnabled?.(workflow.id, enabled);
        }
      },
      edit: () => {
        if (workflow) {
          onEdit(workflow.id);
        }
      },
      remove: () => {
        if (workflow) {
          onDelete(workflow.id, workflow.name);
        }
      },
      download: () => {
        if (workflow) {
          onDownload(workflow.id, workflow.name);
        }
      },
      /* 与「下载」同一屏、不需要选中态的工作流上下文：下载是我们发起的动作，
         「打开下载目录」是它的落点，用户在任何一行上点它都该到同一个地方去。 */
      openDownloadDir: () => {
        onOpenDownloadDir();
      },
      resync: () => {
        if (workflow) {
          onResync(workflow.id, workflow.name);
        }
      },
      convertOfficial: () => {
        if (workflow) {
          onConvertToOfficial(workflow.id, workflow.name);
        }
      },
      convert: () => {
        if (workflow) {
          onConvertToOnline(workflow.id, workflow.name);
        }
      },
      publish: () => {
        if (workflow) {
          onPublishToOnline(workflow.id, workflow.name);
        }
      },
      exportLocal: () => {
        if (workflow) {
          onExportForLocalEdit(workflow.id, workflow.name);
        }
      },
    }),
    [
      workflow,
      onToggleEnabled,
      onEdit,
      onDelete,
      onDownload,
      onOpenDownloadDir,
      onResync,
      onConvertToOnline,
      onConvertToOfficial,
      onPublishToOnline,
      onExportForLocalEdit,
    ],
  );
  const metaEditor = useMemo<MetaEditorController>(
    () => ({
      modes:
        workflow?.modes && workflow.modes.length > 0
          ? workflow.modes
          : workflow
            ? [workflow.taskType]
            : [],
      defaultMode: workflow?.defaultMode ?? workflow?.taskType ?? "",
      modelTags: workflow?.modelTags ?? [],
      allModelTags,
      busy: !!workflow && (isBundleBusy(workflow.id) || isResyncBusy(workflow.id)),
      patchModes: async (modes, defaultMode) => {
        if (!workflow || !onPatchModes) {
          return;
        }
        await onPatchModes(workflow.id, modes, defaultMode);
      },
      patchModelTags: async (names) => {
        if (!workflow || !onPatchModelTags) {
          return null;
        }
        return onPatchModelTags(workflow.id, names);
      },
      patchParamMap: async (next) => {
        if (!workflow || !onPatchParamMap) {
          return;
        }
        await onPatchParamMap(workflow.id, next);
      },
      patchSeedMode: async (ioKey, mode) => {
        if (!workflow || !onPatchWorkflowIO) {
          return;
        }
        /* 在模板原始 workflowIO 上只改目标条目的 seedMode，整体落库；
         * 其余字段原样透传，避免用富化视图覆盖原始数据。 */
        const stored = template?.workflowIO;
        const raw: Record<string, unknown> = isPlainRecord(stored) ? stored : {};
        const current = raw[ioKey];
        const next: Record<string, unknown> = {
          ...raw,
          [ioKey]: { ...(isPlainRecord(current) ? current : {}), seedMode: mode },
        };
        await onPatchWorkflowIO(workflow.id, next);
      },
    }),
    [
      workflow,
      allModelTags,
      isBundleBusy,
      isResyncBusy,
      onPatchModes,
      onPatchModelTags,
      onPatchWorkflowIO,
      onPatchParamMap,
      template,
    ],
  );

  /* 生效模式：用户切过就用切过的，否则用该工作流的默认模式解析值。
   *  必须以 `workflow.id` 对齐 —— 只按「有没有 override」判会把上一条工作流的
   *  查看模式带到下一条（模式码恰好同名时更难发现）。 */
  const defaultMode = useMemo(
    () =>
      resolveWorkflowMode({
        modes: workflow?.modes ?? null,
        defaultMode: workflow?.defaultMode ?? null,
        taskType: workflow?.taskType ?? null,
      }),
    [workflow],
  );
  const activeMode = resolveActiveMode(modeOverride, workflow?.id ?? null, defaultMode);

  return {
    workflow,
    metaEditor,
    activeTab,
    setActiveTab: handleTabChange,
    patchWorkflowIO,
    /* 画布预览那份常驻实例该不该挂载：当前正停在画布页签，或本工作流访问过画布
     *  页签（切回工坊封装也不卸载）。判据收在纯函数里，见 resolveCanvasMounted。 */
    canvasMounted: resolveCanvasMounted(activeTab, canvasVisitedFor, workflow?.id ?? null),
    devTimeout,
    activeMode,
    setActiveMode,
    isLoading: isDetailLoading,
    errorMessage: detailQuery.error?.message,
    /** 未选中工作流时按启用处理（空态不显示「已停用」）。 */
    enabled: workflow?.enabled !== false,
    workflowIO,
    storedIO,
    ioSource,
    paramMap,
    imageInputPorts,
    /* note 说明已从 detailFull 富化好，直接透出（空值兜底空数组）。 */
    notes: enrichedQuery.data?.notes ?? [],
    sourceData,
    usable: formatFlags.usable,
    canResync: syncFlags.canResync,
    /* 磁盘文件相对库里快照有改动（#6314）：对比页签据此决定要不要给「磁盘当前内容」这一目标。 */
    dirty: syncFlags.dirty,
    /* 存为官方版（#5394 / #5664）：开发版专属的复制入口（仅磁盘行）。 */
    canConvertOfficial: canSnapshotToOnline && workflow !== null && sourceOf(workflow) === "disk",
    /* 存为在线版（#5338 / #5664）：同上，磁盘行 → 同名 cloud 快照。 */
    canPublish: canSnapshotToOnline && workflow !== null && sourceOf(workflow) === "disk",
    /* 转本地编辑副本（#5341）：与推送同域的复制语义，方向相反（仅在线行）。 */
    canExportLocal:
      workflow !== null && (sourceOf(workflow) === "cloud" || sourceOf(workflow) === "official"),
    missing: syncFlags.missing,
    isTechnical: !!workflow && isTechnicalName(workflow.name),
    /* 真实声明的模式，不做兜底 —— 消费方与口径见 controller 类型上的说明。 */
    workflowModes: workflow?.modes ?? [],
    busyDownload: !!workflow && isBundleBusy(workflow.id),
    busyResync: !!workflow && isResyncBusy(workflow.id),
    busyToggleEnabled: !!workflow && (isToggleEnabledBusy?.(workflow.id) ?? false),
    busyConvertOfficial: !!workflow && isConvertBusy(workflow.id),
    busyPublish: !!workflow && isPublishBusy(workflow.id),
    busyExport: !!workflow && isExportBusy(workflow.id),
    actions,
  };
}
