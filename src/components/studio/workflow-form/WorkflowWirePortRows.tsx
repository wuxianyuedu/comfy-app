"use client";

import { upperToken } from "~/lib/upper-token";
import { textHandler } from "~/lib/form-props";
import React, { useState } from "react";
import {
  ioLabel,
  numericBounds,
  resolveEntrySeedMode,
  typeDisplay,
  type ControlKind,
  type EnrichedWidget,
  type WorkflowIOEntry,
} from "../workflow-io";
import { Button } from "~/components/ui/button";
import { TypeChip } from "~/components/studio/TypeChip";
import { NumberField } from "~/components/ui/number-field";
import { PortHandle, portChipStyle } from "./WorkflowPortHandle";
import { AutoResizeTextarea } from "./WorkflowFormTextarea";
import { isSeedLike, SeedModeButton } from "~/components/ui/seed-mode-button";
import type { WorkflowIODropPosition } from "../workflow-types";

/** 端口行与 widget 行同一守卫：可编辑控件（输入框 / 下拉 / 按钮）上起手
 * 不发起拖拽 —— 行级 draggable 会劫持文本选择，且从这些控件发起的原生
 * 拖拽经常不触发 drop（只有 dragend），表现成「拖了但顺序没变」。 */
const DRAG_CANCEL_SELECTOR = "input, textarea, select, button, [contenteditable]";

/** 画布 workflow 节点的可连接端口行：连线型输入渲染骑左缘的句柄 + 卡片体
 *（STRING → 内联 textarea，IMAGE → 上传按钮，纯连线型 → 只有端口）；输出渲染右对齐名字贴类型章 + 骑右缘句柄。
 * v3：Handle 从 row wrapper 移到 subrow（subrow relative），圆心 = subrow 50% = 16h 中心 y=8（相对 row）；
 * Ardot H-pos-in y=85 → 圆心 91 = PortRow1 y=77 + subrow 圆心 y_in_row=14；字符串行（86h）= subrow 中心，
 * 数字行（33h）≈ 17 → 与 Ardot H-seed-in 圆心 265 一致。 */
export const WirePortRows = ({
  wireInputs,
  outputs,
  values,
  set,
  pickFile,
  uploading,
  uploadTarget,
  seedModes,
  onSeedModeChange,
  rowBadge,
  /** 画布 workflow 节点是叶节点，不会有下游接线；
   * 默认 false（即不展示 output 行）。CreatePanel / IO-edit 预览面板仍
   * 传 true。L583 调用处已按`showOutputs ? outputs : []` 过滤过 props，
   * 这里再加守卫是防御 — 防止 WirePortRows 被重构/被错误复用时偷偷
   * 渲染输出行 + source handle。*/
  showOutputs = false,
  /** 与 widget 行同一套拖拽契约。
   * 只有 IO 编辑预览会传它们；画布其余界面
   * 留 undefined，行保持不可拖。
   * 铺到行的外层 <div> 上 —— 可抓位置是行的不可编辑区域；从输入框 /
   * 下拉 / 按钮上起手会在 dragstart 里被取消（与 widget 行同守卫）。 */
  draggingKey,
  dragOverKey,
  onReorder,
  onPortDragStart,
  onPortDragEnd,
}: {
  /** 见 DynamicWorkflowForm。传了就每行端口
   * 都可拖；不传则行渲染时
   * 不带拖拽提示。 */
  draggingKey?: string | null;
  dragOverKey?: string | null;
  onPortDragEnd?: () => void;
  /** 回调，让父级在被拖的是端口行时同步 `draggingKey`（镜像 widget 行的契约）。
   *  可选 —— 省略时端口行拖拽仍可完成 drop/reorder，只是丢掉活跃行高亮。 */
  onPortDragStart?: (ioKey: string) => void;
  onReorder?: (fromKey: string, targetKey: string | null, position: WorkflowIODropPosition) => void;
  onSeedModeChange?: (ioKey: string, mode: string) => void;
  outputs: Array<WorkflowIOEntry & { ioKey: string }>;
  pickFile: (ioKey: string) => void;
  /** 参数名旁的只读徽标（必填 / 可选等）；省略不渲染。 */
  rowBadge?: (entry: EnrichedWidget) => React.ReactNode;
  /** 内联渲染在类 seed 的数值行上，好让
   * 用户不离开画布节点就能切 control_after_generate（固定值 / 递增值 / 递减值 / 随机值）。
   * 可选 —— 非画布调用方可以
   * 两个都不传。 */
  seedModes?: Record<string, string>;
  set: (ioKey: string, v: unknown) => void;
  /** 内部 OutputRow 守卫。 false 时不渲染 outputs 段。 */
  showOutputs?: boolean;
  uploading: boolean;
  uploadTarget: string | null;
  values: Record<string, unknown>;
  wireInputs: Array<WorkflowIOEntry & { control: ControlKind; ioKey: string }>;
}) => {
  /* 行级内联处理器每轮渲染重建：它们很小，重绑闭包能让 draggingKey 保持新鲜，无需在热路径上 useMemo。
   * 拖拽状态住在 DynamicWorkflowForm（父级），好让高亮在 widget 行与端口行之间一致；
   * 这里上抛 onPortDragStart / onPortDragEnd，父级据此更新 draggingKey setter。 */
  /* 落点位置（指针在目标行的上/下半区）：端口行自己持有 —— 上抛给父级的
   * 只有「拖起 / 放下」这两个时机，位置随每条 dragover 变化，放父级会多余
   * 一趟重渲染。指示线画的位置与 onDrop 收到的 position 同源。 */
  const [portDropPosition, setPortDropPosition] = useState<WorkflowIODropPosition>("before");
  const positionOf = (e: React.DragEvent<HTMLDivElement>): WorkflowIODropPosition => {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    const rect = e.currentTarget?.getBoundingClientRect?.();
    const rectPresent = Boolean(rect);
    if (!rectPresent || rect.height <= 0) {
      return "before";
    }
    return e.clientY < rect.top + rect.height / 2 ? "before" : "after";
  };
  const portDrag = (ioKey: string) => {
    if (!onReorder) {
      return {};
    }
    return {
      draggable: true,
      onDragStart: (e: React.DragEvent<HTMLDivElement>) => {
        /* 输入框 / 下拉 / 按钮上起手不拖（与 widget 行同守卫）。 */
        const target = e.target instanceof HTMLElement ? e.target : null;
        if (target?.closest(DRAG_CANCEL_SELECTOR)) {
          e.preventDefault();
          return;
        }
        try {
          e.dataTransfer.setData("text/plain", ioKey);
          e.dataTransfer.effectAllowed = "move";
        } catch {
          /* catch-ignore: 有些浏览器在用户手势之外调 setData 会抛异常；忽略即可。 */
        }
        onPortDragStart?.(ioKey);
      },
      onDragOver: (e: React.DragEvent<HTMLDivElement>) => {
        if (
          draggingKey === undefined ||
          draggingKey === null ||
          draggingKey === "" ||
          draggingKey === ioKey
        ) {
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        const pos = positionOf(e);
        if (portDropPosition !== pos) {
          setPortDropPosition(pos);
        }
      },
      onDrop: (e: React.DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        if (
          draggingKey === undefined ||
          draggingKey === null ||
          draggingKey === "" ||
          draggingKey === ioKey
        ) {
          return;
        }
        const pos = positionOf(e);
        setPortDropPosition("before");
        onReorder(draggingKey, ioKey, pos);
      },
      onDragEnd: () => {
        setPortDropPosition("before");
        onPortDragEnd?.();
      },
    };
  };
  return (
    <div className="">
      {wireInputs.map((wireInput) => {
        /* 冲突感知 —— 见 workflow-io.ts 的 ioLabel()。 */
        const label = ioLabel(wireInput, [...wireInputs, ...outputs]);
        const chipStyle = portChipStyle(wireInput.type);
        // 数值类（ComfyUI INT/FLOAT/NUMBER）→ 端口行底部用紧凑数字输入，
        // 避免和 text/textarea/image 分支重复触发。
        const numericType =
          upperToken(wireInput.type) === "INT" ||
          upperToken(wireInput.type) === "FLOAT" ||
          upperToken(wireInput.type) === "NUMBER";
        const v = values[wireInput.ioKey];
        {
          /* ── PortRowInt · 数值行 · h=33 严格（Ardot 3:52）───────────────
 单行：Handle 在整行中部 (y_in_row=16.5)，label · spacer · 数字
 输入 · SeedModeButton · chip 行末。chip 永在所有控件之后，与
 Card pr=14 边距对齐——STRING/INT/FLOAT/NUMBER chip 统一右对齐。*/
        }
        if (numericType && wireInput.control !== "textarea" && wireInput.control !== "image") {
          const b = numericBounds(wireInput);
          const isSeed = isSeedLike(wireInput);
          const isDragging = onReorder !== undefined && draggingKey === wireInput.ioKey;
          const isDropTarget =
            onReorder !== undefined &&
            dragOverKey === wireInput.ioKey &&
            draggingKey !== undefined &&
            draggingKey !== null &&
            draggingKey !== "" &&
            draggingKey !== wireInput.ioKey;
          return (
            <div
              key={wireInput.ioKey}
              {...portDrag(wireInput.ioKey)}
              className={`relative flex h-8.25 shrink-0 items-center gap-2.5 pr-3.5 pl-3.5 ${isDragging ? "opacity-50" : ""}`}
            >
              {isDropTarget && (
                <div
                  className={`z-base bg-primary pointer-events-none absolute inset-x-0 h-0.5 shadow-[0_0_8px_color-mix(in_srgb,var(--color-primary)_60%,transparent)] ${portDropPosition === "before" ? "-top-px" : "-bottom-px"}`}
                />
              )}
              <PortHandle
                dir="in"
                id={wireInput.ioKey}
                style={{ top: "50%", transform: "translateY(-50%)" }}
                type={wireInput.type}
              />
              <span
                className="text-ink-bright text-sm font-medium"
                style={{ fontFamily: "var(--font-sans)" }}
              >
                {label}
              </span>
              {rowBadge?.(wireInput)}
              <div className="flex-1" />
              {/* `─ value +` 左右式 stepper 替换原生 <input type=number> 上下箭头，沿用共享 NumberField / AR/CR 行的视觉规范。
                  值严格 Number() 化：原件偶尔残留字面量字符串（control_after_generate="fixed"/"randomize" 走漏到数值行
                  defaultValue 时会原样露出 "fixed"）；Number("fixed")=NaN || b.min → 1，恰好落回 steps 合理起始值。 */}
              <div className="flex-1">
                <NumberField
                  ariaLabel={label}
                  decimalPlaces={wireInput.control === "float" ? b.decimalPlaces : 0}
                  max={b.max}
                  min={b.min}
                  onChange={(value) => {
                    set(wireInput.ioKey, value);
                  }}
                  step={b.step}
                  value={(typeof v === "number" ? v : Number(v)) || b.min}
                />
              </div>
              {isSeed && onSeedModeChange && (
                <SeedModeButton
                  mode={seedModes?.[wireInput.ioKey] ?? resolveEntrySeedMode(wireInput)}
                  onPick={(mode) => {
                    onSeedModeChange(wireInput.ioKey, mode);
                  }}
                />
              )}
              <TypeChip size="md" style={chipStyle} tone="none">
                {typeDisplay(wireInput.type, wireInput.control === "float" ? "FLOAT" : "INT")}
              </TypeChip>
            </div>
          );
        }
        {
          /* ── PortRow · 非数值行 · min-h=86（Ardot 3:40）── row wrapper 由 h-[86px] overflow-hidden → min-h-[86px]，
            让真实 prompt 多行内容撑高、整张 Card 跟随；control 区 h-[52px] shrink-0 → flex-1 min-h-0，
            在父级 min-h=86 下填满剩余，超长内容 max-h 限滚动；textarea 用原生 field-sizing: content 自适应，
            min-height 28 / max-height 120（约 5-6 行），超出滚动；Handle 圆心 y_in_row=14 不变（subrow 锁顶），
            y_in_card 跟随 row 高度。 */
        }
        return (
          <div
            key={wireInput.ioKey}
            {...portDrag(wireInput.ioKey)}
            className={`relative min-h-21.5 shrink-0 ${onReorder && draggingKey === wireInput.ioKey ? "opacity-50" : ""}`}
          >
            {onReorder !== undefined &&
              dragOverKey === wireInput.ioKey &&
              draggingKey !== undefined &&
              draggingKey !== null &&
              draggingKey !== "" &&
              draggingKey !== wireInput.ioKey && (
                <div
                  className={`z-base bg-primary pointer-events-none absolute inset-x-0 h-0.5 shadow-[0_0_8px_color-mix(in_srgb,var(--color-primary)_60%,transparent)] ${portDropPosition === "before" ? "-top-px" : "-bottom-px"}`}
                />
              )}
            <PortHandle
              dir="in"
              id={wireInput.ioKey}
              style={{ top: 14, transform: "none" }}
              type={wireInput.type}
            />
            <div className="flex min-h-21.5 flex-col pt-1.5 pb-1.5">
              {/* subrow h=16：label 在左（pl-14 避让 Handle 圆点 -6），
 chip 在右（pr-14 贴 Card 右内缘）——chip 永远在 subrow 右端。*/}
              <div className="relative flex h-4 shrink-0 items-center justify-between gap-2.5 pr-3.5 pl-3.5">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="text-ink-bright truncate text-sm font-medium"
                    style={{ fontFamily: "var(--font-sans)" }}
                  >
                    {label}
                  </span>
                  {rowBadge?.(wireInput)}
                </span>
                <TypeChip size="md" style={chipStyle} tone="none">
                  {typeDisplay(wireInput.type)}
                </TypeChip>
              </div>
              {/* control 区 fill 剩余空间（= row 高度 - pt-1.5 - subrow-16 - mt-1.5 - pb-1.5 = row 高度 - 34）；
                  textarea 自适应高度 min 28 / max 120，超长滚动。外层 wrapper 兜 overflow: hidden min-w-0：
                  textarea 的 box 即使被 intrinsic content size 撑出 wrapper（Chrome field-sizing 的 width 接管实测不可靠），
                  wrapper 也会视觉裁掉。 */}
              <div className="mt-1.5 min-h-0 min-w-0 flex-1 overflow-hidden pr-3.5 pl-3.5">
                {wireInput.control === "textarea" && (
                  <AutoResizeTextarea
                    onChange={(val) => {
                      set(wireInput.ioKey, val);
                    }}
                    placeholder={`输入 ${label}`}
                    value={typeof v === "string" ? v : ""}
                  />
                )}
                {wireInput.control === "text" && (
                  <input
                    aria-label={`输入 ${label}`}
                    className="nodrag nopan bg-canvas-deep text-ink-soft placeholder:text-ink-placeholder focus-visible:ring-ring/50 h-full w-full rounded-md px-2.5 py-2 text-sm outline-none focus-visible:ring-1"
                    onChange={textHandler((value) => {
                      set(wireInput.ioKey, value);
                    })}
                    placeholder={`输入 ${label}`}
                    style={{ fontFamily: "var(--font-sans)" }}
                    value={typeof v === "string" || typeof v === "number" ? String(v) : ""}
                  />
                )}
                {wireInput.control === "image" && (
                  <Button
                    className="nodrag nopan bg-canvas-deep hover:bg-surface-2 text-ink-soft hover:text-ink-bright h-full gap-1.5 rounded-md px-2.5 py-1.5 text-sm"
                    disabled={uploading}
                    onClick={() => {
                      pickFile(wireInput.ioKey);
                    }}
                    variant="ghost"
                  >
                    {uploading && uploadTarget === wireInput.ioKey
                      ? "上传中…"
                      : typeof v === "string" && v
                        ? `已选：${v}`
                        : `上传 ${label}`}
                  </Button>
                )}
              </div>
            </div>
          </div>
        );
      })}

      {/* 双层守卫 — 画布 workflow 节点上不该
       * 显示`images` 输出行 + 紫圆点 source handle（叶节点不会被接
       * 下游）。即使 L583 props 边界过滤了`outputs=[]`，这里再加
       *`showOutputs` 守护未来重构不会被破坏。 */}
      {showOutputs && outputs.length > 0 && (
        <div>
          {outputs.map((output) => {
            /* 冲突感知 —— 见 ioLabel()。 */
            const label = ioLabel(output, [...wireInputs, ...outputs]);
            const chipStyle = portChipStyle(output.type);
            // OutputRow · h=28 严格（Ardot 3:64）。right:-6 Handle 圆心
            // y_in_row=14，文字"images" 紧贴 chip（chip 永远最右，pr=14
            // 边距对齐），与 PortRow/PortRowInt chip 统一右对齐。
            return (
              <div
                key={output.ioKey}
                {...portDrag(output.ioKey)}
                className={`relative flex h-7 shrink-0 items-center gap-2.5 pr-3.5 pl-3.5 ${onReorder && draggingKey === output.ioKey ? "opacity-50" : ""}`}
              >
                {onReorder !== undefined &&
                  dragOverKey === output.ioKey &&
                  draggingKey !== undefined &&
                  draggingKey !== null &&
                  draggingKey !== "" &&
                  draggingKey !== output.ioKey && (
                    <div
                      className={`z-base bg-primary pointer-events-none absolute inset-x-0 h-0.5 shadow-[0_0_8px_color-mix(in_srgb,var(--color-primary)_60%,transparent)] ${portDropPosition === "before" ? "-top-px" : "-bottom-px"}`}
                    />
                  )}
                <PortHandle
                  dir="out"
                  id={output.ioKey}
                  style={{
                    right: -6,
                    top: "50%",
                    transform: "translateY(-50%)",
                  }}
                  type={output.type}
                />
                <div className="flex-1" />
                <span
                  className="text-ink-bright text-sm font-medium"
                  style={{ fontFamily: "var(--font-sans)" }}
                >
                  {label}
                </span>
                <TypeChip size="md" style={chipStyle} tone="none">
                  {typeDisplay(output.type)}
                </TypeChip>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
