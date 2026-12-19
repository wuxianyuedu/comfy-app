"use client";

/* 「对比」页签里嵌入的只读对外参数画布：复用「编辑对外参数」那套三列 React Flow
 * （WorkflowLibraryCanvas + 卡片列 + 宿主卡片 + 连线），但**只读**（不可拖线 / 删线）。
 *
 * 三态：
 *  · self  —— 只画原版（当前行）的连线，无差异标注。
 *  · target —— 只画修改版（对比目标）的连线，宿主卡片显示目标名。
 *  · mixed —— 画原版连线并按差异染色（改动琥珀 / 删除红 / 新增绿），卡片头挂差异徽标；
 *            对「落点改动 / 目标新增」的口，再叠一条**绿色虚线**指向目标侧的新落点，
 *            让「新落点在哪」在混合图里直接可见。
 *
 * 与 `WorkflowCanvasNodePreview` 的区别：本组件不接生成 / 模式契约 / 参考图数组那一堆
 * 编排 hook，只用纯派生喂画布，因此可在无 tRPC Provider 的环境（Storybook / 单测）渲染。 */

import { useMemo } from "react";

import type { WorkflowIOMap } from "~/components/studio/workflow-io";
import { inferGroups, splitWorkflowIO } from "~/components/studio/workflow-io";
import { PortHandle } from "~/components/studio/workflow-form/WorkflowPortHandle";
import { isPlainRecord } from "~/lib/is-record";
import {
  deriveLibraryOutputCards,
  deriveLibraryParamCards,
  type ParamCardWire,
} from "../workflow-library-param-cards";
import { WorkflowLibraryCanvas } from "../WorkflowLibraryCanvas";
import { LibraryHostCard } from "../LibraryHostCard";
import type {
  ParamConfigSide,
  ParamModeDiff,
  WiringKind,
} from "~/lib/workflow/workflow-param-diff";

type Props = {
  /** 混合态的差异；self / target 单侧态传 null（不叠标注）。 */
  diff: ParamModeDiff | null;
  /** 生效模式。 */
  mode: string | null;
  /** 当前行（原版）侧配置。 */
  self: ParamConfigSide;
  /** 对比目标侧配置（混合态叠新落点线、修改版整幅渲染都读它）。 */
  target: ParamConfigSide;
  /** 画布显示状态。 */
  view: "mixed" | "self" | "target";
  workflowId: string;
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

/** 收窄 paramMap（库列是 JSON / unknown，只有对象形态才交给派生）。 */
function asParamMap(value: unknown): Record<string, unknown> | null {
  return isPlainRecord(value) ? value : null;
}

export const WorkflowParamDiffCanvas = ({
  target,
  view,
  self,
  diff,
  mode,
  workflowName,
}: Props) => {
  const side = view === "target" ? target : self;

  /* 混合态宿主卡片要能落「目标新落点」那一行，所以宿主行取 self ∪ target 的输入端口并集；
   * 单侧态只渲染那一侧的端口。 */
  const hostIo = useMemo<WorkflowIOMap | null>(() => {
    if (view !== "mixed") {
      return side.io ?? null;
    }
    const merged: WorkflowIOMap = { ...self.io };
    for (const [ioKey, entry] of Object.entries(target.io ?? {})) {
      if (entry.direction === "input" && !merged[ioKey]) {
        merged[ioKey] = entry;
      }
    }
    return merged;
  }, [view, side.io, self.io, target.io]);

  const { inputs, outputs, widgetInputs } = useMemo(() => splitWorkflowIO(hostIo), [hostIo]);
  const groupedKeys = useMemo(() => inferGroups(widgetInputs).groupedKeys, [widgetInputs]);

  const diffBadgeById = useMemo<Record<string, WiringKind> | undefined>(() => {
    if (diff === null) {
      return undefined;
    }
    const map: Record<string, WiringKind> = {};
    for (const item of diff.wiring) {
      map[item.entryId] = item.kind;
    }
    return map;
  }, [diff]);

  const paramCards = useMemo(() => {
    const base = deriveLibraryParamCards({
      groupedKeys,
      io: side.io,
      mode,
      paramMap: asParamMap(side.paramMap),
    });
    if (diffBadgeById === undefined) {
      return base;
    }
    /* self 侧连线按差异染色。 */
    const selfWires: Array<ParamCardWire> = base.wires.map((wire) => ({
      ...wire,
      variant: "self",
      diffKind: diffBadgeById[wire.entryId],
    }));
    /* 混合态：改动 / 新增的口，叠一条目标侧新落点的虚线（仅当那一行在宿主里画得出来）。 */
    const overlay: Array<ParamCardWire> = [];
    if (view === "mixed") {
      const targetCards = deriveLibraryParamCards({
        groupedKeys,
        io: target.io,
        mode,
        paramMap: asParamMap(target.paramMap),
      });
      const targetWireByKey = new Map<string, ParamCardWire>();
      for (const wire of targetCards.wires) {
        targetWireByKey.set(`${wire.entryId}|${wire.handleId}`, wire);
      }
      for (const wire of base.wires) {
        const kind = diffBadgeById[wire.entryId];
        if (kind !== "changed" && kind !== "added") {
          continue;
        }
        const twin = targetWireByKey.get(`${wire.entryId}|${wire.handleId}`);
        if (twin === undefined || hostIo?.[twin.targetIoKey] === undefined) {
          continue;
        }
        overlay.push({ ...twin, variant: "target", dashed: true, diffKind: "added" });
      }
    }
    return { ...base, diffBadgeById, wires: [...selfWires, ...overlay] };
  }, [
    groupedKeys,
    side.io,
    side.paramMap,
    mode,
    diffBadgeById,
    view,
    target.io,
    target.paramMap,
    hostIo,
  ]);

  const outputCards = useMemo(
    () => deriveLibraryOutputCards({ io: side.io, mode, paramMap: asParamMap(side.paramMap) }),
    [side.io, side.paramMap, mode],
  );

  const host = (
    <LibraryHostCard
      form={<HostInputRows io={hostIo} />}
      inputs={inputs}
      outputs={outputs}
      workflowName={workflowName}
    />
  );

  return (
    <div className="h-130 w-full">
      <WorkflowLibraryCanvas
        canWire={false}
        entries={paramCards.entries}
        hideSideColumns={mode === null}
        host={host}
        io={hostIo}
        onResetOutput={noop}
        onResetParam={noop}
        onSelectOutput={noop}
        onSelectParam={noop}
        outputCards={outputCards}
        paramCards={paramCards}
        selectedEntryId={null}
        selectedOutputId={null}
      />
    </div>
  );
};
