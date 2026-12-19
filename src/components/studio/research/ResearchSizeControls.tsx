"use client";

/**
 * 素材库共用的尺寸控件（宽高比 + 分辨率档，维度 A · Stage 1）。
 *
 * 一排 `SelectChip` 单选，值直接写回各库的 `generationParams`（键见 `research-size`），
 * 由生成链路折进远端 / 本地通道 —— 视图本身只负责选，不碰请求组装（规范 17 §17.2 第④层）。
 * 脸 / 风格两条不同视图与共用视图都渲染这同一份，避免写第二套孪生控件（硬规则 20）。
 */
import { SelectChip } from "~/components/ui/select-chip";

import {
  RESEARCH_ASPECT_KEY,
  RESEARCH_ASPECT_OPTIONS,
  RESEARCH_RESOLUTION_KEY,
  RESEARCH_RESOLUTION_OPTIONS,
  readResearchSize,
} from "./research-size";

/** 一组单选 chip：整排包在 `role="radiogroup"` 里，选中态与 `aria-checked` 同由 `selected` 驱动。 */
const ChipRow = ({
  label,
  onChange,
  options,
  value,
}: {
  label: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ label: string; value: string }>;
  value: string;
}) => {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-ink-muted text-xs">{label}</span>
      <div aria-label={label} className="flex flex-wrap gap-1.5" role="radiogroup">
        {options.map((option) => (
          <SelectChip
            key={option.value}
            onClick={() => {
              onChange(option.value);
            }}
            selected={value === option.value}
          >
            {option.label}
          </SelectChip>
        ))}
      </div>
    </div>
  );
};

export const ResearchSizeControls = ({
  onChange,
  params,
}: {
  /** 写回单个生成参数（各库的 `setGenerationParam`）。 */
  onChange: (key: string, value: string) => void;
  /** 当前结构化生成参数（含尺寸两键）。 */
  params: Readonly<Record<string, string>>;
}) => {
  const size = readResearchSize(params);
  return (
    <div className="flex flex-col gap-2.5">
      <ChipRow
        label="宽高比"
        onChange={(value) => {
          onChange(RESEARCH_ASPECT_KEY, value);
        }}
        options={RESEARCH_ASPECT_OPTIONS}
        value={size.aspectRatio}
      />
      <ChipRow
        label="分辨率"
        onChange={(value) => {
          onChange(RESEARCH_RESOLUTION_KEY, value);
        }}
        options={RESEARCH_RESOLUTION_OPTIONS}
        value={size.resolution}
      />
    </div>
  );
};
