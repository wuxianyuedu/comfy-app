/**
 * `ModeContractEditorView` 的**布局判据**（ISSUE #1870）：形态改坏不会让功能断言变红，故判据落在结构事实上 —— ① 两栏都在（左栏 `role="radiogroup"` 导航、
 * 右栏编辑区，各自独立滚动）；② 右栏跟着选中走，未选给空态文案。不锁样式类。折叠的判据在 `ModeContractModeNav.test.tsx`，这一层不感知它，不重复记两处的账。
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { derivedModeContract, type ModeContract } from "~/lib/workshop/model-mode-contract";

import {
  AppRuntimeProvider,
  useReportAppRuntime,
} from "~/components/studio/panels/AppRuntimeContext";

import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";
import { ModeContractEditorView } from "./ModeContractEditorView";

/* 「交回代码库」面板（开发检出那一块）里挂着 tRPC 的写回 mutation ⇒ 渲染要
 * 在 Provider 里。真实应用根上永远有这两层，测试环境给的是同一形状的壳。 */
vi.mock("~/trpc/react", () => ({
  useTRPC: () => ({
    llm: {
      modeContractDefaultsSave: {
        mutationOptions: () => ({ mutationFn: () => Promise.resolve({}) }),
      },
    },
  }),
}));
const testClient = new QueryClient();
const render = (ui: React.ReactElement) => {
  const result = rtlRender(<QueryClientProvider client={testClient}>{ui}</QueryClientProvider>);
  return {
    ...result,
    rerender: (next: React.ReactElement) => {
      result.rerender(<QueryClientProvider client={testClient}>{next}</QueryClientProvider>);
    },
  };
};

afterEach(cleanup);

const EMPTY_USAGE = new Map();

/** 一个只填必要字段的控制器替身：本用例判的是**布局**，不是编辑行为。 */
function stubController(
  mode: string | null,
  overrides: Partial<ModeContractEditorController> = {},
): ModeContractEditorController {
  const draft = mode !== null && mode !== "" ? derivedModeContract(mode) : null;
  return {
    mode,
    draft,
    failedModes: [],
    configured: [],
    devCheckout: true,
    stored: [],
    addMode: vi.fn(() => Promise.resolve(true)),
    deleteMode: vi.fn(() => Promise.resolve(true)),
    modeBusy: false,
    modeError: null,
    clearModeError: vi.fn(),
    renameMode: vi.fn(),
    saving: false,
    saved: false,
    savedKind: null,
    saveError: null,
    resetting: false,
    selectMode: vi.fn(),
    setDraft: vi.fn(),
    appendInput: vi.fn(),
    removeInput: vi.fn(),
    moveInput: vi.fn(),
    moveInputTo: vi.fn(),
    removeInputs: vi.fn(),
    setInputsRequired: vi.fn(),
    addCustomInput: vi.fn(),
    renameCustomInput: vi.fn(),
    isRequired: () => false,
    toggleRequired: vi.fn(),
    hasAnyRequired: true,
    /* 自动保存（#3949）：布局用例里恒为「不脏」。 */
    dirty: false,
    nextReferenceImageId: draft !== null && draft.inputs.length > 0 ? null : "reference-image",
    save: vi.fn(() => Promise.resolve()),
    resetToDefault: vi.fn(() => Promise.resolve()),
    undo: vi.fn(),
    redo: vi.fn(),
    canUndo: false,
    canRedo: false,
    lastChange: null,
    applyToModes: vi.fn(() => Promise.resolve()),
    resetModes: vi.fn(() => Promise.resolve()),
    importContracts: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
}

describe("历史与导入导出区块（#5749 #5750 #5751）", () => {
  it("编辑区显示历史与 JSON 区块，且撤销默认禁用", () => {
    render(
      <ModeContractEditorView
        controller={stubController("T2I", { canUndo: false, canRedo: false })}
        usage={EMPTY_USAGE}
      />,
    );
    expect(screen.getByText("历史（本次会话）")).toBeTruthy();
    expect(screen.getByText("JSON / 导入导出")).toBeTruthy();
    expect(screen.getByRole("button", { name: "撤销" }).hasAttribute("disabled")).toBe(true);
  });
});

describe("模式契约不配置尺寸来源", () => {
  it("编辑区不渲染「尺寸来源」选择器（尺寸来源只由工作流指定）", () => {
    render(<ModeContractEditorView controller={stubController("FLF2VA")} usage={EMPTY_USAGE} />);
    expect(screen.queryByRole("combobox", { name: "尺寸来源" })).toBeNull();
  });
});

describe("模式中文展示名就地编辑", () => {
  it("改展示名失焦即交给 controller.renameMode，模式码不变", () => {
    const renameMode = vi.fn();
    render(
      <ModeContractEditorView
        controller={stubController("T2I", { renameMode })}
        usage={EMPTY_USAGE}
      />,
    );
    const field = screen.getByLabelText("模式名称");
    fireEvent.change(field, { target: { value: "自定义文生图" } });
    fireEvent.blur(field);
    expect(renameMode).toHaveBeenCalledWith("T2I", "自定义文生图");
    expect(screen.getByText("T2I")).toBeTruthy();
  });
});

describe("自动保存实时播报与重试", () => {
  it("saving / saved / saveError 落在 live region / alert", () => {
    render(
      <ModeContractEditorView
        controller={stubController("T2I", { saving: true })}
        usage={EMPTY_USAGE}
      />,
    );
    expect(screen.getByRole("status").getAttribute("aria-live")).toBe("polite");
    expect(screen.getByText("保存中…")).toBeTruthy();
  });

  it("保存失败 role=alert 且重试保存调用 save", () => {
    const save = vi.fn(() => Promise.resolve());
    render(
      <ModeContractEditorView
        controller={stubController("T2I", { saveError: "写入失败", save })}
        usage={EMPTY_USAGE}
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain("自动保存失败");
    fireEvent.click(screen.getByRole("button", { name: "重试保存" }));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("已保存状态仍在 live region", () => {
    render(
      <ModeContractEditorView
        controller={stubController("T2I", { saved: true })}
        usage={EMPTY_USAGE}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("已保存");
  });

  it("保存状态在页头全局状态区，不在模式卡片内部", () => {
    const { container } = render(
      <ModeContractEditorView
        controller={stubController("T2I", { saving: true })}
        usage={EMPTY_USAGE}
      />,
    );
    const status = screen.getByRole("status");
    expect(status.closest('[data-slot="contract-section"]')).toBeNull();
    expect(container.querySelector('[data-component="page-header"]')?.contains(status)).toBe(true);
  });
});

describe("模式契约编辑器的两栏布局（ISSUE #1870）", () => {
  it("左栏是模式导航、右栏是编辑区（未选模式时给空态）", () => {
    render(<ModeContractEditorView controller={stubController(null)} usage={EMPTY_USAGE} />);
    expect(screen.getByRole("radiogroup", { name: "选择要配置的模式" })).toBeTruthy();
    expect(screen.getByText(/从左侧选一条模式/)).toBeTruthy();
  });

  it("选中某模式时右栏给出它的标题（模式码一并写在标题上）", () => {
    render(<ModeContractEditorView controller={stubController("T2I")} usage={EMPTY_USAGE} />);
    /* 区块小标题（`SectionLabel`）默认 `h2`（无跳级），所以按**文案**取这一行：
       「<模式名> 的统一对外参数」是编辑区独有的那一行。 */
    const heading = screen.getByRole("heading", {
      level: 2,
      name: /的统一对外参数/,
    });
    expect(heading.textContent).toContain("T2I");
    /* 左栏仍在（两栏是并列的，不是「选了才换屏」）。 */
    expect(screen.getByRole("radiogroup", { name: "选择要配置的模式" })).toBeTruthy();
  });

  it("保存失败的原因要给用户看得见（#3637：失败不许只静默转圈）", () => {
    render(
      <ModeContractEditorView
        controller={stubController("T2I", { saveError: "每个模式至少要有一个输入口" })}
        usage={EMPTY_USAGE}
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain("保存失败");
    expect(screen.getByRole("alert").textContent).toContain("至少要有一个输入口");
  });

  it("只剩最后一个输入口时不许删（#3637：空清单的契约保存不了、工坊也驱动不起来）", () => {
    const single: ModeContract = { ...derivedModeContract("T2I"), inputs: ["prompt"] };
    render(
      <ModeContractEditorView
        controller={stubController("T2I", { draft: single })}
        usage={EMPTY_USAGE}
      />,
    );
    expect(screen.getByRole("button", { name: "移除 提示词" })).toBeDisabled();
  });

  it("输入口还有多个时移除按钮照常可用（#3637 的回归守卫）", () => {
    render(<ModeContractEditorView controller={stubController("T2I")} usage={EMPTY_USAGE} />);
    for (const button of screen.getAllByRole("button", { name: /^移除 / })) {
      expect(button).toBeEnabled();
    }
  });
});

describe("模式契约编辑器：输出类别那一格已撤掉（ISSUE #4072）", () => {
  it("编辑区不再有「输出类别」的可选入口（模式本身已按类别区分）", () => {
    render(<ModeContractEditorView controller={stubController("T2I")} usage={EMPTY_USAGE} />);
    expect(screen.queryByText("输出类别")).toBeNull();
    expect(screen.queryByLabelText("该模式的输出类别")).toBeNull();
  });

  it("必填 / 可选用徽标标出来，且徽标就是开关（点一下改这一口必不必备）", () => {
    const toggleRequired = vi.fn();
    render(
      <ModeContractEditorView
        controller={stubController("T2I", {
          isRequired: (id) => id === "prompt",
          toggleRequired,
        })}
        usage={EMPTY_USAGE}
      />,
    );
    /* 此前那一格是「勾选框 + 一句固定的『必备』」—— 勾上写「必备」、没勾也
     * 写「必备」，读的人看不出「没勾 = 可选」。现在两种状态都写在脸上。 */
    const required = screen.getByRole("button", { name: /必填/ });
    expect(required.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(required);
    expect(toggleRequired).toHaveBeenCalledWith("prompt");

    /* 其余口标成「可选」（T2I 共 4 个口：1 必填 + 3 可选）。 */
    const optional = screen.getAllByRole("button", { name: /可选/ });
    expect(optional.length).toBe(3);
    for (const button of optional) {
      expect(button.getAttribute("aria-pressed")).toBe("false");
    }
  });
});

describe("分区结构与「交回代码库」", () => {
  const ProbeReport = ({ payload }: { payload: Record<string, unknown> | null }) => {
    const report = useReportAppRuntime();
    useEffect(() => {
      if (payload !== null) {
        report(payload);
      }
    }, [payload, report]);
    return null;
  };

  /* 开发检出 / 分发产物的两档：Provider 的初值是 `null`（= 分发产物），
   * 开发检出那一档由探活端点的应答原文写回 —— 这里直接把应答塞进去即可，
   * 与状态栏走的是同一条入口（`reportCheckout`）。 */
  const renderView = (payload: Record<string, unknown> | null) =>
    render(
      <AppRuntimeProvider>
        <ProbeReport payload={payload} />
        <ModeContractEditorView controller={stubController("T2I")} usage={EMPTY_USAGE} />
      </AppRuntimeProvider>,
    );

  it("编辑区各区块独立成卡，边界清楚", () => {
    const { container } = renderView(null);
    const sections = container.querySelectorAll('[data-slot="contract-section"]');
    expect(sections.length).toBeGreaterThan(1);
    for (const section of sections) {
      expect(section.className).toContain("rounded-xl");
      expect(section.className).toContain("border");
      expect(section.className).toContain("bg-surface");
    }
  });

  it("模式标题与输入口区合并为同一张卡，标题卡不再单独成块", () => {
    const { container } = renderView(null);
    const sections = [...container.querySelectorAll('[data-slot="contract-section"]')];
    const heading = screen.getByRole("heading", { level: 2, name: /的统一对外参数/ });
    expect(heading.closest('[data-slot="contract-section"]')).toBe(sections[0]);
    expect(sections[0]?.textContent).toContain("输入口");
    expect(sections[0]?.textContent).toContain("口径说明");
  });

  it("全局「导出全部」在页头且点击后有可见反馈", async () => {
    renderView(null);
    const button = screen.getByRole("button", { name: "导出全部" });
    expect(button.closest('[data-component="page-header"]')).toBeTruthy();
    fireEvent.click(button);
    await waitFor(() => {
      expect(screen.getByText(/已导出全部 \d+ 个模式/)).toBeTruthy();
    });
  });

  it("开发检出显示可直接操作的“保存到项目仓库”入口", () => {
    const dev = renderView({
      checkoutName: "comfy-app-t3",
      checkoutRoot: "/workspace",
      bootId: "dev-boot:1",
    });
    expect(screen.getByRole("button", { name: "保存到项目仓库" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "复制当前模式 T2I 的 JSON" })).toBeTruthy();
    dev.unmount();
  });

  it("正式包不渲染写回项目仓库出口（没有源码基线可写）", () => {
    render(
      <ModeContractEditorView
        controller={stubController("T2I", { devCheckout: false })}
        usage={EMPTY_USAGE}
      />,
    );
    expect(screen.queryByRole("button", { name: "保存到项目仓库" })).toBeNull();
  });

  it("「待写回」只统计当前模式；其它模式的改动只在页头全局提示里出现", () => {
    const baseT2I = derivedModeContract("T2I");
    const baseI2I = derivedModeContract("I2I");
    const dev = render(
      <AppRuntimeProvider>
        <ProbeReport
          payload={{
            checkoutName: "comfy-app-t3",
            checkoutRoot: "/workspace",
            bootId: "dev-boot:2",
          }}
        />
        <ModeContractEditorView
          controller={stubController("T2I", {
            configured: [baseT2I, baseI2I],
            stored: [baseT2I, { ...baseI2I, label: "改过的图生图" }],
          })}
          usage={EMPTY_USAGE}
        />
      </AppRuntimeProvider>,
    );
    expect(screen.getByText("当前模式与项目仓库基线一致。")).toBeTruthy();
    expect(screen.queryByText(/改过的图生图.*待写回/)).toBeNull();
    expect(screen.getByText("另有 1 个模式有未写回改动")).toBeTruthy();
    dev.unmount();
  });

  it("当前模式有改动时，待写回提示与复制/下载入口都只指向当前模式", () => {
    const baseT2I = derivedModeContract("T2I");
    const baseI2I = derivedModeContract("I2I");
    render(
      <AppRuntimeProvider>
        <ProbeReport
          payload={{
            checkoutName: "comfy-app-t3",
            checkoutRoot: "/workspace",
            bootId: "dev-boot:3",
          }}
        />
        <ModeContractEditorView
          controller={stubController("T2I", {
            configured: [baseT2I, baseI2I],
            stored: [{ ...baseT2I, label: "改过的文生图" }, baseI2I],
          })}
          usage={EMPTY_USAGE}
        />
      </AppRuntimeProvider>,
    );
    expect(screen.getByText(/当前模式「改过的文生图」有改动待写回项目基线/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "复制当前模式 T2I 的 JSON" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "下载 mode-contract-T2I.json" })).toBeTruthy();
  });
});

/* #6096：使用量两条查询任一失败时，页眉那一行「0 条工作流 · 0 个适配器」不能被写成 0——
 * 那在这里有「真实为 0」的语义。视图 `usageError` prop 非 null 时那一格换成「使用量读取失败」。 */
describe("使用量错误档（#6096）", () => {
  it("usageError 非 null 时那一行不再显示 0，改成「使用量读取失败」", () => {
    render(
      <ModeContractEditorView
        controller={stubController("T2I")}
        usage={EMPTY_USAGE}
        usageError="模式契约使用量读取失败：服务未就绪"
      />,
    );
    expect(screen.getByText("使用量读取失败")).toBeTruthy();
    expect(screen.queryByText(/0 条工作流/)).toBeNull();
    expect(screen.queryByText(/0 个适配器/)).toBeNull();
  });

  it("usageError 为 null 时保留既有读数（0 条工作流 · 0 个适配器）", () => {
    render(<ModeContractEditorView controller={stubController("T2I")} usage={EMPTY_USAGE} />);
    expect(screen.getByText(/0 条工作流 · 0 个适配器/)).toBeTruthy();
    expect(screen.queryByText("使用量读取失败")).toBeNull();
  });
});

/* ISSUE #6514：seed 口那一行挂「控件后行为」四态芯片（复用画布那颗 SeedModeButton），
 * 作者点开选一档即写回契约草稿（经 controller.setDraft）。 */
describe("seed 口的四态编辑", () => {
  it("seed 行渲染四态芯片，当前值作触发器文案；选一档写回 draft.seedMode", () => {
    const setDraft = vi.fn();
    const draft: ModeContract = {
      mode: "T2I",
      inputs: ["prompt", "seed"],
      required: ["prompt"],
      seedMode: "fixed",
    };
    render(
      <ModeContractEditorView
        controller={stubController("T2I", { draft, setDraft })}
        usage={EMPTY_USAGE}
      />,
    );
    // 触发器显示当前四态的中文标签（fixed → 固定值）。
    fireEvent.click(screen.getByRole("button", { name: /固定值/ }));
    // 选「递减值」→ 写回草稿的 seedMode。
    fireEvent.click(screen.getByRole("option", { name: /递减值/ }));
    expect(setDraft).toHaveBeenCalledWith(expect.objectContaining({ seedMode: "decrement" }));
  });

  it("没有 seed 口的契约不渲染四态芯片", () => {
    const draft: ModeContract = { mode: "T2I", inputs: ["prompt"], required: ["prompt"] };
    render(
      <ModeContractEditorView controller={stubController("T2I", { draft })} usage={EMPTY_USAGE} />,
    );
    expect(screen.queryByText(/控件后行为/)).toBeNull();
  });
});

describe("切模式局部状态重置与失败隔离", () => {
  it("切换模式后输入口选中 / 自定义表单 / 还原确认全部清空", () => {
    const { rerender } = render(
      <ModeContractEditorView controller={stubController("T2I")} usage={EMPTY_USAGE} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "选择输入口 提示词" }));
    expect(screen.getByText(/已选 1 个输入口/)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "＋ 新增自定义参数" }));
    expect(screen.getByLabelText("自定义参数名称")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "还原默认" }));
    expect(screen.getByText(/把当前模式从本机覆盖移除/)).toBeTruthy();

    rerender(<ModeContractEditorView controller={stubController("I2I")} usage={EMPTY_USAGE} />);
    expect(screen.queryByText(/已选/)).toBeNull();
    expect(screen.queryByLabelText("自定义参数名称")).toBeNull();
    expect(screen.queryByText(/把当前模式从本机覆盖移除/)).toBeNull();
  });

  it("草稿输入口变化后选中集合按现有口过滤，不残留已删口的计数", () => {
    const { rerender } = render(
      <ModeContractEditorView controller={stubController("T2I")} usage={EMPTY_USAGE} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "选择输入口 提示词" }));
    expect(screen.getByText(/已选 1 个输入口/)).toBeTruthy();
    const nextDraft: ModeContract = { mode: "T2I", inputs: ["negative"], required: ["negative"] };
    rerender(
      <ModeContractEditorView
        controller={stubController("T2I", { draft: nextDraft })}
        usage={EMPTY_USAGE}
      />,
    );
    expect(screen.queryByText(/已选/)).toBeNull();
  });

  it("其它模式保存失败时当前模式不显示自动保存失败，可一键跳到失败模式", () => {
    const stored = [derivedModeContract("T2I"), derivedModeContract("I2I")];
    const controller = stubController("I2I", {
      configured: stored,
      dirty: false,
      failedModes: ["T2I"],
      saved: true,
      saveError: null,
      stored,
    });
    render(<ModeContractEditorView controller={controller} usage={EMPTY_USAGE} />);
    expect(screen.getByText(/另有 1 个模式保存失败/)).toBeTruthy();
    expect(screen.queryByText(/自动保存失败/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /转到保存失败的模式/ }));
    expect(controller.selectMode).toHaveBeenCalledWith("T2I");
  });

  it("使用量失败的重试入口同时接线到身份条", () => {
    const retry = vi.fn();
    render(
      <ModeContractEditorView
        controller={stubController("T2I")}
        onRetryUsage={retry}
        usage={EMPTY_USAGE}
        usageError="network"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "重试读取使用量" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
