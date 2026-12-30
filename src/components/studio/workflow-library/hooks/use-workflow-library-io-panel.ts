"use client";

/* WorkflowLibraryIoPanel 的草稿与落库逻辑：草稿 = 原始 DB 列深拷贝，作者编辑即时
 * 落库；连续输入走去抖，离散动作即时发。显示源（previewIO）把草稿覆盖在服务端富化
 * 条目上，派生值（生效模式 / 覆盖可用性 / seed 模式映射）也在本 hook 内收口。 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";

import {
  defaultInputValues,
  resolveEntrySeedMode,
  splitWorkflowIO,
  type WorkflowIOMap,
} from "~/components/studio/workflow/workflow-io";
import {
  clearModeOverrides,
  withIOGroupReordered,
  withIOReordered,
  withIOLabel,
  withModeOverride,
} from "~/lib/workflow/workflow-io-edit";
import type { WorkflowIODropPosition } from "~/components/studio/workflow/workflow-types";
import { isPlainRecord } from "~/lib/is-record";

/** 行 / 组合块拖拽重排的上抛契约（与 DynamicWorkflowForm 的 onReorder 同形）。 */
export type WorkflowLibraryIoReorderHandler = (
  fromKey: string,
  targetKey: string | null,
  position: WorkflowIODropPosition,
  fromKeys?: Array<string>,
) => void;

/** 原始列条目的形状守卫：身份字段齐了才认作一条 workflowIO 条目，
 *  其余字段（label / type / modeOverrides…）原样透传，不在本函数里补猜。 */
function isIOEntry(value: unknown): value is WorkflowIOMap[string] {
  if (!isPlainRecord(value)) {
    return false;
  }
  const rec = value;
  return (
    typeof rec["nodeId"] === "string" &&
    typeof rec["name"] === "string" &&
    (rec["direction"] === "input" || rec["direction"] === "output") &&
    typeof rec["kind"] === "string"
  );
}

/** 把原始列归一成 WorkflowIOMap 形状（形状不合的条目丢弃，不盲转型）。 */
function asIOMap(raw: Record<string, unknown>): WorkflowIOMap {
  const out: WorkflowIOMap = {};
  for (const [key, value] of Object.entries(raw)) {
    if (isIOEntry(value)) {
      out[key] = value;
    }
  }
  return out;
}

/**
 * 落库去抖：一次连续输入只在停手后发**一**次 PATCH。
 *
 * 为什么必须有它（不只是省流量）：`patchWorkflowIO` 每次都会 `invalidateWorkflowCaches`
 * ⇒ 一次击键 = 一次写 + 一次 detailFull 重富化重拉。逐字符发时，浏览器要在一帧里
 * 排下 N 份「写 + 拉 + 重渲染」，实测打字掉帧严重；而更糟的是**回显**（见下面
 * `recentlySent`）会拿滞后的服务端内容覆盖草稿。350ms 是「人手连续输入的最小停顿」
 * 量级，离散动作（勾选显隐 / 必填 / seed 模式 / 恢复默认）不走这一档，仍即时落库。
 */
const IO_PATCH_DEBOUNCE_MS = 350;

/**
 * 键序无关的内容快照。
 *
 * 用来判「这条服务端回显就是我们自己刚送出去的那一份」—— 送出去的草稿与重拉回来的
 * 原始列内容相同，但 JSON 的键序可能不同（`Object.entries` 顺序按插入走），
 * 直接 `JSON.stringify` 比会误判成「外部变化」，于是把滞后一版的回显灌回草稿。
 */
function stableSnapshot(value: unknown): string {
  return JSON.stringify(value, (_key, val: unknown) => {
    if (!isPlainRecord(val)) {
      return val;
    }
    return Object.fromEntries(Object.entries(val).sort(([a], [b]) => (a < b ? -1 : 1)));
  });
}

/** 最近送出的内容留几枚：重拉可能带回来的是**更早**那一次写入的结果（乱序）。 */
const RECENTLY_SENT_KEEP = 4;

/** 草稿状态与服务端事实源同步：按内容快照判外部变化，自己的写回显不重播种。 */
function useWorkflowLibraryIoDraftState({
  storedIO,
  workflowIO,
  activeMode,
  modes,
  recentlySentRef,
  workflowId,
}: {
  activeMode: string | null;
  modes: Array<string>;
  recentlySentRef: RefObject<Array<string>>;
  storedIO: Record<string, unknown>;
  workflowId: string;
  workflowIO: WorkflowIOMap | null;
}) {
  /* 草稿 = 原始 DB 列的深拷贝（只嵌套到条目这一层），编辑动作先改它、再即时
   * 落库。detailFull 的富化链会把草稿里作者写过的 modeOverrides / label /
   * required 原样透传回来，重拉后草稿与服务端一致。 */
  const [draft, setDraft] = useState<WorkflowIOMap>(() => asIOMap(storedIO));

  /* storedIO 是服务端事实源（原始 DB 列）。「从 JSON 更新」/「同步」会摘除 /
   * 重映射 IO 口并失效详情缓存，refetch 把 storedIO 刷成新事实 —— 草稿若只在上次
   * 挂载时播种，作者本地旧态会在下一次编辑时整份写回，刚报告「已摘除」的口复活。
   * 按内容快照判外部变化：变了就重播种。自家 commit → PATCH → 重拉也会经过这里
   * （服务端保留作者编辑，重播种等价回读）。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const storedIOSnapshot = useMemo(() => JSON.stringify(storedIO ?? {}), [storedIO]);
  const draftBaseRef = useRef(storedIOSnapshot);
  const workflowIdRef = useRef(workflowId);
  useEffect(() => {
    if (workflowIdRef.current === workflowId) {
      return;
    }
    /* 换工作流：清空“自己刚送出”的回显记忆，并把草稿基线对齐到新工作流。
     * 不能只靠 storedIOSnapshot：两条工作流的原始 IO 快照可能完全相同（模板副本
     * / 内容回到历史发送值），此时旧 ref 里残留的发送记录会误判为“自家回显”，
     * 导致新工作流沿用上一条工作流的草稿，后续编辑会串写到错误工作流。 */
    workflowIdRef.current = workflowId;
    recentlySentRef.current = [];
    draftBaseRef.current = storedIOSnapshot;
    setDraft(asIOMap(storedIO));
  }, [recentlySentRef, storedIO, storedIOSnapshot, workflowId]);
  useEffect(() => {
    if (draftBaseRef.current === storedIOSnapshot) {
      return;
    }
    draftBaseRef.current = storedIOSnapshot;
    /* 自家写回显不许重播种（丢字现场）：作者连打 `gg`，草稿已经是 `…stylegg`，
     * 而途中某次重拉带回的是上一字符落库后的内容 `…styleg` —— 按旧规则这算
     * 「内容变了 ⇒ 重播种」，于是刚打的字符被吞掉；反向删除同理（删完又冒回来）。
     * 判据：回来的内容与最近送出的任何一份等价 ⇒ 是自己写的回声，跳过重播种。
     * 而「口被摘除 / 重映射」那一形（外部结构性变化）内容必然不等价 ⇒ 照旧重播种。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const echo = stableSnapshot(storedIO ?? {});
    if (recentlySentRef.current.includes(echo)) {
      return;
    }
    setDraft(asIOMap(storedIO));
  }, [storedIOSnapshot, storedIO, recentlySentRef]);

  /* 生效模式：当前模式必须是工作流模式之一，否则回退到第一个（与编辑器
   * IO 预览、画布节点同一口径）。没有模式时表单禁用。 */
  const effectiveMode = useMemo(() => {
    if (activeMode !== null && activeMode !== "" && modes.includes(activeMode)) {
      return activeMode;
    }
    return modes[0] ?? null;
  }, [activeMode, modes]);

  /* 显示源：草稿的作者编辑覆盖在富化条目上（显隐 / 默认值 / 必填 / 改名以
   * 草稿为准，类型 / 候选 / 图内默认值取富化结果）。与编辑器面板的 DATA MERGE
   * 同向：本地是作者编辑态的唯一事实源。 */
  const previewIO = useMemo<WorkflowIOMap>(() => {
    if (!workflowIO) {
      return draft;
    }
    const out: WorkflowIOMap = {};
    for (const [key, enriched] of Object.entries(workflowIO)) {
      const local = draft[key];
      out[key] = local ? { ...enriched, ...local } : enriched;
    }
    return out;
  }, [draft, workflowIO]);

  /* 「恢复默认」是否可用：当前模式有覆盖，或有自定义显示名/排序时可恢复。 */
  const hasModeOverrides = useMemo(
    () =>
      Object.values(draft).some((entry) => {
        if (entry.label !== undefined && entry.label !== "") {
          return true;
        }
        if (typeof entry.displayOrder === "number") {
          return true;
        }
        return (
          effectiveMode !== null &&
          effectiveMode !== "" &&
          entry.modeOverrides?.[effectiveMode] !== undefined
        );
      }),
    [draft, effectiveMode],
  );

  /* seed 模式映射：按当前模式解析（模式覆盖优先，回退条目全局）。 */
  const seedModes = useMemo(() => {
    const map: Record<string, string> = {};
    for (const entry of splitWorkflowIO(previewIO).inputs) {
      const resolved = resolveEntrySeedMode(entry, effectiveMode);
      if (resolved !== undefined && resolved !== "") {
        map[entry.ioKey] = resolved;
      }
    }
    return map;
  }, [previewIO, effectiveMode]);

  return { draft, setDraft, effectiveMode, previewIO, hasModeOverrides, seedModes };
}

/** 编辑落库与各表单动作：一次编辑 = 纯变换出下一张表 → 本地草稿即时反映 → 落库。 */
function useWorkflowLibraryIoHandlers({
  draft,
  setDraft,
  effectiveMode,
  previewIO,
  recentlySentRef,
  onPatchWorkflowIO,
}: {
  draft: WorkflowIOMap;
  effectiveMode: string | null;
  onPatchWorkflowIO: (next: Record<string, unknown>) => Promise<void>;
  previewIO: WorkflowIOMap;
  recentlySentRef: RefObject<Array<string>>;
  setDraft: (next: WorkflowIOMap) => void;
}) {
  /* 一次编辑 = 纯变换出下一张表 → 本地草稿即时反映 → 落库。
   * 三个动作共用这一条路径，不各写一份 setState + PATCH。
   *
   * 落库分两档（`immediate`）：
   *   · **连续输入**（默认值文本 / 数值、显示名重命名）走**去抖**：停手后发一次。
   *     逐字符发 = 每键一次 PATCH + 一次整表失效重拉，掉帧只是表象，真正咬人的是
   *     滞后的回显把草稿覆盖回去（见上面的重播种判据）；
   *   · **离散动作**（显隐 / 必填 / seed 模式 / 恢复默认 / 排序）即时发 —— 一次点击
   *     就是一次意图明确的写入，去抖只会让「刚点完就切页签」时丢动作。 */
  const draftRef = useRef(draft);
  /* ref 不在 render 期写（react-refs 判据）：commit 里写一次，其余变化由这条 effect 追平。 */
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(() => {
    const payload = draftRef.current;
    const sent = stableSnapshot(payload);
    recentlySentRef.current = [...recentlySentRef.current.filter((s) => s !== sent), sent].slice(
      -RECENTLY_SENT_KEEP,
    );
    /* 同步发起（「即时落库」的语义不能被微任务推迟），但两条失败路都要兜住：
     * 同步抛错与 Promise 拒绝。失败本身由 `onPatchWorkflowIO` 的出口报
     * （runAsyncAction 已经弹「更新参数配置失败」），这里只负责不变成 unhandled rejection。 */
    try {
      const settled = onPatchWorkflowIO(payload);
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
      if (typeof settled?.catch === "function") {
        settled.catch(() => undefined);
      }
    } catch {
      /* catch-ignore: 错误已由上方出口上报，此处不重复记录 */
    }
  }, [onPatchWorkflowIO, recentlySentRef]);

  const commit = useCallback(
    (next: WorkflowIOMap, { immediate = false }: { immediate?: boolean } = {}) => {
      setDraft(next);
      draftRef.current = next;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (immediate) {
        flush();
        return;
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        flush();
      }, IO_PATCH_DEBOUNCE_MS);
    },
    [flush, setDraft],
  );

  /* 卸载时把还压在去抖里的最后一次编辑送出去 —— 否则「打完字立刻切走工作流」会静默丢。 */
  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
        flush();
      }
    },
    [flush],
  );

  const handleFormChange = useCallback(
    (values: Record<string, unknown>) => {
      if (effectiveMode === null || effectiveMode === "") {
        return;
      }
      /* 与编辑器面板同款：只把真正变化的键写进当前模式的覆盖层，避免一进
       * 页签就给所有参数落满 defaultValue 覆盖。 */
      const current = defaultInputValues(previewIO, effectiveMode);
      let next = draft;
      for (const [key, value] of Object.entries(values)) {
        if (current[key] === value) {
          continue;
        }
        next = withModeOverride(next, key, effectiveMode, { defaultValue: value });
      }
      if (next !== draft) {
        commit(next);
      }
    },
    [commit, draft, effectiveMode, previewIO],
  );

  const handleVisibilityChange = useCallback(
    (key: string, visible: boolean) => {
      if (effectiveMode === null || effectiveMode === "") {
        return;
      }
      commit(withModeOverride(draft, key, effectiveMode, { visible }), { immediate: true });
    },
    [commit, draft, effectiveMode],
  );

  const handleRequiredChange = useCallback(
    (key: string, required: boolean) => {
      if (effectiveMode === null || effectiveMode === "" || draft[key]?.kind !== "widget") {
        return;
      }
      commit(withModeOverride(draft, key, effectiveMode, { required }), { immediate: true });
    },
    [commit, draft, effectiveMode],
  );

  const handleSeedModeChange = useCallback(
    (key: string, seedMode: string) => {
      if (effectiveMode === null || effectiveMode === "") {
        return;
      }
      commit(withModeOverride(draft, key, effectiveMode, { seedMode }), { immediate: true });
    },
    [commit, draft, effectiveMode],
  );

  const handleLabelChange = useCallback(
    (key: string, label: string) => {
      commit(withIOLabel(draft, key, label));
    },
    [commit, draft],
  );

  const handleReset = useCallback(() => {
    const cleared =
      effectiveMode !== null && effectiveMode !== ""
        ? clearModeOverrides(draft, effectiveMode)
        : draft;
    let changed = cleared !== draft;
    const next: WorkflowIOMap = {};
    for (const [key, entry] of Object.entries(cleared)) {
      if (entry.label === undefined && entry.displayOrder === undefined) {
        next[key] = entry;
        continue;
      }
      changed = true;
      const rest = { ...entry };
      delete (rest as { label?: unknown }).label;
      delete (rest as { displayOrder?: unknown }).displayOrder;
      next[key] = rest;
    }
    commit(changed ? next : draft, { immediate: true });
  }, [commit, draft, effectiveMode]);

  /* 参数顺序可调（与编辑器内查看同能力）：拖到某一行的前 / 后即改原始列并重编
   * displayOrder，即时落库。组合参数块（尺寸 / 视频）压着多个 ioKey，第 4 参带
   * 整组 key，走组变换整体搬移；只搬代表键会表现为「拖完又弹回原处」。 */
  const handleReorder = useCallback<WorkflowLibraryIoReorderHandler>(
    (fromKey, targetKey, position, fromKeys) => {
      commit(
        fromKeys !== undefined && fromKeys.length > 1
          ? withIOGroupReordered(draft, fromKeys, targetKey, position)
          : withIOReordered(draft, fromKey, targetKey, position),
        { immediate: true },
      );
    },
    [commit, draft],
  );

  return {
    handleFormChange,
    handleVisibilityChange,
    handleRequiredChange,
    handleSeedModeChange,
    handleLabelChange,
    handleReset,
    handleReorder,
  };
}

export function useWorkflowLibraryIoPanel({
  storedIO,
  workflowIO,
  activeMode,
  modes,
  onPatchWorkflowIO,
  workflowId,
}: {
  activeMode: string | null;
  modes: Array<string>;
  onPatchWorkflowIO: (next: Record<string, unknown>) => Promise<void>;
  storedIO: Record<string, unknown>;
  workflowId: string;
  workflowIO: WorkflowIOMap | null;
}) {
  /* 最近送出去的草稿内容（键序无关）。PATCH 之后必然重拉，回来的 `storedIO` 十有八九
   * 就是自己刚写的那一份（或它前面那次）—— 那不是「外部变化」。 */
  const recentlySentRef = useRef<Array<string>>([]);
  const state = useWorkflowLibraryIoDraftState({
    storedIO,
    workflowIO,
    activeMode,
    modes,
    recentlySentRef,
    workflowId,
  });
  const handlers = useWorkflowLibraryIoHandlers({
    draft: state.draft,
    setDraft: state.setDraft,
    effectiveMode: state.effectiveMode,
    previewIO: state.previewIO,
    recentlySentRef,
    onPatchWorkflowIO,
  });
  return {
    effectiveMode: state.effectiveMode,
    previewIO: state.previewIO,
    hasModeOverrides: state.hasModeOverrides,
    seedModes: state.seedModes,
    ...handlers,
  };
}
