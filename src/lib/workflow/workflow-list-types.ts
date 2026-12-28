/* ── 工作流库列表的**行形状**（服务端路由与视图共用一份）──
 *
 * `workflow.list` 的 payload 此前**没有类型**：服务端在一个 `.map()` 回调里
 * 内联攒对象字面量，视图侧另抄一份 `WorkflowRow` 当作它的「子集」。两份声明
 * 各自演化，漂移全靠双跳断言（`as unknown as WorkflowRow[]`）抹平 —— 而断言
 * 把「字段名与类型逐项对上」这项检查也一起丢掉了：服务端哪天改字段名，视图
 * 不会红，只会在渲染时静默变成 `undefined`（ISSUE #1460）。
 *
 * 本模块把这份行形状**定在一处**：服务端出口按它声明、视图按它取子集。
 * 与 `WorkflowParamMap` 同域（都是「工作流这条链路的数据形状」），
 * 同属 `src/lib/workflow/`。
 *
 * ⚠️ 字段的**运行时形状**是本模块唯一的判据来源，两条已实测的坑：
 *   · `createdAt` 是 `Date` 不是 ISO 字符串 —— `workflow.list` 走 tRPC，
 *     `src/server/api/trpc.ts` 挂着 `transformer: superjson`，`Date` 过线保持
 *     `Date`。定义成 `string` 时没有任何消费点会红，因为没人读它；
 *   · `paramMap` 是 `WorkflowParamMap | null` —— 不是「一层 key → string」。
 */

import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import type { WorkflowParamMap } from "~/lib/workflow/workflow-param-map";

/** 「磁盘与库不一致」的四个手动同步标记。在线行（没有 `sourcePath`）这四项
 *  都为 null/false。
 *
 *  ⚠️ **必须导出**：`WorkflowListRow` 是以交叉类型（`& DiskSyncFlags`）引用它的，
 *  而 typedoc 对「被引用却没进文档」的本地类型报 warning ——
 *  `pnpm docs:check` 那一格就判这个（ISSUE #2835）。改成不导出会让那一格红。 */
export type DiskSyncFlags = {
  /** `diskMtimeSec > sourceMtimeSec` —— 磁盘上的文件在上次导入之后被改过。 */
  diskDirty: boolean;
  /** 来源文件在磁盘上已不存在。 */
  diskMissing: boolean;
  diskMtimeSec: number | null;
  sourceMtimeSec: number | null;
};

/** 可执行性标记：`hasRaw` 是「RAW 原件列有没有内容」，`usable` 由它推出。
 *  导出理由与 `DiskSyncFlags` 同一处（typedoc 收不进未导出的被引用类型）。 */
export type ExecutionFlags = {
  enabled: boolean;
  hasRaw: boolean;
  usable: boolean;
};

/** 模型标签在某模式上被哪条工作流占用（同一「标签 × 模式」只归一条工作流，
 *  ISSUE #4102）。 */
export type ModelTagModeBinding = {
  /** true = 本地工作流（跟踪磁盘文件）；false = 在线（粘贴导入）。 */
  local: boolean;
  mode: string;
  /** 占用这个模式的工作流名。 */
  workflowName: string;
};

/** 模型标签库的一行（`workflowModel.list` 的 tag 形状）。
 *
 *  `count` 是**工作流**绑定数（删除标签时的连带面，确认弹窗用）；
 *  `modeBindings` 是「模式 → 占用工作流」明细 —— 标签库界面按**模式数**计数
 *  并逐模式悬停显示占用者（ISSUE #4102，不再显示「几个工作流」）。 */
export type ModelTagSummary = {
  /** 应用内置（随代码库发布，不可改名 / 删除，#5695）。 */
  builtIn: boolean;
  count: number;
  id: string;
  modeBindings: Array<ModelTagModeBinding>;
  name: string;
};

/** 列表里的一条工作流（已导入、落库的那些）。
 *
 *  「本地待导入」占位行的形状刻意与它同构（`WorkflowListPendingRow`），
 *  让前端的合并不必做额外适配。 */
export type WorkflowListRow = {
  /** 落库时间。**是 `Date`**（superjson 保真，见文件头）。 */
  createdAt: Date;
  /** 默认模式码；必须出现在 `modes` 里。 */
  defaultMode: string | null;
  /** 服务端检测到来源文件被改名并已自动重指。 */
  diskRenamed: boolean;
  /** 给人读的 `old.json → new.json` 摘要；没改名时为 null。 */
  diskRenamedTo: string | null;
  id: string;
  isGenerative: boolean;
  /** 挂在这条工作流上的模型标签名。 */
  modelTags: Array<string>;
  /** 一条工作流可以同时声明多个模式；为空时 UI 退回用 `[taskType]` 展示。 */
  modes: Array<string>;
  name: string;
  /** 来源分类（#5394）：disk = 磁盘临时版，official = 随仓库固件种入的内置工作流，
   *  cloud = 存用户库的在线行。有 `sourcePath` 时一律 disk，这一列只区分后两者。 */
  origin: "disk" | "official" | "cloud";
  /** `paramMap` JSON 列，形状见 `WorkflowParamMap`。 */
  paramMap: WorkflowParamMap | null;
  /** 模型提示词方言声明（tag / natural / video）；null = 按底模族与任务类型推断。 */
  promptDialect: string | null;
  /** 分类：有 `sourcePath` 即 disk（原 local），否则按 origin 分 official / cloud；
   *  `"local-pending"` 只出现在「本地待导入」占位行上（`workflow-local-roots` 的
   *  `LocalPendingRow`）。 */
  source: "disk" | "official" | "cloud" | "local-pending";
  /** 导入来源在磁盘上的绝对路径；在线行为 null。 */
  sourcePath: string | null;
  /** 该文件落在哪个已配置的本地工作流目录（ComfyUI workflows，原样路径）下。 */
  sourceRoot?: string;
  taskType: string;
  typeCategory: string;
  typeDescription: string;
  /** 服务端盖的分类戳（类型元数据的三个派生字段）。 */
  typeLabel: string;
  /** 用户维护的对外 IO。 */
  workflowIO: WorkflowIOMap;
} & DiskSyncFlags &
  ExecutionFlags;

/** 列表行的来源三分（#5394）：有 sourcePath 即磁盘临时版；在线行按 origin
 *  分随仓库固件种入的 official 与存用户库的 cloud。服务端出口与前端视图
 *  共用这一份判据，不在两处各写一遍三元。 */
export function workflowOriginOf(row: {
  origin: string;
  sourcePath: string | null;
}): "disk" | "official" | "cloud" {
  if (row.sourcePath !== null && row.sourcePath !== "") {
    return "disk";
  }
  return row.origin === "official" ? "official" : "cloud";
}

/** 「对比」页签里「磁盘当前内容（相对上次同步）」这一伪目标的哨兵 id（#6314）。
 *  它不是一条真实的库行，而是「本磁盘行库里存的快照 vs 磁盘文件此刻的内容」的对比轴；
 *  仅对 dirty 的磁盘行出现。server 端 `workflow.diff` 认这个 id 时走只读 `reimportFromSource`。 */
export const DISK_CURRENT_TARGET_ID = "__disk_current__";
