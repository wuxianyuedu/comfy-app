"use client";

import {
  MEGAPIXEL_TIERS,
  RESOLUTION_TIERS,
  alignMultipleOf,
  megapixelsOf,
  resolutionDims,
} from "~/lib/media/size-presets";
import type { sceneFromMode, AlignMultiple } from "~/lib/media/size-presets";
import { CLARITY_SUBGROUP_OF_KIND } from "../workflow/workflow-io.ts";
import type { useSizePresetTable } from "./hooks/use-size-preset-table";

/** 「像素」一栏的档位：分辨率（查场景表换算）与百万像素（直接给值）两行。 */
export function buildClarityOptions(input: {
  activeRatio: number;
  currentMultiple: AlignMultiple;
  scene: ReturnType<typeof sceneFromMode>;
  table: ReturnType<typeof useSizePresetTable>["table"];
}): Array<{
  label: string;
  megapixels: number;
  multiple: AlignMultiple;
  subgroup: string;
}> {
  const { scene, activeRatio, table, currentMultiple } = input;
  const rows: Array<{
    label: string;
    megapixels: number;
    multiple: AlignMultiple;
    subgroup: string;
  }> = [];
  for (const tier of RESOLUTION_TIERS) {
    const size = resolutionDims(scene, activeRatio, tier, table);
    rows.push({
      label: tier,
      subgroup: CLARITY_SUBGROUP_OF_KIND.resolution,
      megapixels: megapixelsOf(size),
      multiple: alignMultipleOf(size),
    });
  }
  for (const tier of MEGAPIXEL_TIERS) {
    rows.push({
      label: `${tier}M`,
      subgroup: CLARITY_SUBGROUP_OF_KIND.megapixel,
      megapixels: tier,
      multiple: currentMultiple,
    });
  }
  return rows;
}
