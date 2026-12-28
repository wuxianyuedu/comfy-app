"use client";

/* ── 工作流库画布预览的「对外参数映射」编辑编排（规范 §17.2 第②层）──
 * 与编辑器画布同一份事实（`paramMap.source.mode:<模式>`），库里也要能改
 * （ISSUE #355）。本层负责：① 拖线落点解析；② 一次编辑的落库编排（patch
 * paramMap），本地叠加 overlay 立即回读；③「恢复默认」清掉该参数在当前模式下的
 * 手工线。落库形状来自 `~/lib/workflow/workflow-param-wiring`；视图不碰 tRPC。 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useStableByContent } from "~/components/ui/use-stable-by-content";
import { isPlainRecord } from "~/lib/is-record";
import {
  applyWireEdit,
  clearWireEdit,
  hasWireEdit,
  type ParamWireEdit,
} from "~/lib/workflow/workflow-param-wiring";

export type ParamWiringController = {
  /** 提交一份**完整** paramMap：先写本地 overlay（立刻回读），再落库。
   *
   *  左列（connect / disconnect / resetToAuto）已内建这套编排；右列的输出落点由
   *  调用方算好 next 后经这里提交 —— 两列共用同一份 overlay，输出线才会像输入线
   *  一样「拖完立刻画出来」，不必等 PATCH + 查询重拉（约 2s）。 */
  commitParamMap: (next: Record<string, unknown>) => void;
  /** 拖线落上：把某个对外参数连到 ioKey（写入后立即回读）。 */
  connect: (entryId: string, ioKey: string) => void;
  /** 断开：该对外参数在这个模式下显式断线（不再落任何端口）。 */
  disconnect: (entryId: string) => void;
  /** **生效的 paramMap** = 已落库的那一份叠上本轮本地改动。
   *
   *  卡片列与连线必须都读这一份：只读落库那份的话，用户刚拖出来的线要等一次
   *  PATCH 往返（失败时永远不）才显示，「拖了没反应」与「拖坏了」看起来一模一样。 */
  effectiveParamMap: Record<string, unknown>;
  /** 这个对外参数在当前模式下是否被作者改过（含显式断开）。 */
  isManual: (entryId: string) => boolean;
  /** 当前生效模式；没有模式时编辑无从归属，写入是空操作。 */
  mode: string | null;
  /** 一次撤销**多个**条目的手工线（尺寸卡头一次撤六行形态）。
   *
   *  必须是一次计算 + 一次落库：逐个调 `resetToAuto` 时每一次都基于同一份**旧**
   *  值算新表，后一次会把前一次的删除覆盖回去 —— 表现就是「重置清不掉」
   *  （用户口径：尺寸那三项线变成固定连线，重置也清不掉）。 */
  resetMany: (entryIds: ReadonlyArray<string>) => void;
  /** 恢复默认：撤销该对外参数在当前模式下的手工线。 */
  resetToAuto: (entryId: string) => void;
};

export type UseParamWiringArgs = {
  /** 当前生效模式（`resolveWorkflowMode` 给出的那个）。 */
  mode: string | null | undefined;
  /** 落库回调（父级持有 workflowId 与 tRPC mutation）。 */
  onPatchParamMap?: (next: Record<string, unknown>) => void | Promise<void>;
  /** 工作流模板的 paramMap 原始列（外部事实源，GET 恢复 / 保存回写）。 */
  paramMap: Record<string, unknown>;
};

/** 一条待落库的连线编辑。
 *
 *  `sent` = 我们送出去的那一份（`ABSENT` = 这笔是把线摘掉）；
 *  `base` = 我们动手那一刻服务端表里的值（`ABSENT` = 那会儿还没有这条线）。 */
type PendingWire = { base: unknown; sent: unknown };

/** 「这个键不存在」的哨兵。线值只会是字符串或 `null`，Symbol 撞不上它们。 */
const ABSENT = Symbol("absent");

/** 本地编辑会涉及的顶层命名空间：左列写 `source`、右列写 `output`，
 *  两者同构为「命名空间 → 模式 → 条目 → 线值」。 */
const LOCAL_OVERLAY_NAMESPACES = ["source", "output"] as const;

/** 叶子键的分隔符：模式码与条目 id 里都不会出现 NUL。 */
const LEAF_SEP = "\u0000";

function leafKeyOf(ns: string, modeKey: string, entryId: string): string {
  return `${ns}${LEAF_SEP}${modeKey}${LEAF_SEP}${entryId}`;
}

/** 取某个一级命名空间（不是普通对象时按空表处理）。 */
function namespaceOf(paramMap: Record<string, unknown>, ns: string): Record<string, unknown> {
  const raw = paramMap[ns];
  return isPlainRecord(raw) ? raw : {};
}

/** 把 paramMap 摊成「叶子键 → 线值」，逐键比对只在这张表上做。 */
function wireLeaves(paramMap: Record<string, unknown>): Map<string, unknown> {
  const leaves = new Map<string, unknown>();
  for (const ns of LOCAL_OVERLAY_NAMESPACES) {
    for (const [modeKey, byEntry] of Object.entries(namespaceOf(paramMap, ns))) {
      if (!isPlainRecord(byEntry)) {
        continue;
      }
      for (const [entryId, value] of Object.entries(byEntry)) {
        leaves.set(leafKeyOf(ns, modeKey, entryId), value);
      }
    }
  }
  return leaves;
}

/** 读一个叶子；表里没有即 `ABSENT`（`undefined` 与显式 `null` 同义，都是「断开」）。 */
function leafOf(leaves: Map<string, unknown>, key: string): unknown {
  if (!leaves.has(key)) {
    return ABSENT;
  }
  const value = leaves.get(key);
  return value === undefined ? null : value;
}

/** 用待落库的编辑覆盖服务端表。
 *
 *  关键在 `ABSENT` 那笔要**真的把键删掉**：旧实现是把整份 overlay 摊平后
 *  `{...基表, ...覆盖表}` 合并，删掉的键立刻被基表复活 —— 于是「恢复默认」
 *  在画布上点了没反应，要等一次 PATCH + 重拉才见效（落库失败就永远不见效）。 */
function applyPending(
  base: Record<string, unknown>,
  pending: Record<string, PendingWire>,
): Record<string, unknown> {
  const entries = Object.entries(pending);
  if (entries.length === 0) {
    return base;
  }
  const next: Record<string, unknown> = { ...base };
  for (const ns of LOCAL_OVERLAY_NAMESPACES) {
    const prefix = `${ns}${LEAF_SEP}`;
    const mine = entries.filter(([key]) => key.startsWith(prefix));
    if (mine.length === 0) {
      continue;
    }
    const mergedNs: Record<string, unknown> = { ...namespaceOf(base, ns) };
    for (const [key, wire] of mine) {
      const parts = key.slice(prefix.length).split(LEAF_SEP);
      const modeKey = parts[0] ?? "";
      const entryId = parts[1] ?? "";
      const prevMode = mergedNs[modeKey];
      const byEntry = isPlainRecord(prevMode) ? { ...prevMode } : {};
      if (wire.sent === ABSENT) {
        Reflect.deleteProperty(byEntry, entryId);
      } else {
        byEntry[entryId] = wire.sent;
      }
      mergedNs[modeKey] = byEntry;
    }
    next[ns] = mergedNs;
  }
  return next;
}

export function useParamWiring({
  paramMap,
  mode,
  onPatchParamMap,
}: UseParamWiringArgs): ParamWiringController {
  const activeMode = mode ?? null;
  /* 本地待落库的编辑：库里改一条线不必等一次 PATCH 往返才看得见结果。
   * 记的是**逐键的（送出值, 编辑前值）**而不是整张表，服务端回显才能逐键对账。 */
  const [pending, setPending] = useState<Record<string, PendingWire>>({});
  /* 服务端表按**内容**跟踪：同内容的新引用（父层重算 memo、缓存重读）不算「服务端改了」。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const paramMapSnapshot = useMemo(() => JSON.stringify(paramMap ?? {}), [paramMap]);
  const snapshotRef = useRef(paramMapSnapshot);
  useEffect(() => {
    if (snapshotRef.current === paramMapSnapshot) {
      return;
    }
    snapshotRef.current = paramMapSnapshot;
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const server = wireLeaves(paramMap ?? {});
    /* 服务端事实源刷新（「从 JSON 更新」/「同步」会重映射连线并失效详情缓存）后，
     * 逐键判三种情形 —— 整表一清了之做不到这个粒度，而它同时是两类错的来源：
     * 全清会把刚落库还没回显的自家编辑冲回去（回声吞改动），
     * 全留会让旧叠加压过新事实（已断开 / 已摘除的线复活）。
     *  ① 服务端已等于送出值 → 这笔确实落库了，摘掉（等价回读，无需再本地叠加）；
     *  ② 服务端仍等于我们编辑前的值 → 只是重拉还没追上，**留着**，画布继续按我们的
     *     那一份显示 —— 这一支就是「两笔编辑夹一次重拉」不再短暂回退的那一步；
     *  ③ 服务端给了第三个值 → 外部真改了（含这条线被摘除 / 被重映射），
     *     以服务端为准摘掉，绝不让旧叠加把它复活。 */
    setPending((prev) => {
      const next: Record<string, PendingWire> = {};
      for (const [key, wire] of Object.entries(prev)) {
        const now = leafOf(server, key);
        const confirmed = Object.is(now, wire.sent);
        const lagging = !confirmed && Object.is(now, wire.base);
        if (lagging) {
          next[key] = wire;
        }
      }
      return next;
    });
  }, [paramMap, paramMapSnapshot]);
  /* 生效映射 = 已落库的那一份叠上本轮本地改动。按内容稳住引用：
   *  PATCH 回显后服务端 paramMap 换了新对象、pending 摘掉对应叠加，算出来的
   *  effective 与松手那一刻完全等价 —— 内容不变就别让卡片/连线/整棵宿主表单重建。 */
  const effective = useStableByContent(
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    useMemo(() => applyPending(paramMap ?? {}, pending), [paramMap, pending]),
  );

  const commit = useCallback(
    (next: Record<string, unknown>) => {
      const from = wireLeaves(effective);
      const to = wireLeaves(next);
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      const server = wireLeaves(paramMap ?? {});
      setPending((prev) => {
        const merged: Record<string, PendingWire> = { ...prev };
        for (const key of new Set([...from.keys(), ...to.keys()])) {
          const before = leafOf(from, key);
          const after = leafOf(to, key);
          if (Object.is(before, after)) {
            continue;
          }
          /* 只有我们**真的动了**的键才进表；同一键连改两次以最终值为准，
           * 但「编辑前的服务端值」要留第一笔那份 —— 那是判 ② ③ 的基准。 */
          const carried = prev[key];
          merged[key] = {
            base: carried === undefined ? leafOf(server, key) : carried.base,
            sent: after,
          };
        }
        return merged;
      });
      void onPatchParamMap?.(next);
    },
    [effective, onPatchParamMap, paramMap],
  );

  const isManual = useCallback(
    (entryId: string) => hasWireEdit(effective, entryId, activeMode),
    [effective, activeMode],
  );

  const connect = useCallback(
    (entryId: string, ioKey: string) => {
      if (activeMode === null) {
        return;
      }
      commit(applyWireEdit(effective, { entryId, ioKey, mode: activeMode }));
    },
    [activeMode, commit, effective],
  );

  const disconnect = useCallback(
    (entryId: string) => {
      if (activeMode === null) {
        return;
      }
      const edit: ParamWireEdit = { entryId, ioKey: null, mode: activeMode };
      commit(applyWireEdit(effective, edit));
    },
    [activeMode, commit, effective],
  );

  const resetToAuto = useCallback(
    (entryId: string) => {
      if (activeMode === null) {
        return;
      }
      commit(clearWireEdit(effective, entryId, activeMode));
    },
    [activeMode, commit, effective],
  );

  /* 批量撤销：**逐条在同一个中间结果上删**，最后一次提交。逐个调 `resetToAuto`
   *  会各自从同一份 `effective` 出发，后一次把前一次的结果覆盖掉（只清掉最后一
   *  条目）—— 用户看到的正是「重置清不掉」。 */
  const resetMany = useCallback(
    (entryIds: ReadonlyArray<string>) => {
      if (activeMode === null || entryIds.length === 0) {
        return;
      }
      let next = effective;
      for (const entryId of entryIds) {
        next = clearWireEdit(next, entryId, activeMode);
      }
      commit(next);
    },
    [activeMode, commit, effective],
  );

  return {
    mode: activeMode,
    isManual,
    connect,
    disconnect,
    resetToAuto,
    resetMany,
    effectiveParamMap: effective,
    commitParamMap: commit,
  };
}
