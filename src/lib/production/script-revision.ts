/**
 * 剧本历史版本的**纯逻辑**：词表、上限、快照投影与行级并排差异。
 *
 * 旧实现把改写前的剧本压在 `production.scriptReview.revisions` 里、只留 3 版，
 * 且没有任何界面 / 路由 / MCP·CLI 能查看与回退。版本改为独立行（`scriptRevision`）
 * 后，这里只放不碰 IO 的规则：保留上限（可配，缺省 30）、触发原因词表、评审判定
 * 快照归一，以及界面并排对比用的 LCS 行差异。
 */
import { normalizeHumanVerdict, normalizeReviewVerdict } from "./review-types";
import type { HumanVerdict, ReviewVerdict } from "./review-types";
import { asRecord } from "~/lib/is-record";

/** 单一剧本保留的历史版本上限（缺省 30；环境变量可调）。 */
export const SCRIPT_REVISION_DEFAULT_LIMIT = 30;

/** 配置项名称：正整数才生效，非法/缺省回落 30。 */
export const SCRIPT_REVISION_LIMIT_ENV = "COMFY_SCRIPT_REVISION_LIMIT";

/** 把配置值收窄成保留上限：只收 1..500 的整数，其余回落缺省 30。 */
export function resolveScriptRevisionLimit(
  raw: unknown = process.env[SCRIPT_REVISION_LIMIT_ENV],
): number {
  if (typeof raw !== "string" || raw.trim() === "") {
    return SCRIPT_REVISION_DEFAULT_LIMIT;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 500) {
    return SCRIPT_REVISION_DEFAULT_LIMIT;
  }
  return parsed;
}

/** 这一版为什么被留档。 */
export const SCRIPT_REVISION_REASONS = ["ai-revise", "restore", "legacy", "manual"] as const;

export type ScriptRevisionReason = (typeof SCRIPT_REVISION_REASONS)[number];

/** 原因词表 → 人读说明（未知值按「历史版本」念，不让界面露出英文标识符）。 */
export const SCRIPT_REVISION_REASON_LABELS: Record<ScriptRevisionReason, string> = {
  "ai-revise": "AI 改写前的版本",
  restore: "回退前的版本",
  legacy: "旧留档迁入",
  manual: "手动保存的版本",
};

/** 收窄任意字符串到词表；未知值回落 `manual`。 */
export function asScriptRevisionReason(value: unknown): ScriptRevisionReason {
  return SCRIPT_REVISION_REASONS.find((reason) => reason === value) ?? "manual";
}

/** 版本行上的评审判定快照（当时有效的那一份）。 */
export type ScriptRevisionReviewSnapshot = {
  history: Array<ReviewVerdict>;
  humanVerdict: HumanVerdict | null;
  review: ReviewVerdict | null;
};

/** 从 `production.scriptReview` 或版本行快照里取出「当时的评审判定」。 */
export function normalizeRevisionReviewSnapshot(raw: unknown): ScriptRevisionReviewSnapshot {
  const obj = asRecord(raw);
  if (!obj) {
    return { review: null, history: [], humanVerdict: null };
  }
  const history = (Array.isArray(obj["history"]) ? obj["history"] : [])
    .map((item) => normalizeReviewVerdict(item))
    .filter((item): item is ReviewVerdict => item !== null);
  return {
    review: normalizeReviewVerdict(obj["review"]),
    history,
    humanVerdict: normalizeHumanVerdict(obj["humanVerdict"]),
  };
}

/** 界面上的一条版本记录（列表 / 对比用）。 */
export type ScriptRevisionView = {
  at: string;
  charCount: number;
  id: string;
  /** 历史内容全文；列表接口按需下发。 */
  markdown: string;
  reason: ScriptRevisionReason;
  snapshot: ScriptRevisionReviewSnapshot;
};

/** 把版本行上的字数列出来（去空白）；旧数据没存时按 markdown 现算。 */
export function scriptCharCount(markdown: string): number {
  return markdown.replaceAll(/\s+/g, "").length;
}

/** 相对时间（与工作流版本同一口径，依赖注入 now 便于单测）。 */
export function formatRevisionAge(iso: string, now: Date): string {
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

/** 版本列表里的一行说明（原因 · 字数 · 相对时间 · 当时评审结论）。 */
export function describeScriptRevision(version: ScriptRevisionView, now: Date): string {
  const parts = [SCRIPT_REVISION_REASON_LABELS[version.reason]];
  parts.push(`约 ${String(version.charCount)} 字`);
  parts.push(formatRevisionAge(version.at, now));
  if (version.snapshot.review) {
    parts.push(`评审${version.snapshot.review.pass ? "通过" : "未过"}`);
  } else {
    parts.push("当时未评");
  }
  if (version.snapshot.humanVerdict) {
    parts.push(`人工${version.snapshot.humanVerdict.pass ? "通过" : "否决"}`);
  }
  return parts.join(" · ");
}

/** 并排对比里的一格：`empty` 表示另一侧在这一行没有对应内容。 */
export type ScriptDiffCell = {
  kind: "added" | "empty" | "removed" | "same";
  text: string;
};

/** 并排对比的一行（左 = 当前剧本，右 = 选中的历史版本）。 */
export type ScriptDiffRow = {
  left: ScriptDiffCell;
  right: ScriptDiffCell;
};

function splitLines(markdown: string): Array<string> {
  if (markdown === "") {
    return [];
  }
  return markdown.replaceAll(/\r\n?/g, "\n").split("\n");
}

function sameRow(left: string, right: string): ScriptDiffRow {
  return { left: { kind: "same", text: left }, right: { kind: "same", text: right } };
}

function removedRow(text: string): ScriptDiffRow {
  return { left: { kind: "removed", text }, right: { kind: "empty", text: "" } };
}

function addedRow(text: string): ScriptDiffRow {
  return { left: { kind: "empty", text: "" }, right: { kind: "added", text } };
}

function buildLcsTable(a: Array<string>, b: Array<string>): Array<Array<number>> {
  const n = a.length;
  const m = b.length;
  const lcs: Array<Array<number>> = Array.from({ length: n + 1 }, () =>
    Array.from({ length: m + 1 }, () => 0),
  );
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const row = lcs[i] ?? [];
      const nextRow = lcs[i + 1] ?? [];
      row[j] =
        a[i] === b[j] ? (nextRow[j + 1] ?? 0) + 1 : Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  return lcs;
}

/**
 * 行级 LCS 差异 → 并排两列。`base` 是当前剧本（左），`target` 是历史版本（右）：
 * 左列独有的行标 `removed`，右列独有的行标 `added`，两侧相同的行标 `same`。
 * 纯函数、不依赖 diff 库；剧本规模在几百行内，O(n·m) 足够。
 */
export function diffScriptLines(base: string, target: string): Array<ScriptDiffRow> {
  const a = splitLines(base);
  const b = splitLines(target);
  const n = a.length;
  const m = b.length;
  const lcs = buildLcsTable(a, b);
  const rows: Array<ScriptDiffRow> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const leftText = a[i] ?? "";
    const rightText = b[j] ?? "";
    if (leftText === rightText) {
      rows.push(sameRow(leftText, rightText));
      i++;
      j++;
      continue;
    }
    const down = lcs[i + 1]?.[j] ?? 0;
    const right = lcs[i]?.[j + 1] ?? 0;
    if (down >= right) {
      rows.push(removedRow(leftText));
      i++;
      continue;
    }
    rows.push(addedRow(rightText));
    j++;
  }
  for (; i < n; i++) {
    rows.push(removedRow(a[i] ?? ""));
  }
  for (; j < m; j++) {
    rows.push(addedRow(b[j] ?? ""));
  }
  return rows;
}
