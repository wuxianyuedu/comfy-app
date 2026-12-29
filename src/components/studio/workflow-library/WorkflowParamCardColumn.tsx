"use client";

/* 工作流库「画布节点」预览左侧的对外参数卡片列：每个对外参数一张卡片（视觉本体
 * 复用 workflow-editor/WorkflowParamCard）。一个口一颗圆点，尺寸卡每个形态一行
 * 一颗点。卡片可连线（ISSUE #355）：拖圆点到宿主某一行即改落点，卡片头 ↺ 撤销。
 * 端点由消费方注入 `<Handle>`（ISSUE #529），「能不能连」由画布判，卡片列不碰
 * React Flow。卡片说「由哪些端口组成」，表单行说「填什么值」，不重复表达。 */

import {
  paramOutputPorts,
  sizeGroupIds,
  sizeSubLabel,
  sizeSubTypeDisplay,
  SIZE_SUB_IDS,
  type ParamEntry,
  type ParamOutputPort,
} from "~/lib/workflow/workflow-param-mapping";
import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import { exposedParamDisplayLabel } from "~/lib/workflow/workflow-exposed-params";
import {
  preferredSizeSourceFor,
  sizeSourceNote,
  sizeSourceSwitchLabel,
  type SizeSource,
} from "~/lib/workflow/workflow-size-source";
import { useMemo, type ReactNode } from "react";
import { Switch } from "~/components/ui/switch";
import { FieldLabel } from "~/components/ui/field";

import { WorkflowParamCard } from "../workflow-editor/WorkflowParamCardCompat";
import { paramClassStyle } from "./workflow-param-mapping-ui";
import type { WiringKind } from "./workflow-library-param-cards";
import { ContractRequiredBadge } from "~/components/workshop/mode-contract/ContractRequiredBadge";

/** 卡片宽度：与项目画布节点同宽，两列并排时仍放得下。 */
const CARD_WIDTH = 220;

/** 必填口没落点的缺件徽标（#5345）：红系一眼可见 —— 可选口没落点是常态，
 *  不出徽标（此前「工坊封装」一览行同一条口径，ISSUE #720）。 */
const MISSING_REQUIRED_CLASS =
  "text-3xs shrink-0 rounded bg-destructive/15 px-1.5 py-0.5 font-medium text-destructive";

/** 对比态：连线落点差异档 → 卡片头徽标（措辞 / 配色与差异清单同源）。 */
const WIRING_DIFF_BADGE: Record<
  "added" | "changed" | "removed",
  { className: string; label: string }
> = {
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

/** 一张卡的差异徽标：`same` / `none` 不挂（一致 / 两侧都没连不是差异）。 */
const WiringDiffBadge = ({ kind }: { kind: WiringKind | undefined }) => {
  if (kind === undefined || kind === "same" || kind === "none") {
    return null;
  }
  const badge = WIRING_DIFF_BADGE[kind];
  return (
    <span
      className={`text-3xs shrink-0 rounded border px-1.5 py-0.5 font-medium ${badge.className}`}
    >
      {badge.label}
    </span>
  );
};

/** 聚合卡（尺寸 / 参考图）的差异档：取最「响」的一档（增删改 > 一致 > 无）。 */
function pickDiffKind(
  diffBadgeById: Record<string, WiringKind> | undefined,
  ids: ReadonlyArray<string>,
): WiringKind | undefined {
  if (diffBadgeById === undefined) {
    return undefined;
  }
  let sawSame = false;
  for (const id of ids) {
    const kind = diffBadgeById[id];
    if (kind === "added" || kind === "changed" || kind === "removed") {
      return kind;
    }
    if (kind === "same") {
      sawSame = true;
    }
  }
  return sawSame ? "same" : undefined;
}

/** 契约口的徽标组：**必填 / 可选**（随模式契约）+ 必填口缺件时的「未落点」。
 *  落点本体由连线表达；这里只补「要不要落」的档位与缺件警示。 */
function entryBadges(meta: { required: boolean; resolved: boolean } | undefined): ReactNode {
  if (meta === undefined) {
    return null;
  }
  return (
    <>
      <ContractRequiredBadge required={meta.required} />
      {meta.required && !meta.resolved && <span className={MISSING_REQUIRED_CLASS}>未落点</span>}
    </>
  );
}

export type WorkflowParamCardColumnProps = {
  /** 是否允许连线：库里也允许（拖圆点改落点）—— 没有模式时不给（写入无归属）。 */
  canWire?: boolean;
  /** 契约口清单（`modeContractEntries` / `exposedParamsForMode` 的产物）。
   *  卡片头必须与列表行徽标说同一句话（ISSUE #596）；这里按 id 覆盖
   *  `entry.label`：契约口清单是产品对用户承诺的那几个口，名字只该有一套。
   *  形状只要求 id + label。
   */
  contractEntries?: ReadonlyArray<{ id: string; label: string }>;
  /** 每个契约口的「必填 / 可选 + 落点状态」（#5345，原「工坊封装」一览并入
   *  卡片头）：判据与列表行同一份（`useWorkflowEncapsulation`）。缺省不挂徽标。 */
  contractStatusById?: Record<string, { required: boolean; resolved: boolean }>;
  /** 对比态：对外参数（entryId）→ 连线落点差异档。给了就在卡片头挂差异徽标；
   *  缺省 = 非对比态，不挂（编辑对外参数页签不受影响）。 */
  diffBadgeById?: Record<string, WiringKind>;
  /** 端点槽位：消费方注入 `<Handle>` 或只读圆点。 */
  endpoint?: (port: ParamOutputPort, index: number) => ReactNode;
  entries: ReadonlyArray<ParamEntry>;
  io: WorkflowIOMap | null;
  /** 该对外参数在当前模式下是否被作者改过（决定「恢复默认」可用性）。 */
  isManual?: (entryId: string) => boolean;
  onReset?: (entryId: string) => void;
  onSelect?: (entryId: string | null) => void;
  /** 切换尺寸来源（写入 `paramMap.sizeSource.mode:<模式>`）。只读消费方不传。 */
  onSizeSourceChange?: (enabled: boolean) => void;
  /** 当前模式下「条目 → 目标 ioKey」的生效落点。 */
  resolved: Record<string, string | null>;
  /** 作者手里正选中的条目（线被点选 / 卡片被点）。 */
  selectedEntryId?: string | null;
  /** 该模式生效的尺寸来源（工作流级覆盖 > 模式契约默认；null = 尺寸由外部传入）。
   *  非空时尺寸卡不接受连线，展示来源说明而不是「未配置」。 */
  sizeSource?: SizeSource | null;
};

/** 卡片头的宿主节点 id：优先 hostNodeId（宿主卡片自己的 id），空串则退 nodeId。
 *  用 `||`（不是 `??`）：空串是真实出现过的「有键但没值」。 */
function hostNodeIdOf(entry: ParamEntry | undefined): string {
  const hostNodeId = entry?.hostNodeId ?? "";
  if (hostNodeId !== "") {
    return hostNodeId;
  }
  return entry?.nodeId ?? "";
}

/** 尺寸来源开关的措辞与「打开后写哪个来源」：已生效的来源优先，否则按契约里实际
 *  可用的图片口取（没有口子清单时退回参考图，与词表引入前的既有行为一致）。 */
function sizeToggleSourceOf(
  sizeSource: SizeSource | null,
  contractEntries: ReadonlyArray<{ id: string; label: string }> | undefined,
): SizeSource {
  return (
    sizeSource ??
    preferredSizeSourceFor((contractEntries ?? []).map((item) => item.id)) ??
    "reference-image"
  );
}

/** 尺寸卡：六子口聚成一张卡（每行一形态）+ 尺寸来源开关。抽成独立组件：主列只按
 *  条目分派，尺寸卡的连线/来源分支不再堆进主函数（函数长度与圈复杂度的硬闸）。 */
const SizeParamCard = ({
  column,
  forms,
}: {
  column: WorkflowParamCardColumnProps;
  forms: ReadonlyArray<ParamEntry>;
}) => {
  const {
    canWire = false,
    contractEntries,
    contractStatusById,
    diffBadgeById,
    endpoint,
    isManual,
    onReset,
    onSelect,
    resolved,
    selectedEntryId,
    sizeSource = null,
    onSizeSourceChange,
  } = column;
  const first = forms[0];
  const sizeLabel =
    contractEntries?.find((item) => item.id === "size")?.label ?? sizeSubLabel("size");
  const derived = sizeSource !== null;
  return (
    <div className="flex flex-col gap-1" key="size">
      <WorkflowParamCard
        canReset={canWire && !derived && SIZE_SUB_IDS.some((id) => isManual?.(id) === true)}
        canWire={canWire && !derived}
        classLabel={paramClassStyle("size").label}
        cls="size"
        endpoint={derived ? undefined : endpoint}
        entryId="size"
        footNote={sizeSource === null ? undefined : sizeSourceNote(sizeSource)}
        headerBadges={
          <>
            <WiringDiffBadge kind={pickDiffKind(diffBadgeById, SIZE_SUB_IDS)} />
            {entryBadges(contractStatusById?.size)}
          </>
        }
        hostNodeId={hostNodeIdOf(first)}
        idLabel="size"
        label={sizeLabel}
        /* 一行 = 一个子口：卡片头的 ↺ 把六条线一起撤掉（只撤其中一条会
         *  让卡片看着「还有线」）。上抛的是聚合 id `size`，由消费方一次
         *  展开成六个子口交给 `resetMany` —— 逐个上抛会每次落库，后一次
         *  把前一次的删除覆盖回去（用户口径：「重置也清不掉」）。 */
        onReset={canWire && !derived ? () => onReset?.("size") : undefined}
        onSelect={
          onSelect
            ? () => {
                onSelect("size");
              }
            : undefined
        }
        /* 行 = 形态（「尺寸 · 宽高比」），不是候选端口：形态由作者从哪一行
         * 拖出去声明，handle id 就是子口 id（连线层按它反查条目）。 */
        outputPorts={forms.map((item) => {
          const target = resolved[item.id] ?? null;
          /* 类型**恒为这个形态自己的类型**，不随落点变（用户口径：「尺寸上是
           *  什么类型就显示什么类型，不要跟连接的参数类型变换」）。 */
          return {
            name: item.id,
            display: sizeSubLabel(item.cls),
            type: sizeSubTypeDisplay(item.cls),
            connected: target !== null && target !== "",
            ioKey: target ?? "",
            handleId: item.id,
            active: target !== null && target !== "",
          };
        })}
        readOnly={!canWire}
        /* 选中的可能是这张卡（`size`）或它的某一条线（子口 id）：两种都点亮。 */
        selected={sizeGroupIds(selectedEntryId).some((id) => SIZE_SUB_IDS.includes(id))}
        width={CARD_WIDTH}
      />
      {onSizeSourceChange ? (
        <FieldLabel className="text-ink-faint hover:text-ink text-2xs flex cursor-pointer items-center gap-1.5 px-0.5">
          <Switch checked={derived} onCheckedChange={onSizeSourceChange} size="sm" />
          {sizeSourceSwitchLabel(sizeToggleSourceOf(sizeSource, contractEntries))}
        </FieldLabel>
      ) : null}
    </div>
  );
};

/** 参考图卡：数组形态的同一个对外参数（每个槽一行一颗端点）。 */
const ReferenceImageParamCard = ({
  column,
  slots,
}: {
  column: WorkflowParamCardColumnProps;
  slots: ReadonlyArray<ParamEntry>;
}) => {
  const {
    canWire = false,
    contractEntries,
    contractStatusById,
    diffBadgeById,
    endpoint,
    io,
    isManual,
    onReset,
    onSelect,
    resolved,
    selectedEntryId,
  } = column;
  const cardLabel =
    contractEntries?.find((item) => item.id === "reference-image")?.label ??
    exposedParamDisplayLabel("reference-image");
  return (
    <WorkflowParamCard
      canReset={canWire && slots.some((item) => isManual?.(item.id) === true)}
      canWire={canWire}
      classLabel={paramClassStyle("reference-image").label}
      cls="reference-image"
      endpoint={endpoint}
      entryId="reference-image"
      headerBadges={
        <>
          <WiringDiffBadge
            kind={pickDiffKind(
              diffBadgeById,
              slots.map((item) => item.id),
            )}
          />
          {entryBadges(contractStatusById?.["reference-image"])}
        </>
      }
      hostNodeId={hostNodeIdOf(slots[0])}
      idLabel="reference-image"
      key="reference-image"
      label={cardLabel}
      onReset={canWire ? () => onReset?.("reference-image") : undefined}
      onSelect={
        onSelect
          ? () => {
              onSelect("reference-image");
            }
          : undefined
      }
      /* 一行 = 一个参考图槽位；端口形状仍由 paramOutputPorts 产出，
       * handleId 就是槽位 id，连线的闸门与落库都按它认。 */
      outputPorts={slots.flatMap((item) =>
        paramOutputPorts(item, io, resolved[item.id], item.label),
      )}
      readOnly={!canWire}
      /* 选中这张卡或它下面任意一条线，都点亮整张卡。 */
      selected={slots.some((item) => selectedEntryId === item.id)}
      width={CARD_WIDTH}
    />
  );
};

/** 普通口（一个口一张卡）。 */
const SingleParamCard = ({
  column,
  entry,
}: {
  column: WorkflowParamCardColumnProps;
  entry: ParamEntry;
}) => {
  const {
    canWire = false,
    contractEntries,
    contractStatusById,
    diffBadgeById,
    endpoint,
    io,
    isManual,
    onReset,
    onSelect,
    resolved,
    selectedEntryId,
  } = column;
  const style = paramClassStyle(entry.cls);
  /* 这张卡片的名字只有一份：卡片头的标题与端口行都读它 —— 两处各取一份会让
   * 同一张卡片说两个名字（标题「提示词」、行上却写着工作流里的端口名）。 */
  const cardLabel = contractEntries?.find((item) => item.id === entry.id)?.label ?? entry.label;
  return (
    <WorkflowParamCard
      canReset={canWire && isManual?.(entry.id) === true}
      canWire={canWire}
      classLabel={style.label}
      cls={entry.cls}
      endpoint={endpoint}
      entryId={entry.id}
      headerBadges={
        <>
          <WiringDiffBadge kind={diffBadgeById?.[entry.id]} />
          {entryBadges(contractStatusById?.[entry.id])}
        </>
      }
      hostNodeId={entry.hostNodeId || entry.nodeId}
      idLabel={entry.id}
      key={entry.id}
      label={cardLabel}
      onReset={canWire ? () => onReset?.(entry.id) : undefined}
      onSelect={
        onSelect
          ? () => {
              onSelect(entry.id);
            }
          : undefined
      }
      outputPorts={paramOutputPorts(entry, io, resolved[entry.id], cardLabel)}
      readOnly={!canWire}
      selected={selectedEntryId === entry.id}
      width={CARD_WIDTH}
    />
  );
};

export const WorkflowParamCardColumn = (props: WorkflowParamCardColumnProps) => {
  const { entries, canWire = false } = props;
  /* 尺寸卡只画一次：六子口聚成一张卡（每行一形态），原实现把
   * `entries.filter(...)` 放进 `entries.map()` 的循环里，每个尺寸子口都全量重扫
   * 一遍（#5224 A2，典型 O(n²)）。这里在循环外算一次。 */
  const sizeForms = useMemo(
    () => entries.filter((item) => SIZE_SUB_IDS.includes(item.cls)),
    [entries],
  );
  const referenceSlots = useMemo(
    () => entries.filter((item) => item.cls === "reference-image"),
    [entries],
  );
  if (entries.length === 0) {
    return null;
  }

  return (
    <aside
      aria-label="对外参数"
      className="flex shrink-0 flex-col gap-2 self-start"
      data-testid="workflow-param-card-column"
      style={{ width: CARD_WIDTH }}
    >
      <p className="text-ink-faint text-2xs px-0.5 font-medium">
        {canWire ? "对外参数 · 拖圆点改落点" : "对外参数"}
      </p>
      {entries.map((entry) => {
        /* 尺寸在映射层是六个子口（形态由作者声明），但**卡片只有一张**：六行形态、
         * 每行一颗圆点，不再并排六张卡。只在第一个子口的位置画这一张，其余跳过。 */
        if (SIZE_SUB_IDS.includes(entry.cls)) {
          return entry === sizeForms[0] ? (
            <SizeParamCard column={props} forms={sizeForms} key="size" />
          ) : null;
        }
        /* 参考图是**数组形态的同一个对外参数**：契约里 reference-image / -2 / -3
         * 各是一张图的槽位，但卡片只有一张 —— 每个槽位在卡里占一行、带自己的
         * 圆点（与「尺寸」六形态共一张卡同构）。连上第一条线后由消费方追加下一
         * 个槽位，这张卡就地长出第二个端点，不必去模式契约页手动加口。 */
        if (entry.cls === "reference-image") {
          return entry === referenceSlots[0] ? (
            <ReferenceImageParamCard column={props} key="reference-image" slots={referenceSlots} />
          ) : null;
        }
        return <SingleParamCard column={props} entry={entry} key={entry.id} />;
      })}
    </aside>
  );
};
