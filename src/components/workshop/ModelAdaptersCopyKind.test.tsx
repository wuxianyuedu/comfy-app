import type { Dispatch, SetStateAction } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";

import { ModelAdaptersView } from "./ModelAdaptersView";
import type { ModelAdaptersController } from "./hooks/use-model-adapters";
import type { useModeContracts } from "./mode-contract/hooks/use-mode-contracts";

let current: ModelAdaptersController;

vi.mock("~/trpc/react", () => ({
  useTRPCClient: () => ({
    llm: {
      workshopAdaptersGet: { query: vi.fn(() => Promise.resolve({ adapters: [] })) },
      workshopAdaptersPreview: { mutate: vi.fn(() => Promise.resolve({ ok: true, row: {} })) },
      workshopAdaptersTest: {
        mutate: vi.fn(() =>
          Promise.resolve({
            endpoint: "https://a/v1/test",
            extracted: "https://cdn.example/a.png",
            kind: "image",
            ok: true,
            requestBody: { prompt: "test" },
            response: { data: [{ url: "https://cdn.example/a.png" }] },
            status: 200,
          }),
        ),
      },
      workshopAdaptersSave: { mutate: vi.fn(() => Promise.resolve({ ok: true })) },
    },
  }),
}));

vi.mock("./hooks/use-model-adapters", () => ({
  useModelAdapters: () => current,
}));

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
    setDraft: vi.fn() as Dispatch<SetStateAction<Array<RemoteModeAdapter>>>,
    summary: [],
    ...over,
  };
}

afterEach(() => {
  cleanup();
});

describe("复制到其他模型：按源模型类别过滤目标", () => {
  it("图像模型的复制面板不出现视频模式和视频模型", async () => {
    const user = userEvent.setup();
    current = baseController({
      dirty: true,
      draft: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" }],
    });
    render(<ModelAdaptersView />);
    await user.click(screen.getByRole("button", { name: "复制到…" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByText("文生视频")).toBeNull();
    expect(within(dialog).queryByText("单图生视频")).toBeNull();
    expect(within(dialog).queryByLabelText("sora-video")).toBeNull();
    expect(within(dialog).getByLabelText("nova-image")).toBeInTheDocument();
  });
});

describe("模型适配预览/测试：基于已保存版本", () => {
  it("dirty 时禁用预览与测试并提示先保存", () => {
    current = baseController({
      dirty: true,
      draft: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" }],
    });
    render(<ModelAdaptersView />);
    expect(screen.getByRole("button", { name: "预览请求体" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "测试适配器" })).toBeDisabled();
    expect(screen.getByText("请先保存适配器再预览/测试")).toBeInTheDocument();
    expect(screen.getByText("基于已保存版本")).toBeInTheDocument();
  });

  it("clean 时预览与测试可用", () => {
    current = baseController({
      draft: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" }],
    });
    render(<ModelAdaptersView />);
    expect(screen.getByRole("button", { name: "预览请求体" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "测试适配器" })).toBeEnabled();
  });
});

describe("模型适配切换模式：清空上一模式的预览/测试结果与样例响应", () => {
  it("切到另一模式后旧测试结果与样例 JSON 不残留", async () => {
    const user = userEvent.setup();
    current = baseController({
      draft: [
        { mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" },
        { mode: "I2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" },
      ],
    });
    render(<ModelAdaptersView />);
    const sampleInput = screen.getByLabelText("文生图 样例响应 JSON");
    await user.click(sampleInput);
    await user.paste('{"data":[{"url":"x"}]}');
    await user.click(screen.getByRole("button", { name: "测试适配器" }));
    expect(await screen.findByText(/测试通过/)).toBeInTheDocument();
    const modeButton = document.querySelector<HTMLElement>('[data-mode="I2I"]');
    expect(modeButton).not.toBeNull();
    if (!modeButton) {
      return;
    }
    await user.click(modeButton);
    expect(screen.queryByText(/测试通过/)).toBeNull();
    expect(screen.getByLabelText("图像编辑 样例响应 JSON")).toHaveValue("");
  });
});

describe("模型适配固定值输入", () => {
  it("数字可逐步输入负数与小数，不被替换为 0", async () => {
    const user = userEvent.setup();
    current = baseController({
      draft: [
        {
          mode: "T2I",
          inputs: [{ type: "prompt", field: "prompt" }],
          outputField: "url",
          constants: [{ field: "steps", value: 20 }],
        },
      ],
    });
    render(<ModelAdaptersView />);
    const input = screen.getByLabelText("文生图 第 1 行固定值的取值");
    await user.clear(input);
    await user.type(input, "-1.5");
    expect(input).toHaveValue("-1.5");
  });

  it("JSON 未完成输入时类型保持 JSON 并提示不合法，完成后恢复", async () => {
    const user = userEvent.setup();
    current = baseController({
      draft: [
        {
          mode: "T2I",
          inputs: [{ type: "prompt", field: "prompt" }],
          outputField: "url",
          constants: [{ field: "payload", value: 20 }],
        },
      ],
    });
    render(<ModelAdaptersView />);
    const select = screen.getByLabelText("文生图 第 1 行固定值类型");
    await user.selectOptions(select, "json");
    const input = screen.getByLabelText("文生图 第 1 行固定值的取值");
    fireEvent.change(input, { target: { value: "{" } });
    expect(select).toHaveValue("json");
    expect(screen.getByText("JSON 不合法")).toBeInTheDocument();
    fireEvent.change(input, { target: { value: '{"a":1}' } });
    expect(select).toHaveValue("json");
    expect(screen.queryByText("JSON 不合法")).toBeNull();
    expect(input).toHaveValue('{"a":1}');
  });
});

describe("模型适配切换模型：activeMode 回落对齐", () => {
  it("切到不含旧模式的模型后首个模式高亮且右侧显示同一模式", async () => {
    const user = userEvent.setup();
    current = baseController({
      draft: [
        { mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" },
        { mode: "I2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" },
      ],
    });
    const view = render(<ModelAdaptersView />);
    const i2i = document.querySelector<HTMLElement>('[data-mode="I2I"]');
    expect(i2i).not.toBeNull();
    if (!i2i) {
      return;
    }
    await user.click(i2i);
    expect(i2i.getAttribute("aria-checked")).toBe("true");

    current = baseController({
      draft: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" }],
      selectedModel: "nova-image",
    });
    view.rerender(<ModelAdaptersView />);
    const t2i = document.querySelector<HTMLElement>('[data-mode="T2I"]');
    expect(t2i?.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("heading", { name: /文生图/ })).toBeInTheDocument();
  });
});

describe("模型适配导入 JSON：空内容与部分非法项", () => {
  it("空对象导入按失败处理，不进入 diff 且不改草稿", async () => {
    const setDraft = vi.fn();
    current = baseController({
      dirty: true,
      draft: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" }],
      setDraft: setDraft as Dispatch<SetStateAction<Array<RemoteModeAdapter>>>,
    });
    render(<ModelAdaptersView />);
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    if (!input) {
      return;
    }
    fireEvent.change(input, {
      target: { files: [new File(["{}"], "empty.json", { type: "application/json" })] },
    });
    expect(await screen.findByText(/导入失败：没有识别到可用的适配器/)).toBeInTheDocument();
    expect(setDraft).not.toHaveBeenCalled();
  });

  it("部分非法条目被丢弃时在 diff 中提示忽略条数", async () => {
    current = baseController({
      dirty: true,
      draft: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" }],
    });
    render(<ModelAdaptersView />);
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) {
      return;
    }
    fireEvent.change(input, {
      target: {
        files: [
          new File(
            [
              JSON.stringify({
                adapters: [
                  {
                    mode: "T2I",
                    inputs: [{ type: "prompt", field: "prompt" }],
                    outputField: "url",
                  },
                  { mode: "BAD" },
                ],
              }),
            ],
            "partial.json",
            { type: "application/json" },
          ),
        ],
      },
    });
    expect(await screen.findByText(/已忽略 1 条无法识别或重复的适配器/)).toBeInTheDocument();
  });
});

describe("模型适配放弃未保存改动", () => {
  it("确认框使用基线模式数并说明恢复到生效存档", () => {
    current = baseController({
      dirty: true,
      draft: [
        { mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" },
        { mode: "I2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" },
      ],
      pendingAction: { kind: "reset" },
      savedBaseline: [
        { mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" },
      ],
    });
    render(<ModelAdaptersView />);
    expect(screen.getByRole("heading", { name: "放弃未保存改动？" })).toBeInTheDocument();
    expect(screen.getByText(/1 个模式配置/)).toBeInTheDocument();
    expect(screen.queryByText(/2 个模式配置/)).toBeNull();
  });
});

describe("模型适配左栏搜索与筛选提示", () => {
  it("搜索中文模式名能命中挂该模式的模型", async () => {
    const user = userEvent.setup();
    current = baseController({
      summary: [{ cloud: false, modes: ["T2I"], name: "agnes-image", official: true }],
    });
    render(<ModelAdaptersView />);
    await user.type(screen.getByLabelText("搜索模型"), "文生图");
    expect(document.querySelector('[data-model="agnes-image"]')).not.toBeNull();
    expect(document.querySelector('[data-model="sora-video"]')).toBeNull();
  });

  it("当前未保存草稿里的模式也可搜索", async () => {
    const user = userEvent.setup();
    current = baseController({
      draft: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" }],
    });
    render(<ModelAdaptersView />);
    await user.type(screen.getByLabelText("搜索模型"), "文生图");
    expect(document.querySelector('[data-model="agnes-image"]')).not.toBeNull();
    expect(document.querySelector('[data-model="sora-video"]')).toBeNull();
  });

  it("搜索无结果时显示空态", async () => {
    const user = userEvent.setup();
    current = baseController();
    render(<ModelAdaptersView />);
    await user.type(screen.getByLabelText("搜索模型"), "不存在");
    expect(screen.getByText(/没有匹配的模型/)).toBeInTheDocument();
  });

  it("当前模型被筛选隐藏时给出提示", async () => {
    const user = userEvent.setup();
    current = baseController({
      draft: [{ mode: "T2I", inputs: [{ type: "prompt", field: "prompt" }], outputField: "url" }],
    });
    render(<ModelAdaptersView />);
    await user.type(screen.getByLabelText("搜索模型"), "nova");
    expect(screen.getByText(/当前模型「agnes-image」已被筛选\/搜索隐藏/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /文生图/ })).toBeInTheDocument();
  });
});
