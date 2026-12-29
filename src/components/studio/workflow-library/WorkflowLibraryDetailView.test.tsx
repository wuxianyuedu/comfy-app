/**
 * 工作流库详情「测试」的**本地前置校验**：没挂模型标签 / 没完成工坊封装时留在
 * 工作流库界面就地提示，不跳到测试模型页（跳过去也选不到它，只是一次空跳）。
 *
 * 判据是行为面：点「测试」后有没有真的发出 `model-test-open` 请求（那是唯一
 * 的跳转信号 —— `requestModelTestOpen` 记一次 pending 并广播 `workspace:navigate`）
 * 与页面上有没有出现原因提示。三条本地判据本身在 `model-test-open-target`。
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { WorkflowLibraryDetailController } from "./hooks/use-workflow-library-detail";
import type { WorkflowRow } from "./workflow-library-config";
import {
  MODEL_TEST_NO_MODEL_TEXT,
  MODEL_TEST_NOT_ENCAPSULATED_TEXT,
} from "~/components/workshop/model-test-open-target";

/* 「工坊封装就绪」由这条假取数喂：封装状态在真实现里要读模式契约注册表（一条
 * tRPC 查询），这一组判的是「就绪位怎么影响跳转」，所以直接把读数钉住。 */
const encapsulationReady = vi.hoisted(() => ({ value: true }));

vi.mock("./hooks/use-workflow-encapsulation", () => ({
  useWorkflowEncapsulation: () => ({
    contractEntries: [],
    contractIds: [],
    requiredInputs: [],
    status: { entries: [], ready: encapsulationReady.value },
  }),
}));

vi.mock("./hooks/use-workflow-diff", () => ({
  resolveDiffDiskDirty: () => false,
  useWorkflowDiff: () => ({
    diff: undefined,
    error: null,
    loading: false,
    setTargetId: vi.fn(),
    stale: false,
    targetId: undefined,
    variants: undefined,
  }),
}));

vi.mock("./hooks/use-workflow-versions", () => ({
  useWorkflowVersions: () => ({
    busyId: null,
    isBusy: () => false,
    loading: false,
    remove: () => Promise.resolve(true),
    restore: () => Promise.resolve(true),
    versions: [],
  }),
}));

vi.mock("./hooks/use-workflow-update-from-json", () => ({
  useWorkflowUpdateFromJson: () => ({
    clearReport: vi.fn(),
    report: null,
    submit: vi.fn(),
    submitting: false,
  }),
}));

/* 四个子区域在别的用例里有各自的覆盖点；这一组只关心头部「测试」与提示条。 */
vi.mock("./WorkflowLibraryDetailHeaderSection", () => ({
  WorkflowLibraryDetailHeaderSection: ({ onTest }: { onTest: () => void }) => (
    <button onClick={onTest} type="button">
      测试
    </button>
  ),
}));
vi.mock("./WorkflowLibraryDetailBodyPane", () => ({ WorkflowLibraryDetailBodyPane: () => null }));
vi.mock("./WorkflowLibraryDetailIoPane", () => ({ WorkflowLibraryDetailIoPane: () => null }));
vi.mock("./WorkflowLibraryDetailUpdateJsonDialog", () => ({
  WorkflowLibraryDetailUpdateJsonDialog: () => null,
}));
vi.mock("./sections/WorkflowNotesTab", () => ({ WorkflowNotesTab: () => null }));
vi.mock("./sections/WorkflowDiffTab", () => ({ WorkflowDiffTab: () => null }));
vi.mock("./sections/WorkflowVersionsTab", () => ({ WorkflowVersionsTab: () => null }));

import { takePendingModelTestOpen } from "~/lib/workflow/model-test-open";
import { WorkflowLibraryDetailView } from "./WorkflowLibraryDetailView";

afterEach(() => {
  cleanup();
  encapsulationReady.value = true;
  // 一次都没发请求时这里本来就是空的；发过就清掉，避免串到下一例。
  takePendingModelTestOpen();
});

function workflowRow(over: Partial<WorkflowRow> = {}): WorkflowRow {
  return {
    createdAt: new Date("2026-08-01T00:00:00.000Z"),
    defaultMode: "T2I",
    id: "wf-1",
    modelTags: ["Flux3 Image Klein"],
    modes: ["T2I"],
    name: "image_flux3_klein_t2i",
    source: "disk",
    taskType: "T2I",
    ...over,
  };
}

function controllerFor(workflow: WorkflowRow): WorkflowLibraryDetailController {
  const patchParamMap = () => Promise.resolve();
  return {
    actions: {
      convert: vi.fn(),
      convertOfficial: vi.fn(),
      download: vi.fn(),
      edit: vi.fn(),
      exportLocal: vi.fn(),
      openDownloadDir: vi.fn(),
      publish: vi.fn(),
      remove: vi.fn(),
      resync: vi.fn(),
      toggleEnabled: vi.fn(),
    },
    activeMode: workflow.defaultMode ?? null,
    activeTab: "canvas",
    busyConvertOfficial: false,
    busyDownload: false,
    busyExport: false,
    busyPublish: false,
    busyResync: false,
    busyToggleEnabled: false,
    canConvertOfficial: false,
    canExportLocal: false,
    canPublish: false,
    canResync: false,
    canvasMounted: false,
    dirty: false,
    noteTranslations: null,
    enabled: true,
    errorMessage: undefined,
    imageInputPorts: [],
    ioSource: "appMode",
    isLoading: false,
    isTechnical: false,
    metaEditor: {
      allModelTags: [],
      busy: false,
      defaultMode: "T2I",
      modelTags: workflow.modelTags ?? [],
      modes: ["T2I"],
      patchModelTags: () => Promise.resolve(null),
      patchModes: () => Promise.resolve(),
      patchParamMap,
      patchSeedMode: () => Promise.resolve(),
    },
    missing: false,
    notes: [],
    paramMap: {},
    patchWorkflowIO: () => Promise.resolve(),
    setActiveMode: vi.fn(),
    setActiveTab: vi.fn(),
    sourceData: null,
    storedIO: {},
    usable: true,
    workflow,
    workflowIO: null,
    workflowModes: ["T2I"],
  };
}

function renderView(workflow: WorkflowRow, controller = controllerFor(workflow)) {
  render(<WorkflowLibraryDetailView controller={controller} />);
  return { controller };
}

describe("工作流库详情「测试」：本地能判的原因就地提示、不跳转", () => {
  it("没挂模型标签：不请求跳转，页面上出现原因（与测试页同一句文案）", () => {
    renderView(workflowRow({ modelTags: [] }));

    fireEvent.click(screen.getByRole("button", { name: "测试" }));

    expect(screen.getByTestId("model-test-open-notice").textContent).toContain(
      MODEL_TEST_NO_MODEL_TEXT,
    );
    expect(takePendingModelTestOpen()).toBeNull();
  });

  it("没完成工坊封装：同样留在本页并说明原因", () => {
    encapsulationReady.value = false;
    renderView(workflowRow());

    fireEvent.click(screen.getByRole("button", { name: "测试" }));

    expect(screen.getByTestId("model-test-open-notice").textContent).toContain(
      MODEL_TEST_NOT_ENCAPSULATED_TEXT,
    );
    expect(takePendingModelTestOpen()).toBeNull();
  });

  it("挂了模型标签且已封装：照旧发出跳转请求（带工作流的当前模式）", () => {
    renderView(workflowRow());

    fireEvent.click(screen.getByRole("button", { name: "测试" }));

    expect(takePendingModelTestOpen()).toEqual({ mode: "T2I", workflowId: "wf-1" });
    expect(screen.queryByTestId("model-test-open-notice")).toBeNull();
  });

  it("提示可关闭：点「知道了」后横幅消失", () => {
    renderView(workflowRow({ modelTags: [] }));
    fireEvent.click(screen.getByRole("button", { name: "测试" }));
    expect(screen.getByTestId("model-test-open-notice")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "知道了" }));

    expect(screen.queryByTestId("model-test-open-notice")).toBeNull();
  });

  it("换一条工作流就清掉上一条的原因提示", () => {
    const blocked = workflowRow({ id: "wf-1", modelTags: [] });
    const { rerender } = render(<WorkflowLibraryDetailView controller={controllerFor(blocked)} />);
    fireEvent.click(screen.getByRole("button", { name: "测试" }));
    expect(screen.getByTestId("model-test-open-notice")).toBeTruthy();

    const other = workflowRow({ id: "wf-2", modelTags: [] });
    rerender(<WorkflowLibraryDetailView controller={controllerFor(other)} />);

    expect(screen.queryByTestId("model-test-open-notice")).toBeNull();
  });
});

describe("接线形状：详情视图把「测试」接成「请求打开测试模型并选中本条」", () => {
  it("本地前置校验与跳转请求都在同一条链上（判据不藏在条件里）", () => {
    /* 上一条读源码的断言原本在 WorkflowLibraryLayout.test.tsx（那一份已到文件长度
     * 棘轮上限、不得增长），判据搬到这里 —— 形状与语义一字未改。 */
    const src = readFileSync(path.resolve(__dirname, "WorkflowLibraryDetailView.tsx"), "utf8");
    expect(src).toContain("requestModelTestOpen(workflow.id");
    expect(src).toContain("onTest={testTarget}");
    expect(src).toContain("modelTestPrecheckForWorkflow(");
  });
});
