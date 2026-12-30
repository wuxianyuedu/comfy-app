// ── 工坊写面的三方合并与冲突判据 ───────────────────────────────
// base = 调用方读到的版本快照；current = 库里当前内容；incoming = 调用方本次要写的
// 内容。同一对象 / 同一列双方都改且结果不同 ⇒ 冲突（点名对象 + 对方改了什么）；
// 只有一方改过 ⇒ 合并保留；不同对象 / 不同列各自改 ⇒ 都保留。
import { asRecord } from "~/lib/is-record";
import { clampText } from "~/lib/text-clamp";
import { jsonEquals } from "~/lib/production/json-equals";
import type { SessionContent } from "./production-bridge-types";

export type WriteConflict = {
  objectId: string;
  objectType: "character" | "column" | "session" | "shot";
  summary: string;
};

export class WriteConflictError extends Error {
  readonly code = "CONFLICT";
  readonly conflicts: Array<WriteConflict>;

  constructor(message: string, conflicts: Array<WriteConflict>) {
    super(message);
    this.name = "WriteConflictError";
    this.conflicts = conflicts;
  }
}

function shortValue(value: unknown): string {
  if (value === undefined) {
    return "（无）";
  }
  if (value === null) {
    return "null";
  }
  if (typeof value === "string") {
    return clampText(value.replaceAll(/\s+/g, " ").trim(), { maxLength: 40 });
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.length} 项]`;
  }
  return "{…}";
}

function describeObjectChange(base: unknown, current: unknown): string {
  if (base === undefined) {
    return "对方新增了该对象";
  }
  if (current === undefined) {
    return "对方删除了该对象";
  }
  const baseRecord = asRecord(base) ?? {};
  const currentRecord = asRecord(current) ?? {};
  const keys = new Set([...Object.keys(baseRecord), ...Object.keys(currentRecord)]);
  const parts: Array<string> = [];
  for (const key of keys) {
    const before = baseRecord[key];
    const after = currentRecord[key];
    if (jsonEquals(before, after)) {
      continue;
    }
    parts.push(`${key}: ${shortValue(before)} → ${shortValue(after)}`);
    if (parts.length >= 3) {
      break;
    }
  }
  return parts.length === 0 ? "对方修改了该对象" : `对方改了 ${parts.join("；")}`;
}

function mergeObjectList<T extends { id: string }>(
  base: Array<T>,
  current: Array<T>,
  incoming: Array<T>,
  objectType: "character" | "shot",
  conflicts: Array<WriteConflict>,
): Array<T> {
  const baseById = new Map(base.map((item) => [item.id, item]));
  const currentById = new Map(current.map((item) => [item.id, item]));
  const incomingById = new Map(incoming.map((item) => [item.id, item]));
  const order: Array<string> = [];
  const seen = new Set<string>();
  for (const item of [...current, ...incoming, ...base]) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      order.push(item.id);
    }
  }
  const merged: Array<T> = [];
  for (const id of order) {
    const baseItem = baseById.get(id);
    const currentItem = currentById.get(id);
    const incomingItem = incomingById.get(id);
    const currentChanged = !jsonEquals(currentItem, baseItem);
    const incomingChanged = !jsonEquals(incomingItem, baseItem);
    if (currentChanged && incomingChanged && !jsonEquals(currentItem, incomingItem)) {
      conflicts.push({
        objectId: id,
        objectType,
        summary: describeObjectChange(baseItem, currentItem),
      });
      if (incomingItem !== undefined) {
        merged.push(incomingItem);
      }
      continue;
    }
    if (incomingChanged) {
      if (incomingItem !== undefined) {
        merged.push(incomingItem);
      }
      continue;
    }
    if (currentItem !== undefined) {
      merged.push(currentItem);
    }
  }
  return merged;
}

function mergeColumn<K extends keyof SessionContent>(
  key: K,
  base: SessionContent,
  current: SessionContent,
  incoming: SessionContent,
  conflicts: Array<WriteConflict>,
): SessionContent[K] {
  const baseValue = base[key];
  const currentValue = current[key];
  const incomingValue = incoming[key];
  const currentChanged = !jsonEquals(currentValue, baseValue);
  const incomingChanged = !jsonEquals(incomingValue, baseValue);
  if (currentChanged && incomingChanged && !jsonEquals(currentValue, incomingValue)) {
    conflicts.push({
      objectId: key,
      objectType: "column",
      summary: `对方把 ${key} 从 ${shortValue(baseValue)} 改为 ${shortValue(currentValue)}`,
    });
    return incomingValue;
  }
  return currentChanged && !incomingChanged ? currentValue : incomingValue;
}

export function mergeContentForWrite(
  base: SessionContent,
  current: SessionContent,
  incoming: SessionContent,
): { conflicts: Array<WriteConflict>; content: SessionContent } {
  const conflicts: Array<WriteConflict> = [];
  const content: SessionContent = {
    ...incoming,
    title: mergeColumn("title", base, current, incoming, conflicts),
    type: mergeColumn("type", base, current, incoming, conflicts),
    tone: mergeColumn("tone", base, current, incoming, conflicts),
    logline: mergeColumn("logline", base, current, incoming, conflicts),
    visualBible: mergeColumn("visualBible", base, current, incoming, conflicts),
    negativeExtra: mergeColumn("negativeExtra", base, current, incoming, conflicts),
    output: mergeColumn("output", base, current, incoming, conflicts),
    scriptMarkdown: mergeColumn("scriptMarkdown", base, current, incoming, conflicts),
    scenes: mergeColumn("scenes", base, current, incoming, conflicts),
    characters: mergeObjectList(
      base.characters,
      current.characters,
      incoming.characters,
      "character",
      conflicts,
    ),
    shots: mergeObjectList(base.shots, current.shots, incoming.shots, "shot", conflicts),
  };
  return { conflicts, content };
}

export function formatConflictMessage(input: {
  actor?: string | null | undefined;
  conflicts: Array<WriteConflict>;
  currentUpdatedAt: string;
  expectedUpdatedAt: string;
}): string {
  const items = input.conflicts
    .map((conflict) => `${conflict.objectType}:${conflict.objectId}（${conflict.summary}）`)
    .join("；");
  const actor =
    input.actor === undefined || input.actor === null || input.actor === ""
      ? ""
      : `；对方 actor：${input.actor}`;
  return (
    `版本冲突：expectedUpdatedAt=${input.expectedUpdatedAt} 与当前 ${input.currentUpdatedAt} 不一致；` +
    `冲突对象：${items}${actor}。请先重读 workshop_get_session 后再改，` +
    "可查看 workshop_get_activity 了解变更流。"
  );
}
