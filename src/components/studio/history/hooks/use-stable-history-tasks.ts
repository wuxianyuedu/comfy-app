"use client";

// ── 历史列表的「轮询值不变就沿用旧数组」出口 ──
// React Query 每次 refetch 都会给一份新的 data 对象，即使服务端返回的行一字未变。
// 原来的 tasks useMemo 只按 [tasksQ.data] 缓存，于是每 4s 把 100 行全部重造一遍，
// 让已 memo 的 HistoryTaskCard 全部失效。这里按行的内容指纹比较，值不变就返回
// 上一次的数组引用，只有真的变了才重建。

import { useMemo, useState, useEffect } from "react";

import { jsonEquals } from "~/lib/production/json-equals";
import type { TaskItem } from "../history-types";

/** 服务端行的时间字段可能是 Date / 字符串 / 数字，展示层统一成字符串。 */
type TaskRow = Omit<TaskItem, "createdAt" | "finishedAt" | "claimedAt"> & {
  claimedAt?: unknown;
  createdAt: unknown;
  finishedAt?: unknown;
};
type TaskPage = { tasks: ReadonlyArray<TaskRow> };
export type HistoryTaskPages = ReadonlyArray<TaskPage> | undefined;

type Holder = { rows: ReadonlyArray<TaskRow>; tasks: Array<TaskItem> };

/** 用户能感知到的行字段逐项判等；短路，内容没变时一次字符串都不拼。
 *
 *  这份清单是**手工白名单**：服务端 `task.list` 每加一列卡片元数据，都要在这里
 *  同批补上，否则那一列既不会进 `TaskItem`（卡片永远看不到），也不会参与判等
 *  （变了也不重建）。参考图 / 尺寸 / 时长三列曾因此在真实历史页上整列缺失
 *  （#5699）—— 加新列时先看这里。 */
function sameTaskRow(a: TaskRow, b: TaskRow): boolean {
  return (
    a.id === b.id &&
    a.status === b.status &&
    a.createdAt === b.createdAt &&
    (a.finishedAt ?? null) === (b.finishedAt ?? null) &&
    (a.claimedAt ?? null) === (b.claimedAt ?? null) &&
    a.prompt === b.prompt &&
    (a.cover ?? null) === (b.cover ?? null) &&
    (a.coverHeight ?? null) === (b.coverHeight ?? null) &&
    (a.coverIsCover === true) === (b.coverIsCover === true) &&
    (a.coverWidth ?? null) === (b.coverWidth ?? null) &&
    (a.mediaType ?? null) === (b.mediaType ?? null) &&
    (a.outputCount ?? 0) === (b.outputCount ?? 0) &&
    (a.durationText ?? null) === (b.durationText ?? null) &&
    (a.sizeText ?? null) === (b.sizeText ?? null) &&
    jsonEquals(a.referenceImages, b.referenceImages) &&
    (a.modelName ?? null) === (b.modelName ?? null) &&
    a.workflowName === b.workflowName &&
    a.type === b.type &&
    (a.error ?? null) === (b.error ?? null) &&
    (a.negativePrompt ?? null) === (b.negativePrompt ?? null) &&
    /* 卡片元数据三列（#5699）：参考图是数组（服务端每次反序列化都给新对象 ⇒
       内容判等），尺寸 / 时长是短标签（字符串判等）。 */
    (a.sizeText ?? null) === (b.sizeText ?? null) &&
    (a.durationText ?? null) === (b.durationText ?? null) &&
    jsonEquals(a.referenceImages ?? null, b.referenceImages ?? null) &&
    jsonEquals(a.params, b.params) &&
    jsonEquals(a.validationErrors, b.validationErrors)
  );
}

function sameRows(prev: ReadonlyArray<TaskRow>, next: ReadonlyArray<TaskRow>): boolean {
  if (prev === next) {
    return true;
  }
  if (prev.length !== next.length) {
    return false;
  }
  for (let i = 0; i < prev.length; i += 1) {
    const before = prev[i];
    const after = next[i];
    if (before === undefined || after === undefined || !sameTaskRow(before, after)) {
      return false;
    }
  }
  return true;
}

function isoText(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  return null;
}

/**
 * 由各页行派生展示用的 TaskItem，并缓存引用：轮询回来内容一致时沿用旧数组。
 * 比较发生在映射之前，避免为「没变的数据」白做 100 次对象展开。
 *
 * 缓存放在**模块级 WeakMap**、按 hook 实例的令牌分桶：渲染期只读、提交后再写
 * （`react/immutability` 不许在渲染期改「渲染期创建的值」—— `useState` 的 holder 与
 * `useRef` 的 `.current` 都在它的判据里；而「上一版结果」本来就不属于渲染状态，
 * 与 TanStack Query 的 structuralSharing 同一性质）。
 */
const derivedCache = new WeakMap<object, Holder>();

export function useStableHistoryTasks(pages: HistoryTaskPages): Array<TaskItem> {
  /** 实例令牌：只读、不参与渲染，只用来给 WeakMap 分桶。 */
  const [token] = useState(() => ({}));
  const derived = useMemo<Holder>(() => {
    const holder = derivedCache.get(token) ?? { rows: [], tasks: [] };
    const rows = (pages ?? []).flatMap((page) => page.tasks);
    if (sameRows(holder.rows, rows)) {
      return { rows: holder.rows, tasks: holder.tasks };
    }
    const byId = new Map<string, TaskItem>();
    for (const page of pages ?? []) {
      for (const task of page.tasks) {
        byId.set(task.id, {
          claimedAt: isoText(task.claimedAt),
          cover: task.cover ?? null,
          coverHeight: task.coverHeight ?? null,
          coverIsCover: task.coverIsCover,
          coverWidth: task.coverWidth ?? null,
          createdAt: isoText(task.createdAt) ?? "",
          /* 卡片元数据三列（#5699）：参考图 / 尺寸 / 时长 —— 服务端 `task.list`
             一直在下发，卡片也一直在渲染，此前只是**搬运层**漏了这三列，
             于是真实历史页上它们整列不出现（纯组件测试直传 props 却是绿的）。 */
          durationText: task.durationText ?? null,
          error: task.error ?? null,
          finishedAt: isoText(task.finishedAt),
          id: task.id,
          mediaType: task.mediaType,
          modelName: task.modelName ?? null,
          negativePrompt: task.negativePrompt ?? null,
          outputCount: task.outputCount,
          params: task.params ?? null,
          prompt: task.prompt,
          referenceImages: task.referenceImages ?? null,
          sizeText: task.sizeText ?? null,
          status: task.status,
          type: task.type,
          validationErrors: task.validationErrors ?? null,
          workflowName: task.workflowName,
        });
      }
    }
    return { rows, tasks: [...byId.values()] };
  }, [token, pages]);
  /* 写入放在提交之后：判等用的是**上一次提交**的 rows，返回的仍是本次算出的那份；
   * 下一次渲染（数据内容相同）照样命中缓存、拿到同一个数组引用。 */
  useEffect(() => {
    derivedCache.set(token, derived);
  }, [token, derived]);
  return derived.tasks;
}
