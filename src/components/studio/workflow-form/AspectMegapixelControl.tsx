"use client";
/* 尺寸组合控件之一：宽高比 + 百万像素 (+ 倍数) 形态（ResolutionSelector 类节点）。这类节点不暴露
 * width/height，只有 aspect_ratio（COMBO 标签串，如 "16:9 (Widescreen)"）+ megapixels（FLOAT，1 ≈ 1M 总像素）
 * (+ 倍数)，故直写 widget；「分辨率」档按场景表换算成「百万像素 + 倍数」，缺 options 时回落 ASPECT_RATIO_LABEL_PRESETS。 */

import { useMemo, type ReactNode } from "react";

import type { EnrichedWidget } from "../workflow/workflow-io";
import { SizePresetTableModal } from "./SizePresetTableModal";
import { SizeTableFooter, type AspectMegaGroup } from "./DimensionControlParts";
import {
  AspectMegapixelNarrowLayout,
  AspectMegapixelWideLayout,
  buildAspectSections,
} from "./AspectMegapixelControlView";
import { useAspectMegapixelState } from "./hooks/use-aspect-megapixel-state";

export const AspectMegapixelControl = ({
  group,
  values,
  setMany,
  disabled,
  narrow,
  onRequiredChange,
  mode,
  rowBadge,
  visibilityMode,
  onVisibilityChange,
}: {
  disabled?: boolean | undefined;
  group: AspectMegaGroup;
  mode?: string | null | undefined;
  narrow?: boolean | undefined;
  onRequiredChange?: ((ioKey: string, required: boolean) => void) | undefined;
  onVisibilityChange?: ((ioKey: string, visible: boolean) => void) | undefined;
  rowBadge?: ((entry: EnrichedWidget) => ReactNode) | undefined;
  setMany: (patch: Record<string, unknown>) => void;
  values: Record<string, unknown>;
  visibilityMode?: string | null | undefined;
}) => {
  const { aspect, megapixels, multiple } = group;
  const {
    activeAspect,
    aspectOptions,
    aspectValue,
    clarityOptions,
    currentDims,
    currentMp,
    currentMultiple,
    mpLabel,
    multipleLabel,
    multipleOptions,
    resolutionHint,
    scene,
    setTableOpen,
    tableOpen,
    apply,
  } = useAspectMegapixelState({ group, mode, setMany, values });

  const sections = useMemo(
    () =>
      buildAspectSections({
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
      }),
    [
      aspectOptions,
      activeAspect,
      aspectValue,
      currentMp,
      currentMultiple,
      disabled,
      mpLabel,
      clarityOptions,
      apply,
      multiple,
      multipleLabel,
      multipleOptions,
    ],
  );

  const pins = [aspect, megapixels, multiple];

  const footer = (
    <div className="flex flex-col gap-1.5">
      <SizeTableFooter
        extra={
          <span className="text-ink-faint text-3xs">
            {currentDims ? `${currentDims.width}×${currentDims.height}` : resolutionHint}
          </span>
        }
        onOpen={() => {
          setTableOpen(true);
        }}
        scene={scene}
      />
    </div>
  );

  const layoutProps = {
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
  };

  return (
    <div className="flex-col gap-2.5">
      <div
        className={
          narrow === true
            ? "flex items-start justify-end gap-3"
            : "border-border bg-surface-2 rounded-lg border p-2.5"
        }
      >
        {narrow === true ? (
          <AspectMegapixelNarrowLayout {...layoutProps} />
        ) : (
          <AspectMegapixelWideLayout {...layoutProps} />
        )}
      </div>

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
