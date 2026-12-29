"use client";

// 机位覆盖分区内容体（ISSUE #5326）：选一条已成立的基础动作镜，换机位重拍同一动作。
// 纯展示 + 回调上抛；顺序校验复用 coverage.ts 的只读判据，不写第二份。

import { Alert } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { SelectChip } from "~/components/ui/select-chip";
import {
  coverageOrderIssues,
  COVERAGE_PRESETS,
  type CoveragePreset,
} from "~/lib/workshop/coverage";
import type { Shot } from "~/lib/workshop/types";

import { formatShotIndex } from "./ShotFilmStrip";

export type ShotCoverageSectionProps = {
  /** 全片镜头，用于列基础镜候选与顺序校验。 */
  allShots: ReadonlyArray<Shot>;
  /** 写回镜头的覆盖字段（父层整表 patch）。 */
  onChange: (id: string, patch: Partial<Shot>) => void;
  shot: Shot;
};

/** 从全表顺序判据里挑出与当前镜有关的那几条。 */
function orderWarningsOf(shot: Shot, allShots: ReadonlyArray<Shot>): Array<string> {
  return coverageOrderIssues(
    allShots.map((item) => ({
      ...(item.coverageFromShotId === undefined
        ? {}
        : { coverageFromShotId: item.coverageFromShotId }),
      id: item.id,
      index: item.index,
    })),
  ).filter((message) => message.includes(shot.id));
}

export const ShotCoverageSection = ({ allShots, onChange, shot }: ShotCoverageSectionProps) => {
  const candidates = allShots.filter(
    (item) => item.id !== shot.id && typeof item.clipUrl === "string" && item.clipUrl !== "",
  );
  const warnings = orderWarningsOf(shot, allShots);
  const from = typeof shot.coverageFromShotId === "string" ? shot.coverageFromShotId : "";
  const preset = shot.coveragePreset;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-ink-soft text-2xs leading-relaxed">
        选一条已经生成的动作片段作基础，换机位重拍同一动作（保留站位 / 动作方向 / 抓握 / 服装）。
        有覆盖来源时优先于普通尾帧接力，两者不叠加。
      </p>

      <div className="flex flex-wrap items-center gap-1">
        <span className="text-ink-muted text-2xs">机位</span>
        {COVERAGE_PRESETS.map((value: CoveragePreset) => (
          <SelectChip
            className="text-2xs"
            key={value}
            onClick={() => {
              onChange(shot.id, { coveragePreset: value });
            }}
            selected={preset === value}
            shape="segment"
          >
            {value === "wide" ? "更宽" : value === "low" ? "低角度" : "前景遮挡"}
          </SelectChip>
        ))}
      </div>

      {candidates.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-ink-muted text-2xs">基础镜</span>
          {candidates.map((item) => (
            <SelectChip
              className="text-2xs"
              key={item.id}
              onClick={() => {
                onChange(shot.id, { coverageFromShotId: item.id });
              }}
              selected={from === item.id}
              shape="segment"
            >
              #{formatShotIndex(item.index)}
            </SelectChip>
          ))}
          {from !== "" && (
            <Button
              className="text-ink-muted hover:text-ink bg-subtle h-auto px-2 py-1"
              onClick={() => {
                onChange(shot.id, { coverageFromShotId: "" });
              }}
              size="xs"
              variant="ghost"
            >
              清除
            </Button>
          )}
        </div>
      ) : (
        <p className="text-faint text-2xs">
          还没有已生成的镜头可作基础；先生成基础动作再来补机位。
        </p>
      )}

      {warnings.map((message) => (
        <Alert className="text-2xs block rounded-md px-2 py-1" key={message} variant="warning">
          {message}
        </Alert>
      ))}
      {from !== "" && warnings.length === 0 && (
        <p className="text-faint text-3xs">机位约束会随提示词下发；顺序校验通过。</p>
      )}
    </div>
  );
};
