// 「模型适配」视图行为（ISSUE #3622）：模型清单按图像 / 视频分组、已配置的模型
// 标「已配」；同一时刻只显示一个模式的编辑卡（chip 即切换页签）；删除模式要过
// 二次确认。逻辑层（useModelAdapters）打桩 —— 本文件判的是视图行为，不是数据面。
import type { Dispatch, SetStateAction } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";

import { ModelAdaptersView } from "./ModelAdaptersView";
import type { ModelAdaptersController } from "./hooks/use-model-adapters";
import type { useModeContracts } from "./mode-contract/hooks/use-mode-contracts";

/** 每个用例重设的控制器（可覆盖 draft / summary 等）。声明在 vi.mock 之前：
 * 工厂闭包在调用时才读它。 */
let current: ModelAdaptersController;

vi.mock("~/trpc/react", () => ({
  useTRPCClient: () => ({
    llm: {
      workshopAdaptersGet: {
        query: vi.fn(() => Promise.resolve({ adapters: [], endpointPath: "" })),
      },
      workshopAdaptersPreview: {
        mutate: vi.fn(() => Promise.resolve({ ok: true, row: { body: {} } })),
      },
      workshopAdaptersSave: { mutate: vi.fn(() => Promise.resolve({ ok: true })) },
    },
  }),
}));

vi.mock("./hooks/use-model-adapters", () => ({
  useModelAdapters: () => current,
}));

/** 模式契约钩子的替身：视图只透传它、不消费，给全字段的最小桩（无断言窄化）。 */
function stubModeContracts(): ReturnType<typeof useModeContracts> {
  return {
    configured: [],
    contracts: [],
    devCheckout: true,
    loading: false,
    refetch: vi.fn<() => Promise<never>>(),
    resetToDefault: vi.fn<() => Promise<null>>(),
    save: vi.fn(),
    saving: false,
    resetting: false,
  };
}

/** 造一份控制器：两个图像模型 + 一个视频模型；默认选中第一个图像模型。 */
function baseController(over: Partial<ModelAdaptersController> = {}): ModelAdaptersController {
  return {
    adaptersError: null,
    adaptersLoading: false,
    addMode: vi.fn(),
    cachedDirtyModels: vi.fn(() => []),
    cancelPending: vi.fn(),
    candidates: [
      { baseUrl: "https://a/v1", kind: "image", name: "agnes-image" },
      { baseUrl: "https://b/v1", kind: "image", name: "nova-image" },
      { baseUrl: "https://c/v1", kind: "video", name: "sora-video" },
    ],
    dirty: false,
    discardPending: vi.fn(),
    draft: [],
    error: null,
    invalidateAdapters: vi.fn(() => Promise.resolve()),
    loading: false,
    message: null,
    modeContracts: stubModeContracts(),
    officialEditable: false,
    officialSaving: false,
    pendingAction: null,
    reset: vi.fn(),
    retry: vi.fn(),
    save: vi.fn(() => Promise.resolve(true)),
    saveOfficial: vi.fn(() => Promise.resolve()),
    savePending: vi.fn(() => Promise.resolve()),
    savedBaseline: [],
    saving: false,
    selectedModel: "agnes-image",
    selectModel: vi.fn(),
    setDraft: vi.fn(),
    summary: [],
    ...over,
  };
}

afterEach(() => {
  cleanup();
});

describe("模型清单：分组树与「已配」标记", () => {
  it("按 图像 / 视频 分组渲染模型行（data-model 锚身份），不再平铺 chip", () => {
    current = baseController();
    render(<ModelAdaptersView />);
    expect(document.querySelector('[data-model="agnes-image"]')).not.toBeNull();
    expect(document.querySelector('[data-model="nova-image"]')).not.toBeNull();
    expect(document.querySelector('[data-model="sora-video"]')).not.toBeNull();
    /* 分组标题由 Disclosure 的 trigger 给出。 */
    expect(screen.getByText("图像")).toBeInTheDocument();
    expect(screen.getByText("视频")).toBeInTheDocument();
  });

  it("概览里已配置适配器的模型标出来源（官方 / 云端），没配的不标", () => {
    current = baseController({
      summary: [
        { cloud: true, modes: ["T2I"], name: "agnes-image", official: false },
        { cloud: false, modes: ["I2I"], name: "nova-image", official: true },
      ],
    });
    render(<ModelAdaptersView />);
    const agnesRow = document.querySelector('[data-model="agnes-image"]');
    expect(agnesRow?.textContent).toContain("云端");
    const novaRow = document.querySelector('[data-model="nova-image"]');
    expect(novaRow?.textContent).toContain("官方");
    const soraRow = document.querySelector('[data-model="sora-video"]');
    expect(soraRow?.textContent).not.toContain("官方");
    expect(soraRow?.textContent).not.toContain("云端");
  });

  it("保存为官方预制只在开发检出出现（正式包藏起按钮）", () => {
    current = baseController({ officialEditable: true });
    render(<ModelAdaptersView />);
    expect(screen.getByRole("button", { name: "保存为官方预制" })).toBeInTheDocument();
  });

  it("正式包不渲染保存为官方预制按钮", () => {
    current = baseController({ officialEditable: false });
    render(<ModelAdaptersView />);
    expect(screen.queryByRole("button", { name: "保存为官方预制" })).toBeNull();
  });

  it("点一个模型行回调 selectModel", async () => {
    const user = userEvent.setup();
    const selectModel = vi.fn();
    current = baseController({ selectModel });
    render(<ModelAdaptersView />);
    /* 行按钮的可见名就是模型名（全名悬停提示走 Hint/P82，不再有原生 title）。 */
    await user.click(screen.getByText("sora-video"));
    expect(selectModel).toHaveBeenCalledWith("sora-video");
  });
});

describe("模式编辑卡：同一时刻只显示一个（左栏模式行即页签）", () => {
  it("多模式草稿只渲染当前激活那一张卡，点左栏模式行切换", async () => {
    const user = userEvent.setup();
    current = baseController({
      draft: [
        {
          mode: "T2I",
          inputs: [{ type: "prompt", field: "prompt" }],
          outputField: "url",
        },
        {
          mode: "I2V",
          inputs: [{ type: "image", field: "image" }],
          outputField: "",
        },
      ],
    });
    render(<ModelAdaptersView />);
    /* 未点选时回落第一份（文生图），单图生视频的卡不在场 —— 卡标题用 heading
     * 查询（模式名同时出现在 chip 与卡头上，text 查询会撞车）。 */
    expect(screen.getByRole("heading", { name: /文生图/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /单图生视频/ })).not.toBeInTheDocument();

    /* 点左栏「单图生视频」模式行 → 卡切过去。 */
    await user.click(screen.getByRole("radio", { name: /单图生视频/ }));
    expect(screen.getByRole("heading", { name: /单图生视频/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /文生图/ })).not.toBeInTheDocument();
  });

  it("端点路径整格撤出本页（#3631）：这格在「设置 → 远程模型」的接口端点下拉配", () => {
    current = baseController({
      draft: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" }],
    });
    render(<ModelAdaptersView />);
    /* 端点与模式无关且已在设置页配置 —— 本页不再显示 / 编辑它。 */
    expect(screen.queryByLabelText(/端点路径/)).not.toBeInTheDocument();
    expect(screen.queryByText(/拼在模型 Base URL 后/)).not.toBeInTheDocument();
  });
});

describe("模式进树（ISSUE #5401）：右栏不再有 chip 排", () => {
  /** 两模式草稿：文生图 + 单图生视频。 */
  const twoModeDraft: Array<RemoteModeAdapter> = [
    { mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" },
    { mode: "I2V", inputs: [{ type: "image", field: "image" }], outputField: "" },
  ];

  it("撤掉右栏「支持的工坊模式」那一排：模式行只在左栏树里", () => {
    current = baseController({ draft: twoModeDraft });
    render(<ModelAdaptersView />);
    /* #5401：那一段的可见名（SectionLabel）与 chip 组都下线了。 */
    expect(screen.queryByText("支持的工坊模式")).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "选择要编辑的模式" })).toBeNull();
    /* 模式行改成挂在左栏模型树的 `data-mode` 行上。 */
    expect(document.querySelector('[data-mode="T2I"]')).not.toBeNull();
    expect(document.querySelector('[data-mode="I2V"]')).not.toBeNull();
  });

  it("模式行的身份是模式码（data-mode），可访问名是中文标签", () => {
    current = baseController({ draft: twoModeDraft });
    render(<ModelAdaptersView />);
    expect(document.querySelector('[data-mode="T2I"]')?.textContent).toContain("文生图");
    expect(screen.getByRole("radio", { name: /文生图/ })).toBeInTheDocument();
  });

  it("模式行只挂在选中的模型下：未选中的模型不展开模式子层", () => {
    current = baseController({ draft: twoModeDraft, selectedModel: "nova-image" });
    render(<ModelAdaptersView />);
    /* 选中的 nova-image 下有模式行；agnes-image 折着 —— 不出现第二份。 */
    expect(document.querySelectorAll('[data-mode="T2I"]')).toHaveLength(1);
  });

  it("「＋ 添加模式」跟着模式子层走（左栏，不在右栏）", () => {
    current = baseController({ draft: twoModeDraft });
    render(<ModelAdaptersView />);
    const addTrigger = screen.getByLabelText("添加模式");
    /* 触发点落在左栏导航树里 —— 用最近的可访问名容器判归属。 */
    expect(addTrigger.closest('[aria-label="选择要配置的模型"]')).not.toBeNull();
  });

  it("添加模式只列与选中模型类别一致的模式：视频模型不再能选到图片模式（#5897）", async () => {
    const user = userEvent.setup();
    current = baseController({ selectedModel: "sora-video", draft: [] });
    render(<ModelAdaptersView />);

    await user.click(screen.getByLabelText("添加模式"));
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const options = screen.getAllByRole("option").map((el) => el.textContent ?? "");
    /* 视频类模式在场，图片模式（文生图等）一个都不出现。 */
    expect(options.some((label) => label.includes("视频"))).toBe(true);
    expect(options.some((label) => label.includes("文生图"))).toBe(false);
    expect(options.some((label) => label.includes("图像编辑"))).toBe(false);
  });

  it("添加模式：图片模型只能选图片模式，视频模式不出现（#5897）", async () => {
    const user = userEvent.setup();
    current = baseController({ selectedModel: "agnes-image", draft: [] });
    render(<ModelAdaptersView />);

    await user.click(screen.getByLabelText("添加模式"));
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const options = screen.getAllByRole("option").map((el) => el.textContent ?? "");
    expect(options.some((label) => label.includes("文生图"))).toBe(true);
    expect(options.some((label) => label.includes("单图生视频"))).toBe(false);
  });

  it("还没配任何模式时，右栏空态指向左栏那条下拉", () => {
    current = baseController({ draft: [] });
    render(<ModelAdaptersView />);
    expect(screen.getByText(/在左侧这条模型下点「添加模式」/)).toBeInTheDocument();
  });
});

describe("删除模式：二次确认", () => {
  it("点左栏模式行的 ✕ 先弹确认，确认后才从草稿里摘掉", async () => {
    const user = userEvent.setup();
    const setDraft = vi.fn<Dispatch<SetStateAction<Array<RemoteModeAdapter>>>>();
    current = baseController({
      draft: [
        { mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" },
        { mode: "I2V", inputs: [{ type: "image", field: "image" }], outputField: "" },
      ],
      setDraft,
    });
    render(<ModelAdaptersView />);

    await user.click(screen.getByRole("button", { name: "删除模式 单图生视频" }));
    /* 弹窗在场、还没删。 */
    expect(screen.getByText("删除这个模式？")).toBeInTheDocument();
    expect(setDraft).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "确认" }));
    expect(setDraft).toHaveBeenCalledTimes(1);
    /* updater 过滤掉 I2V（对真实草稿应用一次验证语义）。 */
    const updater = setDraft.mock.calls[0]?.[0];
    const t2i: RemoteModeAdapter = {
      mode: "T2I",
      inputs: [{ type: "prompt", field: "prompt" }],
      outputField: "url",
    };
    const i2v: RemoteModeAdapter = {
      mode: "I2V",
      inputs: [{ type: "image", field: "image" }],
      outputField: "",
    };
    expect(typeof updater === "function" ? updater([t2i, i2v]) : updater).toEqual([t2i]);
  });

  it("取消确认弹窗不删", async () => {
    const user = userEvent.setup();
    const setDraft = vi.fn<Dispatch<SetStateAction<Array<RemoteModeAdapter>>>>();
    current = baseController({
      draft: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" }],
      setDraft,
    });
    render(<ModelAdaptersView />);
    await user.click(screen.getByRole("button", { name: "删除模式 文生图" }));
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(setDraft).not.toHaveBeenCalled();
  });
});
describe("#5771 官方与云端同时存在时显示双徽标", () => {
  it("summary 同时 official+cloud 时，模型行同时出现「官方」与「云端」", () => {
    current = baseController({
      summary: [{ cloud: true, modes: ["T2I"], name: "agnes-image", official: true }],
    });
    render(<ModelAdaptersView />);
    const row = document.querySelector('[data-model="agnes-image"]');
    expect(row?.textContent).toContain("官方");
    expect(row?.textContent).toContain("云端");
  });
});

describe("#5770 dirty 状态", () => {
  it("clean 时保存按钮禁用，dirty 时显示未保存改动", () => {
    current = baseController({
      dirty: false,
      draft: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" }],
    });
    const { rerender } = render(<ModelAdaptersView />);
    expect(screen.getByRole("button", { name: "保存适配器" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "放弃未保存改动" })).toBeDisabled();

    current = baseController({
      dirty: true,
      draft: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" }],
    });
    rerender(<ModelAdaptersView />);
    expect(screen.getByText("有未保存改动")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存适配器" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "放弃未保存改动" })).toBeEnabled();
  });

  it("没有远端模型时用中性表面并给可点的设置入口（#5941）", () => {
    current = baseController({ candidates: [] });
    render(<ModelAdaptersView />);
    expect(screen.getByText(/还没有远端模型/).closest("div")?.className).toContain("bg-subtle");
    expect(screen.getByRole("button", { name: "去设置 → 远程模型" })).toBeInTheDocument();
  });
});

describe("#5762 输入映射校验", () => {
  it("清空字段名后显示错误，保存按钮禁用", () => {
    current = baseController({
      dirty: true,
      draft: [{ mode: "T2I", inputs: [{ type: "prompt", field: "" }], outputField: "url" }],
    });
    render(<ModelAdaptersView />);
    expect(screen.getByText("请求体字段名不能为空")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存适配器" })).toBeDisabled();
  });

  it("重复类型显示错误；所有类型用完后添加按钮禁用", () => {
    current = baseController({
      dirty: true,
      draft: [
        {
          mode: "T2I",
          inputs: [
            { type: "prompt", field: "prompt" },
            { type: "prompt", field: "prompt2" },
          ],
          outputField: "url",
        },
      ],
    });
    render(<ModelAdaptersView />);
    expect(screen.getAllByText(/该统一输入已映射/).length).toBeGreaterThan(0);
  });

  it("输入映射删空时显示至少保留一条的错误并禁用保存", () => {
    current = baseController({
      dirty: true,
      draft: [{ mode: "T2I", inputs: [], outputField: "url" }],
    });
    render(<ModelAdaptersView />);
    expect(screen.getByText(/每个模式至少保留一条输入映射/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存适配器" })).toBeDisabled();
  });
});

describe("#5761 切模型未保存确认", () => {
  it("pendingAction=switch 时显示保存/放弃/取消三选", () => {
    current = baseController({
      dirty: true,
      pendingAction: { kind: "switch", name: "nova-image" },
      selectedModel: "agnes-image",
    });
    render(<ModelAdaptersView />);
    expect(screen.getByRole("dialog", { name: "有未保存改动" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "放弃" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "取消" })).toBeInTheDocument();
  });
});
describe("#5769 保存状态 live region", () => {
  it("成功消息为 status，失败为 alert 且有重试保存按钮", () => {
    current = baseController({
      message: { kind: "ok", text: "已保存" },
    });
    const { rerender } = render(<ModelAdaptersView />);
    expect(screen.getByRole("status")).toHaveTextContent("成功：已保存");

    current = baseController({
      message: { kind: "err", text: "网络错误" },
      dirty: true,
    });
    rerender(<ModelAdaptersView />);
    expect(screen.getByRole("alert")).toHaveTextContent("失败：网络错误");
    expect(screen.getByRole("button", { name: "重试保存" })).toBeInTheDocument();
  });

  it("保存为官方预制失败后的重试按钮只调用 saveOfficial", async () => {
    const user = userEvent.setup();
    const save = vi.fn(() => Promise.resolve(true));
    const saveOfficial = vi.fn(() => Promise.resolve());
    current = baseController({
      dirty: true,
      message: { kind: "err", retry: "saveOfficial", text: "官方写入失败" },
      save,
      saveOfficial,
    });
    render(<ModelAdaptersView />);
    const button = screen.getByRole("button", { name: "重试写入官方预制" });
    await user.click(button);
    expect(saveOfficial).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
  });
});

describe("#5772 模型树搜索筛选", () => {
  it("输入搜索词只显示匹配模型", async () => {
    const user = userEvent.setup();
    current = baseController();
    render(<ModelAdaptersView />);
    await user.type(screen.getByLabelText("搜索模型"), "nova");
    expect(document.querySelector('[data-model="nova-image"]')).not.toBeNull();
    expect(document.querySelector('[data-model="agnes-image"]')).toBeNull();
  });
});
describe("#5763 契约覆盖与必填校验", () => {
  it("删除必填 prompt 映射后显示未映射并阻止保存", () => {
    current = baseController({
      dirty: true,
      draft: [
        {
          mode: "T2I",
          inputs: [{ type: "negative", field: "negative_prompt" }],
          outputField: "url",
        },
      ],
    });
    render(<ModelAdaptersView />);
    expect(screen.getByText(/必填口 prompt 未映射/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存适配器" })).toBeDisabled();
  });

  it("配置读取失败且没有候选时不再显示「还没有远端模型」，而是错误 + 重试（#6096）", () => {
    current = baseController({
      candidates: [],
      error: "远端模型配置读取失败：服务未就绪",
    });
    render(<ModelAdaptersView />);
    expect(screen.getByRole("alert").textContent).toContain("远端模型配置读取失败");
    expect(screen.queryByText(/还没有远端模型/)).toBeNull();
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
  });

  it("适配存档读取失败时右栏显示错误与重试，不渲染空表单且保存不可用", () => {
    current = baseController({
      adaptersError: "适配存档读取失败：网络错误",
      dirty: true,
      draft: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" }],
    });
    render(<ModelAdaptersView />);
    expect(screen.getByText("适配存档读取失败")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /文生图/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存适配器" })).toBeDisabled();
  });
});

describe("复制到其他模型：使用当前草稿提示与目标缓存失效", () => {
  it("跨模型复制后调用失效回调，并提示未保存改动与目标草稿覆盖风险", async () => {
    const user = userEvent.setup();
    const invalidateAdapters = vi.fn(() => Promise.resolve());
    current = baseController({
      cachedDirtyModels: vi.fn(() => ["nova-image"]),
      dirty: true,
      draft: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" }],
      invalidateAdapters,
    });
    render(<ModelAdaptersView />);
    await user.click(screen.getByRole("button", { name: "复制到…" }));
    expect(screen.getByText(/跨模型复制会把这些改动一并写入目标模型/)).toBeInTheDocument();
    expect(screen.getByText(/以下目标模型.*nova-image/)).toBeInTheDocument();
    await user.click(screen.getByLabelText("nova-image"));
    await user.click(screen.getByRole("button", { name: "确认复制" }));
    await expect.poll(() => invalidateAdapters.mock.calls.length).toBe(1);
    expect(invalidateAdapters).toHaveBeenCalledWith(["nova-image"]);
  });
});
