import { afterEach, describe, expect, it } from "vitest";
import { ReactFlowProvider } from "@xyflow/react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { WorkflowSubgraphNode } from "./WorkflowSubgraphNode";
import { TooltipProvider } from "~/components/ui/tooltip";
import {
  WFStoresProvider,
  createIOEditStore,
  createRgthreeGroupsStore,
  createNodeJsonViewerStore,
  type WFStores,
} from "../workflow-editor/WorkflowStores";

afterEach(cleanup);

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

function renderNode(ui: ReactNode, stores: WFStores = makeStores()) {
  return render(
    /* `Hint` 的浮层要 `TooltipProvider`（应用里挂在根布局上）。 */
    <TooltipProvider delay={0}>
      <ReactFlowProvider>
        <WFStoresProvider stores={stores}>{ui}</WFStoresProvider>
      </ReactFlowProvider>
    </TooltipProvider>,
  );
}

const baseData = {
  nodeId: "10",
  title: "我的子图",
  uid: "abcd1234",
  inputs: [],
  outputs: [],
  widgetValues: [],
};

describe("WorkflowSubgraphNode", () => {
  it("渲染子图标题与 #id 徽标", async () => {
    const user = userEvent.setup();
    const { container } = renderNode(<WorkflowSubgraphNode data={baseData} />);
    expect(screen.getByText("我的子图")).toBeInTheDocument();
    expect(screen.getByText("#10")).toBeInTheDocument();
    expect(container.querySelector('[data-variant="subgraph"]')).toBeTruthy();
    /* 按 §11.9 只断言用户能感知的四件事：① 头部 `S` 徽标（悬停出「子工作流」，走 <Hint>）；
     * ② 折叠按钮有可访问名；③ 标题 truncate 规则仍在；④ `#id` 徽标带 data-node-id-chip 且标明子图变体。 */
    const sBadge = screen.getByText("S");
    expect(sBadge).not.toHaveAttribute("title");
    await user.hover(sBadge);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toBeInTheDocument();
    });
    expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toContain(
      "子工作流",
    );
    expect(screen.getByLabelText("折叠子图")).toBeInTheDocument();
    const title = screen.getByText("我的子图");
    expect(title.className).toMatch(/(?:^|\s)truncate(?:\s|$)/);
    const chip = container.querySelector('[data-node-id-chip="10"][data-variant="subgraph"]');
    expect(chip, "#id 徽标丢了子图变体标记").toBeTruthy();
  });

  it("选中态透传 selected 不影响标题渲染", () => {
    renderNode(<WorkflowSubgraphNode data={baseData} selected />);
    expect(screen.getByText("我的子图")).toBeInTheDocument();
  });
});

describe("WorkflowSubgraphNode — 封装节点暴露口的显示名（ISSUE #349）", () => {
  const wrapperData = {
    ...baseData,
    inputs: [
      {
        name: "value_1",
        type: "INT",
        isConnection: false,
        widget: { name: "value_1" },
        widgetValue: 12_345,
        proxyField: { nodeId: "12", field: "seed", label: "随机种子" },
      },
      {
        name: "value_2",
        type: "INT",
        isConnection: false,
        widget: { name: "value_2" },
        widgetValue: 20,
        proxyField: { nodeId: "12", field: "steps" },
      },
    ],
  };

  it("优先显示内部真实字段的业务名，而不是本层别名 value_1", () => {
    const { container } = renderNode(<WorkflowSubgraphNode data={wrapperData} />);
    expect(screen.getByText("随机种子")).toBeInTheDocument();
    // 内部字段没有 label/localized 时退到字段名，而不是别名。
    expect(screen.getByText("steps")).toBeInTheDocument();
    expect(container.textContent).not.toContain("value_1");
    expect(container.textContent).not.toContain("value_2");
  });

  it("勾选只落身份字段：显示名不进库（由富化链一处给）", () => {
    const stores = makeStores();
    stores.io.setState({ ioEditMode: true });
    renderNode(<WorkflowSubgraphNode data={wrapperData} />, stores);
    /* 行上显示的是内部真实字段的业务名（「随机种子」）——它不再被抄进条目：
     *  画布与 IO 面板两处都由同一份富化事实取名，不存在「抄了一份所以对不上」。 */
    expect(screen.getByText("随机种子")).toBeInTheDocument();
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes[0]).toHaveAccessibleName(/暴露为工作流/);
    boxes[0]!.click();
    const entries = Object.values(stores.io.getState().workflowIO);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.label).toBeUndefined();
    expect(entries[0]!.name).toBe("value_1");
  });
  /* 同 WorkflowNode：输出端点是下游 `out:<name>` 边的锚点，IO 编辑模式下
   * 不能卸载，只能降级视觉（ISSUE #394）。 */
  it("IO 编辑模式下子图输出端点仍在，仅视觉降级", () => {
    const data = {
      ...baseData,
      outputs: [{ name: "IMAGE", type: "IMAGE", links: [1] }],
      connectedOutputs: new Set(["IMAGE"]),
    };
    const stores = makeStores();
    renderNode(<WorkflowSubgraphNode data={data} />, stores);
    expect(document.querySelector('[data-handleid="out:IMAGE"]')).not.toBeNull();
    stores.io.setState({ ioEditMode: true });
    renderNode(<WorkflowSubgraphNode data={data} />, stores);
    const handles = document.querySelectorAll('[data-handleid="out:IMAGE"]');
    expect(handles.length).toBeGreaterThan(0);
    const last = [...handles].at(-1);
    expect(last).toBeInstanceOf(HTMLElement);
    if (!(last instanceof HTMLElement)) {
      throw new Error("输出端点未渲染成 HTML 元素");
    }
    expect(last.style.opacity).toBe("0.35");
    expect(last.style.width).toBe("4px");
  });
});

describe("WorkflowSubgraphNode — 已连线暴露参数不显示默认值（ISSUE #5051）", () => {
  /* 复刻用户截图的形态：width / height 已由父图连线传入（绿点），
   *  封装内部默认值 3104 在运行期不会生效 —— 不应再摆出来误导。 */
  const wiredData = {
    ...baseData,
    inputs: [
      {
        name: "width",
        type: "INT",
        isConnection: true,
        widget: { name: "width" },
        widgetValue: 3104,
      },
      {
        name: "height",
        type: "INT",
        isConnection: true,
        widget: { name: "height" },
        widgetValue: 3104,
      },
      {
        name: "seed",
        type: "INT",
        isConnection: false,
        widget: { name: "seed" },
        widgetValue: 12_345,
      },
    ],
  };

  it("已连线的暴露参数只留标签与端口点，不渲染值格；未连线槽位照常显示数值", () => {
    const { container } = renderNode(<WorkflowSubgraphNode data={wiredData} />);
    /* 标签都在（参数本身还看得到）。 */
    expect(screen.getByText("width")).toBeInTheDocument();
    expect(screen.getByText("height")).toBeInTheDocument();
    expect(screen.getByText("seed")).toBeInTheDocument();
    /* 连线传入会覆盖内部默认值 —— 3104 不会生效，不再显示。 */
    expect(screen.queryByText("3104")).not.toBeInTheDocument();
    /* 未连线槽位的默认值照常显示。 */
    expect(screen.getByText("12345")).toBeInTheDocument();
    /* 连线槽位仍保留左侧端口点（Handle），连线几何不丢。 */
    expect(container.querySelector('[data-handleid="width"]')).not.toBeNull();
    expect(container.querySelector('[data-handleid="height"]')).not.toBeNull();
    expect(container.querySelector('[data-handleid="seed"]')).toBeNull();
  });
});
