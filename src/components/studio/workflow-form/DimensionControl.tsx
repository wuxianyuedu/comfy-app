"use client";
/* Dimension 组合控件入口与 W/H 形态（另见 AspectMegapixelControl.tsx）。两类尺寸：比例 + 分辨率
 * （1k/2k/4k 查场景表）/ 比例 + 百万像素 + 倍数（8/16/32/64）。写入口不同：width+height 由档位算宽高（本文件），
 * aspect_ratio+megapixels(+multiple) 直写；megapixels 是 FLOAT 连续量，故另配 MegapixelStepper 可填 2.5 这类值。 */

import { NumberField } from "~/components/ui/number-field";
import { MultiSegmentPopover, shortRatioLabel } from "~/components/ui/segment-popover";
import { SizePresetTableModal } from "./SizePresetTableModal";
import { Field } from "./StyleSwitcher";
import { AspectMegapixelControl } from "./AspectMegapixelControl";
import { useDimensionSizeState } from "./DimensionSizeState";
import {
  CLARITY_HINT,
  GROUPED_SIZE_MAX,
  RequiredChips,
  SizeTableFooter,
  type SizeGroup,
} from "./DimensionControlParts";
import type { DimensionGroup, EnrichedWidget } from "../workflow/workflow-io";

const DimensionSizeControl = ({
  group,
  values,
  set,
  setMany,
  disabled,
  workflowId,
  narrow,
  onRequiredChange,
  mode,
  rowBadge,
  visibilityMode,
  onVisibilityChange,
}: {
  disabled?: boolean | undefined;
  group: SizeGroup;
  mode?: string | null | undefined;
  narrow?: boolean | undefined;
  onRequiredChange?: ((ioKey: string, required: boolean) => void) | undefined;
  onVisibilityChange?: ((ioKey: string, visible: boolean) => void) | undefined;
  /** 参数名旁的只读徽标（必填 / 可选等）；省略不渲染。 */
  rowBadge?: ((entry: EnrichedWidget) => React.ReactNode) | undefined;
  set: (ioKey: string, v: unknown) => void;
  setMany: (patch: Record<string, unknown>) => void;
  values: Record<string, unknown>;
  visibilityMode?: string | null | undefined;
  workflowId?: string | undefined;
}) => {
  const {
    alignMultiple,
    clarity,
    clarityKind,
    handleH,
    handleW,
    h0,
    ratio,
    scene,
    sections,
    setTableOpen,
    tableOpen,
    w0,
  } = useDimensionSizeState({ group, values, set, setMany, disabled, workflowId, mode });

  return (
    <div className="flex flex-col gap-2.5">
      {/* 比例 + 像素 单段摆在 W/H 上方——既对应「预设 → 推算宽高」的方向，
 又让下方两个 NumberField 紧挨在一起形成紧凑一行。
 窄版（画布节点 / 库内）卡按内容收窄：`w-fit` + 上限，长度跟内容走。 */}
      <div
        className={
          narrow === true
            ? "border-border bg-surface-2 w-fit max-w-full rounded-lg border p-2"
            : "border-border bg-surface-2 rounded-lg border p-2.5"
        }
      >
        <div className="flex items-center gap-2">
          <span className="text-primary text-3xs shrink-0 font-semibold tracking-wider uppercase">
            比例 + 像素
          </span>
          <div className={narrow === true ? "w-28 min-w-0" : "min-w-0 flex-1"}>
            <MultiSegmentPopover
              align="right"
              ariaLabel="选择比例与像素"
              footer={
                <SizeTableFooter
                  extra={
                    <span className="text-ink-faint text-3xs">{CLARITY_HINT[clarityKind]}</span>
                  }
                  onOpen={() => {
                    setTableOpen(true);
                  }}
                  scene={scene}
                />
              }
              sections={sections}
              triggerContent={`${shortRatioLabel(ratio)} / ${clarity}${clarityKind === "megapixel" ? ` / ${alignMultiple}` : ""}`}
            />
          </div>
        </div>
        <RequiredChips
          mode={mode}
          onRequiredChange={onRequiredChange}
          onVisibilityChange={onVisibilityChange}
          pins={[group.width, group.height]}
          rowBadge={rowBadge}
          visibilityMode={visibilityMode}
        />
      </div>

      {/* 宽 + 高 —— 始终可见，样式与其他参数字段一致（NumberField，两列栅格）。
 上方预设经 applyPreset → setMany 写入真实 W/H，这里实时更新；步进器 +/- 遵循
 钉住的对齐倍数，使手动微调落在与百万像素同一张网格上。 */}
      {narrow !== true && (
        <div className="grid grid-cols-2 gap-2">
          <Field label="宽度">
            <NumberField
              ariaLabel="宽度"
              disabled={disabled}
              max={GROUPED_SIZE_MAX}
              min={64}
              onChange={handleW}
              step={alignMultiple}
              value={w0}
            />
          </Field>
          <Field label="高度">
            <NumberField
              ariaLabel="高度"
              disabled={disabled}
              max={GROUPED_SIZE_MAX}
              min={64}
              onChange={handleH}
              step={alignMultiple}
              value={h0}
            />
          </Field>
        </div>
      )}

      {tableOpen && (
        <SizePresetTableModal
          onClose={() => {
            setTableOpen(false);
          }}
          scene={scene}
        />
      )}
    </div>
  );
};

/** 入口：按工作流暴露的范式分发。
 *
 * 分发发生在调用任何 hook **之前**，好让两个子控件各自拥有
 * 自己的 hook 集合（React 不允许条件式 hook）。 */
const DimensionControl = ({
  group,
  values,
  set,
  setMany,
  disabled,
  workflowId,
  narrow,
  onRequiredChange,
  mode,
  rowBadge,
  visibilityMode,
  onVisibilityChange,
}: {
  disabled?: boolean | undefined;
  group: DimensionGroup;
  /** 多模式作者态：按该模式解析必填。 */
  mode?: string | null | undefined;
  /** 画布 / 库内的紧凑版式：控件按内容收窄（`w-fit`），不再占满整行。
   * 与宽版表单的区别**只是宽度**：录入能力、下拉、落点锚点全部一致。 */
  narrow?: boolean | undefined;
  onRequiredChange?: ((ioKey: string, required: boolean) => void) | undefined;
  onVisibilityChange?: ((ioKey: string, visible: boolean) => void) | undefined;
  /** 参数名旁的只读徽标（必填 / 可选等）；省略不渲染。 */
  rowBadge?: ((entry: EnrichedWidget) => React.ReactNode) | undefined;
  set: (ioKey: string, v: unknown) => void;
  setMany: (patch: Record<string, unknown>) => void;
  values: Record<string, unknown>;
  /** IO 编辑态：按该模式解析可见性。 */
  visibilityMode?: string | null | undefined;
  workflowId?: string | undefined;
}) => {
  if (group.width && group.height) {
    return (
      <DimensionSizeControl
        disabled={disabled}
        group={{ ...group, width: group.width, height: group.height }}
        mode={mode}
        narrow={narrow}
        onRequiredChange={onRequiredChange}
        onVisibilityChange={onVisibilityChange}
        rowBadge={rowBadge}
        set={set}
        setMany={setMany}
        values={values}
        visibilityMode={visibilityMode}
        workflowId={workflowId}
      />
    );
  }
  if (group.aspect && group.megapixels) {
    return (
      <AspectMegapixelControl
        disabled={disabled}
        group={{ ...group, aspect: group.aspect, megapixels: group.megapixels }}
        mode={mode}
        narrow={narrow}
        onRequiredChange={onRequiredChange}
        onVisibilityChange={onVisibilityChange}
        rowBadge={rowBadge}
        setMany={setMany}
        values={values}
        visibilityMode={visibilityMode}
      />
    );
  }
  return null;
};

export { DimensionControl };
