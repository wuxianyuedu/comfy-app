"use client";

/* 宽高比 + 百万像素 (+ 倍数) 控件的展示子组件与 popover 分组构造。 */
import type { ReactNode } from "react";

import {
  MultiSegmentPopover,
  RatioIcon,
  type SegmentSection,
} from "~/components/ui/segment-popover";
import { TruncatedText } from "~/components/ui/truncated-text";
import { TypeChip } from "~/components/studio/panels/TypeChip";
import type { AlignMultiple } from "~/lib/media/size-presets";

import { typeDisplay, type EnrichedWidget } from "../workflow/workflow-io";
import { RequiredChips } from "./DimensionControlParts";
import { MegapixelStepper } from "./MegapixelStepper";
import { PortHandle } from "./WorkflowFormControls";
import type {
  AspectOption,
  ClarityOption,
  MultipleOption,
} from "./hooks/use-aspect-megapixel-state";

/** 三个分段（比例 / 像素 / 倍数）的候选与回调；与 popover 的数据形状一一对应。 */
export function buildAspectSections({
  activeAspect,
  apply,
  aspectOptions,
  aspectValue,
  clarityOptions,
  currentMp,
  currentMultiple,
  disabled,
  mpLabel,
  multiple,
  multipleLabel,
  multipleOptions,
}: {
  activeAspect: AspectOption | null;
  apply: (nextAspect: string, nextMp: number, nextMultiple?: number) => void;
  aspectOptions: Array<AspectOption>;
  aspectValue: string;
  clarityOptions: Array<ClarityOption>;
  currentMp: number;
  currentMultiple: AlignMultiple;
  disabled?: boolean | undefined;
  mpLabel: string;
  multiple?: EnrichedWidget | undefined;
  multipleLabel: string;
  multipleOptions: Array<MultipleOption>;
}): Array<SegmentSection> {
  return [
    {
      label: "比例",
      value: activeAspect?.value ?? "",
      options: aspectOptions.map((option) => ({
        value: option.value,
        label: option.label,
        render: <RatioIcon ratio={option.ratio} />,
      })),
      onChange: (value) => {
        apply(value, currentMp);
      },
    },
    {
      label: "像素",
      value: mpLabel,
      /* 两个子类各占一行：分辨率（1k/2k/4k，按场景表换算）与百万像素（1M/2M/4M）。 */
      options: clarityOptions.map((option) => ({
        value: option.label,
        label: option.label,
        subgroup: option.subgroup,
      })),
      onChange: (label) => {
        const preset = clarityOptions.find((item) => item.label === label);
        if (!preset) {
          return;
        }
        /* 分辨率档：唯一解地换算成「百万像素 + 倍数」；百万像素档保持不变。 */
        apply(aspectValue, preset.megapixels, preset.multiple);
      },
      /* 百万像素在端口上是 FLOAT（连续量），档位只是常用值 —— 档位之外再给一个
       * 能填任意值的步进器（挨着「百万像素」那一行渲染）。 */
      extra: (
        <MegapixelStepper
          disabled={disabled}
          onChange={(mp) => {
            apply(aspectValue, mp, currentMultiple);
          }}
          value={currentMp}
        />
      ),
    },
    ...(multiple
      ? [
          {
            label: "倍数",
            value: multipleLabel,
            options: multipleOptions.map((option) => ({
              value: String(option.value),
              label: option.label,
            })),
            onChange: (label: string) => {
              const hit = multipleOptions.find((option) => option.label === label);
              if (!hit) {
                return;
              }
              apply(aspectValue, currentMp, hit.value);
            },
          } satisfies SegmentSection,
        ]
      : []),
  ];
}

type AspectLayoutProps = {
  activeAspect: AspectOption | null;
  disabled?: boolean | undefined;
  footer: ReactNode;
  mode?: string | null | undefined;
  mpLabel: string;
  multiple?: EnrichedWidget | undefined;
  multipleLabel: string;
  onRequiredChange?: ((ioKey: string, required: boolean) => void) | undefined;
  onVisibilityChange?: ((ioKey: string, visible: boolean) => void) | undefined;
  pins: Array<EnrichedWidget | undefined>;
  rowBadge?: ((entry: EnrichedWidget) => ReactNode) | undefined;
  sections: Array<SegmentSection>;
  visibilityMode?: string | null | undefined;
};

const popoverTriggerOf = (
  activeAspect: AspectOption | null,
  mpLabel: string,
  multiple: EnrichedWidget | undefined,
  multipleLabel: string,
): string =>
  `${activeAspect?.label ?? "自定义"} / ${mpLabel}${multiple ? ` / ${multipleLabel}` : ""}`;

/** 窄版（画布节点 / 库内）：参数行摆左侧，组合控件本体贴右沿。 */
export const AspectMegapixelNarrowLayout = ({
  activeAspect,
  disabled,
  footer,
  mode,
  mpLabel,
  multiple,
  multipleLabel,
  onRequiredChange,
  onVisibilityChange,
  pins,
  rowBadge,
  sections,
  visibilityMode,
}: AspectLayoutProps) => (
  <>
    <div className="flex min-w-0 flex-1 flex-col gap-0.5 self-center">
      {pins
        .filter((entry): entry is EnrichedWidget => !!entry)
        .map((entry) => (
          <div
            /* 左内边距与节点上其他参数行同款（`pl-3.5`）：端点圆点
             * 12px、圆心骑跨卡片左缘（-6），文字从 14px 起 —— 圆点与
             * 参数名之间才留得出 8px 的空隙。此前这里是`pl-0.5`，
             * 圆点右沿（6px）压过文字起点（2px），名字被圆点盖住。 */
            className="relative flex h-5.5 items-center gap-1.5 pl-3.5"
            /* 行锚点：拖拽重排与 e2e 按它认「这一行是哪一格」。 */
            data-io-key={entry.ioKey}
            key={entry.ioKey}
          >
            <PortHandle
              dir="in"
              id={entry.ioKey}
              style={{ top: "50%", transform: "translateY(-50%)" }}
              type={entry.type}
            />
            <TruncatedText className="text-ink-bright min-w-0 truncate font-sans text-xs font-medium">
              {entry.label ?? entry.name}
            </TruncatedText>
            {rowBadge?.(entry)}
            <TypeChip size="xs">{typeDisplay(entry.type)}</TypeChip>
          </div>
        ))}
    </div>
    {/* 组合控件本体（表头 + 下拉），整块贴右沿：框里不再重复列那三个参数
        —— 它们已经以真正的参数行形态摆在框外左侧了。 */}
    <div
      className="border-border bg-surface-2 w-fit max-w-full shrink-0 rounded-lg border p-2"
      data-grouped-box
    >
      <span className="text-primary text-3xs font-semibold tracking-wider uppercase">
        比例 + 像素{multiple ? " + 倍数" : ""}
      </span>
      <div className="mt-1 w-42 min-w-0">
        <MultiSegmentPopover
          align="right"
          ariaLabel={multiple ? "选择比例、像素与倍数" : "选择比例与像素"}
          disabled={disabled}
          footer={footer}
          sections={sections}
          triggerContent={popoverTriggerOf(activeAspect, mpLabel, multiple, multipleLabel)}
        />
      </div>
      <RequiredChips
        mode={mode}
        onRequiredChange={onRequiredChange}
        onVisibilityChange={onVisibilityChange}
        pins={pins}
        visibilityMode={visibilityMode}
      />
    </div>
  </>
);

/** 常规版：表头与组合控件同一行，必填 / 显隐徽标落在下方。 */
export const AspectMegapixelWideLayout = ({
  activeAspect,
  disabled,
  footer,
  mode,
  mpLabel,
  multiple,
  multipleLabel,
  onRequiredChange,
  onVisibilityChange,
  pins,
  rowBadge,
  sections,
  visibilityMode,
}: AspectLayoutProps) => (
  <div>
    <div className="flex items-center gap-2">
      <span className="text-primary text-3xs shrink-0 font-semibold tracking-wider uppercase">
        比例 + 像素{multiple ? " + 倍数" : ""}
      </span>
      <div className="min-w-0 flex-1">
        <MultiSegmentPopover
          align="right"
          ariaLabel={multiple ? "选择比例、像素与倍数" : "选择比例与像素"}
          disabled={disabled}
          footer={footer}
          sections={sections}
          triggerContent={popoverTriggerOf(activeAspect, mpLabel, multiple, multipleLabel)}
        />
      </div>
    </div>
    <RequiredChips
      mode={mode}
      onRequiredChange={onRequiredChange}
      onVisibilityChange={onVisibilityChange}
      pins={pins}
      rowBadge={rowBadge}
      visibilityMode={visibilityMode}
    />
  </div>
);
