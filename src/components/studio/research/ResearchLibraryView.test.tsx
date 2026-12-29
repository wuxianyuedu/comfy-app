/**
 * 调研页共用视图的行为契约（规范 11 §11.2）：只判用户可见结果 —— 搜索 / 多选 /
 * 复制 / 批量生图都把动作交给 controller；结果卡能把本地与远端成品送进入库弹窗。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const cancelOne = vi.fn();
  const clearAll = vi.fn();
  const copy = vi.fn();
  const generate = vi.fn();
  const retryOne = vi.fn();
  const selectAll = vi.fn();
  const selectVisible = vi.fn();
  const setPromptNote = vi.fn();
  const setQuery = vi.fn();
  const togglePreset = vi.fn();
  const presets = [
    {
      category: "first",
      description: "第一件服饰",
      id: "first",
      local: true,
      name: "甲服饰",
      prompt: "first prompt",
      tags: ["甲"],
    },
    {
      category: "second",
      description: "第二件服饰",
      id: "second",
      local: false,
      name: "乙服饰",
      prompt: "second prompt",
      tags: ["乙"],
    },
  ];
  const controller = {
    batchError: "",
    cancelOne,
    catalog: { resolveCandidate: () => null },
    clearAll,
    copy,
    filtered: presets,
    generate,
    generating: false,
    generationParams: {},
    modelSelection: { mode: "T2I", model: "wf::1" },
    notice: "",
    retryOne,
    prompt: "prefix, first prompt",
    promptNote: "",
    query: "",
    results: {} as Record<
      string,
      {
        error?: string;
        prompt?: string;
        status: "pending" | "cancelling" | "cancelled" | "done" | "failed";
        taskId?: string;
        url?: string;
      }
    >,
    selectAll,
    selectVisible,
    selectedIds: ["first", "second"],
    selectedPresets: presets,
    setGenerationParam: vi.fn(),
    setModelSelection: vi.fn(),
    setPromptNote,
    setQuery,
    togglePreset,
  };
  return {
    cancelOne,
    clearAll,
    controller,
    copy,
    generate,
    presets,
    retryOne,
    selectAll,
    selectVisible,
    setPromptNote,
    setQuery,
    togglePreset,
  };
});

vi.mock("~/components/workshop/ModelCascadeSelect", () => ({
  ModelCascadeSelect: () => <div data-testid="model-select" />,
}));
vi.mock("~/components/ui/image-viewer", () => ({
  ViewableImage: ({ alt }: { alt: string }) => <img alt={alt} src="x" />,
}));
vi.mock("~/components/studio/assets/AddToAssetLibraryDialog", () => ({
  AddToAssetLibraryDialog: ({
    candidate,
    taskId,
  }: {
    candidate: { sourceUrl: string } | null;
    taskId: string | null;
  }) => (
    <div
      data-candidate={candidate?.sourceUrl ?? ""}
      data-task-id={taskId ?? ""}
      data-testid="add-to-library"
    />
  ),
}));

const { ResearchLibraryView } = await import("./ResearchLibraryView");

const config = {
  buildPrompt: (preset: { prompt: string }) => `prefix, ${preset.prompt}`,
  category: "character" as const,
  emptyHint: "先选一件",
  footnote: "测试说明",
  itemLabel: "服饰",
  negative: () => "负向词",
  presets: mocks.presets,
  searchPlaceholder: "搜索服饰",
  view: "costumes" as const,
};

afterEach(() => {
  cleanup();
  mocks.controller.results = {};
  mocks.controller.selectedIds = mocks.presets.map((preset) => preset.id);
  mocks.controller.selectedPresets = mocks.presets;
});

describe("调研页共用视图（ISSUE #5125 / #5126）", () => {
  it("列出预设，搜索 / 全选 / 清空 / 复制 / 批量生图都交给 controller", () => {
    render(<ResearchLibraryView config={config} controller={mocks.controller} />);

    expect(screen.getByRole("button", { name: "复制提示词" })).toBeTruthy();
    /* 只读提示词框必须真的挂上 FormField 的 label（#6158 同屏审计发现：
     * render-prop 没把 `a11y.id` spread 到控件上，label 的 htmlFor 指空）。 */
    expect(screen.getByRole("textbox", { name: /完整正向提示词/ })).toHaveValue(
      "prefix, first prompt",
    );
    fireEvent.change(screen.getByLabelText("搜索服饰提示词"), { target: { value: "旗袍" } });
    expect(mocks.setQuery).toHaveBeenCalledWith("旗袍");

    fireEvent.click(screen.getByRole("button", { name: "全选" }));
    expect(mocks.selectAll).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "清空" }));
    expect(mocks.clearAll).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "复制提示词" }));
    expect(mocks.copy).toHaveBeenCalledWith("prefix, first prompt");
    fireEvent.click(screen.getByRole("button", { name: "批量生图（2）" }));
    expect(mocks.generate).toHaveBeenCalledTimes(1);
  });

  it("未勾选时把 emptyHint 渲染在界面上，批量生图禁用（#6104）", () => {
    mocks.controller.selectedIds = [];
    mocks.controller.selectedPresets = [];
    render(<ResearchLibraryView config={config} controller={mocks.controller} />);

    expect(screen.getByText("先选一件")).toBeTruthy();
    expect(screen.getByRole("button", { name: "批量生图（0）" })).toBeDisabled();
  });

  it("本地通道结果把 taskId 送进入库弹窗", () => {
    mocks.controller.results = {
      first: { status: "done", taskId: "task-local", url: "https://example.test/a.png" },
    };
    render(<ResearchLibraryView config={config} controller={mocks.controller} />);
    fireEvent.click(screen.getByRole("button", { name: /加入资产库：甲服饰/ }));
    const dialog = screen.getByTestId("add-to-library");
    expect(dialog.dataset["taskId"]).toBe("task-local");
    expect(dialog.dataset["candidate"]).toBe("");
  });

  it("远端通道结果把 URL 作为候选送进入库弹窗", () => {
    mocks.controller.results = {
      second: { prompt: "second prompt", status: "done", url: "https://example.test/b.png" },
    };
    render(<ResearchLibraryView config={config} controller={mocks.controller} />);
    fireEvent.click(screen.getByRole("button", { name: /加入资产库：乙服饰/ }));
    const dialog = screen.getByTestId("add-to-library");
    expect(dialog.dataset["candidate"]).toBe("https://example.test/b.png");
    expect(dialog.dataset["taskId"]).toBe("");
  });

  it("失败卡按单条重试：默认分支调 retryOne，不再重跑整批（#6113）", () => {
    mocks.controller.results = { first: { error: "超时", status: "failed" } };
    render(<ResearchLibraryView config={config} controller={mocks.controller} />);
    fireEvent.click(screen.getByRole("button", { name: "按同配方重试" }));
    expect(mocks.retryOne).toHaveBeenCalledWith("first");
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("自定义 renderResult 也拿到单条 onRetry（特效库同形，#6113）", () => {
    mocks.controller.results = { first: { error: "超时", status: "failed" } };
    const customConfig = {
      ...config,
      renderResult: ({ onRetry }: { onRetry?: (() => void) | undefined }) => (
        <button onClick={onRetry} type="button">
          自定义重试
        </button>
      ),
    };
    render(<ResearchLibraryView config={customConfig} controller={mocks.controller} />);
    fireEvent.click(screen.getAllByRole("button", { name: "自定义重试" })[0]!);
    expect(mocks.retryOne).toHaveBeenCalledWith("first");
  });

  it("整批失败单独一档：显示原因 + 重试（#6113）", () => {
    mocks.controller.batchError = "调度失败";
    render(<ResearchLibraryView config={config} controller={mocks.controller} />);
    expect(screen.getByText(/批量生成失败：调度失败/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    mocks.controller.batchError = "";
  });

  it("结果卡的两个动作名都把可见文字包含进去（WCAG 2.5.3 label in name）", () => {
    mocks.controller.results = {
      first: { status: "pending", taskId: "task-local" },
      second: { status: "done", url: "https://example.test/b.png" },
    };
    render(<ResearchLibraryView config={config} controller={mocks.controller} />);
    /* 语音控制念的是屏幕上那四个字：「取消生成」/「加入资产库」。另起一个不含
     * 可见文字的 aria-label（此前是「取消生成：X」里的可见文字在、而「把「X」
     * 加入资产库」里一个字都没有）会让这条路径点不动（#6089）。 */
    const cancel = screen.getByRole("button", { name: /取消生成/ });
    const addToLibrary = screen.getByRole("button", { name: /加入资产库/ });
    expect(cancel.textContent).toContain("取消生成");
    expect(cancel.getAttribute("aria-label")).toContain("取消生成");
    fireEvent.click(cancel);
    expect(mocks.cancelOne).toHaveBeenCalledWith("first");
    expect(addToLibrary.textContent).toContain("加入资产库");
    expect(addToLibrary.getAttribute("aria-label")).toContain("加入资产库");
  });

  it("没配 presetDetails 时详情行整个不渲染（#6089：不留一次白挂的 TruncatedText）", () => {
    render(<ResearchLibraryView config={config} controller={mocks.controller} />);
    /* 没配详情时每行 2 处截断文字（名称 / tags）。此前详情行写成「在外面判空、
     * 里面仍渲染组件」，空内容也过一次 `TruncatedText` —— 它落到
     * `clipped === false` 分支，是一句额外的裸 `<span>`（量完才翻档）。 */
    const row = screen.getByRole("button", { name: /^甲服饰/ });
    expect(row.querySelectorAll("span.truncate").length).toBe(2);
    /* 3 个 span：名称 / description / tags（只有前两个带 truncate）。 */
    expect(row.querySelectorAll("span").length).toBe(3);
  });

  it("配了 presetDetails 才出现第三行（特效库那一档）", () => {
    const withDetails = {
      ...config,
      category: "effect" as const,
      presetDetails: () => "阶段 · 运动 · 粒子",
      view: "effects" as const,
    };
    render(<ResearchLibraryView config={withDetails} controller={mocks.controller} />);
    const row = screen.getByRole("button", { name: /^甲服饰/ });
    expect(row.querySelectorAll("span.truncate").length).toBe(3);
    /* 详情行确实长出来了：4 个 span。 */
    expect(row.querySelectorAll("span").length).toBe(4);
    expect(screen.getAllByText("阶段 · 运动 · 粒子").length).toBe(2);
  });

  it("可选分类 / 制作流程 / 补充提示词只在配置打开时生效", () => {
    const effectConfig = {
      ...config,
      allowPromptNote: true,
      category: "effect" as const,
      groupOf: (preset: { category: string }) => preset.category,
      groups: [
        { key: "all", label: "全部" },
        { key: "first", label: "第一类" },
        { key: "second", label: "第二类" },
      ],
      itemLabel: "特效",
      processSteps: [
        { description: "挑选预设", title: "选特效" },
        { description: "补充方向", title: "定方向" },
      ],
      renderGenerationControls: () => <div>序列帧控件</div>,
      renderResult: ({ preset }: { preset: { name: string } }) => (
        <div>精灵图结果：{preset.name}</div>
      ),
      view: "effects" as const,
    };
    render(<ResearchLibraryView config={effectConfig} controller={mocks.controller} />);

    expect(screen.getByText("选特效")).toBeTruthy();
    expect(screen.getByText("定方向")).toBeTruthy();
    expect(screen.getByText("序列帧控件")).toBeTruthy();
    expect(screen.getByText("精灵图结果：甲服饰")).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "按特效分类筛选" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^乙服饰/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "第一类" }));
    expect(screen.getByRole("button", { name: /^甲服饰/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^乙服饰/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "全选本类" }));
    expect(mocks.selectVisible).toHaveBeenCalledWith(["first"]);

    fireEvent.change(screen.getByLabelText("补充提示词（镜头 / 材质 / 节奏 / 配色）"), {
      target: { value: "侧视，橙红" },
    });
    expect(mocks.setPromptNote).toHaveBeenCalledWith("侧视，橙红");
  });
});

/* #5936：五步流程条默认收起为一行（有选中/结果时）、全选清空回到 24px 触控、名称走 TruncatedText。 */
describe("ResearchLibraryView — 流程条/触控/看全（#5936）", () => {
  const effectConfig = {
    ...config,
    category: "effect" as const,
    itemLabel: "特效",
    presetDetails: (preset: { name: string }) => `阶段 ${preset.name} · 粒子 · 循环`,
    processSteps: [
      { description: "挑选预设", title: "选特效" },
      { description: "补充方向", title: "定方向" },
    ],
    view: "effects" as const,
  };

  it("已选预设时流程条收成一行（process-steps-compact），不再占满首屏五格卡", () => {
    // 默认 mock：selectedPresets 非空、results 空 → 折叠。
    render(<ResearchLibraryView config={effectConfig} controller={mocks.controller} />);
    expect(screen.getByTestId("process-steps-compact")).toBeTruthy();
    // 每个步骤标题仍是独立可寻元素。
    expect(screen.getByText("选特效")).toBeTruthy();
    expect(screen.getByText("定方向")).toBeTruthy();
  });

  it("全选 / 清空按钮不再被 h-auto 压到 24px 以下（走 size=xs 的 h-6）", () => {
    render(<ResearchLibraryView config={config} controller={mocks.controller} />);
    const selectAllBtn = screen.getByRole("button", { name: "全选" });
    const clearBtn = screen.getByRole("button", { name: "清空" });
    expect(selectAllBtn.className).toContain("h-6");
    expect(clearBtn.className).toContain("h-6");
    expect(selectAllBtn.className).not.toContain("h-auto");
  });

  /**
   * #6099（§3.16.2 第 1 条 / §3.16.3 P1）：按钮名必须与实际选择范围一致。
   * 分组页选中具体分类时那颗只选本类（替换式全选），不能再叫「全选」让人
   * 以为整个库都选上了；「全部」档与无分组页仍走全量，文案保持「全选」。
   * 「清空」在两组态下都清全部，文案与行为一致 —— 一并钉住，防回归。
   */
  it("按钮文案按分组态分档，清空在两组态下都清全部（#6099）", () => {
    const grouped = {
      ...config,
      groupOf: (preset: { category: string }) => preset.category,
      groups: [
        { key: "all", label: "全部" },
        { key: "first", label: "第一类" },
      ],
    };

    mocks.selectAll.mockClear();
    mocks.selectVisible.mockClear();
    mocks.clearAll.mockClear();
    render(<ResearchLibraryView config={grouped} controller={mocks.controller} />);

    /* 「全部」档：文案「全选」，点击仍走 selectVisible(全部可见)，行为不变。 */
    expect(screen.getByRole("button", { name: "全选" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "全选" }));
    expect(mocks.selectVisible).toHaveBeenCalledWith(["first", "second"]);
    expect(mocks.selectAll).not.toHaveBeenCalled();

    /* 切到具体分类：文案变「全选本类」，点击只传本类 id。 */
    fireEvent.click(screen.getByRole("radio", { name: "第一类" }));
    const selectCategoryBtn = screen.getByRole("button", { name: "全选本类" });
    expect(screen.queryByRole("button", { name: "全选" })).toBeNull();
    fireEvent.click(selectCategoryBtn);
    expect(mocks.selectVisible).toHaveBeenLastCalledWith(["first"]);

    /* 清空：分组态下也清全部，文案保持「清空」。 */
    fireEvent.click(screen.getByRole("button", { name: "清空" }));
    expect(mocks.clearAll).toHaveBeenCalledTimes(1);

    cleanup();

    /* 无分组页（脸库 / 风格库那份）：文案「全选」且走 selectAll。 */
    mocks.selectAll.mockClear();
    render(<ResearchLibraryView config={config} controller={mocks.controller} />);
    expect(screen.getByRole("button", { name: "全选" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "全选" }));
    expect(mocks.selectAll).toHaveBeenCalledTimes(1);
  });

  /**
   * 预设名 / 标签 / 结构化详情都走 `TruncatedText`（#3790 的唯一截断出口）。
   *
   * #6072 之后「走了 TruncatedText」不再等于「一定有 tooltip trigger」：那层基元只在
   * **真被截断**时才挂（jsdom 量不出宽度 ⇒ 落在「没截断」一侧）。所以这里判的是
   * 结构（三段文字都在、都不是裸节点），而不是触发器数量 —— 后者会让这个用例在
   * 「谁都没截断」的正常状态下恒红。
   */
  it("预设名 / 标签 / 结构化详情都走 TruncatedText", () => {
    render(<ResearchLibraryView config={effectConfig} controller={mocks.controller} />);
    /* 「甲服饰」在页面上出现两处（预设行 + 右侧「已选」摘要），按 className 认那一行里的。
       差异行的灰度档 #6109 起是 `ink-muted`：它至少与通用描述同级，不再是最浅一档。 */
    for (const [text, hint] of [
      ["甲服饰", "text-sm font-medium"],
      ["甲", "text-2xs"],
      ["阶段 甲服饰 · 粒子 · 循环", "text-ink-muted"],
    ] as const) {
      const el = screen.getAllByText(text).find((node) => node.className.includes(hint));
      expect(el, `${text} 应由 TruncatedText 承载（类名含 ${hint}）`).toBeDefined();
      expect(el?.tagName).toBe("SPAN");
      expect(el?.className).toContain("truncate");
    }
  });

  it("无匹配时按是否有分类切换文案，并给「清空搜索」出口（#5933）", () => {
    const original = mocks.controller.filtered;
    mocks.controller.filtered = [];
    mocks.controller.query = "不存在";
    mocks.setQuery.mockClear();

    render(<ResearchLibraryView config={config} controller={mocks.controller} />);
    expect(screen.getByText(/试试别的关键词。/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清空搜索" }));
    expect(mocks.setQuery).toHaveBeenCalledWith("");

    cleanup();
    const groupedConfig = {
      ...config,
      groupOf: (preset: { category: string }) => preset.category,
      groups: [
        { key: "all", label: "全部" },
        { key: "first", label: "第一类" },
      ],
    };
    render(<ResearchLibraryView config={groupedConfig} controller={mocks.controller} />);
    expect(screen.getByText(/试试别的关键词或分类。/)).toBeTruthy();

    mocks.controller.filtered = original;
    mocks.controller.query = "";
  });
});
