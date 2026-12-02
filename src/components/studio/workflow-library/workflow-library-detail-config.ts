// WorkflowLibraryDetail 的纯配置与派生规则。
// 纯类型 + 纯函数（无 React、无副作用）：hook 据此算派生数据，视图只负责渲染。

import type { RefObject } from "react";

import type { SourceModalData } from "~/components/studio/SourceModal";
import type { WorkflowIOMap } from "~/components/studio/workflow-io";
import { isPlainRecord } from "~/lib/is-record";
import { referenceSlotOf } from "~/lib/workshop/workflow-encapsulation";
import type { ModelTagSummary } from "~/lib/workflow/workflow-list-types";
import type { WorkflowRow } from "./workflow-library-config";

/** 详情面板的页签 —— 数组顺序即渲染顺序，**第一项也是默认页签**。
 *  「编辑对外参数 / 实际使用」原是「画布节点」内的子页签，拆成顶层页签少一层嵌套；
 *  两者共用同一个常驻实例（见 `WorkflowLibraryDetailView`），切页签只切视图模式，
 *  表单值与运行态不丢。默认页签 = 「编辑对外参数」（#5345：原默认「工坊封装」
 *  连同流程测试已删——测试走「测试模型」视图的统一入口，必填 / 可选与落点状态
 *  并入编辑对外参数的卡片列）；画布引擎按懒分块下载，只在**首次**打开详情时付一次。 */
/* SAFETY: 类型断言已复核 */
export const DETAIL_TABS = [
  { key: "canvas", label: "编辑对外参数" },
  /* 参考图装载：每个参考图槽位的「装载预设 + 追加端口」配置。原混在「工坊封装」
   * 页签里，多参考图工作流的装载配置与契约口清单挤在一屏（ISSUE #4526），
   * 拆成独立页签。轻面板：不牵画布引擎，与「源文件」同族。 */
  { key: "reference", label: "参考图装载" },
  /* IO 预览：不进编辑器就能改显隐 / 默认值 / 必填 / 显示名（ISSUE #3632）。
   * 与「编辑对外参数」相邻 —— 两者都是对外参数配置，只是后者要拉画布引擎。 */
  { key: "io", label: "IO 预览" },
  /* App Mode 选引脚：在 ComfyUI 原生前端里用 App Mode builder 勾选要暴露的
   * 输入 / 输出，读回 workflowIO。与 IO 预览同族（对外参数配置），轻面板：
   * 不拉画布引擎，只带一条状态查询与导出 / 打开 / 读回三个动作。 */
  { key: "appMode", label: "App Mode 选引脚" },
  /* 画布（#5351，原「实际使用」）：同一份画布预览的 use 视图模式——逐契约口
   * 填值 + ▶ 生成 + 看结果。 */
  { key: "use", label: "画布" },
  /* 说明：工作流内 note 节点（含英文）的正文清单 + 逐条翻译成中文（ISSUE #4963）。
   * 轻页签：不拉画布引擎、不解析 rawJson —— note 已随 detailFull 富化好。 */
  { key: "notes", label: "说明" },
  /* 对比（ISSUE #5339）：两份工作流 RAW 的结构化差异；与源文件同族轻面板，
   * 与「推送到在线」共用同一份 diff 口径，推送前可先看这次会改什么。 */
  { key: "diff", label: "对比" },
  { key: "source", label: "源文件" },
] as const;

export type DetailTab = (typeof DETAIL_TABS)[number]["key"];

/** 打开一条工作流时的默认页签 —— 取表里的第一项（见上）。 */
export const DEFAULT_DETAIL_TAB: DetailTab = DETAIL_TABS[0].key;

/** 详情数据在飞时页签内容区的加载文案（ISSUE #4592）：详情面板各页签共用
 *  一句 —— 数据没排空之前页签内容不渲染，这一句是那段时间里唯一的用户反馈。 */
export const DETAIL_LOADING_LABEL = "加载工作流详情…";

export type WorkflowLibraryDetailProps = {
  /** 用户级全局模型标签库（用于类型/模型编辑器）。 */
  allModelTags?: Array<ModelTagSummary>;
  /** 「这一条在下载 / 在同步 / 在转在线吗」的判据（由父级的 `useItemAction` 给，
   *  规范 16 §16.2.4.40）—— 详情面板不再自己拿 id 去比。 */
  isBundleBusy: (id: string) => boolean;
  isConvertBusy: (id: string) => boolean;
  isExportBusy: (id: string) => boolean;
  isPublishBusy: (id: string) => boolean;
  isResyncBusy: (id: string) => boolean;
  /** 启用开关的请求是否在飞（由父级 `useItemAction` 给）。 */
  isToggleEnabledBusy?: (id: string) => boolean;
  /** 磁盘工作流一键转官方（#5394）。 */
  onConvertToOfficial: (id: string, name: string) => void;
  /** 磁盘工作流一键转云端（ISSUE #4372 / #5394）。 */
  onConvertToOnline: (id: string, name: string) => void;
  onDelete: (id: string, name: string) => void;
  onDownload: (id: string, name: string) => void;
  /** 本地行推送到同名在线稳定版（#5338）：复制语义，本地行原地不动。 */
  onEdit: (id: string) => void;
  /** 在线行一键转本地编辑副本（#5341）：复制语义，落盘跟踪。 */
  onExportForLocalEdit: (id: string, name: string) => void;
  /** 持久化模型标签绑定。返回 `null` = 成功；否则为失败文案（唯一性冲突原因，
   *  ISSUE #4102），绑定弹窗就地展示。 */
  onPatchModelTags?: (id: string, names: Array<string>) => Promise<string | null>;
  /** 持久化类型（modes + defaultMode）。 */
  onPatchModes?: (id: string, modes: Array<string>, defaultMode: string) => Promise<void>;
  /** 整体落库 paramMap（预览面板拖圆点改对外参数落点）。 */
  onPatchParamMap?: (id: string, paramMap: Record<string, unknown>) => Promise<void>;
  /** 整体落库 workflowIO（预览面板的 seed「控件后行为」等参数级配置）。 */
  onPatchWorkflowIO?: (id: string, workflowIO: Record<string, unknown>) => Promise<void>;
  /** 本地行推送到同名在线稳定版（#5338）：复制语义，本地行原地不动。 */
  onPublishToOnline: (id: string, name: string) => void;
  onResync: (id: string, name: string) => void;
  /** 切换启用态（#5676）：禁用后该工作流在所有选用界面消失。 */
  onToggleEnabled?: (id: string, enabled: boolean) => Promise<void>;
  /** 详情打开耗时的记账口（ISSUE #4580）：父级在「选中一条工作流」那一刻写入
   *  `performance.now()`，详情数据落定时由视图消费并清回 null。可缺省 —— 测试
   *  夹具与不记账的挂载点不带。 */
  openedAtRef?: RefObject<number | null>;
  workflow: WorkflowRow | null;
};

/** 详情接口里本面板用到的模板片段 —— 显式收窄，便于单测与复用。 */
export type DetailTemplate = {
  /** 工作流模板的 paramMap 列（含 `source.mode:<模式>` 的对外参数落点覆盖）。
   *  仅在类型层描述线上返回的 Json 列；库画布据此标出对外参数与落点归属。 */
  paramMap?: unknown;
  rawJson?: unknown;
  workflowIO?: unknown;
};

/** 表内每个值都应是条目对象（旧数据里可能混进数组 / 非对象）。 */
function isWorkflowIOMap(value: unknown): value is WorkflowIOMap {
  return isPlainRecord(value) && Object.values(value).every(isPlainRecord);
}

/** workflowIO 在旧数据里可能存成数组或非对象，这里收紧成 Map 或 null。 */
export function normalizeWorkflowIO(raw: unknown): WorkflowIOMap | null {
  return isWorkflowIOMap(raw) ? raw : null;
}

/** 「源文件」展示磁盘上的原始导入 JSON（用户当初导入的那个文件）：库里的
 *  `rawJson` 列就是它，带节点坐标与控件值，未做任何转换。 */
export function buildSourceData(
  workflow: WorkflowRow,
  template: DetailTemplate | null | undefined,
): SourceModalData | null {
  if (!template) {
    return null;
  }
  return {
    name: workflow.name,
    source: template.rawJson ?? null,
  };
}

/** 详情请求是否对**当前渲染的**工作流就绪。
 *  换工作流时 `useQuery({id})` 的 data 会短暂悬空，但 `workflow` 行数据同步就位；
 *  若把「选中行有值 + 查询在飞」当加载态，右侧会先闪一屏「加载详情中…」再被顶掉，
 *  整页布局跳一下。判据收紧为「当前 workflow 的键还没到过数据」，而不是
 *  `isLoading`（换 key 与后台 refetch 都为真）。未选中工作流时不算加载。 */
export function isDetailLoadingFor(workflowId: string | null, settledId: string | null): boolean {
  if (workflowId === null || workflowId === "") {
    return false;
  }
  return settledId !== workflowId;
}

/** 「参考图装载」页签是否对这条工作流可见：契约口里存在参考图槽位
 *  （reference-image(-n)）才算启用 —— 契约口在应用级浮层「模式契约」编辑器里
 *  配置；没配置的工作流连页签一起隐藏（默认不显示）。
 *  入参取 `useWorkflowEncapsulation` 的**生效**口清单（含 referenceCap 过滤），
 *  与页签内容（ReferenceLoaderTab）同一份判据，不写两份。 */
export function hasReferenceSlots(entries: ReadonlyArray<{ id: string }>): boolean {
  return entries.some((entry) => referenceSlotOf(entry.id) >= 0);
}

/** 详情页签栏的**可见子集**，两条门控（其余页签原样、顺序不变）：
 *  ① 未启用参考图装载的工作流不出现「参考图装载」页签（含其内容面板）；
 *  ② 「App Mode 选引脚」仅**本地**工作流可见（#5351）：选引脚要导出文件到
 *     ComfyUI 用户工作流目录里操作，在线行是数据库稳定版，不该被导出流程
 *     悄悄变成磁盘跟踪行——要选引脚先走本地。
 *  `workflow` 缺省（只读消费方 / 既有测试）时只判①——门控②要求调用方**明确**
 *  给出非本地来源才隐藏，缺省不构成「在线」的证据。 */
export function visibleDetailTabs(
  entries: ReadonlyArray<{ id: string }>,
  workflow?: { source?: string } | null,
): Array<(typeof DETAIL_TABS)[number]> {
  return DETAIL_TABS.filter(
    (tab) =>
      (tab.key !== "reference" || hasReferenceSlots(entries)) &&
      (tab.key !== "appMode" ||
        workflow === null ||
        workflow === undefined ||
        workflow.source === "disk" ||
        workflow.source === "local"),
  );
}
