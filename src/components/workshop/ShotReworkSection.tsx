"use client";

import React from "react";

import { Alert } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { SelectMenu } from "~/components/ui/select-menu";
import { Textarea } from "~/components/ui/textarea";
import {
  shotReworkEntryLabel,
  type ShotReworkKind,
  type ShotReworkWorkflowLike,
} from "~/lib/workshop/shot-rework";
import type { Shot } from "~/lib/workshop/types";
import { useShotRework, type ShotReworkOptions } from "./hooks/use-shot-rework";
import { narrowShotReworkHistoryEntry } from "./shot-rework-history";
import { ReworkRegionPicker, type ReworkRegion } from "./ReworkRegionPicker";

type ReworkEngine = ReturnType<typeof useShotRework>;

function selectedWorkflowId(engine: ReworkEngine, kind: ShotReworkKind): string {
  const list = kind === "local-redraw" ? engine.inpaintWorkflows : engine.upscaleWorkflows;
  const wanted = engine.selectedIds[kind];
  return list.some((item) => item.id === wanted) ? wanted : (list[0]?.id ?? "");
}

const WorkflowSelect = ({
  disabled,
  kind,
  list,
  onSelect,
  value,
}: {
  disabled: boolean;
  kind: ShotReworkKind;
  list: ReadonlyArray<ShotReworkWorkflowLike>;
  onSelect: (kind: ShotReworkKind, id: string) => void;
  value: string;
}) => {
  if (list.length <= 1) {
    return null;
  }
  return (
    <SelectMenu
      aria-label={kind === "local-redraw" ? "局部重绘工作流" : "放大工作流"}
      disabled={disabled}
      fullWidth
      labels={Object.fromEntries(list.map((item) => [item.id, item.name]))}
      onChange={(selected) => {
        onSelect(kind, selected);
      }}
      options={list.map((item) => item.id)}
      value={value}
    />
  );
};

const RedrawBlock = ({
  busy,
  engine,
  onConfirm,
  picking,
  prompt,
  setPicking,
  setPrompt,
  shot,
}: {
  busy: boolean;
  engine: ReworkEngine;
  onConfirm: (region: ReworkRegion) => void;
  picking: boolean;
  prompt: string;
  setPicking: React.Dispatch<React.SetStateAction<boolean>>;
  setPrompt: React.Dispatch<React.SetStateAction<string>>;
  shot: Shot;
}) => {
  const none = engine.inpaintWorkflows.length === 0;
  return (
    <>
      <div className="text-ink-soft text-2xs">局部重绘</div>
      <WorkflowSelect
        disabled={busy}
        kind="local-redraw"
        list={engine.inpaintWorkflows}
        onSelect={engine.selectWorkflow}
        value={selectedWorkflowId(engine, "local-redraw")}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={busy || none}
          onClick={() => {
            setPicking((prev) => !prev);
          }}
          size="xs"
          type="button"
          variant="outline"
        >
          {picking ? "收起框选" : "局部重绘"}
        </Button>
        {none && <span className="text-ink-muted text-2xs">工作流库未登记 Inpaint 模式工作流</span>}
      </div>
      {picking && shot.imageUrl !== undefined && (
        <div className="flex flex-col gap-2">
          <Textarea
            aria-label="局部重绘提示词"
            className="field-sizing-normal border-border bg-bg text-ink placeholder:text-ink-muted focus-visible:border-primary max-h-40 min-h-0 overflow-y-auto rounded-md px-2 py-1.5 text-xs"
            onChange={(event) => {
              setPrompt(event.target.value);
            }}
            placeholder="重绘提示词（留空沿用当前镜头提示词）"
            rows={3}
            value={prompt}
          />
          <ReworkRegionPicker
            alt={shot.sceneHeading}
            onCancel={() => {
              setPicking(false);
            }}
            onConfirm={onConfirm}
            src={shot.imageUrl}
          />
        </div>
      )}
    </>
  );
};

const UpscaleBlock = ({
  busy,
  engine,
  onRun,
}: {
  busy: boolean;
  engine: ReworkEngine;
  onRun: (factor: 2 | 4) => void;
}) => {
  const none = engine.upscaleWorkflows.length === 0;
  return (
    <>
      <div className="text-ink-soft text-2xs">放大</div>
      <WorkflowSelect
        disabled={busy}
        kind="upscale"
        list={engine.upscaleWorkflows}
        onSelect={engine.selectWorkflow}
        value={selectedWorkflowId(engine, "upscale")}
      />
      <div className="flex flex-wrap items-center gap-2">
        {([2, 4] as const).map((factor) => (
          <Button
            disabled={busy || none}
            key={factor}
            onClick={() => {
              onRun(factor);
            }}
            size="xs"
            type="button"
            variant="outline"
          >
            放大 {factor}×
          </Button>
        ))}
        {none && <span className="text-ink-muted text-2xs">工作流库未登记 Upscale 模式工作流</span>}
      </div>
    </>
  );
};

const ReworkHistory = ({ shot }: { shot: Shot }) => {
  const history = shot.reworkHistory ?? [];
  if (history.length === 0) {
    return null;
  }
  return (
    <div className="border-border/60 flex flex-col gap-1 border-t pt-2">
      <div className="text-ink-soft text-2xs">重跑历史（新任务指回原任务）</div>
      {history.map((entry, index) => (
        <div className="text-ink-muted text-3xs" key={`${entry.taskId ?? "pending"}-${index}`}>
          {shotReworkEntryLabel(narrowShotReworkHistoryEntry(entry))} · {entry.parentTaskId} →{" "}
          {entry.taskId ?? "排队中"}
        </div>
      ))}
    </div>
  );
};

export const ShotReworkSection = ({
  onNotice,
  patchShot,
  projectId,
  shot,
}: {
  onNotice?: ((message: string) => void) | undefined;
  patchShot: (id: string, patch: Partial<Shot>) => void;
  projectId: string;
  shot: Shot;
}) => {
  const engine = useShotRework({ onNotice, patchShot, projectId });
  const [picking, setPicking] = React.useState(false);
  const [prompt, setPrompt] = React.useState("");
  const hasImage = shot.imageUrl !== undefined && shot.imageUrl !== "";
  const busy = engine.isBusy(shot.id) || shot.status === "running";
  const run = (kind: ShotReworkKind, options: ShotReworkOptions) => {
    void engine.reworkShot(shot, kind, options);
  };
  const confirmRedraw = (region: ReworkRegion) => {
    void engine.reworkShot(shot, "local-redraw", { prompt, region }).then((result) => {
      if (result.ok) {
        setPicking(false);
      }
    });
  };

  if (!hasImage) {
    return (
      <Disclosure
        className="text-ink-bright justify-between px-3 py-2 text-xs font-medium"
        marker="chevron"
        panelClassName="border-border/60 border-t px-3 py-2.5"
        trigger="局部重绘与放大"
      >
        <p className="text-ink-muted text-2xs">
          生成定稿图后可在这里对局部区域重绘，或把这张图放大 2× / 4×（新任务会指回原任务追溯）。
        </p>
      </Disclosure>
    );
  }

  return (
    <Disclosure
      className="text-ink-bright justify-between px-3 py-2 text-xs font-medium"
      marker="chevron"
      panelClassName="border-border/60 border-t px-3 py-2.5"
      trigger="局部重绘与放大"
    >
      <div className="flex flex-col gap-2">
        {engine.workflowsLoading ? (
          <p className="text-ink-muted text-2xs">读取可用的重绘 / 放大工作流…</p>
        ) : (
          <>
            <RedrawBlock
              busy={busy}
              engine={engine}
              onConfirm={confirmRedraw}
              picking={picking}
              prompt={prompt}
              setPicking={setPicking}
              setPrompt={setPrompt}
              shot={shot}
            />
            <UpscaleBlock
              busy={busy}
              engine={engine}
              onRun={(factor) => {
                run("upscale", { factor });
              }}
            />
            {engine.isBusy(shot.id) && (
              <p className="text-ink-muted text-2xs" role="status">
                重绘 / 放大进行中…
              </p>
            )}
          </>
        )}
        {engine.error !== null && engine.error !== "" && (
          <Alert
            className="text-2xs block rounded-md border-transparent px-2 py-1"
            variant="danger"
          >
            {engine.error}
          </Alert>
        )}
        <ReworkHistory shot={shot} />
      </div>
    </Disclosure>
  );
};
