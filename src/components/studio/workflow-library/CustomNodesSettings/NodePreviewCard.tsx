"use client";

import { useCallback, useMemo, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { colorFor, type ManifestNodeRaw } from "~/config/custom-nodes";
import { PortRow, WidgetValueChip } from "./SettingsParts";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { cn } from "~/lib/utils";
import type { CustomNodesSettingsController } from "./hooks/use-custom-nodes-settings";

/* ──────────────────────────────────────────────────────────────────────── */
/* NodePreviewCard —— 一个自定义节点的小型 ComfyUI 风预览。       */
/*                                                                            */
/*  布局镜像官方 ComfyUI Web UI 里同一节点看到的样子：                */
/*  实色头部（取自节点的 `category`）配                            */
/*  收起箭头与类别徽标，然后卡片体分成两区：                      */
/*                                                                            */
/*    1. 类型端口（没有 `widget` 字段的输入 / 输出）—— 画成          */
/*       小的左右配对行，带彩色句柄圆点与                          */
/*       大写类型章，模仿节点卡片上的 ComfyUI 边框。              */
/*    2. widget（带 `widget` 字段的输入）—— 一行标签 + 默认值，      */
/*       排布与画布上的参数行一致。                                */
/*                                                                            */
/*  默认收起：只有彩色头部加一行计数                                */
/* （「3 个类型端口 / 7 个 widget / 1 个输出」）。点头部展开。        */
/*  这与 ComfyUI 自身行为一致，也让包列表保持可扫读                  */
/*  即使面对 146 个节点的 WanVideoWrapper 包。                       */
/* ──────────────────────────────────────────────────────────────────────── */
export const NodePreviewCard = ({
  data,
  fallbackName,
  expanded,
  onToggle,
}: {
  data: ManifestNodeRaw | undefined;
  expanded: boolean;
  fallbackName: string;
  onToggle: () => void;
}) => {
  const color = colorFor(data?.category);
  const inputs = useMemo(() => data?.inputs ?? [], [data?.inputs]);
  const outputs = useMemo(() => data?.outputs ?? [], [data?.outputs]);
  const typed = useMemo(
    () =>
      inputs.filter(
        (input) => input.widget === undefined || input.widget === null || input.widget === "",
      ),
    [inputs],
  );
  const widgets = useMemo(
    () => inputs.filter((input) => input.widget !== null && input.widget !== undefined),
    [inputs],
  );
  /* 空串同义「无值」需回退 fallbackName（原 `||` 语义的显式写法）。 */
  const displayName = data?.displayName;
  const title = displayName !== undefined && displayName !== "" ? displayName : fallbackName;

  return (
    <div
      className="overflow-hidden rounded-lg font-sans"
      style={{
        /* 卡片表面是**结构性表面**（列表里的卡片，不是浮在内容上的极小叠层），
           必须随主题。此前写死 rgba(15,10,30,0.95)，Light 下仍是一块近黑卡片。 */
        background: "var(--color-card)",
        border: `1px solid ${expanded ? color : "var(--color-border-strong)"}`,
      }}
    >
      {/* 头部 —— 可点击展开。实色色带，取自类别。 */}
      {/* 原生 `<button>`：Enter/Space 与焦点语义免费（§16.2.4.29）；刻意不用
          `ui/disclosure`（形态不同，豁免见 scripts/gates/check-ui-primitives.cjs 的
          EXEMPT_FILES.P10）。 */}
      <Button
        /* 覆盖串排在 `variant` 之后（tailwind-merge 后面的类赢）：圆角 / 悬停底 /
         * 文字色都由这里接管，基元只提供键盘与焦点语义（§16.2.4.2 第 5 条）。 */
        className="hover:text-ink-bright flex w-full items-center justify-start gap-2 rounded-none px-2.5 text-left outline-none hover:bg-transparent"
        onClick={onToggle}
        style={{
          height: 28,
          background: color,
          color: "#fff",
        }}
        variant="ghost"
      >
        <span className="text-2xs leading-none">{expanded ? "▾" : "▸"}</span>
        <Hint label={title}>
          <span className="text-2xs flex-1 truncate font-bold" style={{ letterSpacing: 0.2 }}>
            {title}
          </span>
        </Hint>
        {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链 */}
        {data?.category !== undefined && data?.category !== "" && (
          <span
            className="text-4xs rounded-full px-1.5 py-px font-semibold"
            style={{ background: "rgba(0,0,0,0.28)" }}
          >
            {data.category}
          </span>
        )}
        {data?.outputNode === true && (
          <Hint label="前端专属 (OUTPUT_NODE)">
            <span
              className="text-4xs rounded-full px-1.5 py-px font-semibold"
              style={{ background: "rgba(255,255,255,0.22)" }}
            >
              ⇪
            </span>
          </Hint>
        )}
      </Button>

      {data ? (
        expanded ? (
          <div className="px-2.5 pt-1.5 pb-2">
            {/* 区 1 —— 类型端口（输入在左，输出在右） */}
            {(typed.length > 0 || outputs.length > 0) && (
              <div className="mb-1.5 grid" style={{ gridTemplateColumns: "1fr 1fr", gap: 4 }}>
                <div className="flex flex-col gap-0.75">
                  {typed.map((i, idx) => (
                    <PortRow
                      color={color}
                      key={`ti-${idx}`}
                      name={i.name}
                      side="in"
                      type={i.type}
                    />
                  ))}
                </div>
                <div className="flex flex-col items-end gap-0.75">
                  {outputs.map((output, idx) => (
                    <PortRow
                      color={color}
                      key={`to-${idx}`}
                      name={output.name}
                      side="out"
                      type={output.type}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* 区 2 —— widget（带标签的参数） */}
            {widgets.length > 0 && (
              <div
                className="flex flex-col gap-0.5 border-t pt-1.5"
                style={{ borderColor: "var(--color-border-subtle)" }}
              >
                {widgets.slice(0, 32).map((widget, idx) => (
                  <div className="text-2xs flex items-center gap-1.5" key={`w-${idx}`}>
                    <span
                      className="inline-block shrink-0 rounded-full"
                      style={{
                        width: 6,
                        height: 6,
                        background: color,
                        opacity: 0.7,
                      }}
                    />
                    <Hint label={widget.name}>
                      <span className="text-ink-soft min-w-0 flex-1 truncate">{widget.name}</span>
                    </Hint>
                    <WidgetValueChip value={widget.default} widget={widget.widget ?? null} />
                  </div>
                ))}
                {widgets.length > 32 && (
                  <div className="text-ink-muted text-3xs pl-3">… +{widgets.length - 32} more</div>
                )}
              </div>
            )}

            {typed.length === 0 && widgets.length === 0 && outputs.length === 0 && (
              <div className="text-ink-muted text-3xs py-1 text-center italic">
                无输入 / 输出参数
              </div>
            )}
          </div>
        ) : (
          <div className="text-ink-muted text-3xs flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5">
            <span>
              <span className="text-ink-bright font-mono">{typed.length}</span> typed
            </span>
            <span>
              <span className="text-ink-bright font-mono">{widgets.length}</span> widget
            </span>
            <span>
              <span className="text-ink-bright font-mono">{outputs.length}</span> output
            </span>
          </div>
        )
      ) : (
        <div className="text-ink-soft text-3xs px-2.5 py-1.5 italic">
          清单中未找到该节点（可能解析后未重导入此包）
        </div>
      )}
    </div>
  );
};

/* ── 卡片之外的两件：单张卡的外壳与其窗口化列表（从 NodesTab 原样搬来） ── */

/** 单包节点卡窗口化列表的三个常量。 */
/** 折叠态卡片的行高估计：一行标题（px-2.5 + 文本行）—— 展开后由
 * `measureElement` 实测接管，估计值只影响首帧与滚动条预算。 */
const CARD_ROW_ESTIMATE_PX = 44;
/** 卡间距，与 fallback 档的 `gap-1` 同一个值。 */
const CARD_GAP_PX = 4;
/** 卡列表的滚动视口上限：超过就容器内滚，不再把页面撑成几千像素。 */
const CARD_LIST_MAX_H_CLASS = "max-h-120 overflow-y-auto";

/** 单张卡（从层 3 的 `nodeTypeList.map` 里原样提出 —— 窗口化只改「哪几张在场」，
 * 不改卡本身的任何形态/行为）。 */
const CardRow = ({
  ct,
  manifestByNode,
  nodeCardExpansion,
}: {
  ct: string;
  manifestByNode: CustomNodesSettingsController["manifestByNode"];
  nodeCardExpansion: CustomNodesSettingsController["nodeCardExpansion"];
}) => {
  return (
    <NodePreviewCard
      data={manifestByNode[ct]}
      expanded={nodeCardExpansion.isExpanded(ct)}
      fallbackName={ct}
      onToggle={() => {
        nodeCardExpansion.toggle(ct);
      }}
    />
  );
};

/**
 * 单包节点卡的窗口化列表。用独立滚动容器而非文档滚动锚：
 * 多包可同时展开，offsetTop 会随其它面板开合漂移。TreeChildren 仍是行容器；
 * 未量测环境（jsdom clientHeight 恒 0）退化为全量渲染，否则清单变空白。
 */
export const NodeCardList = ({
  nodeTypeList,
  manifestByNode,
  nodeCardExpansion,
}: {
  manifestByNode: CustomNodesSettingsController["manifestByNode"];
  nodeCardExpansion: CustomNodesSettingsController["nodeCardExpansion"];
  nodeTypeList: Array<string>;
}) => {
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  // 与 ModelLibrary / ProjectOutputs 同一条误报豁免：virtualizer 的读数只在
  // 本组件 render 内消费，不外传给被 memo 的子组件。
  // oxlint-disable-next-line react/incompatible-library -- 库返回可变对象且只在渲染期只读，此调用刻意豁免
  const virtualizer = useVirtualizer({
    count: nodeTypeList.length,
    getScrollElement: () => scrollEl,
    estimateSize: () => CARD_ROW_ESTIMATE_PX + CARD_GAP_PX,
    overscan: 6,
    gap: CARD_GAP_PX,
  });
  const measured = (scrollEl?.clientHeight ?? 0) > 0;

  const renderCard = useCallback(
    (ct: string) => (
      <CardRow
        ct={ct}
        key={ct}
        manifestByNode={manifestByNode}
        nodeCardExpansion={nodeCardExpansion}
      />
    ),
    [manifestByNode, nodeCardExpansion],
  );

  if (!measured) {
    return (
      <div className={cn("flex flex-col gap-1", CARD_LIST_MAX_H_CLASS)} ref={setScrollEl}>
        {nodeTypeList.map(renderCard)}
      </div>
    );
  }
  return (
    <div className={CARD_LIST_MAX_H_CLASS} ref={setScrollEl}>
      <div
        style={{
          position: "relative",
          height: virtualizer.getTotalSize(),
          width: "100%",
        }}
      >
        {virtualizer.getVirtualItems().map((vi) => {
          const ct = nodeTypeList[vi.index];
          if (ct === undefined) {
            return null;
          }
          return (
            <div
              data-index={vi.index}
              key={vi.key}
              ref={virtualizer.measureElement}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${vi.start}px)`,
              }}
            >
              <CardRow
                ct={ct}
                manifestByNode={manifestByNode}
                nodeCardExpansion={nodeCardExpansion}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};
