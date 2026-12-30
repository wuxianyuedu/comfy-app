"use client";

/* 「对比」页签里嵌入的只读对外参数画布：复用「编辑对外参数」那套三列 React Flow
 * （WorkflowLibraryCanvas + 卡片列 + 宿主卡片 + 连线），但**只读**（不可拖线 / 删线）。
 *
 * 差异来自服务端 `workflow.diff` 的 `metaDiff`（`workflow-meta-diff` 那份**唯一**元数据
 * 引擎）：本组件不再自算 diff，只把「当前模式下的连线变更」(`wiringBySlot`) 叠到 self 侧
 * 画布上。三态：
 *  · self  —— 只画原版连线，无标注。
 *  · target —— 用 self 连线 + 变更表还原目标侧连线（改→新落点、删→断、增→补线）。
 *  · mixed —— 原版连线按差异染色（改动琥珀 / 删除红 / 新增绿），改动 / 新增再叠绿色虚线指向新落点。
 *
 * 只用纯派生喂画布（不接生成 / 契约 hook），可在无 tRPC Provider 环境（Storybook / 单测）渲染。 */

import { useMemo } from "react";

import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import { inferGroups, splitWorkflowIO } from "~/components/studio/workflow/workflow-io";
import { PortHandle } from "~/components/studio/workflow-form/WorkflowPortHandle";
import { isPlainRecord } from "~/lib/is-record";
import {
  deriveLibraryOutputCards,
  deriveLibraryParamCards,
  type ParamCardWire,
  type WiringKind,
} from "../workflow-library-param-cards";
import { WorkflowLibraryCanvas } from "../WorkflowLibraryCanvas";
import { LibraryHostCard } from "../LibraryHostCard";

/** 某模式下、某个对外参数（slot = 条目 id）的连线变更。 */
export type WiringSlotChange = {
  after: string | null;
  before: string | null;
  kind: WiringKind;
};

type Props = {
  io: WorkflowIOMap | null | undefined;
  /** 生效模式。 */
  mode: string | null;
  /** 原版（self）侧 paramMap。 */
  paramMap: unknown;
  /** 画布显示状态。 */
  view: "mixed" | "self" | "target";
  /** 当前模式下的连线变更表（slot → 变更），来自 metaDiff.wiring 过滤 namespace=source。 */
  wiringBySlot: ReadonlyMap<string, WiringSlotChange>;
  workflowName: string;
};

const noop = () => undefined;

/** 最小宿主表单：每个对外输入端口一行，挂一颗 target 端点（画布据此量线）。 */
const HostInputRows = ({ io }: { io: WorkflowIOMap | null | undefined }) => {
  const { inputs } = splitWorkflowIO(io);
  if (inputs.length === 0) {
    return <p className="text-ink-fainter text-2xs px-3 py-2">这份工作流没有对外输入端口。</p>;
  }
  return (
    <div className="flex flex-col">
      {inputs.map((entry) => {
        const trimmed = entry.label?.trim();
        const label = trimmed !== undefined && trimmed !== "" ? trimmed : entry.name;
        return (
          <div
            className="text-ink-soft text-2xs relative flex items-center gap-1.5 px-3"
            key={entry.ioKey}
            style={{ height: 26 }}
          >
            <PortHandle dir="in" id={entry.ioKey} type={entry.type} />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <span className="text-ink-faint font-mono">{entry.type?.toUpperCase() ?? "*"}</span>
          </div>
        );
      })}
    </div>
  );
};

function asParamMap(value: unknown): Record<string, unknown> | null {
  return isPlainRecord(value) ? value : null;
}

export const WorkflowParamDiffCanvas = ({
  wiringBySlot,
  io,
  paramMap,
  mode,
  view,
  workflowName,
}: Props) => {
  const { widgetInputs } = useMemo(() => splitWorkflowIO(io), [io]);
  const groupedKeys = useMemo(() => inferGroups(widgetInputs).groupedKeys, [widgetInputs]);
  const paramMapRecord = useMemo(() => asParamMap(paramMap), [paramMap]);

  /* 混合 / 修改态宿主卡片要能落「新落点」那一行，宿主行取 self ∪ 变更后落点 ioKey 并集。 */
  const hostIo = useMemo<WorkflowIOMap | null>(() => {
    const base: WorkflowIOMap = { ...io };
    if (view !== "self") {
      for (const change of wiringBySlot.values()) {
        const key = view === "target" ? change.after : change.after;
        if (typeof key === "string" && key !== "" && base[key] === undefined) {
          const src = io?.[key];
          if (src) {
            base[key] = src;
          }
        }
      }
    }
    return base;
  }, [io, view, wiringBySlot]);

  const hostRows = useMemo(() => splitWorkflowIO(hostIo), [hostIo]);

  const paramCards = useMemo(() => {
    const base = deriveLibraryParamCards({ groupedKeys, io, mode, paramMap: paramMapRecord });
    if (view === "self") {
      return base;
    }
    /* 差异档表：self 有线的口按变更染色；target 侧「新增」的口（self 无线）补一张卡的徽标。 */
    const diffBadgeById: Record<string, WiringKind> = {};
    for (const entry of base.entries) {
      const change = wiringBySlot.get(entry.id);
      if (change !== undefined) {
        diffBadgeById[entry.id] = change.kind;
      } else if (base.resolved[entry.id] !== undefined && base.resolved[entry.id] !== null) {
        diffBadgeById[entry.id] = "same";
      }
    }
    /* self 侧连线（染色）。 */
    const selfWires: Array<ParamCardWire> = base.wires.map((wire) => ({
      ...wire,
      variant: "self",
      diffKind: diffBadgeById[wire.entryId],
    }));
    /* 修改态：用变更表把落点换成目标侧的 after（删 / 断 → 不画）。 */
    if (view === "target") {
      const wires: Array<ParamCardWire> = [];
      for (const wire of base.wires) {
        const change = wiringBySlot.get(wire.entryId);
        const landing = change === undefined ? wire.targetIoKey : change.after;
        if (landing === null || landing === "") {
          continue;
        }
        wires.push({ ...wire, targetIoKey: landing, variant: "self", diffKind: undefined });
      }
      /* 目标新增、self 没画的口：补一条线。 */
      for (const [slot, change] of wiringBySlot) {
        if (change.kind === "added" && change.after !== null && change.after !== "") {
          wires.push({
            entryId: slot,
            handleId: slot,
            targetIoKey: change.after,
            grouped: false,
            variant: "self",
          });
        }
      }
      return { ...base, diffBadgeById, wires };
    }
    /* 混合态：self 线 + 改动 / 新增的口叠一条绿色虚线指向新落点。 */
    const overlay: Array<ParamCardWire> = [];
    for (const [slot, change] of wiringBySlot) {
      if (
        (change.kind === "changed" || change.kind === "added") &&
        change.after !== null &&
        change.after !== "" &&
        hostIo?.[change.after] !== undefined
      ) {
        overlay.push({
          entryId: slot,
          handleId: slot,
          targetIoKey: change.after,
          grouped: false,
          variant: "target",
          dashed: true,
          diffKind: "added",
        });
      }
    }
    return { ...base, diffBadgeById, wires: [...selfWires, ...overlay] };
  }, [groupedKeys, io, mode, paramMapRecord, view, wiringBySlot, hostIo]);

  const outputCards = useMemo(
    () => deriveLibraryOutputCards({ io, mode, paramMap: paramMapRecord }),
    [io, mode, paramMapRecord],
  );

  const host = (
    <LibraryHostCard
      form={<HostInputRows io={hostIo} />}
      inputs={hostRows.inputs}
      outputs={hostRows.outputs}
      workflowName={workflowName}
    />
  );

  return (
    <div className="h-130 w-full">
      <WorkflowLibraryCanvas
        actions={{
          onResetOutput: noop,
          onResetParam: noop,
          onSelectOutput: noop,
          onSelectParam: noop,
        }}
        data={{
          entries: paramCards.entries,
          host,
          io: hostIo,
          outputCards,
          paramCards,
        }}
        view={{
          canWire: false,
          hideSideColumns: mode === null,
          selectedEntryId: null,
          selectedOutputId: null,
        }}
      />
    </div>
  );
};
