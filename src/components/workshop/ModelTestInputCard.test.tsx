import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ModelTestInputCard } from "./ModelTestInputCard";

type Controller = Parameters<typeof ModelTestInputCard>[0]["c"];

afterEach(cleanup);

const PARTIAL_JSON = JSON.stringify({ inputs: { prompt: "p", seede: "123" } });

function makeRawController() {
  return {
    adapters: [] as Array<{ inputs: Array<{ type: string }>; mode: string }>,
    applyJsonValues: vi.fn(),
    candidateLabels: {},
    selectedCandidate: null,
    cancelGenerate: vi.fn(),
    error: null,
    generate: vi.fn(() => Promise.resolve()),
    generating: false,
    generatingSince: null,
    kind: "image",
    mode: "T2I",
    notice: null,
    inputRows: [] as Array<{
      control: string;
      disabled: boolean;
      id: string;
      label: string;
      required: boolean;
      valueKey: string | null;
    }>,
    patchValue: vi.fn(),
    patchValues: vi.fn(),
    randomizePrompt: vi.fn(),
    referenceImages: [],
    selectedWorkflow: null as null | {
      category: string;
      encapsulationReady: boolean;
      id: string;
      modelTags: Array<string>;
      modes: Array<string>;
      name: string;
      source: string;
      taskType?: string;
    },
    setInputFromFile: vi.fn(() => Promise.resolve()),
    workflowDetailError: null as string | null,
    workflowDetailLoading: false,
    workflowIO: null as Record<string, unknown> | null,
    nativeSeedModes: {} as Record<string, string>,
    nativeValues: {} as Record<string, unknown>,
    setNativeSeedMode: vi.fn(),
    setNativeValues: vi.fn(),
    showNotice: vi.fn(),
    values: {},
    workflowProgress: null,
  };
}

function toController(raw: ReturnType<typeof makeRawController>): Controller {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 测试桩只提供被测分支用到的字段
  return raw as unknown as Controller;
}

function makeController() {
  return toController(makeRawController());
}

function renderCard(
  controller: Controller,
  inputMode: "json" | "native" | "unified" = "unified",
  jsonText = "",
  setInputMode = vi.fn(),
) {
  return render(
    <ModelTestInputCard
      c={controller}
      cancelled={false}
      inputMode={inputMode}
      jsonText={jsonText}
      setInputMode={setInputMode}
      setJsonText={vi.fn()}
      sizeFromReference={false}
    />,
  );
}

describe("ModelTestInputCard：JSON 部分丢弃的生成闸（#5710）", () => {
  it("点「生成」只丢一部分：不发起生成，先列出被忽略键；确认后才生成", () => {
    const controller = makeController();
    const apply = vi.mocked(controller.applyJsonValues);
    apply
      .mockReturnValueOnce({
        issues: [{ key: "seede", reason: "unknown" }],
        ok: false,
        values: { prompt: "p" },
      })
      .mockReturnValueOnce({ ok: true, values: { prompt: "p" } });

    renderCard(controller, "json", PARTIAL_JSON);
    fireEvent.click(screen.getByRole("button", { name: "生成" }));

    expect(controller.generate).not.toHaveBeenCalled();
    expect(screen.getByText("1 个键不会生效")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "仍按已识别参数生成" }));
    expect(apply).toHaveBeenLastCalledWith(PARTIAL_JSON, { allowPartial: true });
    expect(controller.generate).toHaveBeenCalledWith(undefined, { prompt: "p" });
  });

  it("切回统一输入只丢一部分：不切走，确认「应用」后才落表单", () => {
    const controller = makeController();
    const apply = vi.mocked(controller.applyJsonValues);
    const setInputMode = vi.fn();
    apply
      .mockReturnValueOnce({
        issues: [{ key: "seede", reason: "unknown" }],
        ok: false,
        values: { prompt: "p" },
      })
      .mockReturnValueOnce({ ok: true, values: { prompt: "p" } });

    renderCard(controller, "json", PARTIAL_JSON, setInputMode);
    fireEvent.click(screen.getByRole("radio", { name: "统一输入" }));

    expect(setInputMode).not.toHaveBeenCalledWith("unified");
    expect(screen.getByText("1 个键不会生效")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "仍按已识别参数应用" }));
    expect(setInputMode).toHaveBeenCalledWith("unified");
    expect(controller.generate).not.toHaveBeenCalled();
  });

  it("载荷完全有效：直接应用并生成，不弹确认", () => {
    const controller = makeController();
    vi.mocked(controller.applyJsonValues).mockReturnValue({
      ok: true,
      values: { prompt: "p" },
    });

    renderCard(controller, "json", JSON.stringify({ inputs: { prompt: "p" } }));
    fireEvent.click(screen.getByRole("button", { name: "生成" }));

    expect(controller.generate).toHaveBeenCalledWith(undefined, { prompt: "p" });
    expect(screen.queryByText(/个键不会生效/)).toBeNull();
  });
});

describe("ModelTestInputCard 的多余描述清理", () => {
  it("不再显示模式契约重复说明与尺寸选择提示；必填 / 可选标识仍在", () => {
    const raw = makeRawController();
    raw.inputRows = [
      {
        control: "size",
        disabled: false,
        id: "size",
        label: "尺寸",
        required: false,
        valueKey: null,
      },
      {
        control: "prompt",
        disabled: false,
        id: "prompt",
        label: "提示词",
        required: true,
        valueKey: "prompt",
      },
    ];

    renderCard(toController(raw), "unified", "");

    expect(screen.queryByText("与工坊生成走同一份模式契约")).toBeNull();
    expect(screen.queryByText(/已按最常用档预置默认值/)).toBeNull();
    expect(screen.getByText("可选")).toBeTruthy();
    expect(screen.getByText("必填")).toBeTruthy();
  });

  it("尺寸行被禁用时仍保留未承接说明", () => {
    const raw = makeRawController();
    raw.inputRows = [
      {
        control: "size",
        disabled: true,
        id: "size",
        label: "尺寸",
        required: false,
        valueKey: null,
      },
    ];

    renderCard(toController(raw), "unified", "");

    expect(screen.getByText("API 通道暂未承接尺寸输入（工坊完整链路才有）")).toBeTruthy();
  });
});

describe("ModelTestInputCard 的未映射汇总与定位按钮", () => {
  it("未映射输入只出一条汇总提示并列出字段名，不再逐行重复长句；定位按钮已移除", () => {
    const raw = makeRawController();
    raw.adapters = [{ inputs: [{ type: "prompt" }], mode: "T2I" }];
    raw.inputRows = [
      {
        control: "prompt",
        disabled: false,
        id: "prompt",
        label: "提示词",
        required: true,
        valueKey: "prompt",
      },
      {
        control: "negative",
        disabled: false,
        id: "negative",
        label: "负向提示词",
        required: false,
        valueKey: "negative",
      },
      {
        control: "number",
        disabled: false,
        id: "seed",
        label: "种子",
        required: false,
        valueKey: "seed",
      },
    ];

    renderCard(toController(raw), "unified", "");

    expect(screen.getAllByText(/以下输入未在适配器里映射/).length).toBe(1);
    expect(screen.getByText("负向提示词、种子")).toBeTruthy();
    expect(
      screen.queryAllByText(
        "适配器没有映射这个输入 —— 本次生成不会带上它；要带上请到「模型适配」为它配字段映射",
      ).length,
    ).toBe(0);
    expect(screen.queryByRole("button", { name: "返回左树定位当前模型" })).toBeNull();
  });
});

describe("ModelTestInputCard 的工作流原生 IO 输入方式", () => {
  it("非工作流候选不出现「原生 IO」入口", () => {
    renderCard(makeController(), "unified", "");
    expect(screen.queryByRole("radio", { name: "原生 IO" })).toBeNull();
  });

  it("工作流候选出现「原生 IO」入口，点击切到 native 并渲染原生参数表单", () => {
    const raw = makeRawController();
    raw.selectedWorkflow = {
      category: "image",
      encapsulationReady: true,
      id: "wf-1",
      modelTags: ["wf-model"],
      modes: ["T2I"],
      name: "工作流 A",
      source: "disk",
      taskType: "T2I",
    };
    raw.workflowDetailError = null;
    raw.workflowDetailLoading = false;
    raw.workflowIO = {
      "3::widget::prompt": {
        defaultValue: "默认提示词",
        direction: "input",
        kind: "widget",
        label: "原生提示词",
        name: "prompt",
        nodeId: "3",
        required: true,
        type: "STRING",
      },
      "3::widget::seed": {
        defaultValue: 42,
        direction: "input",
        kind: "widget",
        label: "种子",
        name: "seed",
        nodeId: "3",
        type: "INT",
      },
    };
    raw.nativeSeedModes = {};
    raw.nativeValues = { "3::widget::prompt": "默认提示词" };
    raw.setNativeSeedMode = vi.fn();
    raw.setNativeValues = vi.fn();
    const setInputMode = vi.fn();

    renderCard(toController(raw), "native", "", setInputMode);

    expect(screen.getByRole("radio", { name: "原生 IO" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("原生提示词")).toBeTruthy();
    expect(screen.getByText("必填")).toBeTruthy();
    expect(screen.getByText("可选")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "统一输入" }));
    expect(setInputMode).toHaveBeenCalledWith("unified");
  });

  it("原生 IO 详情还没到或为空时给出可读状态", () => {
    const raw = makeRawController();
    raw.selectedWorkflow = {
      category: "image",
      encapsulationReady: true,
      id: "wf-1",
      modelTags: ["wf-model"],
      modes: ["T2I"],
      name: "工作流 A",
      source: "disk",
      taskType: "T2I",
    };
    raw.workflowDetailError = null;
    raw.workflowDetailLoading = false;
    raw.workflowIO = null;

    const view = renderCard(toController(raw), "native", "");
    expect(screen.getByText(/还没有暴露输入参数/)).toBeTruthy();

    raw.workflowDetailLoading = true;
    view.rerender(
      <ModelTestInputCard
        c={toController(raw)}
        cancelled={false}
        inputMode="native"
        jsonText=""
        setInputMode={vi.fn()}
        setJsonText={vi.fn()}
        sizeFromReference={false}
      />,
    );
    expect(screen.getByText("正在读取工作流 IO…")).toBeTruthy();
  });
});
