"use client";

/** WorkflowParamDiffView 的模式选择与模式差异提示（保持原渲染结构不变）。 */

import type { Dispatch, SetStateAction } from "react";

import { SelectMenu } from "~/components/ui/select-menu";
import { modeLabel } from "../workflow-library-config";
import type { WorkflowDiffMeta } from "./WorkflowMetaChanges";

export const ModePicker = ({
  candidates,
  configCount,
  mode,
  onPick,
  wiringCount,
}: {
  candidates: ReadonlyArray<string>;
  configCount: number;
  mode: string | null;
  onPick: Dispatch<SetStateAction<string | null>>;
  wiringCount: number;
}) => (
  <div className="flex flex-wrap items-center gap-2">
    <span className="text-ink-faint text-xs font-medium">模式</span>
    <SelectMenu
      autoFitFromOptions={false}
      className="border-border-strong text-2xs h-auto bg-transparent! px-2 py-0.5"
      labels={Object.fromEntries(candidates.map((code) => [code, modeLabel(code)]))}
      onChange={onPick}
      options={candidates}
      popoverMinWidth={150}
      value={mode ?? ""}
    />
    <span className="text-ink-faint text-2xs ml-auto tabular-nums">
      连线差异 {wiringCount} · 配置差异 {configCount}
    </span>
  </div>
);

export const ModesDiffNotice = ({ modesChange }: { modesChange: WorkflowDiffMeta["modes"] }) => (
  <p className="text-ink-muted text-2xs" role="status">
    模式清单差异：
    {modesChange.added.length > 0 && (
      <span className="text-success-strong">
        {" "}
        新增 {modesChange.added.map(modeLabel).join("、")}
      </span>
    )}
    {modesChange.removed.length > 0 && (
      <span className="text-destructive">
        {" "}
        删除 {modesChange.removed.map(modeLabel).join("、")}
      </span>
    )}
    {modesChange.defaultBefore !== modesChange.defaultAfter && (
      <span>
        {" "}
        默认模式 {modeLabel(modesChange.defaultBefore ?? "")} →{" "}
        {modeLabel(modesChange.defaultAfter ?? "")}
      </span>
    )}
    {modesChange.reordered && <span> 顺序调整</span>}
  </p>
);
