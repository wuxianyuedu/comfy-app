"use client";

// 项目状态卡（纯展示）：六个阶段一行一条 + 四个计数。阶段条用「状态点 + 阶段名 + 计数」
// 而不是仅一组彩条：同时回答「做到哪了」与「到了什么程度」，色觉障碍用户也能核对镜数（规范 06）。

import { Check, Circle } from "lucide-react";

import { cn } from "~/lib/utils";
import { displayValue } from "~/lib/display-value";
import { KeyValueRows } from "~/components/ui/key-value-rows";
import { Spinner } from "~/components/ui/spinner";
import { Skeleton } from "~/components/ui/skeleton";
import { Button } from "~/components/ui/button";
import type { WorkspaceView } from "../panels/NavItems.tsx";
import {
  STAGE_LABEL,
  type ProductionStage,
  type ProjectOverview,
} from "~/lib/production/project-home";

export type ProjectHomeStatusProps = {
  /** 首次取数完成前为真：计数显示占位符而不是 0（「还没读到」≠「一个都没有」）。 */
  loading: boolean;
  onNavigate: (view: WorkspaceView) => void;
  overview: ProjectOverview;
};

/** 阶段行的图标：完成 → 勾、当前 → 转圈、未开始 → 空圈。 */
const StageIcon = ({ done, current }: { current: boolean; done: boolean }) => {
  if (done) {
    return <Check aria-hidden className="text-success-strong" size={16} />;
  }
  if (current) {
    /* 转圈走基元（P3 硬闸：自写 `animate-spin` 不许出现在视图里）；尺寸用基元默认档。 */
    return <Spinner className="text-primary" />;
  }
  return <Circle aria-hidden className="text-ink-fainter" size={16} />;
};

/** 当前阶段该去哪个视图继续：成片合成归时间线，其余五个阶段都在工坊流水线。 */
const NEXT_VIEW: Record<ProductionStage, WorkspaceView> = {
  script: "workshop",
  character: "workshop",
  storyboard: "workshop",
  shots: "workshop",
  video: "workshop",
  render: "film",
};

function stageStateText(done: boolean, current: boolean): string {
  if (done) {
    return "已完成";
  }
  return current ? "进行中" : "未开始";
}

export const ProjectHomeStatus = ({ overview, loading, onNavigate }: ProjectHomeStatusProps) => {
  /* 计数在「还没读到」时给占位符：`displayValue(null)` 给 `—`。
   * 直接写 0 会让用户在打开主页的一瞬间读到「剧本 0 字 / 0 镜」，而那是假的。 */
  const raw = (value: number): number | null => (loading ? null : value);

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1.35fr_1fr]">
      <section className="border-border bg-panel flex flex-col gap-2 rounded-2xl border p-4">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="u-title">制作阶段</h2>
          <span className="text-ink-faint text-2xs tabular-nums">
            {loading ? "" : `${overview.doneCount} / ${overview.totalCount} 完成`}
          </span>
        </div>

        <ul className="flex flex-col gap-1.5">
          {overview.stages.map((stage) => (
            <li
              className={cn(
                "flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs",
                stage.current && !loading && "bg-primary/8",
              )}
              key={stage.id}
            >
              <StageIcon current={stage.current && !loading} done={stage.done && !loading} />
              <span
                className={cn(
                  "min-w-0 flex-1 truncate",
                  stage.done ? "text-ink-muted" : "text-ink-bright",
                )}
              >
                {stage.label}
              </span>
              {stage.detail ? (
                <span className="text-ink-faint text-2xs shrink-0 tabular-nums">
                  {stage.detail}
                </span>
              ) : null}
              <span className="text-ink-faint text-2xs w-14 shrink-0 text-right">
                {loading ? displayValue(null) : stageStateText(stage.done, stage.current)}
              </span>
            </li>
          ))}
        </ul>

        {loading ? (
          <Skeleton className="h-7 w-36" />
        ) : (
          <Button
            className="self-start"
            onClick={() => {
              onNavigate(overview.nextStage === null ? "outputs" : NEXT_VIEW[overview.nextStage]);
            }}
            size="sm"
            variant="primary-solid"
          >
            {overview.nextStage === null ? "查看产出" : `继续 → ${STAGE_LABEL[overview.nextStage]}`}
          </Button>
        )}
      </section>

      <section className="border-border bg-panel flex flex-col gap-2 rounded-2xl border p-4">
        <h2 className="u-title">素材进度</h2>
        <KeyValueRows
          bordered
          items={[
            {
              key: "剧本",
              value: loading ? displayValue(null) : overview.hasScript ? "已就绪" : "未开始",
            },
            { key: "角色", raw: raw(overview.characterCount) },
            { key: "镜头", raw: raw(overview.shotCount) },
            { key: "镜头图", raw: raw(overview.imageDoneCount) },
            { key: "视频片段", raw: raw(overview.clipDoneCount) },
            {
              key: "成片",
              value: loading ? displayValue(null) : overview.filmRendered ? "已合成" : "未合成",
            },
          ]}
          layout="rows"
          striped
        />
      </section>
    </div>
  );
};
