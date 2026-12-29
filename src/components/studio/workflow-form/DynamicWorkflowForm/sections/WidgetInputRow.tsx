"use client";

// 单个「可编辑参数」行：标签行（可改名 / 必填切换 / 可见性 / 类型徽章）+ 控件行。
// 纯展示：状态全部由外部传入，交互通过回调上抛。

import type { ReactNode } from "react";

import { PortHandle } from "~/components/studio/workflow-form/WorkflowFormControls";
import { TruncatedText } from "~/components/ui/truncated-text";
import {
  ioLabel,
  typeDisplay,
  type EnrichedWidget,
  type WorkflowIOEntry,
} from "~/components/studio/workflow/workflow-io";
import { ACCENT } from "../constants";
import { controlTypeFallback } from "../dynamic-workflow-form-config";
import { WidgetControl } from "./WidgetControl";
import { WidgetInputRowLabelRow } from "./WidgetInputRowLabelRow";
import { TypeChip } from "~/components/studio/panels/TypeChip";

type WidgetInputRowProps = {
  /** 全量 pin —— ioLabel() 靠它在标签撞名时回退到原始 name，保持可辨识。 */
  allPins: ReadonlyArray<WorkflowIOEntry>;
  /** 标签旁的只读徽标（必填 / 可选等）；省略不渲染。 */
  badge?: ReactNode;
  compact: boolean;
  /** 当前模式下被隐藏（IO 编辑预览置灰呈现，眼睛可恢复）。 */
  dimmed?: boolean;
  disabled: boolean;
  entry: EnrichedWidget;
  /** 左侧端点的 handle id。
   *
   *  画布上 handle id 必须**全局唯一**：同一个 pin 名出现在两个节点上时（自定义
   *  节点重复命名很常见），边会接到同名 handle 的第一处 —— 表现就是「线连到了
   *  别的节点上」。缺省仍用 ioKey（画布未富化时它就是唯一键）。 */
  handleId?: string;
  /** IO 编辑态：点字段前的类型圆点定位到画布上所属节点（面板传入；
   *  画布节点 / CreatePanel 不传，圆点保持纯色标不可点）。 */
  onFocusNode?: () => void;
  onLabelChange?: (label: string) => void;
  onPickFile: () => void;
  onRequiredChange?: (required: boolean) => void;
  onSeedModeChange?: (mode: string) => void;
  onValueChange: (value: unknown) => void;
  onVisibilityChange?: (visible: boolean) => void;
  /** 该行用户刚选过图时的本地预览地址（data URL）；无则回退到按值算的 ComfyUI 代理地址。 */
  previewSrc?: string;
  seedMode?: string;
  /** 标签行常驻显示来源节点名（`entry.nodeTitle`），弱化色、过长截断。
   *  缺省不渲染 —— 画布节点 / CreatePanel 等复用同一行的场景保持原样；
   *  工作流库「IO 预览」与「编辑对外参数」两处传 true。 */
  showNodeTitle?: boolean;
  /** 行尾附加的只读徽标（工作流库画布节点用它标出该参数连到的「对外参数」）。
   *  缺省不渲染——画布 / 表单等等价场景不受影响。 */
  trailing?: ReactNode;
  /** 该行是当前上传目标且上传进行中。 */
  uploading: boolean;
  value: unknown;
  /** IO 编辑态：该参数在当前模式下的可见性（undefined = 不渲染 👁）。 */
  visible?: boolean;
  /** 挂左侧可连接端点（画布节点用），圆心骑跨卡片左缘。 */
  withHandle?: boolean;
};

/** link 类型没有可用控件：只保留端点、标签行与「只接受连线」提示。 */
const LinkOnlyRow = ({
  accent,
  compact,
  dimmed,
  entry,
  handleId,
  label,
  labelRow,
  withHandle,
}: {
  accent: string;
  compact: boolean;
  dimmed: boolean;
  entry: EnrichedWidget;
  handleId?: string | undefined;
  label: string;
  labelRow: ReactNode;
  withHandle: boolean;
}) => {
  if (compact) {
    return (
      <div className={`relative ${dimmed ? "opacity-50" : ""}`} data-io-key={entry.ioKey}>
        {withHandle && (
          <PortHandle
            dir="in"
            id={handleId ?? entry.ioKey}
            style={{ top: 16, transform: "translateY(-50%)" }}
            type={entry.type}
          />
        )}
        <div className="px-3.5 pt-1.5">{labelRow}</div>
        <div className="px-3.5 pt-1 pb-1.5">
          <span className="text-ink-muted text-2xs">只接受连线</span>
        </div>
      </div>
    );
  }
  return (
    <div className={`relative ${dimmed ? "opacity-50" : ""}`}>
      {withHandle && <PortHandle dir="in" id={handleId ?? entry.ioKey} type={entry.type} />}
      <div className="bg-canvas-deep flex items-center gap-2 rounded-md px-2.5 py-1.5 pr-3.5 pl-3.5">
        <span className="size-2 shrink-0 rounded-full" style={{ background: accent }} />
        <TruncatedText className="text-ink-soft text-2xs min-w-0 flex-1 truncate">
          {label}
        </TruncatedText>
        {/* link 行同样打印 pin 真实声明的类型：MODEL / CLIP / LATENT /
            IMAGEUPLOAD 等自定义类型一律原样展示，不回退成 "*"。 */}
        <TypeChip>{typeDisplay(entry.type)}</TypeChip>
      </div>
    </div>
  );
};

export const WidgetInputRow = (props: WidgetInputRowProps) => {
  const {
    badge,
    entry,
    allPins,
    value,
    compact,
    disabled,
    uploading,
    seedMode,
    onSeedModeChange,
    onValueChange,
    onPickFile,
    previewSrc,
    onFocusNode,
    onLabelChange,
    onRequiredChange,
    visible,
    onVisibilityChange,
    dimmed = false,
    withHandle = false,
    handleId,
    trailing,
    showNodeTitle = false,
  } = props;
  const accent = ACCENT[entry.control];
  const label = ioLabel(entry, allPins);

  /* 类型徽章：打印 pin 真实声明的类型（用户规则「type 是什么就显示什么类型」），
   * 仅当 IO 未富化到 type 时才回退到控件推导出的名义类型 —— 对照组是
   * normalizeTypeChip 的白名单回退：那会把自定义节点的 IMAGEUPLOAD 之类
   * 悄悄改成 INT/STRING，用户看到的类型与工作流里的定义对不上。 */
  const typeChip = (
    <TypeChip>{typeDisplay(entry.type, controlTypeFallback(entry.control))}</TypeChip>
  );

  /* 标签行：传了 onLabelChange 时标签可单击就地改名（Enter / 失焦提交，Esc
   * 撤销）；未传时 EditableLabel 退化为普通 span，画布等只读表单不受影响。
   * 强调圆点与必填切换只在 IO-edit 模式出现（CreatePanel / 画布节点隐藏）。 */
  const labelRow = (
    <WidgetInputRowLabelRow
      accent={accent}
      badge={badge}
      entry={entry}
      label={label}
      onFocusNode={onFocusNode}
      onLabelChange={onLabelChange}
      onRequiredChange={onRequiredChange}
      onVisibilityChange={onVisibilityChange}
      showNodeTitle={showNodeTitle}
      trailing={trailing}
      typeChip={typeChip}
      visible={visible}
    />
  );

  /* link 类型没有可用控件，只保留端点与「只接受连线」提示。 */
  if (entry.control === "link") {
    return (
      <LinkOnlyRow
        accent={accent}
        compact={compact}
        dimmed={dimmed}
        entry={entry}
        handleId={handleId}
        label={label}
        labelRow={labelRow}
        withHandle={withHandle}
      />
    );
  }

  const control = (
    <WidgetControl
      compact={compact}
      disabled={disabled}
      entry={entry}
      label={label}
      onPickFile={onPickFile}
      onSeedModeChange={onSeedModeChange}
      onValueChange={onValueChange}
      previewSrc={previewSrc}
      seedMode={seedMode}
      uploading={uploading}
      value={value}
    />
  );

  /* compact（画布节点）走双行：第 1 行标签 + 类型徽章，第 2 行控件独占一行
   * —— 所有标签的视觉基线对齐到第一行，控件拿到全宽。 */
  if (compact) {
    return (
      <div
        className={`relative ${dimmed ? "opacity-50" : ""}`}
        /* 行锚点：拖拽重排（`use-dynamic-workflow-form` 从事件目标往上找这一行）
         *  与 Playwright 都按它认「这一行是哪一格」。 */
        data-io-key={entry.ioKey}
      >
        {withHandle && (
          /* 圆心锁到标签行中线（pt-1.5 = 6 + h-5 / 2 = 10 = 16px）：默认的
           * top:50% 会让圆点掉在两行之间、与参数名错位。 */
          <PortHandle
            dir="in"
            id={handleId ?? entry.ioKey}
            style={{ top: 16, transform: "translateY(-50%)" }}
            type={entry.type}
          />
        )}
        <div className="px-3.5 pt-1.5">{labelRow}</div>
        <div className="px-3.5 pt-1 pb-1.5">{control}</div>
      </div>
    );
  }

  /* 宽版：标签行在上，控件紧随其后。handle 挂在行 wrapper 上，圆心才能骑跨
   * 卡片左缘 —— 放进带 padding 的子行会让圆心内缩 14px，与端口行错位。 */
  return (
    <div className={`relative ${dimmed ? "opacity-50" : ""}`}>
      {withHandle && <PortHandle dir="in" id={handleId ?? entry.ioKey} type={entry.type} />}
      <div className="px-3.5 pt-1.5">{labelRow}</div>
      {control}
    </div>
  );
};
