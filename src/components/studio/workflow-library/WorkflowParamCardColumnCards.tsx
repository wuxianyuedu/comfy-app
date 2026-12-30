"use client";

/* 「对外参数」卡片列的子卡片：尺寸聚合卡 / 参考图聚合卡 / 普通单口卡。
 * 从 WorkflowParamCardColumn 拆出，保持原渲染结构、类名与交互不变。 */

import {
  paramOutputPorts,
  sizeGroupIds,
  sizeSubLabel,
  sizeSubTypeDisplay,
  SIZE_SUB_IDS,
  type ParamEntry,
  type ParamOutputPort,
} from "~/lib/workflow/workflow-param-mapping";
import { exposedParamDisplayLabel } from "~/lib/workflow/workflow-exposed-params";
import {
  isSizeSource,
  sizeSourceSwitchLabel,
  type SizeSource,
} from "~/lib/workflow/workflow-size-source";
import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import type { ReactNode } from "react";
import { Switch } from "~/components/ui/switch";
import { FieldLabel } from "~/components/ui/field";
import { WorkflowParamCard } from "../workflow-editor/WorkflowParamCardCompat";
import { paramClassStyle } from "./workflow-param-mapping-ui";
import type { WiringKind } from "./workflow-library-param-cards";
import { ContractRequiredBadge } from "~/components/workshop/mode-contract/ContractRequiredBadge";

export type WorkflowParamCardColumnProps = {
  /** 是否允许连线：库里也允许（拖圆点改落点）—— 没有模式时不给（写入无归属）。 */
  canWire?: boolean;
  /** 契约口清单（`modeContractEntries` / `exposedParamsForMode` 的产物）。
   *  卡片头必须与列表行徽标说同一句话：契约口清单是产品对用户承诺的那几个口，
   *  名字只该有一套；这里按 id 覆盖 `entry.label`，形状只要求 id + label。
   */
  contractEntries?: ReadonlyArray<{ id: string; label: string }>;
  /** 每个契约口的「必填 / 可选 + 落点状态」（原「工坊封装」一览并入卡片头）：
   *  判据与列表行同一份（`useWorkflowEncapsulation`）。缺省不挂徽标。 */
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
  /** 切换尺寸来源（写入 `paramMap.sizeSource.mode:<模式>`；null = 关闭来源）。
   *  只读消费方不传（图片卡上也不渲染开关）。 */
  onSizeSourceChange?: (from: SizeSource | null) => void;
  /** 当前模式下「条目 → 目标 ioKey」的生效落点。 */
  resolved: Record<string, string | null>;
  /** 作者手里正选中的条目（线被点选 / 卡片被点）。 */
  selectedEntryId?: string | null;
  /** 该模式生效的尺寸来源（`paramMap.sizeSource.mode:<模式>`；null = 尺寸由外部传入）。
   *  非空时对应的图片卡开关点亮、尺寸卡置灰并展示「使用 X 尺寸」的只读说明。 */
  sizeSource?: SizeSource | null;
  /** 图片卡开关措辞：视频类「作为视频尺寸」/ 生图类「作为图片尺寸」。缺省按视频类。 */
  sizeSourceToggleLabel?: string | undefined;
};

/** 卡片宽度：与项目画布节点同宽，两列并排时仍放得下。 */
export const CARD_WIDTH = 220;

/** 必填口没落点的缺件徽标：红系一眼可见 —— 可选口没落点是常态，
 *  不出徽标（此前「工坊封装」一览行同一条口径）。 */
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

/** 卡片头的宿主节点 id：优先 hostNodeId（宿主卡片自己的 id），空串则退 nodeId。
 *  用 `||`（不是 `??`）：空串是真实出现过的「有键但没值」。 */
function hostNodeIdOf(entry: ParamEntry | undefined): string {
  const hostNodeId = entry?.hostNodeId ?? "";
  if (hostNodeId !== "") {
    return hostNodeId;
  }
  return entry?.nodeId ?? "";
}

/** 图片卡内部的「作为视频 / 图片尺寸」开关：打开即把这张图设为该模式的尺寸来源（互斥）。 */
const SizeSourceToggle = ({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (enabled: boolean) => void;
}) => (
  <FieldLabel className="text-ink-faint hover:text-ink text-2xs flex cursor-pointer items-center gap-1.5">
    <Switch checked={checked} onCheckedChange={onChange} size="sm" />
    {label}
  </FieldLabel>
);

type ParamCardSlotProps = WorkflowParamCardColumnProps & {
  entry: ParamEntry;
  sizeForms: ReadonlyArray<ParamEntry>;
};

type SizeParamCardProps = ParamCardSlotProps & {
  forms: ReadonlyArray<ParamEntry>;
};

const SizeParamCard = (props: SizeParamCardProps) => {
  const {
    forms,
    contractEntries,
    contractStatusById,
    diffBadgeById,
    resolved,
    canWire = false,
    selectedEntryId = null,
    onSelect,
    isManual,
    onReset,
    endpoint,
    sizeSource = null,
  } = props;
  const first = forms[0];
  if (first === undefined) {
    return null;
  }
  const sizeLabel =
    contractEntries?.find((item) => item.id === "size")?.label ?? sizeSubLabel("size");
  const derived = sizeSource !== null;
  return (
    <WorkflowParamCard
      canReset={canWire && !derived && SIZE_SUB_IDS.some((id) => isManual?.(id) === true)}
      canWire={canWire && !derived}
      classLabel={paramClassStyle("size").label}
      cls="size"
      dimmed={derived}
      endpoint={derived ? undefined : endpoint}
      entryId="size"
      headerBadges={
        <>
          <WiringDiffBadge kind={pickDiffKind(diffBadgeById, SIZE_SUB_IDS)} />
          {entryBadges(contractStatusById?.["size"])}
        </>
      }
      hostNodeId={hostNodeIdOf(first)}
      idLabel="size"
      key="size"
      label={sizeLabel}
      onReset={canWire && !derived ? () => onReset?.("size") : undefined}
      onSelect={
        onSelect
          ? () => {
              onSelect("size");
            }
          : undefined
      }
      outputPorts={forms.map((item) => {
        const target = resolved[item.id] ?? null;
        /* 类型**恒为这个形态自己的类型**，不随落点变（用户口径：「尺寸上是
         *  什么类型就显示什么类型，不要跟连接的参数类型变换」）。
         *  宽度 / 高度 / 像素量 = FLOAT，分辨率档 / 倍数 = INT，宽高比 =
         *  COMBO（见 `sizeSubTypeDisplay`）。 */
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
      /* 尺寸来源生效时，尺寸卡无效：卡内只显示「使用 X 尺寸」说明，不再放开关。 */
      trailing={
        sizeSource === null ? undefined : (
          <span className="text-ink-soft text-2xs">{sizeSourceSwitchLabel(sizeSource)}</span>
        )
      }
      width={CARD_WIDTH}
    />
  );
};

type ReferenceImageCardProps = ParamCardSlotProps & {
  slots: ReadonlyArray<ParamEntry>;
};

const ReferenceImageCard = (props: ReferenceImageCardProps) => {
  const {
    slots,
    contractEntries,
    contractStatusById,
    diffBadgeById,
    resolved,
    io,
    canWire = false,
    selectedEntryId = null,
    onSelect,
    isManual,
    onReset,
    endpoint,
    sizeSource = null,
    sizeSourceToggleLabel = "作为视频尺寸",
    onSizeSourceChange,
  } = props;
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
      trailing={
        onSizeSourceChange ? (
          <SizeSourceToggle
            checked={sizeSource === "reference-image"}
            label={sizeSourceToggleLabel}
            onChange={(enabled) => {
              onSizeSourceChange(enabled ? "reference-image" : null);
            }}
          />
        ) : undefined
      }
      width={CARD_WIDTH}
    />
  );
};

type EntryParamCardProps = ParamCardSlotProps & {
  entry: ParamEntry;
};

const EntryParamCard = (props: EntryParamCardProps) => {
  const {
    entry,
    contractEntries,
    contractStatusById,
    diffBadgeById,
    resolved,
    io,
    canWire = false,
    selectedEntryId = null,
    onSelect,
    isManual,
    onReset,
    endpoint,
    sizeSource = null,
    sizeSourceToggleLabel = "作为视频尺寸",
    onSizeSourceChange,
  } = props;
  const style = paramClassStyle(entry.cls);
  const cardLabel = contractEntries?.find((item) => item.id === entry.id)?.label ?? entry.label;
  const source = isSizeSource(entry.id) ? entry.id : null;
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
      hostNodeId={hostNodeIdOf(entry)}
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
      trailing={
        source !== null && onSizeSourceChange ? (
          <SizeSourceToggle
            checked={sizeSource === source}
            label={sizeSourceToggleLabel}
            onChange={(enabled) => {
              onSizeSourceChange(enabled ? source : null);
            }}
          />
        ) : undefined
      }
      width={CARD_WIDTH}
    />
  );
};

/** 根据条目类型选择尺寸 / 参考图 / 普通卡片；聚合组仅由第一个子口画出。 */
export const ParamCardSlot = (props: ParamCardSlotProps) => {
  const { entry, sizeForms, entries } = props;
  /* 尺寸在映射层是六个子口（形态由作者声明），但**卡片只有一张**：六行形态、
   * 每行一颗圆点，不再并排六张卡。只在第一个子口的位置画这一张，其余跳过。 */
  if (SIZE_SUB_IDS.includes(entry.cls)) {
    if (entry !== sizeForms[0]) {
      return null;
    }
    return <SizeParamCard {...props} forms={sizeForms} />;
  }
  /* 参考图是**数组形态的同一个对外参数**：每个槽位在卡里占一行、带自己的
   * 圆点（与「尺寸」六形态共一张卡同构）。连上第一条线后由消费方追加下一个
   * 槽位，这张卡就地长出第二个端点，不必去模式契约页手动加口。 */
  if (entry.cls === "reference-image") {
    const slots = entries.filter((item) => item.cls === "reference-image");
    if (entry !== slots[0]) {
      return null;
    }
    return <ReferenceImageCard {...props} slots={slots} />;
  }
  return <EntryParamCard {...props} entry={entry} />;
};
