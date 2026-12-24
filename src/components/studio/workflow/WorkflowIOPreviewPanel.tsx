/* IO 预览侧面板（工作流编辑器）。
 * 模式体系（与工作流库「类型」同源）：模式页签直接来自工作流的 `modes`（MultiModeSelect 维护），没有「通用」页签、也不再提供自由文本模式码；点页签切换模式，主表单即时切到该模式的覆盖层（默认值写入 `modes[mode].defaultValue`，不再有单独的「覆盖列表」配置区）；每行 👁 切换该参数在当前模式是否可见（`modes[mode].visible`，按模式分别保留）；尚未添加任何模式时表单禁用，先在 MultiModeSelect 里勾选模式。
 * DATA MERGE：本地 `workflowIO` 只带勾选时的身份字段，`detailIOMap` 是服务端富化（type/defaultValue/nodeTitle/multiline）；每个 key 先取富化条目、再叠加本地条目 —— 本地是作者编辑态的唯一事实源（label/value/required/seedMode/modes 的未保存修改都在上面，必须整体透传）。显示名以本地 label 为准，回退顺序见 `io-exposure.ts`（子工作流封装节点的富化名会落到包装槽位名 `value_1`，与画布业务名对不上）。位置：右上角，占满画布高度，`z-canvas-max`（规范 16 §16.2.5）。 */
"use client";

import { X } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { DynamicWorkflowForm } from "~/components/studio/workflow-form/DynamicWorkflowForm";
import {
  defaultInputValues,
  resolveEntrySeedMode,
  splitWorkflowIO,
  type WorkflowIOMap,
} from "~/components/studio/workflow/workflow-io.ts";
import { ALL_WORKFLOW_TYPES } from "~/lib/workflow/workflow-types";
import { Hint } from "~/components/ui/hint";
import { MultiModeSelect } from "~/components/ui/multi-mode-select";
import { Button } from "~/components/ui/button";
import { mergeExposedEntry } from "../workflow-editor/io-exposure.ts";
import type { WorkflowIODropPosition, WorkflowIOParam } from "./workflow-types";
import { RequiredSummary } from "../panels/RequiredSummary.tsx";
import { useIOEditApi } from "../workflow-editor/WorkflowStores.tsx";

/** 模式码 → 中文标签（标准任务类型）；非标准码原样显示，兼容历史自定义值。 */
function modeLabel(code: string): string {
  return ALL_WORKFLOW_TYPES.find((type) => type.code === code)?.label ?? code;
}

export type WorkflowIoPreviewPanelProps = {
  defaultMode: string | null;
  detailIOMap: WorkflowIOMap | null;
  /** 工作流支持的模式（模板 modes 列，与库详情「类型」同源）。 */
  modes: Array<string>;
  onClose: () => void;
  /** 点行首类型圆点定位画布节点（编辑器把 ReactFlow 的 fitView 包成回调传进来）。 */
  onFocusNode?: (nodeId: string) => void;
  /** 模式集合 / 默认模式变更（编辑器落库并同步本地 detail）。 */
  onModesChange: (modes: Array<string>, defaultMode: string) => void;
  workflowIO: Record<string, WorkflowIOParam>;
};

export const WorkflowIoPreviewPanel = ({
  workflowIO,
  detailIOMap,
  modes,
  defaultMode,
  onModesChange,
  onClose,
  onFocusNode,
}: WorkflowIoPreviewPanelProps) => {
  /* useIOEditApi 内部调 useContext，只能在组件顶层调用（Hook 套 Hook 会被
   * React 19 拦下）。context 持有的 StoreApi 按编辑器实例稳定。 */
  const ioApi = useIOEditApi();

  /* 当前编辑的模式：始终是工作流模式之一；工作流删掉该模式时回落到
   * defaultMode → 第一个模式。没有模式 = 表单禁用（禁止配置参数）。 */
  const [activeMode, setActiveMode] = useState<string | null>(null);
  const effectiveMode = useMemo(() => {
    if (activeMode !== null && activeMode !== "" && modes.includes(activeMode)) {
      return activeMode;
    }
    if (defaultMode !== null && defaultMode !== "" && modes.includes(defaultMode)) {
      return defaultMode;
    }
    return modes[0] ?? null;
  }, [activeMode, modes, defaultMode]);

  /* Merge server-side enrichment with the live local state (DATA MERGE，
   * 详见文件头)。 */
  const previewIO = useMemo<WorkflowIOMap>(() => {
    const out: WorkflowIOMap = {};
    if (!detailIOMap) {
      return out;
    }
    for (const [key, local] of Object.entries(workflowIO)) {
      const localPresent = Boolean(local);
      if (!localPresent) {
        continue;
      }
      const e = detailIOMap[key];
      if (e) {
        /* 本地条目整体覆盖在富化结果上（label 的兜底顺序见 io-exposure）。 */
        out[key] = mergeExposedEntry(local, e);
      } else {
        /* 尚未有服务端富化（刚勾选就打开预览）：整体透传本地条目——它
         *  携带 value/required/seedMode/modes 等未保存编辑，逐字段列举
         *  会把它们静默丢掉（历史 bug：数值/必填改了又弹回）。 */
        out[key] = { ...local, type: local.type ?? "*" };
      }
    }
    return out;
  }, [workflowIO, detailIOMap]);

  const editableEntries = useMemo(() => splitWorkflowIO(previewIO).inputs, [previewIO]);

  /* 当前模式是否落过覆盖（驱动「恢复默认」按钮）。 */
  const hasModeOverrides = useMemo(
    () =>
      effectiveMode !== null &&
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      effectiveMode !== undefined &&
      Object.values(workflowIO).some(
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
        (entry) => entry?.modeOverrides?.[effectiveMode] !== undefined,
      ),
    [workflowIO, effectiveMode],
  );

  const setIOLabel = useCallback(
    (key: string, label: string) => {
      ioApi.getState().setIOLabel(key, label);
    },
    [ioApi],
  );
  /* 「必填 / 可选」切换：按当前模式写入覆盖（modes[mode].required）。
   *  仅 widget 输入可调必填（与服务端富化迁移语义一致）。 */
  const setRequiredForMode = useCallback(
    (key: string, required: boolean) => {
      if (effectiveMode === null || effectiveMode === "") {
        return;
      }
      if (workflowIO[key]?.kind !== "widget") {
        return;
      }
      ioApi.getState().setIOModeOverride(key, effectiveMode, { required });
    },
    [effectiveMode, workflowIO, ioApi],
  );

  /* seed「控件后行为」（固定值 / 递增 / 递减 / 随机）：按当前模式写入覆盖
   * （modes[mode].seedMode），使不同模式可有独立的 seed 行为。 */
  const setSeedModeForMode = useCallback(
    (key: string, seedBehavior: string) => {
      if (effectiveMode === null || effectiveMode === "") {
        return;
      }
      ioApi.getState().setIOModeOverride(key, effectiveMode, { seedMode: seedBehavior });
    },
    [effectiveMode, ioApi],
  );
  const reorderIO = useCallback(
    (
      fromKey: string,
      targetKey: string | null,
      position: WorkflowIODropPosition,
      fromKeys?: Array<string>,
    ) => {
      ioApi.getState().reorderIO(fromKey, targetKey, position, fromKeys);
    },
    [ioApi],
  );

  /* 表单写入：一律落当前模式的覆盖层（defaultValue），「通用值」概念随
   *  通用页签一并移除。只写真正变化的键，避免一进页签就给所有参数落满覆盖。 */
  const handleFormChange = useCallback(
    (next: Record<string, unknown>) => {
      if (effectiveMode === null || effectiveMode === "") {
        return;
      }
      const current = defaultInputValues(previewIO, effectiveMode);
      for (const [key, value] of Object.entries(next)) {
        if (current[key] === value) {
          continue;
        }
        ioApi.getState().setIOModeOverride(key, effectiveMode, { defaultValue: value });
      }
    },
    [effectiveMode, ioApi, previewIO],
  );

  const toggleModeVisibility = useCallback(
    (key: string, visible: boolean) => {
      if (effectiveMode === null || effectiveMode === "") {
        return;
      }
      ioApi.getState().setIOModeOverride(key, effectiveMode, { visible });
    },
    [effectiveMode, ioApi],
  );

  /* 恢复默认 = 清掉当前模式的全部覆盖（回到通用默认 + 默认可见）。 */
  const resetActiveModeOverrides = useCallback(() => {
    if (effectiveMode === null || effectiveMode === "") {
      return;
    }
    for (const key of Object.keys(workflowIO)) {
      ioApi.getState().setIOModeOverride(key, effectiveMode, null);
    }
  }, [effectiveMode, workflowIO, ioApi]);

  /* `h-6`（24px）而不是 `py-0.5 + h-auto`：11px 字 + 上下各 2px 内边距 + 2px 边框
   *  只有 18.5px，与同一行的「选择模式」下拉（24px）、关闭按钮（24px）并排时明显
   *  矮一截，字也几乎贴着边框 —— 这是 #5665「类似这种 ui 显示没对齐或者按钮高度
   *  过小」的同一类。钉成整数刻度后整行同高。 */
  const tabClass = (active: boolean) =>
    `h-6 shrink-0 rounded-md border px-1.5 text-2xs transition-colors ${
      active
        ? "border-info/50 bg-info/15 text-info-strong"
        : "border-border-strong bg-subtle text-ink-soft hover:bg-surface-2 hover:text-ink-bright"
    }`;

  /* seed 模式映射：可编辑条目按当前模式解析（模式覆盖优先，回退条目全局）。
   * 传给表单的与「勾选后写回」的键空间同源（ioKey）。 */
  const seedModes: Record<string, string> = {};
  for (const entry of editableEntries) {
    const resolved = resolveEntrySeedMode(entry, effectiveMode);
    if (resolved !== undefined && resolved !== "") {
      seedModes[entry.ioKey] = resolved;
    }
  }

  return (
    <div className="z-canvas-max pointer-events-none absolute top-4 right-4 bottom-4 flex w-130 flex-col">
      {/* p71-allow:start sky · IO 预览面板的 identity 色（这套 UI 里"IO 预览"的既有装饰身份、非状态色、无匹配 token），见 §3.6.1 */}
      <div className="bg-panel pointer-events-auto flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-sky-400/30 shadow-2xl">
        <div className="border-border-strong flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="size-2 shrink-0 rounded-full bg-sky-400" />
            <span className="text-ink-bright truncate text-xs font-semibold">IO 预览</span>
            <span className="bg-subtle text-ink-soft text-3xs rounded-full px-1.5 py-px font-mono">
              {Object.keys(workflowIO).length}
            </span>
          </div>
          {hasModeOverrides && (
            <Hint label={`把模式「${modeLabel(effectiveMode ?? "")}」的全部参数恢复到通用默认值`}>
              <Button
                /* 与同一行右侧的关闭按钮（`size="icon-xs"` = 24px）同刻度：
                   `h-auto + py-0.5` 撑出 18.5px，两颗按钮在标题行里一高一矮、
                   11px 的文字几乎贴着上下边框（ISSUE #5665 的同一条）。 */
                className="border-border-strong bg-subtle text-ink-soft hover:bg-surface-2 hover:text-ink-bright text-2xs h-6 rounded-md px-1.5"
                onClick={resetActiveModeOverrides}
                size="xs"
                variant="outline"
              >
                恢复默认
              </Button>
            </Hint>
          )}
          <Hint accessibleName label="关闭预览">
            <Button
              className="border-border-strong bg-subtle text-ink-soft hover:bg-surface-2 hover:text-ink-bright text-2xs rounded-md"
              onClick={onClose}
              size="icon-xs"
              variant="outline"
            >
              <X aria-hidden className="size-4" data-icon="inline-start" />
            </Button>
          </Hint>
        </div>

        {/* ── 模式页签：来自工作流 modes（与库「类型」同源）＋右侧模式管理 ── */}
        <div className="border-border-strong flex shrink-0 flex-wrap items-center gap-1 border-b px-3 py-1.5">
          {modes.map((code) => (
            <span className="flex shrink-0 items-center gap-0.5" key={code}>
              <Hint label={code}>
                <Button
                  className={tabClass(effectiveMode === code)}
                  onClick={() => {
                    setActiveMode(code);
                  }}
                  size="xs"
                  variant="ghost"
                >
                  {modeLabel(code)}
                </Button>
              </Hint>
              {modes.length > 1 && (
                <Hint accessibleName label={`从工作流模式中移除「${modeLabel(code)}」`}>
                  <Button
                    className="text-ink-muted hover:text-danger-strong text-3xs rounded"
                    onClick={() => {
                      const next = modes.filter((m) => m !== code);
                      onModesChange(next, next[0] ?? "");
                    }}
                    size="icon-xs"
                    variant="ghost"
                  >
                    ×
                  </Button>
                </Hint>
              )}
            </span>
          ))}
          <span className="ml-auto shrink-0">
            <MultiModeSelect
              defaultMode={defaultMode ?? modes[0] ?? ""}
              hideExtraBadge
              modes={modes}
              onChange={onModesChange}
            />
          </span>
        </div>

        <div className="nodrag nopan text-ink-bright flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-3">
          {Object.keys(workflowIO).length === 0 ? (
            <div className="border-border-strong bg-subtle text-ink-muted text-2xs rounded-lg border border-dashed px-3 py-4 text-center leading-relaxed">
              尚未勾选任何 IO。
              <br />
              在画布上勾选参数后，这里会同步出现对应的表单行；点击变量名称即可就地重命名。
            </div>
          ) : modes.length === 0 ? (
            <div className="border-warning/30 bg-warning/5 text-warning-strong/80 text-2xs rounded-lg border border-dashed px-3 py-4 text-center leading-relaxed">
              该工作流还没有配置模式 —— 请先在上方「模式」里勾选 （文生图 / 图像编辑 /
              …），之后才能在这里配置参数。
            </div>
          ) : (
            <div
              className={
                effectiveMode !== null && effectiveMode !== ""
                  ? ""
                  : "pointer-events-none opacity-50"
              }
            >
              <DynamicWorkflowForm
                compact
                emptyHint={null}
                io={previewIO}
                mode={effectiveMode}
                onChange={handleFormChange}
                onFocusNode={onFocusNode}
                onLabelChange={setIOLabel}
                /* drag-to-reorder：仅编辑态的 IO 预览暴露。 */
                onReorder={reorderIO}
                /* 必填 / 可选 toggle：按当前模式写覆盖（modes[mode].required）。 */
                onRequiredChange={setRequiredForMode}
                onSeedModeChange={setSeedModeForMode}
                onVisibilityChange={toggleModeVisibility}
                seedModes={seedModes}
                showHiddenInMode
                showOutputs
                values={defaultInputValues(previewIO, effectiveMode)}
                /* 每行 👁：该参数在当前模式下是否可见（按模式分别保留）。 */
                visibilityMode={effectiveMode}
              />
            </div>
          )}
        </div>
        <div className="border-border-strong text-ink-muted text-3xs shrink-0 border-t px-3 py-1.5">
          <span className="opacity-80">
            点击变量名称即可重命名；👁 按当前模式保留可见性；「必填 / 可选」切换是否在运行时强校验。
          </span>
          <RequiredSummary io={previewIO} mode={effectiveMode} />
        </div>
      </div>
      {/* p71-allow:end */}
    </div>
  );
};
