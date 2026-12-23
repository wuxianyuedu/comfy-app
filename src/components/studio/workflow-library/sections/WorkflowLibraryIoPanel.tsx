"use client";

/* 工作流库「IO 预览」页签：不进编辑器就能调整对外参数的显隐 / 默认值 /
 * 必填 / 显示名 / seed 行为（ISSUE #3632）。与编辑器侧共享同一份编辑规则
 * （src/lib/workflow/workflow-io-edit.ts 的纯变换）与同一套表单
 * （DynamicWorkflowForm 编辑态），两处不各写一份 modeOverrides 读写口径。
 *
 * 数据分两层：**显示**用服务端富化后的 workflowIO（带 label / type /
 * defaultValue / options），**落库**以模板的原始 DB 列为底稿 —— 富化字段是
 * 派生结果，原样写回会把图内读出的当前值固化进库。每次编辑即时经
 * onPatchWorkflowIO 落库，不设「保存」按钮（用户只是改个显隐 / 默认值）。 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { DynamicWorkflowForm } from "~/components/studio/workflow-form/DynamicWorkflowForm";
import {
  defaultInputValues,
  resolveEntrySeedMode,
  splitWorkflowIO,
  type WorkflowIOMap,
} from "~/components/studio/workflow-io";
import { RequiredSummary } from "~/components/studio/RequiredSummary";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { MultiModeSelect } from "~/components/ui/multi-mode-select";
import {
  clearModeOverrides,
  withIOGroupReordered,
  withIOReordered,
  withIOLabel,
  withModeOverride,
} from "~/lib/workflow/workflow-io-edit";
import type { WorkflowIOSource } from "~/lib/workflow/workflow-io-effective";
import { modeLabel } from "../workflow-library-config";
import { isPlainRecord } from "~/lib/is-record";

export type WorkflowLibraryIoPanelProps = {
  /** 当前查看 / 编辑的模式；由详情层统一下发，切页签不丢。 */
  activeMode: string | null;
  /** 工作流的默认模式码（选择模式的初值；可为空串）。 */
  defaultMode: string;
  /** 生效 IO 来源（#5666）：App Mode（`extra.linearData`）或应用内勾选。 */
  ioSource: WorkflowIOSource;
  /** 工作流**真实声明**的模式（不做 `[taskType]` 兜底）—— 与编辑器 IO 面板同一
   *  口径：没配就是没配，如实显示「还没有配置模式」并给就地选模式的入口。 */
  modes: Array<string>;
  /** 切换当前模式（只改查看语境，不落库）。 */
  onActiveModeChange: (mode: string) => void;
  /** 模式集合 / 默认模式变更（就地管理模式，落库走详情层的 patchModes）。 */
  onModesChange: (modes: Array<string>, defaultMode: string) => void;
  /** 整体落库 workflowIO（PATCH 整列 + 失效两个 detail 缓存）。 */
  onPatchWorkflowIO: (next: Record<string, unknown>) => Promise<void>;
  /** 模板的原始 DB 列（落库底稿）。 */
  storedIO: Record<string, unknown>;
  /** 服务端富化后的 IO 表（显示源）。 */
  workflowIO: WorkflowIOMap | null;
};

/** 原始列条目的形状守卫：身份字段齐了才认作一条 workflowIO 条目，
 *  其余字段（label / type / modeOverrides…）原样透传，不在本函数里补猜。 */
function isIOEntry(value: unknown): value is WorkflowIOMap[string] {
  if (!isPlainRecord(value)) {
    return false;
  }
  const rec = value;
  return (
    typeof rec.nodeId === "string" &&
    typeof rec.name === "string" &&
    (rec.direction === "input" || rec.direction === "output") &&
    typeof rec.kind === "string"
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
 *
 * @param {unknown} value 任意可 JSON 化的值
 * @returns {string} 稳定快照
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

export const WorkflowLibraryIoPanel = ({
  modes,
  defaultMode,
  activeMode,
  ioSource,
  onActiveModeChange,
  onModesChange,
  onPatchWorkflowIO,
  storedIO,
  workflowIO,
}: WorkflowLibraryIoPanelProps) => {
  /* 草稿 = 原始 DB 列的深拷贝（只嵌套到条目这一层），编辑动作先改它、再即时
   * 落库。detailFull 的富化链会把草稿里作者写过的 modeOverrides / label /
   * required 原样透传回来，重拉后草稿与服务端一致。 */
  const [draft, setDraft] = useState<WorkflowIOMap>(() => asIOMap(storedIO));

  /* #4458：storedIO 是服务端事实源（原始 DB 列）。「从 JSON 更新」/「同步」会
   * 摘除 / 重映射 IO 口并失效详情缓存，refetch 把 storedIO 刷成新事实 —— 草稿
   * 若只在上次挂载时播种，作者本地旧态会在下一次编辑时**整份写回**，刚报告
   * 「已摘除」的口复活。按**内容**快照判外部变化：变了就重播种。自家
   * commit → PATCH → 重拉也会经过这里（服务端保留作者编辑，重播种等价回读）。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const storedIOSnapshot = useMemo(() => JSON.stringify(storedIO ?? {}), [storedIO]);
  const draftBaseRef = useRef(storedIOSnapshot);
  /* 最近送出去的草稿内容（键序无关）。PATCH 之后必然重拉，回来的 `storedIO` 十有八九
   * 就是自己刚写的那一份（或它前面那次）—— 那不是「外部变化」。 */
  const recentlySentRef = useRef<Array<string>>([]);
  useEffect(() => {
    if (draftBaseRef.current === storedIOSnapshot) {
      return;
    }
    draftBaseRef.current = storedIOSnapshot;
    /* ⚠️ 自家写回显不许重播种（丢字现场）：作者连打 `gg`，草稿已经是 `…stylegg`，
     * 而途中某次重拉带回的是**上一字符**落库后的内容 `…styleg` —— 按旧规则这算
     * 「内容变了 ⇒ 重播种」，于是刚打的字符被吞掉；反向删除同理（删完又冒回来）。
     * 判据：回来的内容与最近送出的任何一份等价 ⇒ 是自己写的回声，跳过重播种。
     * 而「口被摘除 / 重映射」那一形（外部结构性变化）内容必然不等价 ⇒ 照旧重播种。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const echo = stableSnapshot(storedIO ?? {});
    if (recentlySentRef.current.includes(echo)) {
      return;
    }
    setDraft(asIOMap(storedIO));
  }, [storedIOSnapshot, storedIO]);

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

  /* 「恢复默认」是否可用：当前模式落过覆盖就亮。 */
  const hasModeOverrides = useMemo(
    () =>
      effectiveMode !== null &&
      effectiveMode !== "" &&
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
      Object.values(draft).some((entry) => entry?.modeOverrides?.[effectiveMode] !== undefined),
    [draft, effectiveMode],
  );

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
  }, [onPatchWorkflowIO]);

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
    [flush],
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
    if (effectiveMode === null || effectiveMode === "") {
      return;
    }
    commit(clearModeOverrides(draft, effectiveMode), { immediate: true });
  }, [commit, draft, effectiveMode]);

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

  /* `h-6` 而不是 `py-1 + h-auto`：11px 正文字高 16.5px 时，`py-1` 撑出来的是
   *  24.5px 的**小数**高度，同一行里并排的几枚页签各自的文字高度细化值不同，
   *  取整方向就不同 —— 实测会出现「这枚 25px、那枚 24px」的 1px 错位。钉成整数
   *  刻度后，页签行与右侧「选择模式」下拉（`size="xs"` = 24px）同高。 */
  const tabClass = (active: boolean) =>
    `h-6 shrink-0 rounded-md border px-2 text-2xs transition-colors ${
      active
        ? "border-info/50 bg-info/15 text-info-strong"
        : "border-border-strong bg-subtle text-ink-soft hover:bg-surface-2 hover:text-ink-bright"
    }`;

  return (
    <div className="border-border bg-panel-deep flex h-full min-h-0 flex-col rounded-2xl border">
      <div className="border-border-strong flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="bg-info size-2 shrink-0 rounded-full" />
          <span className="text-ink-bright truncate text-xs font-semibold">IO 预览</span>
          <span className="bg-subtle text-ink-soft text-3xs rounded-full px-1.5 py-px font-mono">
            {Object.keys(previewIO).length}
          </span>
          <Badge size="xs" tone={ioSource === "appMode" ? "primary" : "neutral"}>
            {ioSource === "appMode" ? "App Mode 配置" : "应用内配置"}
          </Badge>
          <span className="text-ink-faint text-2xs truncate">
            {ioSource === "appMode"
              ? "引脚以工作流 App Mode 为准；这里只调显示名 / 必填 / 默认值"
              : "在这里调整显隐 / 默认值 / 必填 / 显示名，改动即时保存"}
          </span>
        </div>
        {hasModeOverrides && (
          <Hint label={`把模式「${modeLabel(effectiveMode ?? "")}」的全部参数恢复到通用默认值`}>
            <Button
              /* 与面板里其余小按钮同一刻度（24px）：`h-auto + py-0.5` 时这颗按
                 11px 字撑出 18.5px，旁边 `/api` 徽标行里的 chip 一并变矮，整条
                 标题行看着参差不齐（ISSUE #5665 的同一条）。 */
              className="border-border-strong bg-subtle text-ink-soft hover:bg-surface-2 hover:text-ink-bright text-2xs h-6 shrink-0 rounded-md px-1.5"
              onClick={handleReset}
              size="xs"
              variant="outline"
            >
              恢复默认
            </Button>
          </Hint>
        )}
      </div>

      {/* 模式行：模式页签只负责「切到哪个模式就编哪个模式的覆盖层」。增删模式
       *  一律走右侧「选择模式」下拉（ISSUE #4073 复审）：面板内不再给每个页签挂
       *  × 删除按钮——它和下拉里的取消勾选是同一件事，两处入口会让用户拿不准
       *  哪个才作数；下拉本身就是带「保存」的事务式编辑，取消勾选即撤掉模式，
       *  无需在页签上再做一次二次确认。 */}
      <div className="border-border-strong flex shrink-0 flex-wrap items-center gap-1 border-b px-3 py-1.5">
        {modes.map((code) => (
          <Hint key={code} label={code}>
            <Button
              className={tabClass(effectiveMode === code)}
              onClick={() => {
                onActiveModeChange(code);
              }}
              size="xs"
              variant="ghost"
            >
              {modeLabel(code)}
            </Button>
          </Hint>
        ))}
        <span className="ml-auto shrink-0">
          <MultiModeSelect
            // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
            defaultMode={defaultMode ?? modes[0] ?? ""}
            hideExtraBadge
            modes={modes}
            onChange={onModesChange}
          />
        </span>
      </div>

      <div className="nodrag nopan text-ink-bright min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {Object.keys(previewIO).length === 0 ? (
          <div className="border-border-strong bg-subtle text-ink-muted text-2xs rounded-lg border border-dashed px-3 py-4 text-center leading-relaxed">
            {ioSource === "appMode"
              ? "工作流里的 App Mode 选择没有匹配到当前图的节点 —— 请检查 App Mode 勾选，或「↻ 同步」源文件后再看。"
              : "这条工作流还没有暴露任何 IO —— 请在编辑器里勾选参数后再来这里调整。"}
          </div>
        ) : modes.length === 0 ? (
          /* 与编辑器 IO 面板同一句提示（ISSUE #3800）：没配模式如实说，出路是
           * 上方那枚「选择模式」—— 就地勾选后这里立即能用，不必去别处。 */
          <div className="border-warning/30 bg-warning/5 text-warning-strong/80 text-2xs rounded-lg border border-dashed px-3 py-4 text-center leading-relaxed">
            该工作流还没有配置模式 —— 请先在上方「模式」里勾选（文生图 / 图像编辑 /
            …），之后才能在这里配置参数。
          </div>
        ) : (
          <DynamicWorkflowForm
            compact
            emptyHint={null}
            io={previewIO}
            mode={effectiveMode}
            onChange={handleFormChange}
            onLabelChange={handleLabelChange}
            /* 参数顺序可调（ISSUE #4073 第 4 / 5 条，与编辑器内查看同能力）：
             * 拖到某一行的前 / 后即改原始列并重编 displayOrder，即时落库。
             * 组合参数块（尺寸 / 视频）压着多个 ioKey，第 4 参带整组 key，
             * 走组变换整体搬移；只搬代表键会表现为「拖完又弹回原处」。 */
            onReorder={
              ioSource === "inApp"
                ? (fromKey, targetKey, position, fromKeys) => {
                    commit(
                      fromKeys !== undefined && fromKeys.length > 1
                        ? withIOGroupReordered(draft, fromKeys, targetKey, position)
                        : withIOReordered(draft, fromKey, targetKey, position),
                      { immediate: true },
                    );
                  }
                : undefined
            }
            onRequiredChange={handleRequiredChange}
            onSeedModeChange={handleSeedModeChange}
            onVisibilityChange={ioSource === "inApp" ? handleVisibilityChange : undefined}
            seedModes={seedModes}
            showHiddenInMode
            showOutputs
            values={defaultInputValues(previewIO, effectiveMode)}
            visibilityMode={effectiveMode}
          />
        )}
      </div>

      <div className="border-border-strong text-ink-muted text-3xs shrink-0 border-t px-3 py-1.5">
        <span className="opacity-80">
          {ioSource === "appMode"
            ? "点击变量名称即可重命名；「必填 / 可选」切换是否在运行时强校验；引脚集合以 App Mode 为准。"
            : "点击变量名称即可重命名；👁 按当前模式保留可见性；「必填 / 可选」切换是否在运行时强校验。"}
        </span>
        <RequiredSummary io={previewIO} mode={effectiveMode} />
      </div>
    </div>
  );
};
