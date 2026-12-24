// 选中节点 → 端口行关注级别：渲染层测试（判据已在 flow-focus-ports.test.ts）。
// 验「级别真的落到 DOM」：1) 有连线的行标签提亮加粗 + 背景提亮 + 圆点放大；
// 2) 无连线的行在选中态压暗；3) 未选中任何节点时全图原样。

import { afterEach, describe, expect, it } from "vitest";
import { cleanup } from "@testing-library/react";
import { renderWithFlow } from "../../../../tests/helpers/react-flow";
import { FlowNode } from "./WorkflowNode";
import {
  WFStoresProvider,
  createIOEditStore,
  createRgthreeGroupsStore,
  createNodeJsonViewerStore,
  type WFStores,
} from "../workflow-editor/WorkflowStores";
import {
  NODE_PORT_FOCUS_ACTIVE_KEY,
  NODE_PORT_FOCUS_DATA_KEY,
} from "./hooks/use-related-edges-highlight";
import type { WorkflowNodeData } from "../workflow/workflow-types.ts";

afterEach(cleanup);

/* 两类行：
 *  - `model`：纯连接行（TOP PINS），target Handle id = 端口名；
 *  - `seed` ：widget 行（参数行），target Handle id = 端口名。 */
const RAW_INPUTS = [
  { name: "model", type: "MODEL", isConnection: true },
  {
    name: "seed",
    type: "INT",
    isConnection: false,
    widget: { name: "seed" },
    widgetValue: 42,
  },
];

function nodeData(overrides: Partial<WorkflowNodeData> = {}): WorkflowNodeData {
  return {
    nodeId: "9",
    classType: "KSampler",
    title: "主采样器",
    inputs: {},
    assignedRole: null,
    inputSources: {},
    rawInputs: RAW_INPUTS,
    ...overrides,
  };
}

/* FlowNode 内的 NodeIdChip / IoCheckbox 经 useIOEditContext 读 WFStoresProvider
 * 下发的 store（与 WorkflowNode.test.tsx 同款包装：真实 store 工厂 + Provider）。 */
function makeStores(): WFStores {
  return {
    io: createIOEditStore("wf-test"),
    rgthree: createRgthreeGroupsStore({ workflowId: "wf-test", detail: null }),
    viewer: createNodeJsonViewerStore({
      detail: null,
      rawMetaById: {},
      positions: null,
      subgraphRawContext: null,
      subgraphStackLength: 0,
    }),
  };
}

/** 挂上端口关注标记渲染（模拟 useRelatedEdgesHighlight 写回节点 data 的结果）。 */
function renderWithPortFocus(portFocus: Record<string, string> | undefined, active: boolean) {
  const data = nodeData();
  if (portFocus !== undefined) {
    data[NODE_PORT_FOCUS_DATA_KEY] = portFocus;
  }
  data[NODE_PORT_FOCUS_ACTIVE_KEY] = active;
  return renderWithFlow(
    <WFStoresProvider stores={makeStores()}>
      <FlowNode data={data} />
    </WFStoresProvider>,
  );
}

function pinRow(handle: string): HTMLElement {
  const row =
    document.querySelector<HTMLElement>(`[data-pin-input="${handle}"]`) ??
    document.querySelector<HTMLElement>(`[data-input-key="${handle}"]`);
  expect(row).not.toBeNull();
  return row!;
}

function labelColor(row: HTMLElement): string {
  /* 标签 span 上的行内色（`var(--color-ink-bright)`）—— 原生 `title=` 撤干净，
   * 悬浮说明改走 <Hint>，所以不能再按 title 找；同一行里第一个带行内色的
   * span 就是（输入侧）标签。 */
  const span = row.querySelector<HTMLElement>("span[style*='color']");
  expect(span).not.toBeNull();
  return span!.style.color;
}

function portHandle(row: HTMLElement): HTMLElement {
  const handle = row.querySelector<HTMLElement>("[data-handleid]");
  expect(handle).not.toBeNull();
  return handle!;
}

describe("端口行关注级别渲染", () => {
  it("上游行（有连线落到）：行提亮、标签提亮加粗、端口放大", () => {
    renderWithPortFocus({ model: "upstream" }, true);
    const row = pinRow("model");
    expect(row.style.background).not.toBe("");
    expect(labelColor(row)).toContain("ink-bright");
    expect(portHandle(row).style.width).toBe("12px");
  });

  it("下游行同样提亮（方向只影响语义，不影响可见性）", () => {
    renderWithPortFocus({ model: "downstream" }, true);
    const row = pinRow("model");
    expect(row.style.background).not.toBe("");
    expect(portHandle(row).style.width).toBe("12px");
  });

  it("选中态下没连线的行压暗，相关行才跳得出来", () => {
    renderWithPortFocus({ model: "upstream" }, true);
    const unrelated = pinRow("seed");
    /* 整行压暗（标签与端点一起）：线条的「亮」要靠周围的「暗」托出来。 */
    expect(unrelated.style.opacity).toBe("0.45");
    expect(unrelated.style.background).toBe("");
  });

  it("related（两端都选中）不强加提亮，只说「这一行有连线」", () => {
    renderWithPortFocus({ model: "related" }, true);
    const row = pinRow("model");
    expect(row.style.background).toBe("");
    expect(row.style.opacity).toBe("");
    expect(portHandle(row).style.width).toBe("10px");
  });

  it("没有选中任何节点：整张节点保持原样（不因一次误点发灰）", () => {
    renderWithPortFocus(undefined, false);
    for (const handle of ["model", "seed"]) {
      const row = pinRow(handle);
      expect(row.style.opacity).toBe("");
      expect(row.style.background).toBe("");
    }
  });

  it("输出侧的标记按 `out:<名字>` 落在同一行（TOP PINS 共享行）", () => {
    renderWithPortFocus({ "out:LATENT": "downstream" }, true);
    const row = document.querySelector<HTMLElement>('[data-pin-output="LATENT"]')!;
    expect(row).not.toBeNull();
    expect(row.style.background).not.toBe("");
    const handle = row.querySelector<HTMLElement>('[data-handleid="out:LATENT"]')!;
    expect(handle.style.width).toBe("12px");
  });
});
