import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { WorkflowIoPreviewPanel } from "./WorkflowIOPreviewPanel";
import {
  WFStoresProvider,
  createIOEditStore,
  createRgthreeGroupsStore,
  createNodeJsonViewerStore,
  type WFStores,
} from "../workflow-editor/WorkflowStores";
import type { WorkflowIOParam } from "./workflow-types";

/** 面板入参就是本地 store 的形状（`Record<ioKey, WorkflowIOParam>`）。 */
type IOMap = Record<string, WorkflowIOParam>;

afterEach(cleanup);

/* 面板把 seed 模式写进 store 的同时会落库一次（`vanillaApi.workflow.update`）。不换桩，「选递增值」
 * 那一步就真发 `POST /api/trpc/workflow.update`，在本机撞 `localhost:3000` 的 ECONNREFUSED，
 * happy-dom 还会把连接失败当窗口级错误打两遍（ISSUE #2458：本文件断言全绿，噪声挂在别人日志里）。
 * 本文件只断言 store 里的模式覆盖，故给「永不 resolve」的桩（同 CanvasNode.test.tsx）。 */
vi.mock("~/trpc/vanilla", () => {
  const pending = <T,>() =>
    // 永不 resolve：落库结果不影响本文件的断言
    // oxlint-disable-next-line typescript/no-empty-function -- never-resolve pending 桩
    new Promise<T>(() => {});
  return {
    vanillaApi: {
      workflow: { update: { mutate: vi.fn(() => pending()) } },
    },
  };
});

/* jsdom 无布局：getBoundingClientRect 恒全 0 → 拖拽 positionOf 会因 height<=0 一律退
 * 回 "before"，指针上/下半区（插入点）无从验证。统一给一个 20px 高、top:0 的盒，
 * 让 clientY<10 = 之前、>=10 = 之后 如实生效。 */
beforeEach(() => {
  Element.prototype.getBoundingClientRect = () => ({
    top: 0,
    left: 0,
    width: 200,
    height: 20,
    bottom: 20,
    right: 200,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
});

/** 服务端富化后的条目形状：封装槽位 `value_1` 的作者名在 label/slotLabel 上。 */
function wrapperSeedEntry(): WorkflowIOParam {
  return {
    direction: "input",
    kind: "widget",
    nodeId: "1512",
    name: "value_1",
    label: "Seed",
    type: "INT",
    defaultValue: -944_756_323_327_396,
    nodeTitle: "Checkpoint settings",
    slotLabel: "Seed",
  };
}

function boolEntry(): WorkflowIOParam {
  return {
    direction: "input",
    kind: "widget",
    nodeId: "1512",
    name: "value",
    label: "WAN22: True = I2V | False = FLF2V",
    type: "BOOLEAN",
    defaultValue: true,
    nodeTitle: "Checkpoint settings",
  };
}

function makeStores(io: IOMap): WFStores {
  const ioStore = createIOEditStore("wf-349");
  ioStore.setState({ workflowIO: io });
  return {
    io: ioStore,
    rgthree: createRgthreeGroupsStore({ workflowId: "wf-349", detail: null }),
    viewer: createNodeJsonViewerStore({
      detail: null,
      rawMetaById: {},
      positions: null,
      subgraphRawContext: null,
      subgraphStackLength: 0,
    }),
  };
}

function seedRowLabel(): string | null {
  for (const row of document.querySelectorAll<HTMLElement>("[data-io-key]")) {
    if (row.dataset["ioKey"] !== "1512::widget::value_1") {
      continue;
    }
    return row.querySelector("span.flex-1")?.textContent ?? null;
  }
  return null;
}

/* ── 拖拽排序（ISSUE #349：编辑 IO 里拖不动参数行）────────────────────
 * 用手写原生事件而非 fireEvent.dragX：真实交互里 dragstart / dragover / drop 之间隔着若干次
 * React 重渲（拖拽高亮与插入指示线都会改状态），`drop` 拿到的处理器闭包未必是起手那次；
 * 只有让事件各自 dispatch 一遍，才能命中「闭包里的被拖行已过期」这条路径。 */
function nativeDrag(target: Element, type: string, ioKey: string, clientY = 5): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", {
    value: {
      setData: () => undefined,
      getData: () => ioKey,
      effectAllowed: "move",
      dropEffect: "move",
    },
  });
  Object.defineProperty(event, "clientY", { value: clientY });
  target.dispatchEvent(event);
}

/** 行锚点：`data-io-key` 挂在真实行上（参数行与端口行同源）。 */
function rowFor(ioKey: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-io-key="${ioKey}"]`);
  if (!row) {
    throw new Error(`找不到行 ${ioKey}`);
  }
  return row;
}

/** 一次完整的「起手 → 越到目标 → 落下」。起手落在行的可拖区域（row 本身
 *  draggable），刻意不从重命名 <button> 起手——它属 DRAG_CANCEL_SELECTOR
 * （input/textarea/select/button/[contenteditable]），从可编辑区起手会被取消。 */
function dragOnto(fromKey: string, toKey: string, after = false): void {
  const fromRow = rowFor(fromKey);
  const toRow = rowFor(toKey);
  const y = after ? 15 : 5;
  nativeDrag(fromRow, "dragstart", fromKey);
  nativeDrag(toRow.querySelector("span") ?? toRow, "dragover", toKey, y);
  nativeDrag(toRow, "drop", toKey, y);
}

function orderOf(io: IOMap): Record<string, number | undefined> {
  return Object.fromEntries(Object.entries(io).map(([key, entry]) => [key, entry.displayOrder]));
}

function renderPanel(io: IOMap, onFocusNode?: (nodeId: string) => void) {
  const noop = () => undefined;
  const stores = makeStores(io);
  const view = render(
    <WFStoresProvider stores={stores}>
      <WorkflowIoPreviewPanel
        defaultMode="i2v"
        detailIOMap={io}
        modes={["i2v", "flf2v"]}
        onClose={noop}
        {...(onFocusNode === undefined ? {} : { onFocusNode })}
        onModesChange={noop}
        workflowIO={io}
      />
    </WFStoresProvider>,
  );
  /* 与生产一致：面板的 workflowIO 由 store 订阅下发，重排后重新渲染。 */
  const refresh = () => {
    view.rerender(
      <WFStoresProvider stores={stores}>
        <WorkflowIoPreviewPanel
          defaultMode="i2v"
          detailIOMap={io}
          modes={["i2v", "flf2v"]}
          onClose={noop}
          onModesChange={noop}
          workflowIO={stores.io.getState().workflowIO}
        />
      </WFStoresProvider>,
    );
  };
  return { stores, refresh };
}

/** 行首圆点 → 聚焦回调（#4960）：点一下把该 pin 的 nodeId 上抛给编辑器定位画布节点。 */
describe("WorkflowIOPreviewPanel — 行首圆点定位画布节点（#4960）", () => {
  it("点圆点把 nodeId 交给 onFocusNode", () => {
    const onFocusNode = vi.fn();
    renderPanel({ "1512::widget::value_1": wrapperSeedEntry() }, onFocusNode);
    screen.getByRole("button", { name: "定位到节点 #1512" }).click();
    expect(onFocusNode).toHaveBeenCalledExactlyOnceWith("1512");
  });
});

/** 三行同组条目（同一节点上的三个参数），初始序号 1/2/3。 */
function threeRows(): IOMap {
  return {
    "1::widget::first": { ...boolEntry(), name: "first", displayOrder: 1 },
    "1::widget::second": { ...boolEntry(), name: "second", displayOrder: 2 },
    "1::widget::third": { ...boolEntry(), name: "third", displayOrder: 3 },
  };
}

describe("WorkflowIOPreviewPanel — 拖拽调整参数顺序（ISSUE #349）", () => {
  it("往右拖一格即真的换位（不是原地不动）", () => {
    const io = threeRows();
    const { stores, refresh } = renderPanel(io);

    dragOnto("1::widget::first", "1::widget::second", true);
    act(refresh);

    expect(orderOf(stores.io.getState().workflowIO)).toEqual({
      "1::widget::second": 1,
      "1::widget::first": 2,
      "1::widget::third": 3,
    });
  });

  it("往左拖一格即真的换位", () => {
    const io = threeRows();
    const { stores, refresh } = renderPanel(io);

    dragOnto("1::widget::third", "1::widget::second");
    act(refresh);

    expect(orderOf(stores.io.getState().workflowIO)).toEqual({
      "1::widget::first": 1,
      "1::widget::third": 2,
      "1::widget::second": 3,
    });
  });

  it("从行内子元素起手也认得出被拖的是哪一行", () => {
    const io = threeRows();
    const { stores, refresh } = renderPanel(io);

    /* 起手落在行内的非编辑子元素（<span>，不是行本身、也不是被禁拖的
     * <button>/输入框/下拉）——来源键只能靠起手现场 closest 认，正是本用例要守的路径。
     * drop 落在第三行的下半区（clientY 15）→ 插到第三行之后。 */
    const fromRow = rowFor("1::widget::first");
    const toRow = rowFor("1::widget::third");
    nativeDrag(fromRow.querySelector("span") ?? fromRow, "dragstart", "1::widget::first");
    nativeDrag(toRow.querySelector("span") ?? toRow, "dragover", "1::widget::third", 15);
    nativeDrag(toRow.querySelector("span") ?? toRow, "drop", "1::widget::third", 15);
    act(refresh);

    expect(orderOf(stores.io.getState().workflowIO)).toEqual({
      "1::widget::second": 1,
      "1::widget::third": 2,
      "1::widget::first": 3,
    });
  });

  it("拖回自己身上不动数据", () => {
    const io = threeRows();
    const { stores, refresh } = renderPanel(io);

    dragOnto("1::widget::second", "1::widget::second");
    act(refresh);

    expect(orderOf(stores.io.getState().workflowIO)).toEqual({
      "1::widget::first": 1,
      "1::widget::second": 2,
      "1::widget::third": 3,
    });
  });
});

describe("WorkflowIOPreviewPanel — seed 行取名（ISSUE #349）", () => {
  it("写入某个模式的 seed 行为后，行名仍是作者命名而不是槽位别名 value_1", () => {
    const io: IOMap = {
      "1512::widget::value_1": wrapperSeedEntry(),
      "1512::widget::value": boolEntry(),
    };
    /* onModesChange / onClose 是必填回调：本用例不触发它们，给空实现。 */
    const noop = () => undefined;
    const stores = makeStores(io);
    const view = render(
      <WFStoresProvider stores={stores}>
        <WorkflowIoPreviewPanel
          defaultMode="i2v"
          detailIOMap={io}
          modes={["i2v", "flf2v"]}
          onClose={noop}
          onModesChange={noop}
          workflowIO={io}
        />
      </WFStoresProvider>,
    );
    expect(seedRowLabel()).toBe("Seed");

    /* 点开「控件后行为」并选「递增值」——这一步把 seedMode 写进当前模式的
     * 覆盖层，行随之按模式派生拷贝（{...entry, seedMode}）。chip 没带模式时
     * 如实显示「未设定」，从这里点开。 */
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "未设定" }));
    });
    act(() => {
      fireEvent.click(screen.getAllByText("递增值")[0]!);
    });
    /* 面板的 workflowIO 由 store 订阅下发（生产路径）：重新渲染拿着新 state。 */
    act(() => {
      view.rerender(
        <WFStoresProvider stores={stores}>
          <WorkflowIoPreviewPanel
            defaultMode="i2v"
            detailIOMap={io}
            modes={["i2v", "flf2v"]}
            onClose={noop}
            onModesChange={noop}
            workflowIO={stores.io.getState().workflowIO}
          />
        </WFStoresProvider>,
      );
    });

    expect(
      stores.io.getState().workflowIO["1512::widget::value_1"]?.modeOverrides?.["i2v"]?.seedMode,
    ).toBe("increment");
    expect(seedRowLabel()).toBe("Seed");
  });
});
