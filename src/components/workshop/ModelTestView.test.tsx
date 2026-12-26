import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

/* 视图只判「错误 / 部分失败两态长什么样、重试接上了没有」；取数与派生在
 * use-model-test 的用例里（#5709）。两个 hook 都给最小快照。 */
const viewState = vi.hoisted(() => ({
  controller: {} as Record<string, unknown>,
  tree: {} as Record<string, unknown>,
}));

vi.mock("./hooks/use-model-test", () => ({ useModelTest: () => viewState.controller }));
vi.mock("./hooks/use-model-test-tree", () => ({ useModelTestTree: () => viewState.tree }));
vi.mock("./hooks/use-unencapsulated-workflows", () => ({ useUnencapsulatedWorkflows: () => [] }));

const { ModelTestView } = await import("./ModelTestView");

beforeEach(() => {
  viewState.controller = {
    candidateLabels: {},
    catalogErrors: { config: null, contracts: null, workflows: null },
    catalogRetrying: false,
    error: null,
    generating: false,
    generatingModels: new Set<string>(),
    inputMode: "unified",
    kind: "image",
    loading: false,
    mode: "T2I",
    nativeSeedModes: {},
    nativeValues: {},
    reprintPrefill: null,
    retryCatalog: vi.fn(),
    retryWorkflowDetail: vi.fn(),
    selectedCandidate: null,
    selectedModel: "",
    selectedWorkflow: null,
    setInputMode: vi.fn(),
    setNativeSeedMode: vi.fn(),
    setNativeValues: vi.fn(),
    taskId: null,
    workflowDetailError: null,
    workflowDetailLoading: false,
    workflowIO: null,
  };
  viewState.tree = {
    entries: [],
    errors: { config: null, contracts: null, workflows: null },
    loading: false,
    retry: vi.fn(),
    retrying: false,
  };
});

afterEach(cleanup);

function renderView() {
  return render(<ModelTestView />);
}

describe("ModelTestView 候选目录失败态（#5709）", () => {
  it("一条候选都没有且取数失败：给错误态与重试，不显示「还没有可测的模型」", () => {
    const retry = vi.fn();
    viewState.tree = {
      entries: [],
      errors: {
        config: "模型配置读取失败：网络连接失败，请检查网络后重试",
        contracts: null,
        workflows: null,
      },
      loading: false,
      retry,
      retrying: false,
    };

    renderView();

    expect(screen.getByText("候选模型没有加载出来")).toBeTruthy();
    expect(screen.getByText(/模型配置读取失败/)).toBeTruthy();
    expect(screen.queryByText(/还没有可测的模型/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("仍有候选可用时：顶部给部分失败提示与重试，候选树照常显示", () => {
    const retryCatalog = vi.fn();
    viewState.controller = {
      ...viewState.controller,
      catalogErrors: {
        config: null,
        contracts: null,
        workflows: "本地工作流清单未加载：请求超时",
      },
      retryCatalog,
    };
    viewState.tree = {
      entries: [
        {
          kind: "image",
          label: "远端模型甲",
          local: false,
          mode: "T2I",
          modelName: "远端模型甲",
          source: "remote",
          value: "远端模型甲",
        },
      ],
      errors: { config: null, contracts: null, workflows: null },
      loading: false,
      retry: vi.fn(),
      retrying: false,
    };

    renderView();

    expect(screen.getByText("部分数据没加载出来")).toBeTruthy();
    expect(screen.getByText(/本地工作流清单未加载/)).toBeTruthy();
    expect(screen.getAllByText("远端模型甲").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(retryCatalog).toHaveBeenCalledTimes(1);
  });

  it("全部取数成功且没有候选：仍是「去设置页添加」的引导（错误态不误伤真空态）", () => {
    renderView();
    expect(screen.getByText(/还没有可测的模型/)).toBeTruthy();
    expect(screen.queryByText("候选模型没有加载出来")).toBeNull();
  });
});

/* #6528：xl 三栏应「各自封顶在显示区高度、栏内滚动」。左栏此前是静态栏（不设 max-h），
 * 树超出时把整行撑过一屏，与已封顶的中/右列形成底部空白。锁左栏带与中/右栏同口径的封顶滚动类。 */
describe("ModelTestView 三栏封顶滚动口径（#6528）", () => {
  it("左栏带与中/右栏同口径的 xl max-h 封顶 + 栏内滚动", () => {
    renderView();
    const aside = document.getElementById("model-test-left-column");
    expect(aside).not.toBeNull();
    const cls = aside?.className ?? "";
    expect(cls).toContain("xl:max-h-[calc(100dvh-96px)]");
    expect(cls).toContain("xl:overflow-y-auto");
  });
});

describe("ModelTestView 资产按参数预填提示（FR-AL-04）", () => {
  it("亮出来源资产名与预填检查提醒，用户能核对是哪张资产、哪些参数接不上", () => {
    viewState.controller = {
      ...viewState.controller,
      reprintPrefill: {
        inputs: { prompt: "霓虹雨夜", seed: "42" },
        mode: "T2I",
        sourceAssetId: "asset-1",
        sourceAssetName: "雨夜街景.png",
        warnings: ["工作流已不存在或不可用（wf-1）；参数已带入测试模型，请重选模型后再生成"],
      },
    };
    renderView();
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("已从资产");
    expect(status.textContent).toContain("雨夜街景.png");
    expect(status.textContent).toContain("按参数预填");
    expect(screen.getByRole("alert").textContent).toContain("工作流已不存在或不可用");
  });
});
