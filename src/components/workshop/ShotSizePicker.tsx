"use client";

/** 镜头生图尺寸选择器（比例 + 像素 [+ 倍数]），与 `studio/shared/DimensionControl`
 *  同一套口径：比例段 + 像素段（分辨率 1k/2k/4k 按场景查表，或百万像素 1M/2M/4M
 *  + 自定义 `MegapixelStepper`，端口是 FLOAT 要能填 2.5）；选中百万像素时追加
 * 「倍数」段（必选项，宽高由总像素预算与对齐倍数共定）。弹层脚注给尺寸表入口。
 *  换算与摘要全在 shot-size-config.ts（纯函数），本组件只做 props → 弹层映射。 */

import { useMemo, useState, useSyncExternalStore } from "react";

import {
  ALIGN_MULTIPLE_OPTIONS,
  CLARITY_SUBGROUP_LABELS,
  SIZE_CLARITY_PRESETS,
  SIZE_RATIO_PRESETS,
  SIZE_SCENE_LABELS,
  clarityKindOfLabel,
  megapixelLabel,
  megapixelTierOfLabel,
  normalizeAlignMultiple,
  sizeSpecDims,
  sizeSpecMegapixels,
  type SizeScene,
} from "~/lib/media/size-presets";
import {
  getSizePresetServerSnapshot,
  getSizePresetTable,
  subscribeSizePresetTable,
} from "~/lib/media/size-preset-store";
import {
  MultiSegmentPopover,
  RatioIcon,
  shortRatioLabel,
  type SegmentSection,
} from "~/components/ui/segment-popover";
import { SizePresetTableModal } from "~/components/studio/workflow-form/SizePresetTableModal";
import { MegapixelStepper } from "~/components/studio/workflow-form/MegapixelStepper";
import { Button } from "~/components/ui/button";
import { shotSizeSummary, type ShotSizeState } from "./shot-size-config";

export const ShotSizePicker = ({
  value,
  onChange,
  disabled,
  scene = "image",
}: {
  disabled?: boolean | undefined;
  onChange: (next: ShotSizeState) => void;
  /** 尺寸表口径：生图走图片场景，视频走行业标准场景。 */
  scene?: SizeScene;
  value: ShotSizeState;
}) => {
  const state = value;
  const [tableOpen, setTableOpen] = useState(false);
  const clarityKind = clarityKindOfLabel(state.clarity);

  /* 步进器的起始值：当前已是百万像素档就用档位值；分辨率档用该档**换算出的
   *  实际总像素** —— 用户点一下 +/- 就从眼前这个值开始调，而不是从 1M 跳一下
   *  （选了 4k 再点 + 却变成 1.1M 是说不通的）。 */
  const currentMegapixels = useMemo(
    () => megapixelTierOfLabel(state.clarity) ?? sizeSpecMegapixels(state, scene),
    [state, scene],
  );

  /* 当前选择在本机尺寸配置（项目默认 + data/size-presets.json 覆盖，逐格合并）
   * 下换算出的实际宽高（#3949 需求 2）：随选择实时显示在弹层里，不再让用户
   * 自己查尺寸表。 */
  const presetTable = useSyncExternalStore(
    subscribeSizePresetTable,
    getSizePresetTable,
    getSizePresetServerSnapshot,
  );
  const actualDims = useMemo(
    () => sizeSpecDims(state, scene, presetTable),
    [state, scene, presetTable],
  );

  const sections = useMemo<Array<SegmentSection>>(() => {
    const list: Array<SegmentSection> = [
      {
        label: "比例",
        value: state.ratio,
        options: SIZE_RATIO_PRESETS.map((preset) => ({
          value: preset.label,
          label: shortRatioLabel(preset.label),
          render: <RatioIcon ratio={preset.ratio} />,
        })),
        onChange: (ratio) => {
          onChange({ ...state, ratio });
        },
      },
      {
        label: "像素",
        value: state.clarity,
        /* 子类分组：「分辨率」（查场景表）与「百万像素」（总像素预算）各一行。 */
        options: SIZE_CLARITY_PRESETS.map((preset) => ({
          value: preset.label,
          label: preset.label,
          subgroup: CLARITY_SUBGROUP_LABELS[preset.kind],
        })),
        onChange: (clarity) => {
          onChange({ ...state, clarity });
        },
        /* 百万像素是连续量：档位之外再给一个能填任意值的步进器（挨着它的选项
         *  渲染，属于「百万像素」这一组）。写出去的 label 与档位同形（"2.5M"），
         *  所以换算 / 摘要 / 下发都不需要为「自由值」多认一种形状。 */
        extra: (
          <MegapixelStepper
            disabled={disabled}
            onChange={(megapixels) => {
              onChange({ ...state, clarity: megapixelLabel(megapixels) });
            }}
            value={currentMegapixels}
          />
        ),
      },
    ];
    /* 倍数只对百万像素档有意义：那一档的宽高由总像素预算 × 对齐倍数共同决定。 */
    if (clarityKind === "megapixel") {
      list.push({
        label: "倍数",
        value: String(state.multiple),
        options: ALIGN_MULTIPLE_OPTIONS.map((option) => ({
          value: String(option),
          label: String(option),
        })),
        onChange: (multiple) => {
          onChange({
            ...state,
            multiple: normalizeAlignMultiple(Number(multiple)),
          });
        },
      });
    }
    return list;
  }, [state, onChange, clarityKind, currentMegapixels, disabled]);

  return (
    <>
      <MultiSegmentPopover
        align="right"
        ariaLabel="选择生图比例与像素"
        disabled={disabled}
        footer={
          <div className="flex items-center gap-2">
            <Button
              className="border-border-strong text-ink-muted hover:bg-subtle hover:text-ink-bright text-3xs rounded-md px-2"
              onClick={() => {
                setTableOpen(true);
              }}
              size="xs"
              variant="outline"
            >
              尺寸表（{SIZE_SCENE_LABELS[scene]}场景）…
            </Button>
            <span className="text-ink-faint text-3xs">
              {clarityKind === "megapixel" ? "总像素预算，宽高按倍数对齐" : "宽高按场景尺寸表取值"}
            </span>
            <span className="text-ink text-3xs tabular-nums">
              本机实际尺寸：{actualDims.width}×{actualDims.height}
            </span>
          </div>
        }
        sections={sections}
        triggerContent={shotSizeSummary(state)}
      />
      {tableOpen && (
        <SizePresetTableModal
          onClose={() => {
            setTableOpen(false);
          }}
          scene={scene}
        />
      )}
    </>
  );
};
