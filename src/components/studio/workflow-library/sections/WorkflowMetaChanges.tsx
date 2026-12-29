"use client";

/**
 * 对比页签的应用侧元数据差异（对外参数连线 / 模式 / 参数整行配置）。
 *
 * RAW 那三组（节点 / 顶层连线 / 文件）看不见作者配置：线挪了没、这个模式的必填改了没，
 * 都住在行上的 JSON 列里。差异由服务端 `diffWorkflowMeta` 算成稀疏结果，这里只渲染。
 */
import { AccordionItem, AccordionContent, AccordionTrigger } from "~/components/ui/accordion";
import { KeyValueRows } from "~/components/ui/key-value-rows";
import { clampText } from "~/lib/text-clamp";
import type { RouterOutputs } from "~/trpc/react";

import { modeLabel } from "../workflow-library-config";

/** 服务端 `workflow.diff` 的元数据读数（「磁盘当前内容」目标为 null）。 */
export type WorkflowDiffMeta = NonNullable<RouterOutputs["workflow"]["diff"]["metaDiff"]>;
type WiringChange = WorkflowDiffMeta["wiring"][number];
type EntryChange = WorkflowDiffMeta["io"][number];
type FieldChange = EntryChange["fields"][number];

/**
 * 分组头的触发行：底色 / 悬停 / 焦点都在**整条**上，不是「一行蓝色下划线」。
 * 基类的 `hover:underline` 在这里被覆盖掉 —— 那是文字链的语汇，商业级工具的分组头
 * 用「整块可点 + 圆角悬停底 + 右侧 chevron」表达可展开。对比页签的各组共用一份。
 */
export const SECTION_TRIGGER_CLASS =
  "items-center gap-1.5 rounded-lg border-0 px-3 py-2 hover:bg-subtle hover:no-underline focus-visible:ring-2";

/** 参数条目字段 → 中文（与「编辑对外参数」表头的说法对齐）。 */
const IO_FIELD_LABELS: Record<string, string> = {
  defaultValue: "默认值",
  direction: "方向",
  displayOrder: "顺序",
  hostNodeId: "宿主节点",
  kind: "种类",
  label: "显示名",
  multiline: "多行",
  name: "端口",
  nodeId: "落点节点",
  required: "必填",
  seedMode: "控件后行为",
  slotLabel: "槽位名",
  type: "类型",
};

/** `paramMap` 键空间 → 中文。 */
const NAMESPACE_LABELS: Record<string, string> = {
  output: "输出选取",
  referenceLoaders: "参考图装载",
  sizeSource: "尺寸来源",
  source: "输入落点",
};

const MODE_OVERRIDE_PREFIX = "modeOverrides.";
const MODE_OVERRIDE_FIELD = /^modeOverrides\.(?<mode>[^.]+)\.(?<field>.+)$/;

/** 字段名 → 中文；模式覆盖带模式码一起读（「文生图 · 必填」）。 */
function fieldLabelOf(field: string): string {
  const override = MODE_OVERRIDE_FIELD.exec(field);
  if (override?.groups !== undefined) {
    const code = override.groups["mode"] ?? "";
    const name = override.groups["field"] ?? "";
    const inner = IO_FIELD_LABELS[name] ?? name;
    return `${modeLabel(code)} · ${inner}`;
  }
  if (field.startsWith(MODE_OVERRIDE_PREFIX)) {
    return `模式覆盖 ${field.slice(MODE_OVERRIDE_PREFIX.length)}`;
  }
  return IO_FIELD_LABELS[field] ?? field;
}

/** 值 → 可展示文本；`null` 在连线语境里是「作者显式断开」，在配置里读作空值。 */
function valueTextOf(value: unknown, nullText = "（空）"): string {
  if (value === undefined) {
    return "（无）";
  }
  if (value === null) {
    return nullText;
  }
  if (typeof value === "boolean") {
    return value ? "是" : "否";
  }
  if (typeof value === "string") {
    return clampText(value, { maxLength: 120 });
  }
  if (typeof value === "number" || typeof value === "bigint") {
    return String(value);
  }
  try {
    const json = JSON.stringify(value);
    return json ? clampText(json, { maxLength: 120 }) : nullText;
  } catch {
    return "（无法序列化）";
  }
}

const BeforeAfterText = ({ after, before }: { after: string; before: string }) => (
  <>
    <span className="text-danger-strong">{before}</span>
    <span className="text-ink-fainter"> → </span>
    <span className="text-success-strong">{after}</span>
  </>
);

const KindMark = ({ kind }: { kind: "added" | "changed" | "removed" }) => {
  const sign = kind === "added" ? "+" : kind === "removed" ? "−" : "~";
  const tone =
    kind === "added"
      ? "text-success-strong"
      : kind === "removed"
        ? "text-danger-strong"
        : "text-warning-strong";
  return <span className={`${tone} mr-1`}>{sign}</span>;
};

/** 摘要行里的模式差异计数（新增 + 删除 + 默认模式变更 + 顺序调整）。 */
export const modeChangeCountOf = (metaDiff: WorkflowDiffMeta): number => {
  const { added, defaultAfter, defaultBefore, removed, reordered } = metaDiff.modes;
  return (
    added.length + removed.length + (defaultBefore === defaultAfter ? 0 : 1) + (reordered ? 1 : 0)
  );
};

export const WorkflowModeChanges = ({ modes }: { modes: WorkflowDiffMeta["modes"] }) => {
  const items = [
    ...(modes.added.length === 0
      ? []
      : [
          {
            key: "新增模式",
            value: (
              <span className="text-success-strong">{modes.added.map(modeLabel).join("、")}</span>
            ),
          },
        ]),
    ...(modes.removed.length === 0
      ? []
      : [
          {
            key: "删除模式",
            value: (
              <span className="text-danger-strong">{modes.removed.map(modeLabel).join("、")}</span>
            ),
          },
        ]),
    ...(modes.defaultBefore === modes.defaultAfter
      ? []
      : [
          {
            key: "默认模式",
            value: (
              <BeforeAfterText
                after={modeLabel(modes.defaultAfter ?? "")}
                before={modeLabel(modes.defaultBefore ?? "")}
              />
            ),
          },
        ]),
    ...(modes.reordered
      ? [{ key: "模式顺序", value: <span className="text-ink-muted">顺序有调整</span> }]
      : []),
  ];
  if (items.length === 0) {
    return <p className="text-ink-faint text-xs">模式清单与默认模式无差异。</p>;
  }
  return (
    <KeyValueRows
      className="text-2xs flex flex-col gap-0.5"
      items={items}
      keyClassName="text-ink-faint"
      mono={false}
    />
  );
};

export const WorkflowWiringChanges = ({ rows }: { rows: Array<WiringChange> }) => {
  if (rows.length === 0) {
    return <p className="text-ink-faint text-xs">对外参数连线无差异。</p>;
  }
  return (
    <div className="flex flex-col gap-1">
      {rows.map((change) => (
        <p
          className="text-ink-muted text-2xs leading-tight"
          data-testid="workflow-wiring-row"
          key={`${change.namespace}-${change.mode}-${change.slot}-${change.kind}`}
        >
          <KindMark kind={change.kind} />
          <span className="text-ink-strong">{change.slot}</span>
          <span className="text-ink-faint">
            {" "}
            · {NAMESPACE_LABELS[change.namespace] ?? change.namespace} · {modeLabel(change.mode)}
          </span>
          {change.kind === "added" ? (
            <>
              <span className="text-ink-fainter"> · 落点：</span>
              <span className="text-success-strong">
                {valueTextOf(change.after, "（显式断开）")}
              </span>
            </>
          ) : change.kind === "removed" ? (
            <>
              <span className="text-ink-fainter"> · 原落点：</span>
              <span className="text-danger-strong">
                {valueTextOf(change.before, "（显式断开）")}
              </span>
            </>
          ) : (
            <>
              <span className="text-ink-fainter"> · </span>
              <BeforeAfterText
                after={valueTextOf(change.after, "（显式断开）")}
                before={valueTextOf(change.before, "（显式断开）")}
              />
            </>
          )}
        </p>
      ))}
    </div>
  );
};

export const WorkflowIoConfigChanges = ({ entries }: { entries: Array<EntryChange> }) => {
  if (entries.length === 0) {
    return <p className="text-ink-faint text-xs">参数配置无差异。</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      {entries.map((entry) => (
        <div
          className="border-border flex min-w-0 flex-col gap-1 rounded-lg border p-2"
          key={entry.ioKey}
        >
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-ink-strong text-xs font-medium">
              <KindMark kind={entry.kind} />
              {entry.title}
            </span>
            <span className="text-ink-faint text-2xs">{entry.ioKey}</span>
          </div>
          {entry.fields.map((field: FieldChange) => (
            <p className="text-ink-muted text-2xs leading-tight" key={field.field}>
              <span className="text-ink-faint">{fieldLabelOf(field.field)}：</span>
              {entry.kind === "changed" ? (
                <BeforeAfterText
                  after={valueTextOf(field.after)}
                  before={valueTextOf(field.before)}
                />
              ) : entry.kind === "added" ? (
                <span className="text-success-strong">{valueTextOf(field.after)}</span>
              ) : (
                <span className="text-danger-strong">{valueTextOf(field.before)}</span>
              )}
            </p>
          ))}
        </div>
      ))}
    </div>
  );
};

const META_GROUP_ITEM_CLASS =
  "border-border-subtle bg-canvas-base rounded-lg border not-last:border-b-0";

/** 三组折叠：模式 / 对外参数连线 / 参数配置。`metaDiff` 为 null（磁盘当前内容目标）
 *  时由调用方整块不渲染。 */
export const WorkflowMetaSections = ({ metaDiff }: { metaDiff: WorkflowDiffMeta }) => (
  <>
    <AccordionItem className={META_GROUP_ITEM_CLASS} value="metaModes">
      <AccordionTrigger className={SECTION_TRIGGER_CLASS}>
        <span className="text-ink-strong text-xs font-medium">模式与默认模式</span>
        <span className="text-ink-faint text-2xs tabular-nums">
          差异 {modeChangeCountOf(metaDiff)} 项
        </span>
      </AccordionTrigger>
      <AccordionContent className="px-3">
        <WorkflowModeChanges modes={metaDiff.modes} />
      </AccordionContent>
    </AccordionItem>
    <AccordionItem className={META_GROUP_ITEM_CLASS} value="metaWiring">
      <AccordionTrigger className={SECTION_TRIGGER_CLASS}>
        <span className="text-ink-strong text-xs font-medium">对外参数连线</span>
        <span className="text-ink-faint text-2xs tabular-nums">{metaDiff.wiring.length}</span>
      </AccordionTrigger>
      <AccordionContent className="px-3">
        <WorkflowWiringChanges rows={metaDiff.wiring} />
      </AccordionContent>
    </AccordionItem>
    <AccordionItem className={META_GROUP_ITEM_CLASS} value="metaIo">
      <AccordionTrigger className={SECTION_TRIGGER_CLASS}>
        <span className="text-ink-strong text-xs font-medium">参数配置</span>
        <span className="text-ink-faint text-2xs tabular-nums">
          {metaDiff.io.length} 个参数有差异
        </span>
      </AccordionTrigger>
      <AccordionContent className="px-3">
        <WorkflowIoConfigChanges entries={metaDiff.io} />
      </AccordionContent>
    </AccordionItem>
  </>
);

/** 「磁盘当前内容」目标的说明：连线 / 模式 / 参数配置住在库里，磁盘 RAW 不带
 *  （`reimportFromSource` 的 paramMap 恒为 null）—— 与其让三组显示「无差异」骗人，
 *  不如直说这一目标不参与元数据对比。 */
export const WorkflowDiskMetaNote = () => (
  <p className="text-ink-faint text-xs">
    本目标只比 RAW 图：对外参数连线、模式与参数配置是库里的作者元数据，磁盘文件不携带。
  </p>
);

/** 摘要文本里的一行（调用方自己判 null，这里只算数）。 */
export const metaSummaryOf = (metaDiff: WorkflowDiffMeta): string =>
  `应用侧：模式 ${String(modeChangeCountOf(metaDiff))} 项 · 对外参数连线 ${String(metaDiff.wiring.length)} 项 · 参数配置 ${String(metaDiff.io.length)} 项`;
