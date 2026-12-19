"use client";

/* 「对比」页签里的对外参数差异视图（按模式）。
 *
 * 现有对比只比 RAW 节点，看不出「对外参数」这一层：某个对外参数在这个模式落到哪一行、
 * 必填没必填、可见不可见、模式默认值是多少。这里把两侧（self = 当前行，target = 选定
 * 的同名变体）的 `workflowIO` + `paramMap` 按模式逐口对比，用与「编辑对外参数」同一套
 * 卡片视觉（分类色点 + 名字 + 契约 id + 类型芯片）把差异标出来——连线落点用「self → target」
 * 的箭头表达（显示宿主行的友好名，ioKey 悬停可查），必填 / 可见 / 模式默认值各占一行、
 * 前后两档对齐。差异一律高亮，一致的弱化成中性。
 *
 * 纯展示：差异由 `~/lib/workflow/workflow-param-diff` 的纯函数算好，本组件只渲染。 */

import { lazy, Suspense, useMemo, useState } from "react";

import { SelectMenu } from "~/components/ui/select-menu";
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
import {
  collectCompareModes,
  diffParamsForMode,
  pickDefaultCompareMode,
  type ParamConfigDiff,
  type ParamConfigSide,
  type ParamWiringDiff,
  type WiringKind,
  type WiringState,
} from "~/lib/workflow/workflow-param-diff";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { paramClassStyle } from "../workflow-param-mapping-ui";
import { modeLabel } from "../workflow-library-config";

/* 只读画布下面挂着 @xyflow/react（重依赖）：懒分块，切到「对外参数对比」并展开时才下载，
 * 不把画布引擎拖进「对比」这个轻页签的静态图（与 DetailBody 对预览的处理同口径）。 */
const LazyWorkflowParamDiffCanvas = lazy(() =>
  import("./workflow-param-diff-canvas").then((m) => ({ default: m.WorkflowParamDiffCanvas })),
);

type Props = {
  /** 对比目标的展示名（用于「与谁对比」一句话）。 */
  compareLabel: string;
  /** 服务端 `workflow.diff` 带回的两侧配置；缺省 / target 为 null 时整块给说明。 */
  paramConfig: { self: ParamConfigSide; target: ParamConfigSide | null } | null | undefined;
  selfId?: string;
  /** self 侧工作流 id / 名（只读画布宿主卡片标题用）。 */
  selfName?: string;
};

/** 连线差异的徽标措辞与配色（站在 self → target 的方向读）。 */
const WIRING_BADGE: Record<"added" | "changed" | "removed", { className: string; label: string }> =
  {
    added: {
      className: "border-success-strong/30 bg-success/10 text-success-strong",
      label: "目标新增",
    },
    changed: {
      className: "border-warning-strong/30 bg-warning/10 text-warning-strong",
      label: "落点改动",
    },
    removed: {
      className: "border-destructive/30 bg-destructive/10 text-destructive",
      label: "目标删除",
    },
  };

/** 一侧落点是否「真的连到了一行」（未连 / 断开都算没有）。 */
function isWired(state: WiringState): boolean {
  return state === "wired";
}

/** 第一个非空串（label 撞名 / 缺名时的回退链）。 */
function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    if (value !== undefined && value !== "") {
      return value;
    }
  }
  return undefined;
}

/** 落点 ioKey → 宿主行的友好显示名（作者业务名 → pin 名 → ioKey 兜底）。 */
function hostRowName(io: WorkflowIOMap | null | undefined, ioKey: string | null): string {
  if (ioKey === null) {
    return "";
  }
  const entry = io?.[ioKey];
  if (!entry) {
    return ioKey;
  }
  return firstNonEmpty(entry.label?.trim(), entry.name) ?? ioKey;
}

/** 落点 ioKey → 悬停说明（完整 ioKey + 宿主节点标题，端口名 / 节点改版时回查）。 */
function hostRowTitle(io: WorkflowIOMap | null | undefined, ioKey: string | null): string {
  if (ioKey === null) {
    return "";
  }
  const nodeTitle = io?.[ioKey]?.nodeTitle;
  return nodeTitle !== undefined && nodeTitle !== "" ? `${ioKey} · ${nodeTitle}` : ioKey;
}

/** 一侧落点的一句话显示（连到 → 友好名；断开 / 未连 → 状态词）。 */
function wiringText(
  state: WiringState,
  ioKey: string | null,
  io: WorkflowIOMap | null | undefined,
): string {
  if (state === "wired") {
    return hostRowName(io, ioKey);
  }
  if (state === "disconnected") {
    return "显式断开";
  }
  return "未连线";
}

const DiffBadge = ({ kind }: { kind: WiringKind }) => {
  if (kind === "same") {
    return (
      <span className="border-border-strong text-ink-faint text-3xs rounded-full border px-1.5 py-0.5">
        一致
      </span>
    );
  }
  if (kind === "none") {
    return null;
  }
  const badge = WIRING_BADGE[kind];
  return (
    <span className={`text-3xs rounded-full border px-1.5 py-0.5 font-medium ${badge.className}`}>
      {badge.label}
    </span>
  );
};

/** 落点芯片：友好名为主，ioKey 悬停可查；未连 / 断开走弱化色。 */
const TargetChip = ({
  state,
  ioKey,
  io,
}: {
  io: WorkflowIOMap | null | undefined;
  ioKey: string | null;
  state: WiringState;
}) => {
  const text = wiringText(state, ioKey, io);
  if (!isWired(state)) {
    return <span className="text-ink-fainter text-2xs">{text}</span>;
  }
  return (
    <Hint label={hostRowTitle(io, ioKey)}>
      <span className="bg-subtle text-ink-soft text-2xs max-w-56 truncate rounded px-1.5 py-0.5 font-mono">
        {text}
      </span>
    </Hint>
  );
};

/** 一行连线差异：分类色点 + 名字 + 契约 id + 徽标，下面「self 落点 → target 落点」。 */
const WiringRow = ({
  item,
  ioSelf,
  ioTarget,
}: {
  ioSelf: WorkflowIOMap | null | undefined;
  ioTarget: WorkflowIOMap | null | undefined;
  item: ParamWiringDiff;
}) => {
  const style = paramClassStyle(item.cls);
  const arrowClass =
    item.kind === "added"
      ? "text-success-strong"
      : item.kind === "removed"
        ? "text-destructive"
        : item.kind === "changed"
          ? "text-warning-strong"
          : "text-ink-faint";
  return (
    <div
      className="border-border-subtle flex flex-col gap-1 rounded-lg border px-2.5 py-2"
      data-testid={`param-diff-wiring-${item.entryId}`}
    >
      <div className="flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="size-1.5 shrink-0 rounded-full"
          style={{ background: style.color, boxShadow: `0 0 6px ${style.color}` }}
        />
        <span className="text-ink-bright text-2xs min-w-0 flex-1 truncate font-semibold">
          {item.label}
          <span className="text-ink-faint text-3xs ml-1 font-mono font-normal">{item.entryId}</span>
        </span>
        <DiffBadge kind={item.kind} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <TargetChip io={ioSelf} ioKey={item.selfIoKey} state={item.self} />
        <span className={arrowClass}>→</span>
        <TargetChip io={ioTarget} ioKey={item.targetIoKey} state={item.target} />
      </div>
    </div>
  );
};

/** 配置差异表格里的一格：变了就「原版 → 修改版」并高亮箭头，没变就单值弱化。 */
const DiffCell = ({
  changed,
  self,
  target,
}: {
  changed: boolean;
  self: string;
  target: string;
}) => {
  if (!changed) {
    return <span className="text-ink-fainter">{self}</span>;
  }
  return (
    <span className="flex items-center gap-1">
      <span className="text-ink-soft">{self}</span>
      <span className="text-warning-strong shrink-0">→</span>
      <span className="text-ink-bright">{target}</span>
    </span>
  );
};

/** 参数配置差异表：一行一个有差异的端口，必填 / 可见 / 模式默认值各占一列，
 *  变了的格子标「原版 → 修改版」，没变的单值弱化 —— 比卡片行更好横向对齐比较。 */
const ConfigTable = ({ items }: { items: Array<ParamConfigDiff> }) => {
  const style = paramClassStyle("other");
  return (
    <Table aria-label="参数配置差异" className="text-2xs">
      <TableHeader>
        <TableRow className="text-ink-faint hover:bg-transparent">
          <TableHead className="font-medium">参数</TableHead>
          <TableHead className="font-medium">必填</TableHead>
          <TableHead className="font-medium">可见</TableHead>
          <TableHead className="font-medium">模式默认值</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow data-testid={`param-diff-config-${item.ioKey}`} key={item.ioKey}>
            <TableCell>
              <div className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full"
                  style={{ background: style.color }}
                />
                <span className="text-ink-bright min-w-0 truncate font-semibold">{item.label}</span>
                <span
                  className="text-4xs shrink-0 rounded px-1 font-mono leading-3.5"
                  style={{
                    color: style.color,
                    background: `${style.color}1f`,
                    border: `1px solid ${style.color}44`,
                  }}
                >
                  {item.pinType}
                </span>
              </div>
              <span className="text-ink-fainter text-3xs block font-mono">{item.ioKey}</span>
            </TableCell>
            <TableCell>
              <DiffCell
                changed={item.required.changed}
                self={item.required.self ? "是" : "否"}
                target={item.required.target ? "是" : "否"}
              />
            </TableCell>
            <TableCell>
              <DiffCell
                changed={item.visible.changed}
                self={item.visible.self ? "显示" : "隐藏"}
                target={item.visible.target ? "显示" : "隐藏"}
              />
            </TableCell>
            <TableCell>
              <DiffCell
                changed={item.defaultValue.changed}
                self={item.defaultValue.self === "" ? "（无）" : item.defaultValue.self}
                target={item.defaultValue.target === "" ? "（无）" : item.defaultValue.target}
              />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};

export const WorkflowParamDiffView = ({ paramConfig, compareLabel, selfName, selfId }: Props) => {
  const [pickedMode, setPickedMode] = useState<string | null>(null);
  /* 画布显示状态：原版（self 连线）/ 修改版（target 连线）/ 混合（原版连线 + 差异高亮）。 */
  const [canvasView, setCanvasView] = useState<"mixed" | "self" | "target">("mixed");

  const targetSide = paramConfig?.target ?? null;

  const candidates = useMemo(
    () => (paramConfig && targetSide ? collectCompareModes(paramConfig.self, targetSide) : []),
    [paramConfig, targetSide],
  );

  const mode = useMemo(
    () =>
      pickedMode !== null && candidates.includes(pickedMode)
        ? pickedMode
        : paramConfig
          ? pickDefaultCompareMode(paramConfig.self, candidates)
          : null,
    [pickedMode, candidates, paramConfig],
  );

  const diff = useMemo(
    () =>
      paramConfig && targetSide && mode !== null
        ? diffParamsForMode(paramConfig.self, targetSide, mode)
        : null,
    [paramConfig, targetSide, mode],
  );

  if (!paramConfig) {
    return (
      <p className="text-ink-faint text-xs" role="status">
        正在读取对外参数配置…
      </p>
    );
  }
  if (targetSide === null) {
    return (
      <p className="text-ink-muted text-xs" role="status">
        对比目标（{compareLabel}）没有可比对的对外参数配置——磁盘当前内容只带 RAW 原件， 不含作者连线
        / 对外 IO，无法按模式对比对外参数。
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

  const wiringRows = diff === null ? [] : diff.wiring.filter((item) => item.kind !== "none");
  const changedWiring = diff === null ? 0 : diff.changedWiringCount;
  const changedConfig = diff === null ? 0 : diff.changedConfigCount;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-ink-faint text-xs font-medium">模式</span>
        <SelectMenu
          autoFitFromOptions={false}
          className="border-border-strong text-2xs h-auto bg-transparent! px-2 py-0.5"
          labels={Object.fromEntries(candidates.map((code) => [code, modeLabel(code)]))}
          onChange={setPickedMode}
          options={candidates}
          popoverMinWidth={150}
          value={mode ?? ""}
        />
        <span className="text-ink-faint text-2xs ml-auto tabular-nums">
          连线差异 {changedWiring} · 配置差异 {changedConfig}
        </span>
      </div>

      {/* 画布显示状态切换：原版 / 修改版各看单侧真实连线，混合看原版连线 + 差异高亮。
          混合态下 self 的线按它与目标的差异染色，所以「改动」的线只画 self 那一端；
          想看目标实际连到哪一行（如 提示词→启用增强），切到「修改版」。 */}
      {selfId !== undefined && selfId !== "" && (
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
                  setCanvasView(value);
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

      {/* 只读画布：三列 React Flow 原样呈现所选侧的对外参数 → 宿主行连线。混合态叠加差异
          徽标与连线染色；宿主卡片标题取所显示那一侧的名字。 */}
      {diff !== null && selfId !== undefined && selfId !== "" && (
        <Suspense
          fallback={
            <div className="border-border-subtle text-ink-faint flex h-130 w-full items-center justify-center rounded-xl border text-xs">
              加载对外参数画布…
            </div>
          }
        >
          <LazyWorkflowParamDiffCanvas
            diff={canvasView === "mixed" ? diff : null}
            mode={mode}
            self={paramConfig.self}
            target={targetSide}
            view={canvasView}
            workflowId={selfId}
            workflowName={canvasView === "target" ? compareLabel : (selfName ?? "工作流")}
          />
        </Suspense>
      )}

      {changedWiring === 0 && changedConfig === 0 ? (
        <p className="text-ink-faint text-xs" role="status">
          该模式下两侧对外参数一致（连线落点、必填 / 可见、模式默认值均无差异）。
        </p>
      ) : (
        <>
          {wiringRows.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <p className="text-ink-faint text-2xs font-medium">对外参数连线（落点）</p>
              {wiringRows.map((item) => (
                <WiringRow
                  ioSelf={paramConfig.self.io}
                  ioTarget={targetSide.io}
                  item={item}
                  key={item.entryId}
                />
              ))}
            </div>
          )}
          {diff !== null && diff.config.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <p className="text-ink-faint text-2xs font-medium">
                参数配置（必填 / 可见 / 模式默认值）
              </p>
              <ConfigTable items={diff.config} />
            </div>
          )}
        </>
      )}
    </div>
  );
};
