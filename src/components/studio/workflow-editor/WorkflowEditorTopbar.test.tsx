import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { WorkflowEditorTopBar } from "./WorkflowEditorTopbar";
import {
  WFStoresProvider,
  createIOEditStore,
  createRgthreeGroupsStore,
  createNodeJsonViewerStore,
  type WFStores,
} from "./WorkflowStores";

/* 顶栏按钮已从手写 `<button>` 换成 `ui/button` 的基元（ISSUE #672 P1）。
 * 这里只有一条判据：**渲染结果里必须带基元的 `data-slot="button"`** ——
 * 它是「真的走了基元」的机器可读标记，也是棘轮清零后防止回退的锚点。
 * 顶栏本身依赖 IO store 与 debug store（有默认值，无需 provider），
 * 因此可以直接挂载。 */
vi.mock("../panels/ToastProvider.tsx", () => ({
  useToast: () => ({ info: vi.fn(), error: vi.fn(), success: vi.fn() }),
}));

afterEach(cleanup);

const noop = vi.fn<() => void>();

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

function renderTopBar(
  over: {
    onToggleRefMountMode?: () => void;
    refMountCount?: number;
    refMountMode?: boolean;
    subgraphStack?: Array<{ name: string; nodeId: string; uid: string }>;
  } = {},
) {
  return render(
    <WFStoresProvider stores={makeStores()}>
      <WorkflowEditorTopBar
        detail={{
          id: "wf-test",
          name: "wf",
          taskType: "txt2img",
          graph: {},
          nodes: [],
          notes: [],
          groups: [],
          positions: {},
          paramMap: {},
          workflowIO: {},
          rawNodes: [],
        }}
        error=""
        fetchDetail={vi.fn(() => Promise.resolve())}
        forceReloadDetail={noop}
        handleSave={noop}
        onClose={noop}
        onExitSubgraph={noop}
        onToggleRefMountMode={over.onToggleRefMountMode ?? noop}
        refMountCount={over.refMountCount ?? 0}
        refMountMode={over.refMountMode ?? false}
        resetLayout={noop}
        rootWorkflowName="wf"
        saving={false}
        setSubgraphStack={noop}
        setViewJsonOpen={noop}
        subgraphStack={over.subgraphStack ?? []}
        viewHostNodeId=""
      />
    </WFStoresProvider>,
  );
}

describe("顶栏按钮全部走 ui/button 基元（ISSUE #672 P1）", () => {
  it("顶栏每个按钮都是 ui/button 基元（没有手写 <button> 残留）", () => {
    const { container } = renderTopBar();
    const buttons = container.querySelectorAll("button");
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) {
      /* 被 `<Hint>` 包住的按钮，`data-slot` 会被 Base UI 的 trigger 接管成
       * `tooltip-trigger`（见 `ui/hint` 的说明）。它仍是同一个 `buttonVariants`
       * 实例渲染出来的 —— 所以这里改判**基元自己的类**在不在，而不是只认
       * `data-slot="button"`，否则「加了悬停提示」会被误读成「退回手写 button」。 */
      const slot = b.dataset.slot;
      if (slot === "button") {
        continue;
      }
      expect(slot).toBe("tooltip-trigger");
      expect(b.className).toContain("group/button");
    }
  });

  it("顶栏右侧按钮组带上了基元覆盖类，且 tone 自己的圆角胜出", () => {
    /* `cn()` 走 tailwind-merge：同一属性后面的类赢。覆盖串里的 `rounded-none`
     * 只是「先声明要归位」，真正生效的必须是 tone 的 `rounded-md` / `rounded-lg`
     * —— 顺序写反的话顶栏按钮会全部变成直角（见 BUTTON_PRIMITIVE_OVERRIDE）。
     * 这条断言的是**合并后的结果**，不是源码字符串，所以抓得住顺序问题。 */
    const { container } = renderTopBar();
    const labels = ["调试", "📌 编辑 IO", "👁 预览 IO", "📋 查看 JSON", "重置布局"];
    for (const text of labels) {
      const el = screen.getByRole("button", { name: new RegExp(text) });
      expect(el.className).toContain("h-auto");
      expect(el.className).not.toContain("rounded-none");
      expect(el.className).toMatch(/rounded-(?:md|lg)\b/);
    }
    expect(container.querySelectorAll("button").length).toBeGreaterThanOrEqual(labels.length);
  });
});

describe("参考图挂载按钮（ISSUE #4534）", () => {
  it("点击切换编辑态（回调上抛）", () => {
    const onToggleRefMountMode = vi.fn();
    renderTopBar({ onToggleRefMountMode });
    fireEvent.click(screen.getByRole("button", { name: /参考图挂载/ }));
    expect(onToggleRefMountMode).toHaveBeenCalledTimes(1);
  });

  it("编辑态下按钮高亮并显示已标记节点数", () => {
    renderTopBar({ refMountMode: true, refMountCount: 2 });
    expect(screen.getByRole("button", { name: /✓ 参考图挂载中/ }).textContent).toContain("2");
  });

  it("子图视图不提供参考图挂载入口（挂载是工作流级配置）", () => {
    renderTopBar({
      subgraphStack: [{ name: "子图", nodeId: "4", uid: "u1" }],
      refMountMode: true,
      refMountCount: 1,
    });
    expect(screen.queryByRole("button", { name: /参考图挂载/ })).toBeNull();
  });
});
