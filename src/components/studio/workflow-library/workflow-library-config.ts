/**
 * WorkflowLibrary 的纯类型与派生规则（规范 17 §17.2 第①层）。
 * 无 React、无副作用，可直接单测；视图 / hook 一律从这里取类型与派生。
 */

import { matchesNeedle, normalizeNeedle } from "~/lib/list-filter";
import { compareText } from "~/lib/ordered-set";
import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import { getWorkflowType, normalizeTaskType } from "~/lib/workflow/workflow-types";
import type { WorkflowParamMap } from "~/lib/workflow/workflow-param-map";

/** 工作流库页头右侧动作按钮的**统一形态基类**：三处只差配色（渐变 vs outline），
 *  避免各写一份 padding / 圆角 / 字号而漂移成三种观感（此前粉渐变/深色/纯紫混杂）。
 *  这一串只装与 `ui/button` 缺省档不同的部分：高度、圆角、字重回落到 `h-8
 *  rounded-lg text-sm font-medium`；此前自带的 `h-auto py-1.5 text-xs` 把按钮压成
 *  ~28px、文案落到 12px（不是按钮文案档，规范 03 §3.10.1）。 */
export const HEADER_ACTION_BTN = "shrink-0 gap-1.5 px-3";

/** 页头动作按钮的统一外观（ISSUE #3759：导入工作流与右侧按钮同款）：
 *  描边 + 弱底，不再用实心品牌色把导入按钮单独抬高。 */
export const HEADER_ACTION_OUTLINE_BTN = `${HEADER_ACTION_BTN} border-border bg-subtle text-ink-strong hover:bg-surface-2 hover:text-ink-bright`;

/** 服务端 list 返回的本地工作流根目录摘要（只取前端判据用得到的字段）。 */
export type LocalWorkflowRoot = {
  absPath: string;
  /** 该根下扫到的工作流文件数 */
  count: number;
  /** 读取该根时的错误（权限 / 不是目录等），服务端在无法访问时给出 */
  error?: string;
  exists: boolean;
};

/** 列表为空时的「为什么是空」判据（本地工作流目录侧）。
 *  本地侧没有可疑之处（根在、也有文件）时返回 null，空态用默认引导文案。
 *  取服务端一直在返回、前端此前丢弃的 localRoots——没有它，空态只能笼统地说
 *  「还没有工作流」，用户看到的是「工作流全没了」。 */
export function deriveLocalRootsHint(
  roots: ReadonlyArray<LocalWorkflowRoot> | null | undefined,
): string | null {
  if (!roots || roots.length === 0) {
    return "没有解析到本地工作流目录：到「设置 → 创作后端」配置 ComfyUI 安装路径（其下的 workflows 目录即本地工作流来源）。";
  }
  const paths = roots.map((root) => root.absPath).join("、");
  if (roots.every((root) => !root.exists)) {
    return `本地工作流目录不可访问：${paths}。到「设置 → 创作后端」核对 ComfyUI 安装路径是否仍指向正确的实例。`;
  }
  if (roots.every((root) => root.count === 0)) {
    return `本地工作流目录里没有工作流文件（.json / .workflow）：${paths}。`;
  }
  return null;
}

export type WorkflowRow = {
  /** 落库时间。**是 `Date` 不是字符串**：`workflow.list` 走 tRPC，
   *  `src/server/api/trpc.ts` 挂着 `transformer: superjson` —— `Date` 过线
   *  保持 `Date`（同类错配 `ModelRow.createdAt` 已修）。 */
  createdAt: Date;
  /** 规范默认模式码；必须出现在 `modes` 里。
   *  与 `taskType` 保持同步，供旧版单值筛选用。 */
  defaultMode?: string | null | undefined;
  /** 手动同步支持。`diskDirty = (diskMtimeSec >
   *  sourceMtimeSec)` 表示磁盘上的文件在上次导入之后被改过；
   *  卡片据此显示「↻ 同步」动作，POST 到
   *  /api/workflows/[id]/resync。在线行（没有 sourcePath）
   *  这四项都为 null/false。 */
  diskDirty?: boolean | undefined;
  diskMissing?: boolean | undefined;
  diskMtimeSec?: number | null | undefined;
  /** 服务端检测到来源文件
   *  在磁盘上被改名，已自动把该行重新指到新路径。
   *  `diskRenamedTo` 是给人读的 "old.json → new.json"
   *  摘要；UI 弹一次性的提示，让用户知道
   *  这条链接悄悄挪了位置。其余情况为 null。 */
  diskRenamed?: boolean | undefined;
  diskRenamedTo?: string | null | undefined;
  /** 是否启用（#5676）：关闭后所有选用界面拿不到它，也拒绝执行。 */
  enabled?: boolean | undefined;
  /** RAW 原件列有没有内容 —— **只用于如实标注**，不判可执行性（见下 `usable`）。 */
  hasRaw?: boolean | undefined;
  id: string;
  /** 挂在这条工作流上的模型标签名（来自用户级全局标签库，
   *  例如 ["z-image","wan2.2"]）。由 GET /api/workflows 下发。
   *  驱动库卡片的标签与模型筛选。 */
  modelTags?: Array<string> | undefined;
  /** 一条工作流可以同时声明多个模式。为空或缺省时，
   *  UI 退回用 `[taskType]` 展示（兼容老数据）。`modes` 与
   *  `defaultMode` 由 GET /api/workflows 下发，落库在
   *  `WorkflowTemplate` 的 `modes` / `defaultMode` 两列。 */
  modes?: Array<string> | undefined;
  name: string;
  /** 来源分类（#5394）："disk" = 跟踪磁盘文件（临时版）；"official" = 随仓库固件
   *  种入的内置工作流；"cloud" = 存用户库的在线行；"local-pending" = 磁盘上有、
   *  但还没导入过的占位行。前三分由 `sourcePath` + `origin` 推导。 */
  origin?: "disk" | "official" | "cloud";
  /** 这条工作流的 `paramMap` JSON 列（对外参数落点 / 输出取值行）。
   *  权威类型在 `~/lib/workflow/workflow-param-map`：服务端路由入参与这里
   *  是**同一份**声明。此前这里是 `Record<string, string>`（一层 key →
   *  string），而库里真实落的是按模式归拢的三层结构 —— 声明与运行时不符，
   *  没有任何消费点按它读，只靠双跳断言抹平（ISSUE #1460）。 */
  paramMap?: WorkflowParamMap | null;
  source?: "disk" | "official" | "cloud" | "local-pending" | undefined;
  sourceMtimeSec?: number | null | undefined;
  /** 导入来源在磁盘上的绝对路径。
   *  任何碰到真实文件的导入都会写它（来源本地的 ⤓ 载入
   *  卡片，或后续临时导入）。写入后服务端跟踪该文件，
   *  磁盘上一有变化就重新导入。 */
  sourcePath?: string | null | undefined;
  /** 这个文件落在哪个已配置的本地工作流目录（ComfyUI workflows，原样路径）下，服务端给每条
   *  已导入的本地工作流盖上这个戳。同一个配置根下的所有行取同一个值（卡片标注
   *  「📂 来自哪个目录」）；没匹配上任何根时为 undefined（在设置该路径之前完成的
   *  旧导入）。 */
  sourceRoot?: string | null | undefined;
  taskType: string;
  /** 服务端富化的可读类型名（用于搜索/展示）。 */
  typeLabel?: string | undefined;
  /** 这条工作流有没有可执行内容 —— **启用 且 RAW 原件有内容**。
   *  RAW 由 comfy-cli 直接执行（它按节点类定义做权威转换）。 */
  usable?: boolean | undefined;
  /** 用户维护的对外 IO，由 GET /api/workflows 下发。
   *  没有图谱预览时用它在库里渲染卡片。 */
  workflowIO?: WorkflowIOMap | undefined;
};

/** 解析「这条工作流可执行吗、RAW 原件在不在」。
 *
 *  **可用性判据 = 启用 且 RAW 原件有内容**（`usable`，服务端富化时已按同一份口径
 *  算好）。服务端没带 `hasRaw` / `usable` 的老路径（早期导入兼容）按「列表里出现
 *  了这一行 = 有内容」处理 —— 但 `enabled === false` 是硬闸：即使老路径没带
 *  `usable`，也不能把停用行「复活」成可用（#5676）。 */
export function deriveFormatFlags(row: WorkflowRow): {
  hasRaw: boolean;
  usable: boolean;
} {
  const hasRaw = row.hasRaw ?? true;
  const enabled = row.enabled !== false;
  return { hasRaw, usable: enabled && (row.usable ?? hasRaw) };
}

/* 把四个手动同步字段聚合成 UI 用的布尔量。
 *  在线行（没有 sourcePath）得到 `dirty=false, missing=false,
 *  canResync=false`；磁盘上已缺失的行仍是 dirty=false，但会置上
 *  missing，好让卡片显示「📁 文件已不存在」而不是同步按钮。
 *  按钮。 */
export function deriveSyncFlags(row: WorkflowRow): {
  canResync: boolean;
  dirty: boolean;
  missing: boolean;
} {
  const dirty = row.diskDirty === true;
  const missing = row.diskMissing === true;
  return { dirty, missing, canResync: dirty };
}

/** ComfyUI 的默认文件名以 "date_slug" 前缀开头，且只含
 *  小写字母 / 下划线 / 数字。见到这种名字时换一种样式渲染
 *  （等宽字体 + 更亮的颜色），
 *  扫一眼就能读出来。 */
export function isTechnicalName(name: string): boolean {
  if (!name) {
    return false;
  }
  if (name.length > 38) {
    return false;
  } // already a descriptive name
  return /^[a-z0-9_]+$/.test(name);
}

/* ── 列表筛选 / 计数的纯派生（从 WorkflowLibrary 视图里抽出）─────
 * 原先是组件内 4 个 useMemo（filteredWorkflows / pendingRows / sourceCounts /
 * typeCounts）。搬到这里后：规则可单测，视图只剩「取数据 → 渲染」。 */

/** 来源三档（多选筛选取值空间；「全部」= 三档都勾，#6534）。 */
export const WORKFLOW_SOURCES = ["disk", "official", "cloud"] as const;
export type WorkflowSource = (typeof WORKFLOW_SOURCES)[number];
/** 用途分类三档（多选筛选取值；「全部」= 三档都勾）。 */
export const WORKFLOW_TYPE_CATEGORIES = ["image", "video", "audio"] as const;
export type WorkflowTypeCategory = (typeof WORKFLOW_TYPE_CATEGORIES)[number];
export type SortBy = "createdAt" | "updatedAt" | "name" | "source" | "taskType" | "recentRun";
/** 来源三分的统一中文文案（#5394）：树分组 / 徽标 / 筛选页签 / 转换按钮共用一份，
 *  不各写一份而漂移。disk = 磁盘临时版，official = 随仓库固件种入，cloud = 用户库。 */
export const SOURCE_LABELS: Record<"disk" | "official" | "cloud", string> = {
  disk: "磁盘",
  official: "官方",
  cloud: "云端",
};
/** 本地待载入项（磁盘扫描到但还没入库的工作流）。 */
export type PendingRow = {
  id: string;
  name: string;
  pendingMtime?: number;
  pendingSize?: number;
  sourcePath: string;
};
/** 来源三分（#5394）：服务端已下发 `source`（disk/official/cloud），缺失时按
 *  `sourcePath` + `origin` 本地兜底推导。`"local-pending"`（磁盘上有、还没导入）
 *  归入 `disk`：它按定义就是磁盘来源，两态只给卡片标「未导入」。`workflows`
 *  列表里不会出现这一档（占位行走独立 `pending`），显式收拢是为了加档时筛选
 *  条件不会静默漏掉它。 */
export function sourceOf(workflow: WorkflowRow): "disk" | "official" | "cloud" {
  if (workflow.source === "local-pending") {
    return "disk";
  }
  if (workflow.source === "disk" || workflow.source === "official" || workflow.source === "cloud") {
    return workflow.source;
  }
  if (
    workflow.sourcePath !== undefined &&
    workflow.sourcePath !== null &&
    workflow.sourcePath !== ""
  ) {
    return "disk";
  }
  return workflow.origin === "official" ? "official" : "cloud";
}
export function workflowCategoryOf(workflow: Pick<WorkflowRow, "taskType">): string | undefined {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  return getWorkflowType(normalizeTaskType(workflow.taskType ?? ""))?.category;
}

/** 是不是可筛选的用途分类（image/video/audio）；认不出的历史/自定义码不算任何一档。 */
function isWorkflowTypeCategory(value: string | undefined): value is WorkflowTypeCategory {
  return value === "image" || value === "video" || value === "audio";
}

/** 三级筛选：来源（多选）→ 类型（多选）→ 模型标签，最后是名称子串（不区分大小写）。
 *  `sources` / `types` 是**勾选集合**（#6534）：全勾 = 该维不筛（等价旧「全部」）；
 *  子集 = 只显示勾中的；空集 = 该维什么都不显示。类型未收窄时，无分类的历史行仍显示
 *  （与旧 `type:"all"` 一致）；一旦收窄，无分类行落不进任何档 → 隐藏。 */
export function filterWorkflows(
  workflows: Array<WorkflowRow>,
  filters: {
    lastRunAt?: Record<string, number>;
    model: string;
    search: string;
    sortBy?: SortBy;
    sortDir?: "asc" | "desc";
    sources: ReadonlyArray<WorkflowSource>;
    types: ReadonlyArray<WorkflowTypeCategory>;
  },
): Array<WorkflowRow> {
  const needle = normalizeNeedle(filters.search);
  const typeNarrowed = filters.types.length < WORKFLOW_TYPE_CATEGORIES.length;
  const filtered = workflows.filter((workflow) => {
    if (!filters.sources.includes(sourceOf(workflow))) {
      return false;
    }
    if (typeNarrowed) {
      const category = workflowCategoryOf(workflow);
      if (!isWorkflowTypeCategory(category) || !filters.types.includes(category)) {
        return false;
      }
    }
    if (filters.model !== "all" && workflow.modelTags?.includes(filters.model) !== true) {
      return false;
    }
    if (!needle) {
      return true;
    }
    const ioHay = Object.values(workflow.workflowIO ?? {}).flatMap((entry) => {
      const fields = [entry.label, entry.name, entry.nodeTitle, entry.classType, entry.type];
      return [
        ...fields.filter((part): part is string => typeof part === "string" && part !== ""),
        ...(entry.options ?? []),
      ];
    });
    const hay = [
      workflow.name,
      workflow.sourcePath ?? "",
      workflow.sourceRoot ?? "",
      ...(workflow.modelTags ?? []),
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      workflow.taskType ?? "",
      workflow.typeLabel ?? "",
      ...ioHay,
    ]
      .join("\n")
      .toLowerCase();
    return hay.includes(needle);
  });
  const sortBy = filters.sortBy ?? "createdAt";
  const sortDir =
    filters.sortDir ??
    (sortBy === "name" || sortBy === "source" || sortBy === "taskType" ? "asc" : "desc");
  const dir = sortDir === "asc" ? 1 : -1;
  return [...filtered].sort((a, b) => {
    const cmpText = (x: string, y: string) => x.localeCompare(y, "zh-CN");
    if (sortBy === "name") {
      return dir * cmpText(a.name, b.name) || a.id.localeCompare(b.id);
    }
    if (sortBy === "source") {
      return dir * cmpText(sourceOf(a), sourceOf(b)) || a.id.localeCompare(b.id);
    }
    if (sortBy === "taskType") {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      return dir * cmpText(a.taskType ?? "", b.taskType ?? "") || a.id.localeCompare(b.id);
    }
    if (sortBy === "recentRun") {
      const av = filters.lastRunAt?.[a.id] ?? 0;
      const bv = filters.lastRunAt?.[b.id] ?? 0;
      return dir * (av - bv) || a.id.localeCompare(b.id);
    }
    if (sortBy === "updatedAt") {
      const av =
        a.diskMtimeSec ?? a.sourceMtimeSec ?? Math.floor(new Date(a.createdAt).getTime() / 1000);
      const bv =
        b.diskMtimeSec ?? b.sourceMtimeSec ?? Math.floor(new Date(b.createdAt).getTime() / 1000);
      return dir * (av - bv) || a.id.localeCompare(b.id);
    }
    const av = new Date(a.createdAt).getTime();
    const bv = new Date(b.createdAt).getTime();
    return dir * (av - bv) || a.id.localeCompare(b.id);
  });
}

/** 待载入行：来源没勾「磁盘」、或类型被收窄（没勾满三档）、或模型筛选激活时**整块隐藏**
 *  （#4465 / #6534）—— 待载入项还没载入，没有 taskType / 模型标签，匹配不了具体分类
 *  （与计数口径同一套约定：`countBySource` 把它们计入 disk、`countByType` 只计入 all 不进
 *  具体类型页签）。列表与计数从此不打架。 */
export function filterPending(
  pending: Array<PendingRow>,
  filters: {
    model: string;
    search: string;
    sources: ReadonlyArray<WorkflowSource>;
    types: ReadonlyArray<WorkflowTypeCategory>;
  },
): Array<PendingRow> {
  if (
    !filters.sources.includes("disk") ||
    filters.types.length < WORKFLOW_TYPE_CATEGORIES.length ||
    filters.model !== "all"
  ) {
    return [];
  }
  const needle = normalizeNeedle(filters.search);
  if (!needle) {
    return pending;
  }
  return pending.filter((row) => matchesNeedle(needle, row.name));
}

export type SourceCounts = {
  all: number;
  cloud: number;
  disk: number;
  official: number;
};

export type TypeCounts = {
  all: number;
  audio: number;
  image: number;
  video: number;
};

/** 来源页签计数。待载入项全部计入 disk（它们本来就来自磁盘）。 */
export function countBySource(
  workflows: Array<WorkflowRow>,
  pending: Array<PendingRow>,
): SourceCounts {
  return {
    all: workflows.length + pending.length,
    disk: workflows.filter((workflow) => sourceOf(workflow) === "disk").length + pending.length,
    official: workflows.filter((workflow) => sourceOf(workflow) === "official").length,
    cloud: workflows.filter((workflow) => sourceOf(workflow) === "cloud").length,
  };
}

/** 类型页签计数。待载入项没有 taskType，计入 all 但不进具体分类。 */
export function countByType(workflows: Array<WorkflowRow>, pending: Array<PendingRow>): TypeCounts {
  const counts: TypeCounts = {
    all: workflows.length + pending.length,
    image: 0,
    video: 0,
    audio: 0,
  };
  for (const workflow of workflows) {
    const category = workflowCategoryOf(workflow);
    if (category === "image" || category === "video" || category === "audio") {
      counts[category] += 1;
    }
  }
  return counts;
}

/* ── 两个落点各自装了什么工作流（列表头那两枚徽标旁的一行简述）──────
 *
 * 列表头挂着两枚「数据存放位置」徽标：本机磁盘（ComfyUI workflows 目录 /
 * ComfyUI workflows 目录）与数据库（workflowTemplate 表）。徽标只答「存在
 * 哪儿」，不答「里面是什么」—— 用户要判断「我该往哪边找」，还得先扫一遍整棵树。
 * 这一层把每个落点里的工作流**按用途**（模式码的中文名，与树里「按用途」那
 * 一档同一套口径）分堆，给出「共 N 个 · 文生图 6 · 图像编辑 2」这样一行简述。
 *
 * 归口与 `DATA_LOCATIONS` 的登记一一对应：
 * - **本机磁盘** = 磁盘来源（`source` 为 disk）：原件在用户自己配的目录里。
 * - **数据库** = 库里的记录（`source` 为 cloud / official）：两者都落在
 *   workflowTemplate 表里（official 是随固件种进去的），所以合在一处。
 *
 * 未载入的磁盘工作流（`local-pending`）**不进这一层**：它们还没有 taskType，
 * 也就归不进任何用途；它们另有「未载入的磁盘工作流（N）」那一区块在报数。 */

/** 一个用途下有多少个工作流。 */
export type WorkflowKindUsage = {
  /** 这一堆有多少个。 */
  count: number;
  /** 用途标签（模式码的中文名，如「文生图」；认不出的自定义码原样显示）。 */
  label: string;
};

/** 一个落点里的工作流概况。 */
export type StorageUsage = {
  /**
   * 用途明细：按条数降序；**条数相同**的那几堆按当前区域设置的字典序排
   * （走 `~/lib/ordered-set` 的 `compareText`，与树里「按用途」那一档同一口径）。
   * 那条次序随运行环境的 ICU 而变（同条数之间谁在前不逐字固定）—— 所以断言它
   * 时只断言「条数降序 + 同条数那几堆是谁」。
   */
  kinds: Array<WorkflowKindUsage>;
  /** 这一落点里一共有多少个工作流。 */
  total: number;
};

/** 两个落点各自的概况。 */
export type StorageUsageByLocation = {
  /** 数据库（workflowTemplate 表：云端 + 官方）。 */
  database: StorageUsage;
  /** 本机磁盘（用户自己配的目录里的原件）。 */
  disk: StorageUsage;
};

/** 一行简述里最多列几个用途（其余折成「另 N 类」）。 */
const USAGE_KINDS_IN_LINE = 3;

/** 空模式码的统一展示文案：树分组标题、列表头用途分堆都走这一句
 *  （此前树的分组标题渲染成空字符串，看起来像空目录）。 */
export const UNCONFIGURED_MODE_LABEL = "未配置模式";

/** 把某一堆工作流按用途分堆（同一用途合成一条）。 */
function usageOf(rows: Array<WorkflowRow>): StorageUsage {
  const counts = new Map<string, number>();
  for (const row of rows) {
    /* 用途取模式码的中文名（与树里「按用途」那一档同一套口径）；空模式归
     * 「未配置模式」，认不出的自定义码原样显示（用户自己的码不该被抹掉）。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const raw = (row.taskType ?? "").trim();
    /* 码先归一（大小写不敏感）再取中文名：库里写的是规范码（`T2I`），但历史行
     * 与外部写入可能带小写（`t2i`）—— 不归一的话标签会退化成裸码。
     * 空模式与树里的分组标题共用同一个文案（`UNCONFIGURED_MODE_LABEL`）。 */
    const label = raw === "" ? UNCONFIGURED_MODE_LABEL : modeLabel(normalizeTaskType(raw));
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const kinds = [...counts.entries()]
    .map(([label, count]) => ({ count, label }))
    .sort((left, right) =>
      right.count === left.count ? compareText(left.label, right.label) : right.count - left.count,
    );
  return { kinds, total: rows.length };
}
/**
 * 两个落点各自装了什么工作流（列表头那两行简述的数据来源）。
 *
 * 归口：数据库 = 库里的**全部**记录（导入的本地磁盘工作流 + 云端 + 官方，都落 workflowTemplate 表）；
 * 磁盘 = ComfyUI workflows 目录里**实际有几个文件**，与是否导入无关 —— 即「已导入的磁盘来源行」+
 * 「还没导入的 pending」。未导入项没有 taskType，故磁盘那栏只报总数、不分用途堆。
 */
export function storageUsageByLocation(
  workflows: Array<WorkflowRow>,
  pendingCount = 0,
): StorageUsageByLocation {
  const diskRows = workflows.filter((workflow) => sourceOf(workflow) === "disk");
  return {
    database: usageOf(workflows),
    disk: { kinds: [], total: diskRows.length + pendingCount },
  };
}
/**
 * 把一个落点的概况收成**一行**（列表头那一行显示的短句）。
 *
 * 形如「共 12 个 · 文生图 6 · 图像编辑 2 · 文生视频 1 · 另 2 类」—— 前
 * `maxKinds` 个用途按条数列出，其余折成「另 N 类」；一行放不下时视图侧会截断，
 * 完整明细走悬浮提示（不靠原生 title，见 ui/hint 的口径）。
 */
export function formatStorageUsage(usage: StorageUsage, maxKinds = USAGE_KINDS_IN_LINE): string {
  if (usage.total === 0) {
    return "暂无工作流";
  }
  const head = `共 ${usage.total} 个`;
  const shown = usage.kinds.slice(0, maxKinds);
  const parts = shown.map((kind) => `${kind.label} ${kind.count}`);
  const rest = usage.kinds.length - shown.length;
  if (rest > 0) {
    parts.push(`另 ${rest} 类`);
  }
  return [head, ...parts].join(" · ");
}
/** 完整明细（悬浮提示里那份）：用途逐条列全，不折「另 N 类」。 */
export function formatStorageUsageDetail(usage: StorageUsage): string {
  return formatStorageUsage(usage, Number.MAX_SAFE_INTEGER);
}
/** 模式码 → 中文标签（标准任务类型）；未知码原样显示，兼容历史自定义值。 */
export function modeLabel(code: string): string {
  return getWorkflowType(code)?.label ?? code;
}
/** 分组用的模式标签：trim 后为空 ⇒「未配置模式」，非空仍按 `modeLabel` 显示。 */
export function modeGroupLabel(taskType: string | null | undefined): string {
  const raw = (taskType ?? "").trim();
  return raw === "" ? UNCONFIGURED_MODE_LABEL : modeLabel(raw);
}
