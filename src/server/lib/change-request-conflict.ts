/** 变更单审批的乐观并发校验（提案基线 before 与当前内容比对）。 */
import { isRecord } from "~/lib/is-record";
import type { ContentPatch } from "./change-request-fields";

/** 审批时提案基线（request.before）与当前内容不一致 —— 拒批并保留 pending。 */
export class ChangeRequestConflictError extends Error {
  readonly fields: Array<string>;
  constructor(fields: Array<string>, current: ContentPatch) {
    const summary = fields.map((field) => `${field}=${summaryOf(fieldValue(current, field))}`);
    super(
      `变更单基线已过期：${fields.join("、")} 在提案后已被修改（当前值摘要：${summary.join("；")}）；请重新提案或确认后再覆盖`,
    );
    this.name = "ChangeRequestConflictError";
    this.fields = fields;
  }
}

function summaryOf(value: unknown): string {
  const normalized = value === undefined ? null : value;
  const text = JSON.stringify(normalized);
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

function fieldValue(fields: ContentPatch, field: string): unknown {
  switch (field) {
    case "scriptMarkdown": {
      return fields.scriptMarkdown;
    }
    case "scriptReview": {
      return fields.scriptReview;
    }
    case "characters": {
      return fields.characters;
    }
    case "scenes": {
      return fields.scenes;
    }
    case "shots": {
      return fields.shots;
    }
    default: {
      return undefined;
    }
  }
}

/** 审批前校验 patch 覆盖到的每个字段：提案时 before 必须仍等于当前值。 */
export function assertBaselineMatches(
  parsedBefore: unknown,
  currentContent: ContentPatch,
  patch: ContentPatch,
): void {
  const before = isRecord(parsedBefore) ? parsedBefore : {};
  const conflicts = Object.keys(patch).filter(
    (field) =>
      JSON.stringify(before[field] ?? null) !==
      JSON.stringify(fieldValue(currentContent, field) ?? null),
  );
  if (conflicts.length > 0) {
    throw new ChangeRequestConflictError(conflicts, currentContent);
  }
}
