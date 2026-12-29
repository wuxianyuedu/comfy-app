/**
 * 风格库视图的行为契约（规范 11 §11.2）：只判用户可见的结果 —— 画风列表、
 * 勾选与「生成对比」按钮是否把动作交给 controller（逻辑层另有自己的口径）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => {
  const cancelOne = vi.fn();
  const toggleStyle = vi.fn();
  const generate = vi.fn();
  const retryOne = vi.fn();
  const setSearch = vi.fn();
  const controller = {
    cancelOne,
    catalog: {
      allCandidates: [],
      candidates: [],
      defaultMode: "T2I",
      loading: false,
      modeTabs: [],
      resolveCandidate: () => null,
    },
    characterId: "silver-mage",
    clearAll: vi.fn(),
    copyFeedback: "",
    copyPreview: vi.fn(),
    createError: "",
    createStyle: vi.fn(),
    creating: false,
    draft: {
      description: "",
      direction: "anime",
      name: "",
      negativePrompt: "",
      promptTemplate: "",
      purpose: "character",
      tags: "",
    },
    draftOpen: false,
    generate,
    generating: false,
    generationParams: { "aspect-ratio": "3:4", resolution: "1k" },
    loadError: "",
    loading: false,
    modelSelection: { mode: "T2I", model: "gpt-image" },
    notice: "",
    preview: "a girl, sakura",
    reload: vi.fn(),
    results: {},
    retryOne,
    sceneId: "sakura-tree",
    search: "",
    selectAll: vi.fn(),
    selectedSlugs: ["anime-illustration", "oil-painting"],
    setCharacterId: vi.fn(),
    setDraft: vi.fn(),
    setDraftOpen: vi.fn(),
    setGenerationParam: vi.fn(),
    setModelSelection: vi.fn(),
    setSceneId: vi.fn(),
    setSearch,
    setUserPrompt: vi.fn(),
    styles: [
      {
        description: "日系动漫插画",
        name: "日系动漫插画",
        promptTemplate: "anime style",
        slug: "anime-illustration",
        tags: ["动漫"],
      },
      {
        description: "油画厚涂写实",
        name: "油画厚涂写实",
        promptTemplate: "oil painting",
        slug: "oil-painting",
        tags: ["油画"],
      },
    ],
    toggleStyle,
    userPrompt: "a girl",
  };
  return { cancelOne, controller, generate, retryOne, setSearch, toggleStyle };
});

vi.mock("./hooks/use-style-library", () => ({ useStyleLibrary: () => mocks.controller }));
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
vi.mock("~/components/ui/select-menu", () => ({
  SelectMenu: ({
    "aria-label": label,
    onChange,
    value,
  }: {
    "aria-label": string;
    onChange: (value: string) => void;
    value: string;
  }) => (
    <select
      aria-label={label}
      onChange={(e) => {
        onChange(e.target.value);
      }}
      value={value}
    >
      <option value="">不选</option>
      <option value="silver-mage">银发魔法少女</option>
    </select>
  ),
}));

const { StyleLibrary } = await import("./StyleLibrary");

afterEach(() => {
  cleanup();
  mocks.controller.loadError = "";
  mocks.controller.loading = false;
  mocks.controller.results = {};
  mocks.controller.search = "";
  mocks.controller.styles = [
    {
      description: "日系动漫插画",
      name: "日系动漫插画",
      promptTemplate: "anime style",
      slug: "anime-illustration",
      tags: ["动漫"],
    },
    {
      description: "油画厚涂写实",
      name: "油画厚涂写实",
      promptTemplate: "oil painting",
      slug: "oil-painting",
      tags: ["油画"],
    },
  ];
});

describe("风格库视图（ISSUE #5069）", () => {
  it("列出可搜索的画风，勾选与生成都把动作交给 controller", () => {
    render(<StyleLibrary />);

    expect(screen.getAllByText("日系动漫插画").length).toBeGreaterThan(0);
    expect(screen.getAllByText("油画厚涂写实").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /油画厚涂写实/ }));
    expect(mocks.toggleStyle).toHaveBeenCalledWith("oil-painting");

    fireEvent.change(screen.getByLabelText("搜索画风提示词"), { target: { value: "动漫" } });
    expect(mocks.setSearch).toHaveBeenCalledWith("动漫");

    fireEvent.click(screen.getByRole("button", { name: "生成画风对比" }));
    expect(mocks.generate).toHaveBeenCalledTimes(1);
  });

  it("本地通道的生成中格子可单条取消；远端通道禁用并说明原因", () => {
    mocks.controller.results = {
      "anime-illustration": { status: "pending", taskId: "task-1" },
      "oil-painting": { status: "pending" },
    };
    render(<StyleLibrary />);

    fireEvent.click(screen.getByLabelText("取消生成：日系动漫插画"));
    expect(mocks.cancelOne).toHaveBeenCalledWith("anime-illustration");

    const remote = screen.getByLabelText("取消生成：油画厚涂写实");
    expect(remote.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("远端通道不可取消")).toBeTruthy();
  });

  it("失败卡「按同配方重试」只重跑那一格（#6113）", () => {
    mocks.controller.results = {
      "anime-illustration": { error: "超时", status: "failed" },
    };
    render(<StyleLibrary />);
    fireEvent.click(screen.getByRole("button", { name: /按同配方重试/ }));
    expect(mocks.retryOne).toHaveBeenCalledWith("anime-illustration");
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("成品卡可加入资产库：本地带 taskId，远端带 URL（#5114）", () => {
    mocks.controller.results = {
      "anime-illustration": { status: "done", taskId: "task-local", url: "/api/generated/x.png" },
      "oil-painting": {
        modelName: "remote-model",
        prompt: "oil painting",
        status: "done",
        url: "https://example.test/oil.png",
      },
    };
    render(<StyleLibrary />);

    fireEvent.click(screen.getByLabelText(/加入资产库：日系动漫插画/));
    expect(screen.getByTestId("add-to-library").dataset["taskId"]).toBe("task-local");

    fireEvent.click(screen.getByLabelText(/加入资产库：油画厚涂写实/));
    expect(screen.getByTestId("add-to-library").dataset["candidate"]).toBe(
      "https://example.test/oil.png",
    );
  });

  it("读取失败给可点「重试」，不再是一句没有出口的「稍后重试」（#5932）", () => {
    mocks.controller.loadError = "画风列表读取失败";
    render(<StyleLibrary />);
    expect(screen.getAllByText("画风列表读取失败").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(mocks.controller.reload).toHaveBeenCalledTimes(1);
  });

  it("载入中给与列表同形的骨架，而不是一行字（#5932）", () => {
    mocks.controller.loading = true;
    render(<StyleLibrary />);
    expect(screen.getByRole("status", { name: "正在读取画风" })).toBeTruthy();
    expect(screen.queryByText("正在读取画风…")).toBeNull();
  });

  it("搜索无结果给「清空搜索」出口（#5932）", () => {
    mocks.controller.styles = [];
    mocks.controller.search = "不存在";
    render(<StyleLibrary />);
    expect(screen.getByText(/没有匹配「不存在」的画风/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清空搜索" }));
    expect(mocks.setSearch).toHaveBeenCalledWith("");
  });

  it("画风名可看全文，「全选 / 清空」命中区达到 24px（#5932）", () => {
    render(<StyleLibrary />);
    const name = screen.getByRole("button", { name: /日系动漫插画/ }).querySelector("span");
    expect(name?.tagName).toBe("SPAN");
    expect(name?.className).toContain("truncate");

    for (const label of ["全选", "清空"]) {
      const button = screen.getByRole("button", { name: label });
      expect(button.className).toContain("h-6");
      expect(button.className).not.toContain("h-auto");
    }
  });

  it("新建画风第一步只问元信息：没有手填标识、也没有六格一次摆开（#6107）", () => {
    mocks.controller.draftOpen = true;
    render(<StyleLibrary />);

    /* 第一屏：用途 / 方向两题 + 「下一步」，没有任何文本输入。 */
    expect(screen.getByRole("radiogroup", { name: "画风用途" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "风格方向" })).toBeTruthy();
    expect(screen.queryByText("画风标识")).toBeNull();
    expect(screen.queryByText("画风名字")).toBeNull();
    expect(screen.queryByText("画风提示词描述")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "下一步：填写细节" }));
    /* 第二屏：名称 / 说明 / 提示词 / 负向词 / 标签，仍然没有「画风标识」这一格。 */
    expect(screen.getByText("画风名字")).toBeTruthy();
    expect(screen.getByText("画风提示词描述")).toBeTruthy();
    expect(screen.queryByText("画风标识")).toBeNull();
    expect(screen.getByText(/画风标识由「用途 \+ 名字」自动生成/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "← 上一步" }));
    expect(screen.getByRole("radiogroup", { name: "画风用途" })).toBeTruthy();
  });
});
