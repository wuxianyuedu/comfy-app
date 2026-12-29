"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Eye, History, RotateCcw, Trash2 } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Hint } from "~/components/ui/hint";
import { seedModeLabel } from "~/components/ui/seed-mode-button";
import { SelectChip } from "~/components/ui/select-chip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { cn } from "~/lib/utils";
import { fixed } from "~/lib/number-format";
import { unique } from "~/lib/ordered-set";
import { formatUsageSummary } from "./model-test-usage";
import { formatClock } from "~/lib/time-format";
import { tailWindow } from "~/lib/page-window";
import { clampText } from "~/lib/text-clamp";
import { classifyModelTestError, type ModelTestRun } from "./model-test-runs";
import { CollapsiblePanel } from "./CollapsiblePanel";
import { ModelTestMediaPreview, RunRowThumb } from "./ModelTestMediaPreview";
import { MODEL_TEST_KIND_LABELS } from "./model-test-config";
import { isWorkshopInputType } from "~/lib/workshop/remote-model-adapter";

function durationText(ms: number): string {
  return ms < 1000 ? `${String(ms)} ms` : `${fixed(ms / 1000, ms < 10_000 ? 1 : 0)} s`;
}

import {
  CHAT_PARAMETER_KEYS,
  parameterValue,
  referenceValueText,
  sameReferenceImages,
  valueText,
} from "./model-test-run-values";

const statusLabel = {
  cancelled: "已取消",
  failed: "失败",
  succeeded: "成功",
} as const;

/** 一次运行的产物缩略（图 / 视频带尺寸，对话给文本片段）：A/B 对比里并排看结果用。 */
const RunResultPreview = ({ run }: { run: ModelTestRun }) => {
  if (run.result === null) {
    return <p className="text-ink-fainter text-2xs">无产物</p>;
  }
  if (run.result.kind === "chat") {
    return (
      <p className="text-ink-soft text-2xs max-h-40 overflow-y-auto break-words whitespace-pre-wrap">
        {clampText(run.result.text, { maxLength: 240 })}
      </p>
    );
  }
  return (
    <ModelTestMediaPreview
      alt="运行结果"
      className="max-h-40 w-full object-contain"
      kind={run.result.kind}
      src={run.result.url}
    />
  );
};

/** 单条 / 两条运行的参数明细表：A/B 对比（2 条，带差异高亮）与行内「展开参数」（1 条）共用一份（#6581）。 */
const ParamTable = ({ runs }: { runs: Array<ModelTestRun> }) => {
  const keys = unique(
    runs.flatMap((run) => [
      ...Object.keys(run.values).filter(isWorkshopInputType),
      ...Object.keys(run.nativeValues ?? {}),
      ...(run.chatParameters === undefined ? [] : CHAT_PARAMETER_KEYS),
    ]),
  ).sort();
  const headers = runs.length === 1 ? ["参数", "值"] : ["参数", "运行 A", "运行 B"];
  const referenceDiffer =
    runs.length === 2 && !sameReferenceImages(runs[0]?.referenceImages, runs[1]?.referenceImages);
  return (
    <div className="overflow-x-auto">
      <Table className="text-2xs w-full text-left">
        <TableHeader className="text-ink-muted">
          <TableRow>
            {headers.map((header) => (
              <TableHead className="px-3 py-2 font-medium" key={header}>
                {header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {keys.map((key) => {
            const raws = runs.map((run) => parameterValue(run, key));
            const differ = runs.length === 2 && (raws[0] ?? "") !== (raws[1] ?? "");
            return (
              <TableRow
                className={cn("border-border border-t", differ && "bg-warning/5")}
                key={key}
              >
                <TableCell className="px-3 py-2 font-mono font-medium">{key}</TableCell>
                {raws.map((raw, index) => (
                  <TableCell
                    className="max-w-64 px-3 py-2 break-all whitespace-pre-wrap"
                    key={`v-${String(index)}`}
                  >
                    {valueText(raw)}
                  </TableCell>
                ))}
              </TableRow>
            );
          })}
          {runs.some((run) => run.seedMode !== undefined) ? (
            <TableRow className="border-border border-t">
              <TableCell className="px-3 py-2 font-mono font-medium">seed 模式</TableCell>
              {runs.map((run, index) => (
                <TableCell className="px-3 py-2 whitespace-nowrap" key={`sm-${String(index)}`}>
                  {seedModeLabel(run.seedMode)}
                </TableCell>
              ))}
            </TableRow>
          ) : null}
          <TableRow className={cn("border-border border-t", referenceDiffer && "bg-warning/5")}>
            <TableCell className="px-3 py-2 font-mono font-medium">参考图组</TableCell>
            {runs.map((run, index) => (
              <TableCell
                className="max-w-64 px-3 py-2 break-all whitespace-pre-wrap"
                key={`ref-${String(index)}`}
              >
                {referenceValueText(run.referenceImages)}
              </TableCell>
            ))}
          </TableRow>
        </TableBody>
      </Table>
    </div>
  );
};

function runMetaText(run: ModelTestRun): string {
  const usageText = formatUsageSummary(run.usage);
  const paramCount =
    Object.keys(run.values).filter((key) => key !== "seed-mode").length +
    Object.keys(run.nativeValues ?? {}).length +
    (run.chatParameters === undefined ? 0 : CHAT_PARAMETER_KEYS.length);
  const refText =
    run.referenceImages.length > 0 ? ` · ${String(run.referenceImages.length)} 张参考图` : "";
  return `${durationText(run.durationMs)}${usageText === null ? "" : ` · ${usageText}`} · ${String(paramCount)} 项参数${refText}`;
}

/** 单条运行记录行：摘要、查看 / 重跑动作与展开参数表。 */
const RunHistoryRow = ({
  clock,
  expanded,
  generating,
  onRetry,
  onToggleExpand,
  onToggleSelect,
  onView,
  prompt,
  run,
  selected,
}: {
  clock: string;
  expanded: boolean;
  generating: boolean;
  onRetry: (run: ModelTestRun) => void;
  onToggleExpand: () => void;
  onToggleSelect: () => void;
  onView: (run: ModelTestRun) => void;
  prompt: string;
  run: ModelTestRun;
  selected: boolean;
}) => (
  <li className="border-border bg-surface-1 flex flex-col gap-2 rounded-lg border px-3 py-2">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Checkbox
        aria-label={`对比 ${clock} 的运行`}
        checked={selected}
        className="size-3.5"
        onCheckedChange={onToggleSelect}
      />
      <RunRowThumb run={run} />
      <span
        className={cn(
          "rounded-full px-2 py-0.5 text-2xs font-semibold",
          run.status === "succeeded" && "bg-success/10 text-success-strong",
          run.status === "failed" && "bg-destructive/10 text-destructive",
          run.status === "cancelled" && "bg-warning/10 text-warning-strong",
        )}
      >
        {statusLabel[run.status]}
      </span>
      <span className="text-ink text-xs font-medium tabular-nums">{clock}</span>
      <span className="text-ink-muted text-2xs tabular-nums">{runMetaText(run)}</span>
      <span className="text-ink-muted text-2xs">
        {run.status === "failed"
          ? classifyModelTestError(run.error)
          : MODEL_TEST_KIND_LABELS[run.kind]}
      </span>
      <Button
        aria-label={`查看 ${clock} 的运行`}
        className="ml-auto h-auto px-2 py-1"
        disabled={generating}
        onClick={() => {
          onView(run);
        }}
        size="sm"
        variant="ghost"
      >
        <Eye className="size-3" data-icon="inline-start" />
        查看
      </Button>
      <Button
        className="h-auto px-2 py-1"
        disabled={generating}
        onClick={() => {
          onRetry(run);
        }}
        size="sm"
        variant="outline"
      >
        <RotateCcw className="size-3" data-icon="inline-start" />
        按此参数重跑
      </Button>
      {run.error !== null && (
        <p className="text-destructive text-2xs w-full leading-relaxed">{run.error}</p>
      )}
    </div>
    <div className="flex items-center gap-2">
      <Hint label={prompt}>
        <p className="text-ink-muted text-2xs min-w-0 flex-1 truncate">
          {prompt === "" ? "（无提示词）" : prompt}
        </p>
      </Hint>
      <Button
        aria-expanded={expanded}
        className="text-ink-fainter text-2xs h-auto shrink-0 px-1.5 py-0.5"
        onClick={onToggleExpand}
        size="sm"
        variant="ghost"
      >
        {expanded ? (
          <ChevronDown className="size-3" data-icon="inline-start" />
        ) : (
          <ChevronRight className="size-3" data-icon="inline-start" />
        )}
        {expanded ? "收起参数" : "展开参数"}
      </Button>
    </div>
    {expanded && <ParamTable runs={[run]} />}
  </li>
);

/** 运行记录工具条：范围切换与「清空」入口。 */
const RunHistoryToolbar = ({
  onClearClick,
  onScopeChange,
  runCount,
  scope,
}: {
  onClearClick: () => void;
  onScopeChange: ((scope: "all" | "current") => void) | undefined;
  runCount: number;
  scope: "all" | "current";
}) => (
  <div className="flex flex-wrap items-center gap-2">
    {onScopeChange !== undefined && (
      <div aria-label="运行记录范围" className="flex items-center gap-1" role="radiogroup">
        <SelectChip
          onClick={() => {
            onScopeChange("current");
          }}
          selected={scope === "current"}
          shape="pill"
        >
          当前模型
        </SelectChip>
        <SelectChip
          onClick={() => {
            onScopeChange("all");
          }}
          selected={scope === "all"}
          shape="pill"
        >
          全部模型
        </SelectChip>
      </div>
    )}
    <Button
      aria-label="清空运行记录"
      className="text-ink-muted ml-auto h-auto px-2 py-1"
      disabled={runCount === 0}
      onClick={onClearClick}
      size="sm"
      variant="ghost"
    >
      <Trash2 className="size-3.5" data-icon="inline-start" />
      清空
    </Button>
  </div>
);

/** 清空运行记录的二次确认条：明确删除范围与不可恢复。 */
const RunHistoryClearConfirm = ({
  onCancel,
  onConfirm,
  runCount,
  scope,
}: {
  onCancel: () => void;
  onConfirm: () => void;
  runCount: number;
  scope: "all" | "current";
}) => (
  <div
    className="border-destructive/30 bg-destructive/10 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2"
    role="alert"
  >
    <span className="text-xs leading-relaxed">
      将删除{scope === "all" ? "全部模型" : "当前模型"}的 {String(runCount)}{" "}
      条运行记录，且不可恢复。
    </span>
    <Button className="ml-auto" onClick={onConfirm} size="sm" type="button" variant="outline">
      确认清空
    </Button>
    <Button onClick={onCancel} size="sm" type="button" variant="ghost">
      取消
    </Button>
  </div>
);

/** 空范围占位：保留范围切换入口，当前模型为空时可一键查看全部模型。 */
const RunHistoryEmpty = ({
  onScopeChange,
  scope,
}: {
  onScopeChange: ((scope: "all" | "current") => void) | undefined;
  scope: "all" | "current";
}) => (
  <div className="border-border bg-surface-1 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-3">
    <p className="text-ink-soft text-xs" role="status">
      {scope === "current" ? "当前模型还没有运行记录。" : "还没有任何运行记录。"}
    </p>
    {scope === "current" && onScopeChange !== undefined && (
      <Button
        className="ml-auto"
        onClick={() => {
          onScopeChange("all");
        }}
        size="sm"
        type="button"
        variant="outline"
      >
        查看全部模型
      </Button>
    )}
  </div>
);

export const ModelTestRunHistory = ({
  generating,
  onClear,
  onRetry,
  onView,
  onScopeChange,
  runs,
  scope = "current",
  storageNotice = null,
}: {
  generating: boolean;
  onClear: () => void;
  onRetry: (run: ModelTestRun) => void;
  /** 运行记录范围切换（#5716）：不传 = 只显示当前模型（既有调用方不变）。 */
  onScopeChange?: (scope: "all" | "current") => void;
  /** 「查看该次运行」：把该次运行的参数 / 参考图 / 产物 / 结束状态载入界面（不发起新生成，#6576）。 */
  onView: (run: ModelTestRun) => void;
  runs: Array<ModelTestRun>;
  scope?: "all" | "current";
  /** 运行记录持久化提示（写入失败 / 体积淘汰 / 恢复时大图已省略）。 */
  storageNotice?: string | null;
}) => {
  const [selected, setSelected] = useState<Array<string>>([]);
  /* 行内「展开参数」：记录哪些运行展开了完整参数表（#6581）。 */
  const [expanded, setExpanded] = useState<Array<string>>([]);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const compared = useMemo(() => {
    const ids = new Set(selected);
    return selected.length === 2 ? runs.filter((run) => ids.has(run.id)).reverse() : [];
  }, [runs, selected]);
  const parameterKeys = useMemo(
    () =>
      unique(
        compared.flatMap((run) => [
          ...Object.keys(run.values).filter(isWorkshopInputType),
          ...Object.keys(run.nativeValues ?? {}),
          ...(run.chatParameters === undefined ? [] : CHAT_PARAMETER_KEYS),
        ]),
      ).sort(),
    [compared],
  );
  /* 每行的展示时刻在行数据里派生一次：列表带轮询刷新，逐行 new Date + Intl
   * 格式化会在每次父渲染重复一遍（#5290）。同一字符串同时喂给 aria-label 与显示文本。 */
  const rows = useMemo(
    () =>
      runs.map((run) => ({
        clock: formatClock(run.startedAt),
        prompt: run.inputMode === "native" ? "工作流原生 IO" : (run.values.prompt ?? "").trim(),
        run,
      })),
    [runs],
  );
  const changedCount = useMemo(() => {
    const first = compared[0];
    const second = compared[1];
    const changedParameters =
      first === undefined || second === undefined
        ? 0
        : parameterKeys.filter(
            (key) => (parameterValue(first, key) ?? "") !== (parameterValue(second, key) ?? ""),
          ).length;
    const referencesDiffer = !sameReferenceImages(first?.referenceImages, second?.referenceImages);
    return changedParameters + Number(referencesDiffer);
  }, [compared, parameterKeys]);
  const toggle = (id: string) => {
    setSelected((previous) =>
      previous.includes(id)
        ? previous.filter((item) => item !== id)
        : [...tailWindow(previous, 1), id],
    );
  };
  const toggleExpand = (id: string) => {
    setExpanded((previous) =>
      previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id],
    );
  };
  return (
    <CollapsiblePanel
      hint={`最近 ${String(runs.length)} 次`}
      icon={<History />}
      storageKey="workshop:model-test-runs-collapse:v1"
      title="运行记录"
    >
      <RunHistoryToolbar
        onClearClick={() => {
          setConfirmingClear(true);
        }}
        onScopeChange={onScopeChange}
        runCount={runs.length}
        scope={scope}
      />
      {storageNotice !== null && (
        <p
          className="border-warning/30 bg-warning/10 text-warning-strong rounded-lg border px-3 py-2 text-xs leading-relaxed"
          role="status"
        >
          {storageNotice}
        </p>
      )}
      {confirmingClear && runs.length > 0 && (
        <RunHistoryClearConfirm
          onCancel={() => {
            setConfirmingClear(false);
          }}
          onConfirm={() => {
            setConfirmingClear(false);
            setSelected([]);
            setExpanded([]);
            onClear();
          }}
          runCount={runs.length}
          scope={scope}
        />
      )}
      {runs.length === 0 ? (
        <RunHistoryEmpty onScopeChange={onScopeChange} scope={scope} />
      ) : (
        <>
          <p className="text-ink-soft text-2xs">勾选任意两次运行，可逐项对比参数与结果。</p>
          <ol className="flex flex-col gap-2">
            {rows.map(({ clock, prompt, run }) => (
              <RunHistoryRow
                clock={clock}
                expanded={expanded.includes(run.id)}
                generating={generating}
                key={run.id}
                onRetry={onRetry}
                onToggleExpand={() => {
                  toggleExpand(run.id);
                }}
                onToggleSelect={() => {
                  toggle(run.id);
                }}
                onView={onView}
                prompt={prompt}
                run={run}
                selected={selected.includes(run.id)}
              />
            ))}
          </ol>
          {compared.length === 2 && (
            <div className="border-border overflow-hidden rounded-lg border">
              <div className="bg-subtle px-3 py-2 text-xs font-semibold">
                A / B 参数对比 · {String(changedCount)} 项不同
              </div>
              {/* 先并排看两次运行的产物（图 / 视频带尺寸，对话给文本），再往下逐项比参数。 */}
              <div className="border-border grid grid-cols-2 gap-3 border-t p-3">
                {compared.map((run, index) => (
                  <div className="flex min-w-0 flex-col gap-1" key={run.id}>
                    <span className="text-ink-muted text-2xs font-medium">
                      {index === 0 ? "运行 A 结果" : "运行 B 结果"}
                    </span>
                    <RunResultPreview run={run} />
                  </div>
                ))}
              </div>
              <ParamTable runs={compared} />
            </div>
          )}
        </>
      )}
    </CollapsiblePanel>
  );
};
