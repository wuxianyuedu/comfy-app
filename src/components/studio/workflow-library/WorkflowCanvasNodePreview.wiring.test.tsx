/* 工作流库画布预览里的映射编辑 —— ISSUE #355 / #529：三列各一个 node、映射线
 * 是 edge（身份由 `libraryEdgeId` 给出）、端点是真 `<Handle>`。这里断言节点/边
 * 的 DOM 与落库形状 `source.mode:<模式> = { <entryId>: ioKey }`（与编辑器一致）。
 * 运行相关副作用打桩。 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

/* 模式契约注册表（工坊封装 / 画布节点共读的那一份）打桩：
 * 预览现在也读它（卡片头与「工坊封装」页签同一份措辞），jsdom 里没有 tRPC
 * Provider，直接用「无自定义契约」的等价结果 —— 与 `useModeContracts` 在
 * 查询未落地时返回的空数组一致。 */
vi.mock("~/components/workshop/mode-contract/hooks/use-mode-contracts", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory54(),
);
vi.mock("~/lib/workshop/generation-client", () => ({
  startLocalGenerate: vi.fn().mockResolvedValue("task-1"),
  watchTask: vi.fn(),
}));
vi.mock("~/lib/workflow/workflow-run-store", () => {
  const snapshot = { runs: [] };
  return {
    appendWorkflowRunLog: vi.fn(),
    getWorkflowRunStoreSnapshot: () => snapshot,
    latestRunForWorkflow: () => null,
    patchWorkflowRun: vi.fn(),
    registerWorkflowRun: vi.fn(),
    subscribeWorkflowRunStore: () => () => undefined,
  };
});

import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import { parseParamMapping, SIZE_SUB_IDS } from "~/lib/workflow/workflow-param-mapping";
import { applyWireEdit } from "~/lib/workflow/workflow-param-wiring";
import { WorkflowCanvasNodePreview } from "./WorkflowCanvasNodePreview";
import { deriveLibraryParamCards } from "./workflow-library-param-cards";
import { deriveLibraryEdges } from "./workflow-library-edges";

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  },
);

afterEach(cleanup);

/** 「尺寸」口有宽 / 宽高比 / 像素量 三个候选。 */
const io: WorkflowIOMap = {
  "5::widget::aspect_ratio": {
    direction: "input",
    kind: "widget",
    nodeId: "5",
    name: "aspect_ratio",
    label: "宽高比",
    type: "COMBO",
    defaultValue: "16:9",
  },
  "5::widget::megapixels": {
    direction: "input",
    kind: "widget",
    nodeId: "5",
    name: "megapixels",
    label: "百万像素",
    type: "FLOAT",
    defaultValue: 1,
  },
  "5::widget::width": {
    direction: "input",
    kind: "widget",
    nodeId: "5",
    name: "width",
    label: "宽度",
    type: "INT",
    defaultValue: 1024,
  },
  "5::output::IMAGE": {
    direction: "output",
    kind: "output",
    nodeId: "5",
    name: "images",
    label: "images",
    type: "IMAGE",
  },
};

/** 作者画过的线：「尺寸 · 宽度」连到 width 那一行（形态由子口声明）。
 *  落点只由作者画的线决定 —— 不显式给线就没有任何落点。 */
const SIZE_WIRED = {
  source: { "mode:T2I": { "size-width": "5::widget::width" } },
};

function previewElement(
  paramMap: Record<string, unknown>,
  onPatch: (next: Record<string, unknown>) => void | Promise<void>,
) {
  return (
    <WorkflowCanvasNodePreview
      defaultMode="T2I"
      onPatchParamMap={onPatch}
      paramMap={paramMap}
      taskType="t2i"
      usable
      workflowId="wf-1"
      workflowIO={io}
      workflowName="测试工作流"
    />
  );
}

function renderPreview(paramMap: Record<string, unknown>) {
  const onPatch = vi.fn<(next: Record<string, unknown>) => void>();
  const view = render(previewElement(paramMap, onPatch));
  return { ...view, onPatch };
}

describe("库内映射编辑", () => {
  /* 手势由 React Flow 承担，合法性由 `isValidConnection`（已在
   * workflow-library-wire-graph.test.ts 直测）。这里只断言接到视图后的两点：
   * 起点是真 `<Handle>`；上抛的落点写进 `paramMap.source.mode:<模式>`。 */
  it("卡片圆点是真正的 <Handle>（画布的连线手势认得它）", () => {
    const { container } = renderPreview({});
    const dot = container.querySelector(
      '[data-handleid="size-megapixels"][data-nodeid="lib:params"]',
    );
    expect(dot, "尺寸卡「像素量」那一行应有一颗可连的 handle").toBeTruthy();
    /* 它是 source（线从这里出发去宿主卡片），不是装饰圆点。 */
    expect(
      container.querySelector('.react-flow__handle.source[data-handleid="size-megapixels"]'),
    ).toBeTruthy();
  });

  it("落点写入走库内编排：`source.mode:<模式>` 的形状与编辑器逐字一致", () => {
    /* 落库形状由 `useParamWiring` → `applyWireEdit` 给（纯函数，编辑器同一份）。
     *  这里不断言手势，只钉住「库内改的落点落成什么形状」—— 形状错了刷新后就
     *  读不回来（用户口径：「改了落点没生效」）。 */
    const parsed = parseParamMapping(
      applyWireEdit(
        {},
        {
          entryId: "size-megapixels",
          ioKey: "5::widget::megapixels",
          mode: "T2I",
        },
      ),
    );
    expect(parsed.manualByMode).toEqual({
      T2I: { "size-megapixels": "5::widget::megapixels" },
    });
  });

  it("落库后的 paramMap 读回来：卡片头「恢复默认」可用", () => {
    renderPreview({
      source: { "mode:T2I": { "size-megapixels": "5::widget::megapixels" } },
    });
    /* 作者把「尺寸 · 像素量」连到 megapixels 那一行 —— 卡片头出现「恢复默认」
     *  （尺寸是一张卡，↺ 撤掉的是它六行里的线）。 */
    const reset = screen.getByTestId("param-node-reset-size");
    expect(reset.hasAttribute("disabled")).toBe(false);
  });

  it("没改过时「恢复默认」不可用（点了不会有变化）", () => {
    renderPreview({});
    const reset = screen.getByTestId("param-node-reset-size");
    expect(reset.hasAttribute("disabled")).toBe(true);
  });

  it("尺寸卡头 ↺ 一次清掉六条形态线（一次落库，「重置清不掉」不复现）", () => {
    /* 用户口径：「尺寸那三项线现在变成固定连线了，我重置也清不掉」。
     *  成因：卡片头逐个上抛六个子口，消费方每收到一个就从**同一份旧值**算一次新
     *  表并落库 —— 后一次把前一次的删除覆盖回去，只有最后一条真的清掉了。 */
    const sixWired = {
      source: {
        "mode:T2I": Object.fromEntries(SIZE_SUB_IDS.map((id) => [id, "5::widget::width"])),
      },
    };
    const { onPatch } = renderPreview(sixWired);
    fireEvent.click(screen.getByTestId("param-node-reset-size"));
    /* 一次落库：`mode:T2I` 整段消失（六条线一起撤）。 */
    expect(onPatch).toHaveBeenCalledTimes(1);
    const next = onPatch.mock.calls[0]![0];
    expect(parseParamMapping(next).manualByMode).toEqual({});
  });

  it("有模式 → 卡片可连线；没有模式 → 两列不显示、不可连线且给出提示（#4550 / #5658）", () => {
    /* 落点覆盖必须归属一个模式 —— 没有模式时写入是无归属的空操作，两列无处归属，
     *  连空壳都不显示（#5658）；提示给出可操作的出口。 */
    const { unmount } = renderPreview({});
    expect(screen.getByText("对外参数 · 拖圆点改落点")).toBeTruthy();
    unmount();

    render(
      <WorkflowCanvasNodePreview
        onPatchParamMap={vi.fn()}
        paramMap={{}}
        taskType=""
        usable
        workflowId="wf-2"
        workflowIO={io}
        workflowName="无模式工作流"
      />,
    );
    /* 两列整体不渲染（不是 opacity-0 空壳）：宿主表单与提示仍在。 */
    expect(screen.queryByText(/^对外参数/)).toBeNull();
    expect(screen.queryByLabelText("对外输出参数")).toBeNull();
    expect(screen.getByText("无模式工作流")).toBeTruthy();
    /* 无模式不再是静默禁用（ISSUE #4550）：一句可操作的说明就摆在画布上方。 */
    expect(screen.getByText(/还没有配置模式/)).toBeTruthy();
    expect(screen.getByText(/编辑 IO/)).toBeTruthy();
  });
});

describe("尺寸卡：六行的类型与拖线后的线（回归）", () => {
  const ROOT = path.resolve(__dirname);
  const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
  /* 用户口径：「固定类型却显示星号、线连不上、一松手就消失」。两个成因：
   * ① 行类型只从落点取，未连过时徽标退成 `*`；② 边集合是挂载时的快照。 */
  it("未连过的行显示形态固定的类型，而不是星号", () => {
    /* 用户口径：宽度 / 高度 / 像素量 = FLOAT，分辨率档 / 倍数 = INT，
     *  宽高比 = COMBO —— 形态语义固定，**连上之后也不改口**（落点那一行声明
     *  成什么只在行 title 里可查，见 `paramOutputPorts`）。 */
    const expectedByCls: Record<string, string> = {
      "size-width": "FLOAT",
      "size-height": "FLOAT",
      "size-megapixels": "FLOAT",
      "size-resolution": "INT",
      "size-multiple": "INT",
      "size-aspect": "COMBO",
    };
    const { container } = renderPreview({});
    SIZE_SUB_IDS.forEach((cls, index) => {
      const badge = container.querySelector(`[data-testid="param-node-out-type-size-${index}"]`);
      expect(badge?.textContent, `${cls} 行的类型`).toBe(expectedByCls[cls]);
      expect(badge?.textContent, `${cls} 行不该显示星号`).not.toBe("*");
    });
  });

  it("连线两端锚点都在：卡片行（起手）与宿主数值行（落点）", () => {
    const { container } = renderPreview({});
    /* 少任一端，松手时都落不上（画布会提示「松手时不在任何端口上」）。 */
    expect(
      container.querySelector('[data-handleid="size-megapixels"][data-nodeid="lib:params"]'),
      "起手端：尺寸卡「像素量」那一行",
    ).toBeTruthy();
    expect(
      container.querySelector('[data-handleid="5::widget::megapixels"][data-nodeid="lib:host"]'),
      "落点端：宿主卡片上那一行（handle id = ioKey）",
    ).toBeTruthy();
  });

  it("边集合跟随派生（新写入的线必须能进画布）", () => {
    /* jsdom 里 React Flow 渲不出边（ResizeObserver 是桩、量不到 handleBounds），
     * 只能锁源码形态：`defaultEdges` 随 wires 重新派生，且画布把派生边写回
     * edges 状态 —— 缺任一处，写入成功的线松手即消失。 */
    const flow = read("hooks/use-library-wire-flow.ts");
    /* 判据要**容忍换行**：prettier 会把这条调用拆成多行，
     * 而 `\s*` 化的写法既钉住了「四个实参按此顺序」这件事，
     * 又不把判据挂在「某次格式化后长什么样」上（规范 §12.11 的同款教训）。 */
    expect(flow).toMatch(
      /deriveLibraryEdges\(\s*paramCards\.wires,\s*outputWires,\s*canWire === true,\s*selectedEdgeIds,?\s*\)/,
    );
    const canvas = read("WorkflowLibraryCanvas.tsx");
    expect(canvas).toMatch(/setEdges\(flow\.defaultEdges\)/);
  });
});

describe("画布铺满：背景板（ISSUE #596）", () => {
  /* 用户口径：「全屏时下方有空白却不是画布」。fitView 按节点包围盒缩放，卡片比
   * 视口矮时不会铺满；垫一层背景板把包围盒撑到「视口与内容取大」，缩放即铺满。
   * 背景板必须透明且不可交互，不能抢走卡片与表单的点击/拖动。 */
  it("三列之下有一层背景板节点，且它不抢交互", () => {
    const { container } = renderPreview({});
    const backdrop = container.querySelector('[data-testid="wflib-canvas-backdrop"]');
    expect(backdrop, "画布应有一层撑满高度的背景板").toBeTruthy();

    /* 它的节点外壳不可选中 / 不可拖动 —— React Flow 只在为真时挂上这两个类，
     * 都不出现即「都不是」。否则画布上会多出一块能点、能拖的空面板。 */
    const wrapper = backdrop!.closest(".react-flow__node")!;
    expect(wrapper.className).not.toContain("selectable");
    expect(wrapper.className).not.toContain("draggable");
    /* 声明尺寸给的是撑满视口的那个值，容器才会铺到面板底边。 */
    expect(backdrop!.className).toContain("h-full");
  });

  it("背景板垫在三列之下，不遮挡卡片（DOM 顺序在前的那个先画）", () => {
    const { container } = renderPreview({});
    const nodes = [...container.querySelectorAll<HTMLElement>(".react-flow__node")].map(
      (el) => el.dataset["id"],
    );
    const backdropIndex = nodes.indexOf("lib:backdrop");
    const paramsIndex = nodes.indexOf("lib:params");
    expect(backdropIndex).toBeGreaterThanOrEqual(0);
    expect(paramsIndex).toBeGreaterThan(backdropIndex);
  });
});

describe("对外输出参数（节点右侧）—— ISSUE #355", () => {
  it("宿主卡片的输出行带 <Handle>（红框里的那一行）", () => {
    /* 用户口径：「红框中的输出端口也要有端口圆点」。项目画布上的输出行一直有
     *  这颗点（`PortHandle dir="out"`），库内预览此前漏了 —— 补上，且它正是
     *  右列连线的起点。 */
    const { container } = renderPreview({});
    const host = container.querySelector('[data-testid="wflib-canvas-node-host"]')!;
    expect(
      host.querySelector('.react-flow__handle.source[data-handleid="5::output::IMAGE"]'),
    ).toBeTruthy();
  });

  it("节点右侧列出对外输出参数，卡片端点在卡片左缘", () => {
    const { container } = renderPreview({});
    const column = container.querySelector('[data-testid="workflow-output-param-column"]')!;
    expect(column).toBeTruthy();
    expect(column.getAttribute("aria-label")).toBe("对外输出参数");
    const card = column.querySelector('[data-testid="param-node-5::output::IMAGE"]')!;
    expect(card.textContent).toContain("images");
    /* 端点在行首（圆点在左）：卡片的左缘才是「线从宿主进来」的那一侧。 */
    const dot = column.querySelector(
      '.react-flow__handle.target[data-handleid="5::output::IMAGE"]',
    )!;
    expect(dot).toBeTruthy();
    expect(screen.getByTestId("param-node-out-5::output::IMAGE-0").firstElementChild).toBe(dot);
  });

  it("右列可连线：有模式 + 给了落库回调时端点就是起手位", () => {
    const { container } = renderPreview({ source: { "mode:T2I": {} } });
    /* 没改过时「恢复默认」不可用（点了不会有变化）。 */
    const card = container.querySelector('[data-testid="param-node-5::output::IMAGE"]')!;
    expect(
      card.querySelector<HTMLButtonElement>('[data-testid^="param-node-reset"]')!.disabled,
    ).toBe(true);
    /* 但端点本身在（可拖）—— 端点由画布的节点注入；锚点 = 输出口的 ioKey。 */
    expect(
      container.querySelector('.react-flow__handle[data-handleid="5::output::IMAGE"]'),
    ).toBeTruthy();
  });

  it("作者改过取值行后「恢复默认」可用", () => {
    const { container } = renderPreview({
      output: { "mode:T2I": { "5::output::IMAGE": "5::output::IMAGE" } },
    });
    const card = container.querySelector('[data-testid="param-node-5::output::IMAGE"]')!;
    expect(
      card.querySelector<HTMLButtonElement>('[data-testid^="param-node-reset"]')!.disabled,
    ).toBe(false);
  });
});

/* ── 画布视口（可拖动 / 缩放）与尺寸三项的候选收窄 —— ISSUE #355 ── */

describe("画布视口（由 React Flow 承担）", () => {
  /* 这部分以前是自绘的 `WorkflowCanvasViewportFrame`（量 rect + transform +
   *  非被动滚轮）。ISSUE #529 把它整块交给 React Flow：`panOnDrag` /
   *  `zoomOnScroll` / `fitView`。这里断言的是「画布真的挂上了、并且开着这些
   *  能力」，而不是复述 React Flow 自己的实现细节。 */
  it("挂载了画布，并开启拖动平移 / 滚轮缩放 / fitView", () => {
    const { container } = renderPreview({});
    expect(screen.getByTestId("wflib-canvas")).toBeTruthy();
    const flow = screen.getByTestId("wflib-canvas-flow");
    expect(flow).toBeTruthy();
    /* 画布自带视口（`.react-flow__viewport`）与平移面（`.react-flow__pane`）。 */
    expect(container.querySelector(".react-flow__viewport")).toBeTruthy();
    expect(container.querySelector(".react-flow__pane")).toBeTruthy();
  });

  it("三列各挂在一个节点里（左列 / 宿主 / 右列）", () => {
    const { container } = renderPreview({});
    for (const id of ["lib:params", "lib:host", "lib:outputs"]) {
      const node = container.querySelector(`.react-flow__node[data-id="${id}"]`);
      expect(node, `节点 ${id} 应挂载`).toBeTruthy();
    }
  });

  it("三列节点都不可拖，但卡面仍拿得到指针事件（表单 / 圆点 / 按钮点得动）", () => {
    /* 三列是固定布局：拖散之后位置既落不了库也没有意义（拖完吸附回原位等于
     *  什么都没发生），所以节点一律不可拖 —— 拖拽手势与「拖后回位」那套逻辑
     *  一并收掉。但「不可拖」不许顺手把卡面变成点不动：React Flow 把
     *  「可选中 / 可拖 / 挂了回调」当成 pointer-events 的开关，三者都关时节点
     *  外壳会写成 none —— 所以节点自己带 `pointerEvents: "all"`。 */
    const { container } = renderPreview({});
    for (const id of ["lib:params", "lib:host", "lib:outputs"]) {
      const node = container.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
      expect(node.className, `${id} 不该挂 draggable`).not.toContain("draggable");
      expect(node.style.pointerEvents, `${id} 的卡面要能点`).toBe("all");
      /* 在卡面上按下拖动不该把画布整块平移走（平移仍走空白处）。 */
      expect(node.className, `${id} 不该参与画布平移`).toContain("nopan");
    }
  });

  it("卡面交互没有被 pointer-events 关掉（输入框 / 端点 / 按钮都在命中层里）", () => {
    const { container } = renderPreview({});
    const params = container.querySelector('[data-id="lib:params"]')!;
    /* 端点（Handle）与卡片按钮都在节点内 —— 节点外壳 pointer-events:none 的
     *  那天，这些元素整片点不动（这正是上一版开 `nodesDraggable` 的唯一理由）。 */
    expect(params.querySelector(".react-flow__handle")).toBeTruthy();
    expect(params.querySelector("button")).toBeTruthy();
    const host = container.querySelector('[data-id="lib:host"]')!;
    expect(host.querySelector("input, button, [role='switch']")).toBeTruthy();
  });

  it("拖拽吸附那套逻辑已收掉（不再有阈值 / 拖后回位）", () => {
    /* 判据钉源码形态：`nodesDraggable` 的取值与「拖后回位」那两个执行者都不
     *  在代码里了 —— 只要还在，就是「节点看着能拖、拖完弹回去」那件事没根治。 */
    const read = (file: string) => readFileSync(path.join(__dirname, file), "utf8");
    const flow = read("WorkflowLibraryCanvasParts.tsx");
    expect(flow).not.toMatch(/onNodeDragStop/);
    expect(flow).not.toMatch(/nodeDragThreshold/);
    expect(flow).toMatch(/nodesDraggable=\{false\}/);
    expect(read("WorkflowLibraryCanvas.tsx")).not.toMatch(/resetNodePositions/);
  });
});

describe("尺寸各项各自可取外部值", () => {
  it("尺寸卡的六行形态各有一颗 handle（合成一张卡后仍逐行可连）", () => {
    const { container } = renderPreview({});
    for (const handle of ["size-aspect", "size-megapixels", "size-width"]) {
      expect(
        container.querySelector(`.react-flow__handle.source[data-handleid="${handle}"]`),
        `尺寸的 ${handle} 应各有一颗出口端点`,
      ).toBeTruthy();
    }
  });

  it("每个子口各派生出一条边（宽高比与百万像素都要能连出去）", () => {
    /* ISSUE #355 复审：「尺寸」卡片的两颗圆点都要能连出去。六种形态各有子口，
     * 每个子口连到哪一行就派生哪条边；ISSUE #529 后是纯派生（id 带 handle，
     * `libwire:param:<条目>?<handle>`）。这里断言派生结果，边由 React Flow 渲染。 */
    const paramCards = deriveLibraryParamCards({
      io,
      paramMap: {
        source: {
          "mode:T2I": {
            ...SIZE_WIRED.source["mode:T2I"],
            "size-aspect": "5::widget::aspect_ratio",
            "size-megapixels": "5::widget::megapixels",
          },
        },
      },
      mode: "T2I",
    });
    const edges = deriveLibraryEdges(paramCards.wires, [], true);
    /* 尺寸那张卡的行 = 形态，所以圆点 handle 就是**子口 id**（卡片与边同一份算式）。 */
    for (const entryId of ["size-width", "size-aspect", "size-megapixels"]) {
      expect(
        edges.find((edge) => edge.id === `libwire:param:${entryId}?${entryId}`),
        `${entryId} 应各有一条边`,
      ).toBeTruthy();
    }
  });
});

describe("画布节点页签：卡片列的口子清单取「生效契约」", () => {
  /* 用户报的现场：画布「对外参数」列着时长，点开「模式契约」→ 单图生视频里没有它。
   *  派生层已按 `contractIds` 收口（见 `workflow-param-mapping.test.ts` 与
   *  `workflow-library-param-cards.test.ts`），这里钉住**最后一跳**：视图把生效契约
   *  （`contractEntries`，用户改过的模式走注册表）真的传下去了 —— 传漏了就退回内置
   *  默认，两个表面又各说一份。判据容忍换行（prettier 会把调用拆成多行）。 */
  it("派生卡片列时把生效契约的 id 传下去", () => {
    const preview = readFileSync(
      path.join(__dirname, "hooks", "use-workflow-canvas-node-preview-mapping.ts"),
      "utf8",
    );
    const hook = readFileSync(
      path.join(__dirname, "hooks", "use-reference-image-array.ts"),
      "utf8",
    );
    /* #4973 起传的是「生效契约 + 已连线的参考图槽 + 本会话新槽」的并集；派收口在
     * hook 里，它仍以 contractEntries 为基底，漏掉那一跳就退回内置默认。 */
    expect(preview).toMatch(/contractIds:\s*effectiveContractIds/);
    expect(hook).toContain("...contractEntries.map((item) => item.id)");
    expect(hook).toContain("modeContractEntries(effectiveMode, contracts)");
  });
});

describe("编辑对外参数模式：参数值只读", () => {
  it("画布里宿主表单的数值控件不可编辑，只保留连线", () => {
    renderPreview({});
    const plusButtons = screen.getAllByRole("button", { name: /增加/ });
    expect(plusButtons.length).toBeGreaterThan(0);
    for (const btn of plusButtons) {
      expect(btn).toBeDisabled();
    }
    const minusButtons = screen.getAllByRole("button", { name: /减少/ });
    for (const btn of minusButtons) {
      expect(btn).toBeDisabled();
    }
  });
});

/* 「编辑对外参数」页签中间宿主卡片（`LibraryHostCard` + compact 表单）同样在参数行
 * 右侧常驻显示来源节点名：同名 `image` 两行要靠它分清来自哪个节点。 */
describe("编辑对外参数：宿主卡片常驻显示来源节点名", () => {
  const twoImages: WorkflowIOMap = {
    "11::widget::image": {
      direction: "input",
      kind: "widget",
      nodeId: "11",
      name: "image",
      label: "image",
      nodeTitle: "首帧图像",
      type: "COMBO",
      defaultValue: "a.png",
    },
    "12::widget::image": {
      direction: "input",
      kind: "widget",
      nodeId: "12",
      name: "image",
      label: "image",
      nodeTitle: "尾帧图像",
      type: "COMBO",
      defaultValue: "b.png",
    },
  };

  it("两个同名参数行各显示自己的来源节点名", () => {
    render(
      <WorkflowCanvasNodePreview
        defaultMode="T2I"
        onPatchParamMap={vi.fn()}
        paramMap={{}}
        taskType="t2i"
        usable
        workflowId="wf-3"
        workflowIO={twoImages}
        workflowName="首尾帧工作流"
      />,
    );
    expect(screen.getByText("首帧图像")).toBeInTheDocument();
    expect(screen.getByText("尾帧图像")).toBeInTheDocument();
  });
});
