"use client";

/* 「对比」页签里的对外参数差异视图（按模式）。
 *
 * 数据只来自服务端 `workflow.diff` 的 `metaDiff`（`workflow-meta-diff` 那份唯一元数据引擎）：
 * 连线变更（wiring）、逐口配置变更（io）、模式清单变更（modes）。本视图不再自算 diff，
 * 只把这些变更按当前模式渲染成：三态只读画布（原版 / 修改版 / 混合）+ 配置差异表 + 模式摘要。
 *
 * 画布需要原版侧的 io / paramMap 才能摆出卡片与连线（这些在详情层已有，不走 metaDiff）。
 * `WorkflowParamDiffSection` 是「对比」页签里那一整块（含折叠头），把画布引擎的懒加载与
 * 差异渲染都收在这里，页签本体只留一行调用。 */

import { lazy, Suspense, useMemo, useState, type Dispatch, type SetStateAction } from "react";

import { SelectChip } from "~/components/ui/select-chip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { Hint } from "~/components/ui/hint";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { modeLabel } from "../workflow-library-config";
import type { WorkflowDiffMeta } from "./WorkflowMetaChanges";
import type { WiringSlotChange } from "./WorkflowParamDiffCanvas";
import { ModePicker, ModesDiffNotice } from "./WorkflowParamDiffViewParts";

/* 只读画布下面挂着 @xyflow/react（重依赖）：懒分块，切到本节并展开时才下载。 */
const LazyWorkflowParamDiffCanvas = lazy(() =>
  import("./WorkflowParamDiffCanvas").then((m) => ({ default: m.WorkflowParamDiffCanvas })),
);

type Props = {
  compareLabel: string;
  metaDiff: WorkflowDiffMeta | null | undefined;
  selfDefaultMode: string | null;
  selfId?: string | undefined;
  selfIo: WorkflowIOMap | null | undefined;
  selfModes: ReadonlyArray<string>;
  selfName?: string | undefined;
  selfParamMap: unknown;
};

const FIELD_LABELS: Record<string, string> = {
  required: "必填",
  defaultValue: "默认值",
  visible: "可见性",
  seedMode: "控件后行为",
  label: "显示名",
  multiline: "多行",
  nodeId: "宿主节点",
  name: "端口名",
  type: "类型",
  kind: "端口种类",
  direction: "方向",
};

const OVERRIDE_FIELD_LABELS: Record<string, string> = {
  required: "必填",
  visible: "可见性",
  defaultValue: "默认值",
  seedMode: "控件后行为",
};

/** 配置项字段名 → 友好标签；非当前模式的覆盖层返回 null（跳过）。 */
function fieldLabelOf(field: string, mode: string | null): string | null {
  const override = /^modeOverrides\.(?<code>[^.]+)\.(?<inner>.+)$/.exec(field);
  if (override?.groups?.["code"] !== undefined && override.groups["inner"] !== undefined) {
    const code = override.groups["code"];
    const inner = override.groups["inner"];
    if (mode !== null && code !== mode) {
      return null;
    }
    const base = OVERRIDE_FIELD_LABELS[inner] ?? inner;
    return `${base} · ${modeLabel(code)}`;
  }
  return FIELD_LABELS[field] ?? field;
}

/** 值 → 可读文本（boolean 走是/否，null / 空走（无），其余原样 / JSON）。 */
function valueText(value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return "（无）";
  }
  if (typeof value === "boolean") {
    return value ? "是" : "否";
  }
  if (typeof value === "string") {
    return value;
  }
  try {
    return JSON.stringify(value);
  } catch {
    return "（复杂值）";
  }
}

/** 一格「原版 → 修改版」。 */
const DiffCell = ({ after, before }: { after: string; before: string }) => (
  <span className="flex items-center gap-1">
    <span className="text-ink-soft max-w-64 truncate font-mono">{before}</span>
    <span className="text-warning-strong shrink-0">→</span>
    <span className="text-ink-bright max-w-64 truncate font-mono">{after}</span>
  </span>
);

type ConfigRow = {
  after: string;
  before: string;
  fieldLabel: string;
  ioKey: string;
  title: string;
};

/** 配置差异表：一行一个「端口 × 变更字段」，直接映射 metaDiff.io 的字段级差异。 */
const ConfigTable = ({ rows }: { rows: Array<ConfigRow> }) => (
  <Table aria-label="参数配置差异" className="text-2xs">
    <TableHeader>
      <TableRow className="text-ink-faint hover:bg-transparent">
        <TableHead className="font-medium">参数</TableHead>
        <TableHead className="font-medium">配置项</TableHead>
        <TableHead className="font-medium">原版 → 修改版</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {rows.map((row, index) => (
        <TableRow
          data-testid={`param-diff-config-${row.ioKey}-${row.fieldLabel}`}
          key={`${row.ioKey}-${row.fieldLabel}-${String(index)}`}
        >
          <TableCell>
            <span className="text-ink-bright font-semibold">{row.title}</span>
            <Hint label={row.ioKey}>
              <span className="text-ink-fainter text-3xs block font-mono">{row.ioKey}</span>
            </Hint>
          </TableCell>
          <TableCell>
            <span className="text-ink-soft">{row.fieldLabel}</span>
          </TableCell>
          <TableCell>
            <DiffCell after={row.after} before={row.before} />
          </TableCell>
        </TableRow>
      ))}
    </TableBody>
  </Table>
);

function useParamDiffDerived(
  metaDiff: Props["metaDiff"],
  pickedMode: string | null,
  selfDefaultMode: string | null,
  selfModes: ReadonlyArray<string>,
) {
  /* 模式候选：self 模式清单 ∪ metaDiff.wiring 里出现过的模式；默认停在 self 默认模式。 */
  const candidates = useMemo(() => {
    const out: Array<string> = [];
    const seen = new Set<string>();
    const push = (code: string | null | undefined) => {
      if (code !== undefined && code !== null && code !== "" && !seen.has(code)) {
        seen.add(code);
        out.push(code);
      }
    };
    for (const code of selfModes) {
      push(code);
    }
    for (const change of metaDiff?.wiring ?? []) {
      push(change.mode);
    }
    push(selfDefaultMode);
    return out;
  }, [selfModes, metaDiff, selfDefaultMode]);

  const mode = useMemo(() => {
    if (pickedMode !== null && candidates.includes(pickedMode)) {
      return pickedMode;
    }
    if (selfDefaultMode !== null && candidates.includes(selfDefaultMode)) {
      return selfDefaultMode;
    }
    return candidates[0] ?? null;
  }, [pickedMode, candidates, selfDefaultMode]);

  /* 当前模式的连线变更表（namespace=source）。 */
  const wiringBySlot = useMemo<Map<string, WiringSlotChange>>(() => {
    const map = new Map<string, WiringSlotChange>();
    if (metaDiff === null || metaDiff === undefined || mode === null) {
      return map;
    }
    for (const change of metaDiff.wiring) {
      if (change.namespace !== "source" || change.mode !== mode) {
        continue;
      }
      const toKey = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
      map.set(change.slot, {
        after: toKey(change.after),
        before: toKey(change.before),
        kind: change.kind,
      });
    }
    return map;
  }, [metaDiff, mode]);

  /* 当前模式的配置差异（metaDiff.io 字段级，过滤到该模式相关字段）。 */
  const configRows = useMemo<Array<ConfigRow>>(() => {
    const rows: Array<ConfigRow> = [];
    if (metaDiff === null || metaDiff === undefined) {
      return rows;
    }
    for (const entry of metaDiff.io) {
      for (const field of entry.fields) {
        const label = fieldLabelOf(field.field, mode);
        if (label === null) {
          continue;
        }
        rows.push({
          after: valueText(field.after),
          before: valueText(field.before),
          fieldLabel: label,
          ioKey: entry.ioKey,
          title: entry.title,
        });
      }
    }
    return rows;
  }, [metaDiff, mode]);

  return { candidates, configRows, mode, wiringBySlot };
}

function modesDiffPresent(modesChange: WorkflowDiffMeta["modes"]): boolean {
  return (
    modesChange.added.length > 0 ||
    modesChange.removed.length > 0 ||
    modesChange.reordered ||
    modesChange.defaultBefore !== modesChange.defaultAfter
  );
}

const CanvasSection = ({
  canvasView,
  compareLabel,
  mode,
  onCanvasViewChange,
  selfId,
  selfIo,
  selfName,
  selfParamMap,
  wiringBySlot,
}: {
  canvasView: "mixed" | "self" | "target";
  compareLabel: string;
  mode: string | null;
  onCanvasViewChange: Dispatch<SetStateAction<"mixed" | "self" | "target">>;
  selfId: string | undefined;
  selfIo: WorkflowIOMap | null | undefined;
  selfName: string | undefined;
  selfParamMap: unknown;
  wiringBySlot: Map<string, WiringSlotChange>;
}) => {
  const hasSelf = selfId !== undefined && selfId !== "";
  return (
    <>
      {hasSelf && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-ink-faint text-xs font-medium">画布</span>
          <div aria-label="画布显示状态" className="flex flex-wrap gap-2" role="radiogroup">
            {(
              [
                ["self", "原版"],
                ["target", "修改版"],
                ["mixed", "混合"],
              ] as const
            ).map(([value, label]) => (
              <SelectChip
                key={value}
                onClick={() => {
                  onCanvasViewChange(value);
                }}
                selected={canvasView === value}
                shape="pill"
              >
                {label}
              </SelectChip>
            ))}
          </div>
          <span className="text-ink-fainter text-3xs">
            {canvasView === "self"
              ? "仅原版（当前行）的对外参数连线"
              : canvasView === "target"
                ? "仅修改版（对比目标）的对外参数连线"
                : "原版连线按差异染色；改动 / 新增的口再叠一条绿色虚线指向新落点"}
          </span>
        </div>
      )}

      {hasSelf && mode !== null && (
        <Suspense
          fallback={
            <div className="border-border-subtle text-ink-faint flex h-130 w-full items-center justify-center rounded-xl border text-xs">
              加载对外参数画布…
            </div>
          }
        >
          <LazyWorkflowParamDiffCanvas
            io={selfIo}
            mode={mode}
            paramMap={selfParamMap}
            view={canvasView}
            wiringBySlot={wiringBySlot}
            workflowName={canvasView === "target" ? compareLabel : (selfName ?? "工作流")}
          />
        </Suspense>
      )}
    </>
  );
};

export const WorkflowParamDiffView = ({
  compareLabel,
  metaDiff,
  selfDefaultMode,
  selfId,
  selfIo,
  selfModes,
  selfName,
  selfParamMap,
}: Props) => {
  const [pickedMode, setPickedMode] = useState<string | null>(null);
  const [canvasView, setCanvasView] = useState<"mixed" | "self" | "target">("mixed");
  const { candidates, configRows, mode, wiringBySlot } = useParamDiffDerived(
    metaDiff,
    pickedMode,
    selfDefaultMode,
    selfModes,
  );

  if (metaDiff === null || metaDiff === undefined) {
    return (
      <p className="text-ink-muted text-xs" role="status">
        对比目标（{compareLabel}）没有可比的对外参数元数据——磁盘当前内容只带 RAW 原件， 不含作者连线
        / 模式 / 逐口配置。
      </p>
    );
  }
  if (candidates.length === 0) {
    return (
      <p className="text-ink-muted text-xs" role="status">
        两侧都还没有配置模式，对外参数落点必须归属一个模式才能对比。请先在「编辑对外参数」配置模式。
      </p>
    );
  }

  const modesChange = metaDiff.modes;
  const hasModesDiff = modesDiffPresent(modesChange);
  const wiringCount = wiringBySlot.size;

  return (
    <div className="flex flex-col gap-3">
      <ModePicker
        candidates={candidates}
        configCount={configRows.length}
        mode={mode}
        onPick={setPickedMode}
        wiringCount={wiringCount}
      />

      {hasModesDiff && <ModesDiffNotice modesChange={modesChange} />}

      <CanvasSection
        canvasView={canvasView}
        compareLabel={compareLabel}
        mode={mode}
        onCanvasViewChange={setCanvasView}
        selfId={selfId}
        selfIo={selfIo}
        selfName={selfName}
        selfParamMap={selfParamMap}
        wiringBySlot={wiringBySlot}
      />

      {wiringCount === 0 && configRows.length === 0 && !hasModesDiff ? (
        <p className="text-ink-faint text-xs" role="status">
          该模式下两侧对外参数一致（连线落点、必填 / 可见、模式默认值均无差异）。
        </p>
      ) : (
        configRows.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <p className="text-ink-faint text-2xs font-medium">
              参数配置（必填 / 可见 / 模式默认值）
            </p>
            <ConfigTable rows={configRows} />
          </div>
        )
      )}
    </div>
  );
};
