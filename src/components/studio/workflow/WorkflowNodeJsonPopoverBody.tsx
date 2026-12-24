"use client";

import { CHIP_NEUTRAL_COLOR, Chip } from "../panels/RequiredSummary.tsx";
import { Hint } from "~/components/ui/hint";
import { Button } from "~/components/ui/button";
import type { NodeJsonViewerRequest } from "./workflow-types";
import type { RawNodeJson } from "./WorkflowNodeJsonPopoverParts";

const TAB_LABELS: Record<"saved" | "view", { hint: string; label: string }> = {
  saved: {
    hint: "执行条目：detail.graph[nodeId] —— 从工作流原件派生的节点条目；不含画布元数据",
    label: "执行 · 节点条目",
  },
  view: {
    hint: "RAW 格式：detail.rawJson.nodes[id] —— 与整工作流「查看 JSON」RAW 逐字节一致",
    label: "RAW · 节点视图",
  },
};

const JsonPopoverTab = ({
  accentAlpha,
  active,
  tabKey,
  onSelect,
}: {
  accentAlpha: (percent: number) => string;
  active: boolean;
  onSelect: (key: "saved" | "view") => void;
  tabKey: "saved" | "view";
}) => {
  const copy = TAB_LABELS[tabKey];
  return (
    <Hint label={copy.hint}>
      <Button
        aria-selected={active}
        className="h-auto font-normal"
        onClick={() => {
          onSelect(tabKey);
        }}
        role="tab"
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: 11,
          padding: "5px 10px",
          borderRadius: "6px 6px 0 0",
          border: `1px solid ${active ? accentAlpha(33) : "var(--color-border-subtle)"}`,
          borderBottom: active
            ? `1px solid ${accentAlpha(20)}`
            : "1px solid var(--color-border-subtle)",
          background: active ? accentAlpha(13) : "var(--color-subtle)",
          color: active ? "var(--color-ink)" : "var(--color-ink-muted)",
        }}
        variant="ghost"
      >
        {copy.label}
      </Button>
    </Hint>
  );
};

const JsonPopoverTabList = ({
  accentAlpha,
  setTab,
  tab,
}: {
  accentAlpha: (percent: number) => string;
  setTab: (tab: "saved" | "view") => void;
  tab: "saved" | "view";
}) => (
  <div
    aria-label="节点 JSON 视图切换"
    role="tablist"
    style={{
      display: "flex",
      gap: 4,
      padding: "6px 10px 0 14px",
      background: "var(--color-subtle)",
      borderBottom: "1px solid var(--color-border-subtle)",
    }}
  >
    {(["view", "saved"] as const).map((key) => (
      <JsonPopoverTab
        accentAlpha={accentAlpha}
        active={tab === key}
        key={key}
        onSelect={setTab}
        tabKey={key}
      />
    ))}
  </div>
);

const SavedSummaryChips = ({ json }: { json: RawNodeJson | null }) => (
  <>
    {json && "widgets_values" in json && (
      <Chip color={CHIP_NEUTRAL_COLOR} label={`widgets: ${json.widgets_values?.length ?? 0} 项`} />
    )}
    {json && "inputs" in json && (
      <Chip
        color={CHIP_NEUTRAL_COLOR}
        label={`inputs: ${Object.keys(json.inputs ?? {}).length} 个`}
      />
    )}
    {json && "outputs" in json && (
      <Chip color={CHIP_NEUTRAL_COLOR} label={`outputs: ${json.outputs?.length ?? 0} 个`} />
    )}
    {!json && <Chip color="var(--color-warning)" label="节点未在派生图中" />}
  </>
);

const ViewSummaryChips = ({ viewObj }: { viewObj: RawNodeJson | null }) => (
  <>
    {viewObj?.inputs && (
      <Chip
        color={CHIP_NEUTRAL_COLOR}
        label={`inputs: ${Object.keys(viewObj.inputs ?? {}).length} 个`}
      />
    )}
    {viewObj?.outputs && Array.isArray(viewObj.outputs) && (
      <Chip color={CHIP_NEUTRAL_COLOR} label={`outputs: ${viewObj.outputs.length} 个`} />
    )}
    {viewObj?.widgets_values && Array.isArray(viewObj.widgets_values) && (
      <Chip color={CHIP_NEUTRAL_COLOR} label={`widgets: ${viewObj.widgets_values.length} 项`} />
    )}
    {viewObj?.properties && (
      <Chip
        color={CHIP_NEUTRAL_COLOR}
        label={`properties: ${Object.keys(viewObj.properties ?? {}).length} 项`}
      />
    )}
    {viewObj?.pos && Array.isArray(viewObj.pos) && (
      <Chip
        color={CHIP_NEUTRAL_COLOR}
        label={`pos: ${viewObj.pos.map((num) => Math.round(num)).join(", ")}`}
      />
    )}
    {!viewObj && <Chip color="var(--color-warning)" label="无画布态数据 — 缺少工作流原件" />}
  </>
);

const JsonPopoverSummary = ({
  accentAlpha,
  json,
  modeColor,
  modeLabel,
  nodeMode,
  tab,
  viewObj,
}: {
  accentAlpha: (percent: number) => string;
  json: RawNodeJson | null;
  modeColor: string;
  modeLabel: string;
  nodeMode: number;
  tab: "saved" | "view";
  viewObj: RawNodeJson | null;
}) => (
  <div
    style={{
      display: "flex",
      flexWrap: "wrap",
      gap: 6,
      padding: "8px 14px",
      background: accentAlpha(7),
      borderBottom: "1px solid var(--color-border-subtle)",
    }}
  >
    <Chip color={modeColor} label={`mode ${nodeMode} · ${modeLabel}`} />
    {tab === "saved" ? <SavedSummaryChips json={json} /> : <ViewSummaryChips viewObj={viewObj} />}
  </div>
);

const JsonPopoverFooter = ({ tab }: { tab: "saved" | "view" }) => (
  <div
    style={{
      padding: "6px 14px 8px",
      fontSize: 10.5,
      color: "var(--color-ink-muted)",
      borderTop: "1px solid var(--color-border-subtle)",
      display: "flex",
      justifyContent: "space-between",
    }}
  >
    <span>
      {tab === "saved"
        ? "展示的是从工作流原件派生的 `detail.graph[nodeId]` 条目。"
        : "画布视图：聚合 raw 元数据 + 画布坐标；非导出字节 — 仅排查用。"}
    </span>
    <span style={{ fontFamily: "var(--font-mono)" }}>esc ×</span>
  </div>
);

/** JSON 弹层的正文：视图 / 执行条目页签、摘要芯片、JSON 正文与底部说明。 */
export const WorkflowNodeJsonPopoverBody = ({
  accentAlpha,
  json,
  modeColor,
  modeLabel,
  nodeMode,
  pretty,
  request,
  setTab,
  tab,
  viewObj,
}: {
  accentAlpha: (percent: number) => string;
  json: RawNodeJson | null;
  modeColor: string;
  modeLabel: string;
  nodeMode: number;
  pretty: string;
  request: NodeJsonViewerRequest;
  setTab: (tab: "saved" | "view") => void;
  tab: "saved" | "view";
  viewObj: RawNodeJson | null;
}) => (
  <>
    <JsonPopoverTabList accentAlpha={accentAlpha} setTab={setTab} tab={tab} />
    <JsonPopoverSummary
      accentAlpha={accentAlpha}
      json={json}
      modeColor={modeColor}
      modeLabel={modeLabel}
      nodeMode={nodeMode}
      tab={tab}
      viewObj={viewObj}
    />
    <pre
      key={`${request.nodeId}-${request.kind}-${tab}-${pretty.length}`}
      style={{
        margin: 0,
        padding: "12px 14px",
        overflow: "auto",
        flex: 1,
        fontFamily: "var(--font-mono)",
        fontSize: 11.5,
        lineHeight: 1.55,
        color: "var(--color-ink)",
        background: "var(--color-subtle)",
        whiteSpace: "pre",
        userSelect: "text",
      }}
    >
      {pretty}
    </pre>
    <JsonPopoverFooter tab={tab} />
  </>
);
