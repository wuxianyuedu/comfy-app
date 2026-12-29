"use client";

// 单个参数行的标签行：圆点（可选定位）+ 可改名标签 + 右侧操作区（来源节点名 /
// 必填切换 / 显隐 / 行尾徽标 / 类型徽章）。从 WidgetInputRow 拆出：主组件的函数体
// 已逼近视图热点上限，把这段纯展示拆成自己的文件。
// 纯展示：状态与回调全部由外部传入。

import type { ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";

import { Button } from "~/components/ui/button";
import { EditableLabel } from "~/components/ui/editable-label";
import { Hint } from "~/components/ui/hint";
import { TruncatedText } from "~/components/ui/truncated-text";
import type { EnrichedWidget } from "~/components/studio/workflow/workflow-io";

/** 悬停提示：`#节点ID · 节点标题 · 原始参数名`。节点标题为空时不留孤立的 `·`。 */
export function nodeDetailHint(entry: EnrichedWidget): string {
  const parts = [`#${entry.nodeId}`];
  const title = entry.nodeTitle?.trim();
  if (title !== undefined && title !== "") {
    parts.push(title);
  }
  parts.push(entry.name);
  return parts.join(" · ");
}

/** 行首类型圆点：IO 编辑态可点定位到画布节点（`onFocusNode` 给了才是按钮），否则纯色标。 */
const RowAccentDot = ({
  accent,
  entry,
  onFocusNode,
}: {
  accent: string;
  entry: EnrichedWidget;
  onFocusNode?: (() => void) | undefined;
}) => {
  if (onFocusNode === undefined) {
    return <span className="size-2 shrink-0 rounded-full" style={{ background: accent }} />;
  }
  return (
    <Hint label={`#${entry.nodeId} · 点击定位到画布节点`}>
      <Button
        aria-label={`定位到节点 #${entry.nodeId}`}
        className="nodrag nopan size-2 shrink-0 cursor-pointer rounded-full border-0 p-0"
        data-io-focus-node={entry.nodeId}
        onClick={onFocusNode}
        onMouseDown={(event) => {
          event.stopPropagation();
        }}
        style={{ background: accent }}
        type="button"
        variant="ghost"
      />
    </Hint>
  );
};

/** 行内「该参数在当前模式下是否可见」的 👁 开关。 */
const VisibilityToggle = ({
  onToggle,
  visible,
}: {
  onToggle: (visible: boolean) => void;
  visible?: boolean | undefined;
}) => {
  return (
    <Hint
      label={
        visible === false ? "该参数在当前模式下已隐藏，点击恢复显示" : "点击在当前模式下隐藏此参数"
      }
    >
      <Button
        className={`nodrag nopan h-auto shrink-0 rounded p-0.5 ${
          visible === false
            ? "text-ink-fainter hover:text-ink-soft"
            : "text-ink-soft hover:bg-surface-2 hover:text-ink-bright"
        }`}
        onClick={() => {
          onToggle(visible === false);
        }}
        onMouseDown={(event) => {
          event.stopPropagation();
        }}
        variant="ghost"
      >
        {visible === false ? (
          <EyeOff data-icon="inline-start" size={11} />
        ) : (
          <Eye data-icon="inline-start" size={11} />
        )}
      </Button>
    </Hint>
  );
};

/** 行内「必填 / 可选」切换按钮。 */
const RequiredToggle = ({
  onToggle,
  required,
}: {
  onToggle: (required: boolean) => void;
  required: boolean;
}) => {
  return (
    <Hint label={required ? "已标记为必填，点击切换为可选" : "点击将其标记为必填"}>
      <Button
        className={`nodrag nopan text-3xs h-auto shrink-0 rounded px-1.5 py-px font-medium ${
          required ? "" : "border-border-strong bg-subtle text-ink-muted border"
        }`}
        onClick={() => {
          onToggle(!required);
        }}
        onMouseDown={(event) => {
          event.stopPropagation();
        }}
        variant={required ? "danger" : "ghost"}
      >
        {required ? "必填" : "可选"}
      </Button>
    </Hint>
  );
};

type WidgetInputRowLabelRowProps = {
  accent: string;
  badge?: ReactNode;
  entry: EnrichedWidget;
  /** 标签行是否常驻显示来源节点名（工作流库 IO 预览 / 编辑对外参数置 true）。 */
  label: string;
  onFocusNode?: (() => void) | undefined;
  onLabelChange?: ((label: string) => void) | undefined;
  onRequiredChange?: ((required: boolean) => void) | undefined;
  onVisibilityChange?: ((visible: boolean) => void) | undefined;
  /** 标签行是否常驻显示来源节点名（工作流库 IO 预览 / 编辑对外参数置 true）。 */
  showNodeTitle?: boolean;
  trailing?: ReactNode;
  typeChip: ReactNode;
  visible?: boolean | undefined;
};

export const WidgetInputRowLabelRow = ({
  accent,
  badge,
  entry,
  label,
  onFocusNode,
  onLabelChange,
  onRequiredChange,
  onVisibilityChange,
  showNodeTitle = false,
  trailing,
  typeChip,
  visible,
}: WidgetInputRowLabelRowProps) => {
  const nodeTitle = entry.nodeTitle?.trim() ?? "";
  /* 来源节点名两处的口径：IO 预览这类带「必填 / 可选」开关的行，它排在那枚徽标左侧
   * （行右侧空白区的最左）；「编辑对外参数」的宿主卡片没有那枚开关，就紧贴类型徽章
   * 左侧。节点标题为空时两处都不渲染。 */
  const nodeTitleNode =
    showNodeTitle && nodeTitle !== "" ? (
      <TruncatedText className="text-ink-faint text-2xs max-w-24 min-w-0 truncate">
        {nodeTitle}
      </TruncatedText>
    ) : null;
  const required = entry.required === true;
  return (
    <div className="flex h-5 items-center justify-between gap-2.5">
      {/* 标签区：圆点 + EditableLabel 占满左侧 flex-1 区域，长标签可截断。
          圆点在 IO 编辑态可点定位到画布节点：提示里给出节点号，与画布节点标题栏
          同口径；没有 onFocusNode 时退回纯色标，不影响画布节点。 */}
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        {onRequiredChange !== undefined && (
          <RowAccentDot accent={accent} entry={entry} onFocusNode={onFocusNode} />
        )}
        <EditableLabel label={label} onChange={onLabelChange} title={nodeDetailHint(entry)} />
        {badge}
      </span>
      {/* 操作区：「节点名 / 必填 / 👁」与类型徽章始终固定在行右侧 —— 与编辑态与否
          无关，避免一进入改名输入态按钮就跑到输入框旁边。 */}
      <span className="flex shrink-0 items-center gap-1.5">
        {onRequiredChange !== undefined && nodeTitleNode}
        {onRequiredChange !== undefined && (
          <RequiredToggle onToggle={onRequiredChange} required={required} />
        )}
        {trailing}
        {onVisibilityChange !== undefined && (
          <VisibilityToggle onToggle={onVisibilityChange} visible={visible} />
        )}
        {onRequiredChange === undefined && nodeTitleNode}
        {typeChip}
      </span>
    </div>
  );
};
