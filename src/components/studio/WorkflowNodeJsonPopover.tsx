"use client";
/* ════════════════════════════════════════════════════════════════════════
 *  WorkflowNodeJsonPopover.tsx — 节点 JSON 查看弹层（纯展示组件）。
 *  不 import 任何 store / context：靠这一条打破与 WorkflowStores.tsx 的循环依赖
 *  （WorkflowStores → NodeJsonPopover → store hooks 消费方，无环）；本文件只接收 props 渲染。
 * ════════════════════════════════════════════════════════════════════════ */
import { useMemo, useState } from "react";
import { Hint } from "~/components/ui/hint";
import { WorkflowNodeJsonPopoverBody } from "./WorkflowNodeJsonPopoverBody";
import { Popover, PopoverContent } from "~/components/ui/popover";
import { Button } from "~/components/ui/button";
import { useFlashState } from "~/components/ui/use-flash-state";
import { copyFailureText, useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { anchorRectToVirtualElement } from "~/lib/dom-rect";
import type { NodeJsonViewerRequest } from "./workflow-types";
import type { RawNodeJson, RawNodeView } from "./WorkflowNodeJsonPopoverParts";
import { META_KEY, buildViewJson } from "./WorkflowNodeJsonPopoverParts";

export type { RawNodeJson, RawNodeView };

const MODE_KEY = "mode";

function resolveNodeMode(json: RawNodeJson | null, nodeView: RawNodeView | null): number {
  const metaMode = json?.[META_KEY]?.[MODE_KEY];
  if (typeof nodeView?.raw?.mode === "number") {
    return nodeView.raw.mode;
  }
  if (typeof metaMode === "number") {
    return metaMode;
  }
  return typeof json?.mode === "number" ? json.mode : 0;
}

function nodeModeLabel(nodeMode: number): string {
  if (nodeMode === 4) {
    return "Bypass";
  }
  return nodeMode === 2 ? "Disabled" : "Normal";
}

function nodeModeColor(nodeMode: number): string {
  if (nodeMode === 4) {
    return "var(--color-accent-soft)";
  }
  return nodeMode === 2 ? "var(--color-ink-faint)" : "var(--color-success-strong)";
}

export const NodeJsonPopover = ({
  request,
  getJson,
  getView,
  onDismiss,
}: {
  getJson: (nodeId: string) => RawNodeJson | null;
  getView: (nodeId: string) => RawNodeView | null;
  onDismiss: () => void;
  request: NodeJsonViewerRequest;
}) => {
  const json = useMemo(() => getJson(request.nodeId), [getJson, request.nodeId]);
  const nodeView = useMemo(() => getView(request.nodeId) ?? null, [getView, request.nodeId]);
  const [tab, setTab] = useState<"saved" | "view">("view");
  const viewObj = useMemo(() => buildViewJson(nodeView), [nodeView]);
  const pretty = useMemo(() => {
    if (tab === "saved") {
      return json ? JSON.stringify(json, null, 2) : "（节点详情尚未加载 — 等待 detail.ready）";
    }
    if (viewObj) {
      return JSON.stringify(viewObj, null, 2);
    }
    if (json) {
      const thin: RawNodeJson = {};
      if (typeof json.class_type === "string") {
        thin.class_type = json.class_type;
      }
      if (json.inputs && typeof json.inputs === "object") {
        thin.inputs = json.inputs;
      }
      if (json[META_KEY] && Object.keys(json[META_KEY]).length) {
        thin[META_KEY] = json[META_KEY];
      }
      if (Object.keys(thin).length) {
        return JSON.stringify(thin, null, 2);
      }
    }
    return "（节点详情尚未加载 — 等待 detail.ready）";
  }, [tab, json, viewObj]);

  /* 用户点下芯片时冻结的矩形 → 虚拟锚点（Floating UI 的 VirtualElement
   *  只需 getBoundingClientRect）。浮层存续期间锚点不跟着画布平移 / 缩放走，
   *  与 anchorRect 的语义一致（见 NodeJsonViewerRequest 的注释）。 */
  const anchorElement = useMemo(
    () => () => anchorRectToVirtualElement(request.anchorRect),
    [request.anchorRect],
  );

  const copied = useFlashState();
  /* 成败都改口（规范 16 §16.2.4.43）：此前失败时静默，按钮一动不动 ——
   * 用户看到的是「点了没反应」，而真正的原因是剪贴板不可用。 */
  const [copyFailed, setCopyFailed] = useState(false);
  const handleCopy = useCopyFeedback({
    onSuccess: () => {
      setCopyFailed(false);
      copied.flash();
    },
    onFailure: () => {
      setCopyFailed(true);
    },
  });
  const accent = request.kind === "subgraph" ? "var(--color-primary)" : "var(--color-info)";
  /** 带透明度的 accent —— `var()` 不能拼 hex alpha，走 color-mix。 */
  const accentAlpha = (percent: number) => `color-mix(in srgb, ${accent} ${percent}%, transparent)`;
  const nodeClass = json?.class_type ?? "?";
  const nodeMode = resolveNodeMode(json, nodeView);
  const modeLabel = nodeModeLabel(nodeMode);
  const modeColor = nodeModeColor(nodeMode);

  return (
    /* 浮层走 ui/popover（规范 16 §16.2.3 P2）：遮罩点击、Esc 关闭与**定位**都交 base-ui —— 这里把
       用户点下时冻结的锚点矩形包成虚拟锚点，翻转与视口内收边由 Positioner 算，本组件不再自夹紧。
       此前 `ui/dialog` 配 `top-24 left-1/2` 丢掉了锚点：基类 `top-1/2 -translate-y-1/2` 叠加后浮层被
       推到视口之上（实测 `top: -174`），头部与 JSON 开头被裁在视口外（ISSUE #717）。 */
    /* SAFETY: 类型断言已复核 */
    <Popover
      modal
      onOpenChange={(next) => {
        if (!next) {
          onDismiss();
        }
      }}
      open
    >
      <PopoverContent
        anchor={anchorElement}
        aria-label={`节点 #${request.nodeId} 的原始 JSON`}
        className="w-115 max-w-[calc(100vw-2rem)] gap-0 border-0 bg-transparent p-0 shadow-none ring-0"
        collisionPadding={12}
        onMouseDown={(event) => {
          event.stopPropagation();
        }}
        positionerClassName="max-h-[60vh]"
      >
        <span className="sr-only">节点 #{request.nodeId} 的原始 JSON</span>
        <div
          style={{
            width: 460,
            maxHeight: "60vh",
            borderRadius: 12,
            background: "var(--color-bg)",
            border: `1px solid ${accentAlpha(33)}`,
            boxShadow: `0 20px 48px var(--color-shadow-strong), 0 0 0 1px var(--color-border-subtle) inset, 0 0 24px ${accentAlpha(
              20,
            )}`,
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
            fontFamily: "var(--font-sans)",
          }}
        >
          <div
            aria-hidden
            style={{
              height: 2,
              background: `linear-gradient(90deg, ${accent} 0%, ${accentAlpha(33)} 60%, transparent 100%)`,
            }}
          />
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "10px 12px 8px 14px",
              borderBottom: "1px solid var(--color-border-subtle)",
            }}
          >
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                minWidth: 0,
                flex: 1,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 11,
                  color: "var(--color-ink-muted)",
                  textTransform: "uppercase",
                  letterSpacing: 0.6,
                }}
              >
                <span style={{ fontSize: 11 }}>📋</span>
                <span>节点 JSON</span>
                <span style={{ color: "var(--color-ink-faintest)" }}>·</span>
                <span
                  style={{
                    fontFamily: "var(--font-mono)",
                    color: accent,
                  }}
                >
                  #{request.nodeId}
                </span>
              </div>
              <Hint label={nodeClass}>
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: "var(--color-ink)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {nodeClass}
                </div>
              </Hint>
            </div>
            <Hint label={copyFailed ? copyFailureText() : "复制 JSON 到剪贴板"}>
              <Button
                className="font-normal"
                onClick={() => {
                  handleCopy(pretty);
                }}
                size="xs"
                style={{
                  background: copied.on ? accentAlpha(15) : "var(--color-subtle)",
                  color: copied.on ? accent : "var(--color-ink)",
                  border: `1px solid ${copied.on ? accentAlpha(40) : "var(--color-border-strong)"}`,
                }}
                variant="outline"
              >
                {copyFailed ? "复制失败" : copied.on ? "✓ 已复制" : "⧉ 复制"}
              </Button>
            </Hint>
            <Hint label="关闭 (Esc)">
              <Button
                aria-label="关闭"
                className="rounded-md text-sm leading-none"
                onClick={onDismiss}
                size="icon-sm"
                style={{
                  background: "var(--color-subtle)",
                  border: "1px solid var(--color-border-strong)",
                  color: "var(--color-ink-muted)",
                }}
                variant="outline"
              >
                ×
              </Button>
            </Hint>
          </div>
          <WorkflowNodeJsonPopoverBody
            accentAlpha={accentAlpha}
            json={json}
            modeColor={modeColor}
            modeLabel={modeLabel}
            nodeMode={nodeMode}
            pretty={pretty}
            request={request}
            setTab={setTab}
            tab={tab}
            viewObj={viewObj}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
};
