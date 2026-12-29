"use client";
/* 尺寸组合控件之间共用的零件（视图层）：
 *   · 两个子控件收窄后的 group 类型；
 *   · 必填 / 显隐徽标（组合行替代了独立参数行，原来行上的徽标要在组合卡内补回）；
 *   · 「尺寸表」入口与当前场景提示（两个子控件脚注共用）。
 * 抽出来只为让两个子控件各自独立成文件，行为与拆前完全一致。 */

import { useMemo, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";

import { Button } from "~/components/ui/button";

import { SIZE_SCENE_LABELS, type SizeScene } from "~/lib/media/size-presets";
import {
  isVisibleInMode,
  resolveEntryRequired,
  type DimClarityPreset,
  type DimensionGroup,
  type EnrichedWidget,
} from "../workflow/workflow-io";
import { Hint } from "~/components/ui/hint";

/** W/H 形态的尺寸组（比例 + 分辨率 / 百万像素 → 算宽高）。 */
export type SizeGroup = DimensionGroup & {
  height: EnrichedWidget;
  width: EnrichedWidget;
};
/** 宽高比 + 百万像素 (+ 倍数) 形态的尺寸组（ResolutionSelector 类节点）。 */
export type AspectMegaGroup = DimensionGroup & {
  aspect: EnrichedWidget;
  megapixels: EnrichedWidget;
  multiple?: EnrichedWidget | undefined;
};

/** 组合参数的宽高上限比常规参数宽：尺寸表里超宽 4k 档是 5120 宽。 */
export const GROUPED_SIZE_MAX = 8192;

/** 「像素」大类两个子类的说明（弹层里显示，解释这一档宽高从哪来）。 */
export const CLARITY_HINT: Record<DimClarityPreset["kind"], string> = {
  resolution: "按场景尺寸表取宽高",
  megapixel: "总像素预算，宽高由倍数对齐",
};

/** 组合参数子 pin 的必填/显隐控制：grouped 行替代独立参数行，原徽标与 👁 会消失 —— 在组合卡内按 pin 补回。
 *  仅编辑态（IO 预览多模式作者态）传入回调时渲染。required/visible 按当前 mode 解析
 *（resolveEntryRequired / isVisibleInMode）：模式页签下写入 modes[mode] 覆盖层，这里必须同源回读，
 *  否则点完按钮 UI 不回读、看起来像无法切换（历史根因：直读条目级 pin.required 与模式级写入错层）。 */
export const RequiredChips = ({
  pins,
  onRequiredChange,
  mode,
  rowBadge,
  visibilityMode,
  onVisibilityChange,
}: {
  /** 多模式作者态：按该模式解析必填（未设模式覆盖时回退条目级）。 */
  mode?: string | null | undefined;
  onRequiredChange?: ((ioKey: string, required: boolean) => void) | undefined;
  onVisibilityChange?: ((ioKey: string, visible: boolean) => void) | undefined;
  pins: Array<EnrichedWidget | undefined>;
  /** 参数名旁的只读徽标（必填 / 可选等）；给了也会渲染这一行。 */
  rowBadge?: ((entry: EnrichedWidget) => ReactNode) | undefined;
  /** IO 编辑态：按该模式解析可见性（undefined 不渲染 👁）。 */
  visibilityMode?: string | null | undefined;
}) => {
  const live = useMemo(() => pins.filter((pin): pin is EnrichedWidget => !!pin), [pins]);
  const showAny =
    !!onRequiredChange ||
    !!rowBadge ||
    (!!onVisibilityChange &&
      visibilityMode !== undefined &&
      visibilityMode !== null &&
      visibilityMode !== "");
  if (!showAny || live.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center justify-end gap-1 pt-1">
      {live.map((pin) => {
        const required = resolveEntryRequired(pin, mode) === true;
        const visible =
          visibilityMode === null || visibilityMode === undefined
            ? true
            : isVisibleInMode(pin, visibilityMode);
        return (
          <span
            className="border-border-strong bg-canvas-deep flex items-center gap-1 rounded border px-1.5 py-0.5"
            data-dimension-pin={pin.ioKey}
            key={pin.ioKey}
          >
            <Hint label={pin.label ?? pin.name}>
              <span className="text-ink-soft text-3xs max-w-20 truncate">
                {pin.label ?? pin.name}
              </span>
            </Hint>
            {rowBadge?.(pin)}
            {onRequiredChange && (
              <Hint label={required ? "已标记为必填，点击切换为可选" : "点击将其标记为必填"}>
                <Button
                  className={`nodrag nopan text-3xs h-auto rounded px-1.5 py-px font-medium ${
                    required ? "" : "border-border-strong bg-subtle text-ink-muted border"
                  }`}
                  onClick={() => {
                    onRequiredChange(pin.ioKey, !required);
                  }}
                  variant={required ? "danger" : "ghost"}
                >
                  {required ? "必填" : "可选"}
                </Button>
              </Hint>
            )}
            {onVisibilityChange &&
              visibilityMode !== undefined &&
              visibilityMode !== null &&
              visibilityMode !== "" && (
                <Hint
                  label={
                    visible
                      ? "该参数在当前模式下已可见，点击隐藏"
                      : "该参数在当前模式下已隐藏，点击恢复显示"
                  }
                >
                  <Button
                    className={`nodrag nopan h-auto rounded p-0.5 ${
                      visible
                        ? "text-ink-soft hover:bg-surface-2 hover:text-ink-bright"
                        : "text-ink-fainter hover:bg-surface-2 hover:text-ink-bright"
                    }`}
                    onClick={() => {
                      onVisibilityChange(pin.ioKey, !visible);
                    }}
                    onMouseDown={(event) => {
                      event.stopPropagation();
                    }}
                    variant="ghost"
                  >
                    {visible ? (
                      <Eye data-icon="inline-start" size={11} />
                    ) : (
                      <EyeOff data-icon="inline-start" size={11} />
                    )}
                  </Button>
                </Hint>
              )}
          </span>
        );
      })}
    </div>
  );
};

/** 尺寸表配置入口 + 当前场景提示（摆在弹层脚注里，两个子控件共用）。 */
export const SizeTableFooter = ({
  scene,
  onOpen,
  extra,
}: {
  extra?: ReactNode;
  onOpen: () => void;
  scene: SizeScene;
}) => {
  return (
    <div className="flex items-center gap-2">
      <Button
        className="nodrag nopan border-border-strong text-ink-muted hover:bg-subtle hover:text-ink-bright text-3xs h-auto rounded-md px-2 py-1"
        onClick={onOpen}
        variant="outline"
      >
        尺寸表（{SIZE_SCENE_LABELS[scene]}场景）…
      </Button>
      {extra}
    </div>
  );
};
