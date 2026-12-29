"use client";
/* FlowNode（自定义 ComfyUI 图节点渲染器）—— 节点卡片；重块已拆成兄弟模块：
 * workflow-node-entries.ts（输入/输出分桶）、workflow-node-palette.ts（配色）、
 * FlowNodeHeader.tsx（标题栏）、FlowNodeCollapsedAnchors.tsx（折叠锚点）、
 * FlowNodePinRows.tsx（针脚行）、FlowNodeWidgetRows.tsx（widget 行）。 */
import React, { useState } from "react";
import { useTheme } from "next-themes";
import { Handle, Position } from "@xyflow/react";
import { friendlyNodeTitle } from "~/lib/comfyui/node-titles";
import { PackageFooter } from "./PackageFooter";
import { DebugChainFooter } from "../debug/DebugChainFooter";
import { getWorkflowRenderChainModules } from "./workflow-render-chain";
import { useCustomNodesRegistryVersion } from "./use-custom-nodes-registry";
import { useDebugStore } from "../debug/debug-store";
import { NODE_TITLE_H, resolveNodePackage } from "../workflow/workflow-utils";
import { FrontendOnlyBadge } from "../panels/RequiredSummary";
import {
  RgthreeFastGroupsBypasserBody,
  RgthreePowerLoraLoaderBody,
  RgthreeLabelBody,
} from "./RgthreeBodies";
import { FrostLayer } from "./NodeFrost";
import { WorkflowImagePreview } from "../workflow/WorkflowImagePreview";
import { useIOEditContext } from "./IOEditContext";
import { useHoverElevation } from "../workflow-editor/HoverElevation";
import { useFlowNodeEntries } from "./workflow-node-entries";
import { computeNodePalette, DARK_PALETTE_BASE, LIGHT_PALETTE_BASE } from "./workflow-node-palette";
import { FlowNodeHeader } from "./FlowNodeHeader";
import { FlowNodeCollapsedAnchors } from "./FlowNodeCollapsedAnchors";
import { FlowNodePinRows } from "./FlowNodePinRows";
import { FlowNodeWidgetRows } from "./FlowNodeWidgetRows";
import type { WorkflowNodeData } from "../workflow/workflow-types";

/** 节点角色配色定义（assignedRole → 标签 + 强调色）。 */
export const PORT_ROLES: Array<{
  bg: string;
  color: string;
  key: string;
  label: string;
}> = [
  {
    key: "positiveNode",
    label: "正向提示词",
    color: "#a78bfa",
    bg: "rgba(167,139,250,0.15)",
  },
  {
    key: "negativeNode",
    label: "反向提示词",
    color: "#f87171",
    bg: "rgba(248,113,113,0.15)",
  },
  {
    key: "checkpointNode",
    label: "模型(Checkpoint)",
    color: "#60a5fa",
    bg: "rgba(96,165,250,0.15)",
  },
  {
    key: "samplerNode",
    label: "采样器",
    color: "#fb923c",
    bg: "rgba(251,146,60,0.15)",
  },
  {
    key: "inputImageNode",
    label: "输入图像",
    color: "#22d3ee",
    bg: "rgba(34,211,238,0.15)",
  },
];

/* ── 流画布的节点数据（必须满足 Record<string, unknown>，@xyflow/react 要求） ── */
export const INPUT_ROW_HEIGHT = 22; // px per input row (matches the py-1 + text-2xs row)
export const HEADER_TOTAL = 60; // header (32) + #id bar (22) + small breathing room (6)

/*（注：以前用这些常量覆盖 `<Handle top: ...>`，好让句柄与行
 *  对齐。现在不这么做了 —— React Flow 会自动把每个句柄钉到
 *  其行的 `top: 50%`。常量留着，供日后布局改动参考。） */

type FlowEntries = ReturnType<typeof useFlowNodeEntries>;
type FlowPalette = ReturnType<typeof computeNodePalette>;

function when(condition: boolean, content: React.ReactNode): React.ReactNode {
  return condition ? content : null;
}

function resolveFlowNodePalette(
  data: WorkflowNodeData,
  role: { color?: string } | undefined,
  resolvedTheme: string | undefined,
): FlowPalette {
  return computeNodePalette(
    data,
    role,
    resolvedTheme === "light" ? LIGHT_PALETTE_BASE : DARK_PALETTE_BASE,
  );
}

function flowNodeCardStyle(input: {
  data: WorkflowNodeData;
  entries: FlowEntries;
  hasSize: boolean;
  isCollapsed: boolean;
  palette: FlowPalette;
  selected: boolean | undefined;
}): React.CSSProperties {
  const { data, entries, hasSize, isCollapsed, palette, selected } = input;
  return {
    // 宽度在有 ComfyUI 保存的 `size.w` 时跟随它；高度交给
    // 内容驱动（`auto`），卡片随端口 / widget 长高，
    // 折叠时缩回标题栏高度。
    width: hasSize ? data.size?.w : undefined,
    height: "auto",
    minWidth: hasSize ? data.size?.w : entries.outputs.length > 0 ? 268 : 248,
    // data.size.h 是**卡片体内容**高度；外层 div 还包含
    // 钉住的 NODE_TITLE_H 标题栏，所以下限是内容 + 标题。
    minHeight: isCollapsed
      ? NODE_TITLE_H
      : hasSize
        ? (data.size?.h ?? 0) + NODE_TITLE_H
        : undefined,
    // 不设 maxWidth 上限 —— ComfyUI 允许用户自由缩放节点框。
    borderColor: palette.nodeBorder,
    // 卡片体一律铺**不透明**底色（角色微着色）。旁路 / 停用节点的模式色
    // 由 <FrostLayer> 叠在底色之上 —— 不再用半透明底 + backdrop-filter
    // 透采画布：那会让悬停抬层改变毛玻璃取样背影，
    // 节点颜色随悬停漂移。
    isolation: "isolate",
    background: palette.nodeBgOpaque,
    outline: selected === true ? "2px solid rgba(56,189,248,0.9)" : "none",
    outlineOffset: selected === true ? "2px" : undefined,
  };
}

function shouldShowFrost(palette: FlowPalette): boolean {
  return palette.modeColor !== null && palette.modeColor !== "" && palette.nodeMode !== 0;
}

function shouldShowPinRows(isCollapsed: boolean, entries: FlowEntries): boolean {
  return !isCollapsed && (entries.uniqueConnEntries.length > 0 || entries.outputs.length > 0);
}

function shouldShowWidgetRows(
  isCollapsed: boolean,
  entries: FlowEntries,
  isPowerLoraLoader: boolean,
): boolean {
  return !isCollapsed && entries.visibleWidgetEntries.length > 0 && !isPowerLoraLoader;
}

function fastGroupMatchTitleOf(data: WorkflowNodeData): string | null {
  const matchTitle = data.properties?.["matchTitle"];
  return data.classType === "Fast Groups Bypasser (rgthree)" && typeof matchTitle === "string"
    ? matchTitle
    : null;
}

function shouldShowImagePreviews(isCollapsed: boolean, entries: FlowEntries): boolean {
  return !isCollapsed && entries.imagePreviewEntries.length > 0;
}

function shouldShowDefaultInHandle(entries: FlowEntries): boolean {
  return entries.uniqueConnEntries.length === 0 && entries.uniqueWidgetEntries.length === 0;
}

function shouldShowDebugFooter(isCollapsed: boolean, debugMode: boolean): boolean {
  return !isCollapsed && debugMode;
}

export const FlowNode = React.memo(
  ({ data, selected }: { data: WorkflowNodeData; selected?: boolean }) => {
    const role = PORT_ROLES.find((candidate) => candidate.key === data.assignedRole);
    const io = useIOEditContext();
    /* 自定义节点注册表被重新灌入时，这一格要重算：下面的包名页脚与调试态的渲染链
     * 标签读的是 `~/config/custom-nodes` 里就地替换的 map，而 FlowNode 是 memo 的。
     * 只调不读返回值是有意的 —— 订阅本身就是「变了」的信号（理由见该 hook 的文件头）。 */
    useCustomNodesRegistryVersion();
    /* 视口缩放**不**在节点层订阅：旧毛玻璃的缩放补偿已随 #4578 移除
     *  （着色层不再透采画布），画布缩放与节点重渲染彻底无关。 */
    const debugMode = useDebugStore((state) => state.debugMode);

    /* 悬浮置顶：鼠标指着的节点压住连线。
     *  状态是本节点自己的 —— 鼠标进出只重渲染被指的这一个节点。 */
    const { hoverHandlers, hoverRef } = useHoverElevation();

    /* 输入 / 输出行分桶与配色住在兄弟模块里，
     *  下面的渲染器只编排布局。 */
    const entries = useFlowNodeEntries(data);
    /* 节点卡片表面色（body / header / border / title / dot）与主题联动 ——
     *  与画布其它表面的口径一致，浅色下是一张浅卡，深色下取回原深色。
     *  resolvedTheme 在首帧可能还是 undefined（挂载前），此时按 Dark 起步，
     *  与 ThemeProvider 的 defaultTheme 一致，避免闪一帧浅卡。 */
    const { resolvedTheme } = useTheme();
    const palette = resolveFlowNodePalette(data, role, resolvedTheme);

    /* 折叠态（ComfyUI LiteGraph 的 `flags.collapsed`）。导入配置里的
     *  标记只播下**初始**值；此后由用户开关接管状态
     *  （天真地写 `dataCollapsed || userCollapsed` 会让
     *  初始就折叠的节点永远展不开）。 */
    const [userCollapsed, setUserCollapsed] = useState<boolean>(data.flags?.["collapsed"] === true);
    const isCollapsed = userCollapsed;

    /* 显示标题优先用 zh-CN 友好映射 → ComfyUI 的原始 `title` →
     *  美化后的 class_type。 */
    const displayTitle = friendlyNodeTitle(data.classType, data.title, "zh");
    /* rgthree Label 节点的文字铺满整张卡片，没有**独立的**
     *  ComfyUI 标题栏 —— 对它们抑制标准头部。 */
    const isLabel = data.classType === "Label (rgthree)";
    /* rgthree Power Lora Loader 自带 Lora 堆栈主体 —— 这个
     *  classType 跳过标准 widget 主体区。 */
    const isPowerLoraLoader = data.classType === "Power Lora Loader (rgthree)";

    /* 导入配置带精确盒子尺寸时，节点被强制成
     *  那几个尺寸；卡片体则按原始**内容**高度伸缩。 */
    const hasSize = !!data.size;
    const cardStyle = flowNodeCardStyle({ data, entries, hasSize, isCollapsed, palette, selected });
    const fastGroupMatchTitle = fastGroupMatchTitleOf(data);
    const labelProperties = data.properties ?? {};
    const groups = data.groups ?? [];
    const rawWidgetValues = data.rawWidgetValues ?? [];

    return (
      <div
        className="relative flex flex-col rounded-lg border shadow-[0_4px_20px_var(--color-shadow-strong)]"
        data-node-id={data.nodeId}
        ref={hoverRef}
        {...hoverHandlers}
        style={cardStyle}
      >
        {when(
          shouldShowFrost(palette),
          <FrostLayer color={palette.modeColor ?? ""} nodeMode={palette.nodeMode} />,
        )}
        {/* 悬停角括号（ISSUE #4549）—— 悬浮反馈只在四角出现括号装饰，节点
         *  本体不变色。显隐由 React Flow 外壳的 `data-hovered`（useHoverElevation
         *  写入）经 CSS 切换，不在 React 状态里，鼠标进出不重渲染节点。
         *  样式与档位唯一出口在 globals.css（`flow-node-corner-*`）。 */}
        <span aria-hidden className="flow-node-corner flow-node-corner-tl" />
        <span aria-hidden className="flow-node-corner flow-node-corner-tr" />
        <span aria-hidden className="flow-node-corner flow-node-corner-bl" />
        <span aria-hidden className="flow-node-corner flow-node-corner-br" />
        {/* 头部 —— 钉在 NODE_TITLE_H（litegraph 的 NODE_TITLE_HEIGHT）。
         *  rgthree Label 节点整个抑制（见 `isLabel`）。 */}
        {when(
          !isLabel,
          <FlowNodeHeader
            data={data}
            displayTitle={displayTitle}
            io={io}
            isCollapsed={isCollapsed}
            onToggleCollapsed={() => {
              setUserCollapsed((value) => !value);
            }}
            outputs={entries.outputs}
            palette={palette}
            role={role}
          />,
        )}

        {/* 折叠态句柄锚点 —— 装饰性圆柱 + 不可见的
         *  每端口 Handle，切换时连线永不脱落。 */}
        {when(
          isCollapsed,
          <FlowNodeCollapsedAnchors
            data={data}
            orderedEntries={entries.orderedEntries}
            outputs={entries.outputs}
          />,
        )}

        {/* 顶部针脚区 —— 纯连接型输入与输出配在
         *  同一行。折叠时隐藏。 */}
        {when(
          shouldShowPinRows(isCollapsed, entries),
          <FlowNodePinRows
            data={data}
            io={io}
            outputs={entries.outputs}
            rawMeta={entries.rawMeta}
            uniqueConnEntries={entries.uniqueConnEntries}
          />,
        )}

        {/* Widget 输入区 —— 只有旋钮。Power Lora
         *  Loader 跳过（它自带堆栈），折叠时隐藏。 */}
        {when(
          shouldShowWidgetRows(isCollapsed, entries, isPowerLoraLoader),
          <FlowNodeWidgetRows
            data={data}
            hasSize={hasSize}
            io={io}
            rawMeta={entries.rawMeta}
            visibleWidgetEntries={entries.visibleWidgetEntries}
          />,
        )}

        {/* rgthree Fast Groups Bypasser 运行时主体 —— 每个匹配 `matchTitle`
         *  的分组一行开关（PATCH → 写入 rawJson）。 */}
        {when(
          fastGroupMatchTitle !== null,
          <RgthreeFastGroupsBypasserBody groups={groups} matchTitle={fastGroupMatchTitle ?? ""} />,
        )}

        {/* rgthree Power Lora Loader 运行时主体 —— 由 `widgets_values`
         *  渲染 lora 堆栈。只读。 */}
        {when(isPowerLoraLoader, <RgthreePowerLoraLoaderBody widgets={rawWidgetValues} />)}

        {/* rgthree Label 运行时主体 —— 按 `properties` 里的样式
         *  绘制标题，铺满这张（无头部的）卡片。 */}
        {when(isLabel, <RgthreeLabelBody properties={labelProperties} text={data.title} />)}

        {/* IMAGE 输入的内联缩略图预览 —— 每个带
         *  `preview: true` 的 rawInput（LoadImage 家族）都在卡片体
         *  尾部得到一个 ComfyUI 风格的预览。 */}
        {when(
          shouldShowImagePreviews(isCollapsed, entries),
          <div className="flex flex-col gap-2 px-2 pt-1 pb-2">
            {entries.imagePreviewEntries.map((entry) => (
              <WorkflowImagePreview entry={entry} key={entry.name} />
            ))}
          </div>,
        )}

        {/* 无输入节点的默认目标句柄：未映射/兜底边总要锚点。此前是可见紫点，
          但 Loader/EmptyLatentImage 等本无入端口，孤点像渲染 bug；改为完全透明 + isConnectable=false ——
          保留锚点能力（既有 fallback 边不断），视觉上不再出现。 */}
        {when(
          shouldShowDefaultInHandle(entries),
          <Handle
            className="size-2.5! border-0!"
            id="__default_in"
            isConnectable={false}
            position={Position.Left}
            style={{ left: -5, opacity: 0, pointerEvents: "none" }}
            type="target"
          />,
        )}

        {/* 通用源句柄 —— 始终存在但不可见，好让解析不出精确
         *  "out:<name>" 句柄的边仍能锚定。 */}
        <Handle
          id="out"
          isConnectable={false}
          position={Position.Right}
          style={{ opacity: 0, right: -5 }}
          type="source"
        />

        {/* ComfyUI 原生左下角底栏：包来源 + frontend_only
         *  徽标。折叠时都隐藏。 */}
        {when(
          !isCollapsed,
          <>
            <PackageFooter
              classType={data.classType}
              name={resolveNodePackage(data.classType, data.properties)}
            />
            {when(data.properties?.["frontend_only"] === true, <FrontendOnlyBadge />)}
          </>,
        )}
        {/* 调试模式 — 非折叠时在 PackageFooter 下方渲染渲染链路
         *  模块标签（仅 debugMode 开启时由 DebugChainFooter 自行显示）。 */}
        {when(
          shouldShowDebugFooter(isCollapsed, debugMode),
          <DebugChainFooter modules={getWorkflowRenderChainModules(data.classType)} />,
        )}
      </div>
    );
  },
);
FlowNode.displayName = "FlowNode";
