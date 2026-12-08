/**
 * 工作流版本快照的**纯逻辑**（ISSUE #6355）：词表、上限、清单投影与相对时间。
 *
 * 为什么要有版本：磁盘工作流点「同步」= 用磁盘最新内容覆盖库里的那一份
 * （在线工作流从 JSON 更新同理），覆盖之后**上一版就没有任何地方留着** ——
 * 用户在 ComfyUI 里改坏了文件、或者同步完才发现新版本跑不通，界面只能给
 * 一个「文件已不存在 / 只能再改一次磁盘」的出口。本模块与
 * `repository-workflow-template-version` 一起把「覆盖前先留一份旧版 + 随时
 * 还原」这条闭环补齐。
 *
 * 纯函数、不碰 React / IO（规范 17 §17 第①层），可直接单测。
 */

/** 「这一版是被哪个动作顶掉的」词表 —— 库里存这些字面量，界面按它出中文。
 *  自由文本会在展示时静默变成一串英文标识符，所以只收这五个。 */
/* SAFETY: 类型断言已复核 */
export const WORKFLOW_VERSION_REASONS = ["resync", "update-json", "restore", "import"] as const;

export type WorkflowVersionReason = (typeof WORKFLOW_VERSION_REASONS)[number];

/** 动作 → 用户能读的说明（同步那一条要说清「这是同步前的版本」）。 */
export const WORKFLOW_VERSION_REASON_LABELS: Record<WorkflowVersionReason, string> = {
  resync: "同步前的版本",
  "update-json": "更新前的版本",
  restore: "还原前的版本",
  import: "导入前的版本",
};

/** 收窄任意字符串到词表（读库时用：存量 / 未来新增的未知值按「更新前的版本」念，
 *  绝不让界面拿到 `undefined` 去渲染）。 */
export function asVersionReason(value: unknown): WorkflowVersionReason {
  /* 用 `find` 收窄而不是断言：命中项的静态类型就是 `WorkflowVersionReason`，
   * 不需要类型层再说一遍。 */
  return WORKFLOW_VERSION_REASONS.find((reason) => reason === value) ?? "update-json";
}

/** 每条工作流最多留几份快照。**不是越多越好**：每份都含完整 RAW 原件
 *  （单图可达数 MB），而清理只发生在写入时 —— 上限就是库体积的天花板。 */
export const WORKFLOW_VERSION_LIMIT = 20;

/** 列表页一次最多下发几条（详情面板的「历史版本」是窄列，再多也读不完）。 */
export const WORKFLOW_VERSION_LIST_LIMIT = 20;

/** 一条版本在界面上的摘要（时间 / 原因 / 大小来源）。 */
export type WorkflowVersionSummary = {
  createdAt: string;
  id: string;
  /** 这一版原件里有多少个顶层节点（读不出给 null，不编数）。 */
  nodeCount: number | null;
  reason: WorkflowVersionReason;
};

/** 从 RAW 里数顶层节点 —— 只用来给人一个「这版大不大」的直观读数。
 *  结构不对返回 null（不是 0：0 会被读成「空工作流」）。 */
export function countRawNodes(rawJson: unknown): number | null {
  if (typeof rawJson !== "object" || rawJson === null) {
    return null;
  }
  const nodes = (rawJson as { nodes?: unknown }).nodes;
  return Array.isArray(nodes) ? nodes.length : null;
}

/** 「N 分钟前」这一档用的相对时间（版本列表按时间排，绝对时间戳读起来费劲）。
 *  依赖注入 `now`，单测不给时钟也很好写。 */
export function formatVersionAge(iso: string, now: Date): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) {
    return "时间未知";
  }
  const seconds = Math.floor((now.getTime() - then) / 1000);
  if (seconds < 60) {
    return "刚刚";
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${String(minutes)} 分钟前`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${String(hours)} 小时前`;
  }
  const days = Math.floor(hours / 24);
  if (days < 30) {
    return `${String(days)} 天前`;
  }
  return new Date(then).toLocaleDateString("zh-CN");
}

/** 清单行的一句话说明（「同步前的版本 · 42 个节点 · 3 小时前」）。 */
export function describeVersion(version: WorkflowVersionSummary, now: Date): string {
  const parts = [WORKFLOW_VERSION_REASON_LABELS[version.reason]];
  if (version.nodeCount !== null) {
    parts.push(`${String(version.nodeCount)} 个节点`);
  }
  parts.push(formatVersionAge(version.createdAt, now));
  return parts.join(" · ");
}
