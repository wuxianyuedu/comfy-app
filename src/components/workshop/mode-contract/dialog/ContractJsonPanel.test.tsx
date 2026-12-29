/**
 * JSON 面板的导入路判据：诊断与 diff 是派生读数，可以退到过渡帧；
 * 但「确认导入」必须按输入框当前那一份文本落盘 —— 否则滞后档会把上一帧的内容
 * 当成作者刚打完的那一份。
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";
import { ContractJsonPanel } from "./ContractJsonPanel";

afterEach(cleanup);

function stub(overrides: Partial<ModeContractEditorController> = {}): ModeContractEditorController {
  return {
    mode: "T2I",
    draft: null,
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
    setSizeSource: vi.fn(),
    addCustomInput: vi.fn(),
    renameCustomInput: vi.fn(),
    isRequired: () => false,
    toggleRequired: vi.fn(),
    hasAnyRequired: true,
    dirty: false,
    nextReferenceImageId: null,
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

const box = () => screen.getByRole("textbox", { name: "待导入的 JSON" });
const confirmButton = () => screen.getByRole("button", { name: "确认导入" });
const confirmIfAny = () => screen.queryByRole("button", { name: "确认导入" });
function boxValue(): string {
  const element = box();
  if (!(element instanceof HTMLTextAreaElement)) {
    throw new Error("待导入 JSON 的输入框不是 textarea");
  }
  return element.value;
}

function type(value: string) {
  fireEvent.change(box(), { target: { value } });
}

const T2I = '[{"inputs":["prompt"],"mode":"T2I"}]';
const TWO = '[{"inputs":["prompt"],"mode":"T2I"},{"inputs":["first-frame"],"mode":"I2V"}]';

/* 诊断走滞后档 ⇒ 输入后的**下一帧**才更新（真机上就是一帧，人眼看不出来）。
 * 等这一帧用的是「等 DOM 出现」那一种形态（§11.14.3 认它），不是拿 waitFor 裹一个值。 */
describe("JSON 面板的导入路", () => {
  it("合法数组：给出 diff 读数，点确认后把这一份交给 controller", async () => {
    const controller = stub();
    render(<ContractJsonPanel controller={controller} />);
    type(TWO);
    await waitFor(() => {
      expect(screen.getByText(/新增模式 2/)).toBeInTheDocument();
    });
    fireEvent.click(confirmButton());
    const imported = vi.mocked(controller.importContracts).mock.calls[0]?.[0];
    expect(imported?.map((c) => c.mode)).toEqual(["T2I", "I2V"]);
  });

  it("改过文本后再点：导入的是最新那一份，不是上一帧的", async () => {
    /* 滞后档的护栏，但**能力有边界**（实测过，不是套话）：happy-dom 里 `fireEvent`
     * 的 act 会把过渡帧同步冲刷掉，所以本环境根本造不出「滞后中」那一刻 —— 把实现
     * 退回吃 `parsed` 这条仍然全绿。它挡的是将来有人把导入改成吃**去抖 / 过渡帧**
     * 的那一份文本（那会真的落错内容），不是证明当前实现。
     * 手感收益（逐键重算退到过渡帧）同理不可在 jsdom 断言，不假称有测试。 */
    const controller = stub();
    render(<ContractJsonPanel controller={controller} />);
    type(TWO);
    await waitFor(() => {
      expect(confirmIfAny()).toBeInTheDocument();
    });
    type('[{"inputs":["first-frame","duration"],"mode":"I2V"}]');
    fireEvent.click(confirmButton());
    const imported = vi.mocked(controller.importContracts).mock.calls[0]?.[0];
    expect(imported?.map((c) => c.mode)).toEqual(["I2V"]);
  });

  it("顶层不是数组：念出诊断，确认按钮不可用", async () => {
    const controller = stub();
    render(<ContractJsonPanel controller={controller} />);
    type('{"mode":"T2I"}');
    await waitFor(() => {
      expect(screen.getByText(/JSON 顶层不是数组/)).toBeInTheDocument();
    });
    expect(confirmButton()).toBeDisabled();
    expect(controller.importContracts).not.toHaveBeenCalled();
  });

  it("不是合法 JSON：给一条整体诊断而不是崩掉面板", async () => {
    render(<ContractJsonPanel controller={stub()} />);
    type("[{");
    await waitFor(() => {
      expect(screen.getByText(/不是合法 JSON/)).toBeInTheDocument();
    });
  });

  it("清空文本：诊断区整块撤掉（不去读空解析结果的字段）", async () => {
    render(<ContractJsonPanel controller={stub()} />);
    type(T2I);
    await waitFor(() => {
      expect(confirmIfAny()).toBeInTheDocument();
    });
    type("");
    await waitFor(() => {
      expect(confirmIfAny()).not.toBeInTheDocument();
    });
  });
});

describe("JSON 面板的诊断与导入反馈", () => {
  it("非法 JSON 是整份错误提示，不出现「第 0 条」", async () => {
    render(<ContractJsonPanel controller={stub()} />);
    type("[{");
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("不是合法 JSON");
    });
    expect(screen.queryByText(/第 0 条/)).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("无法按条目定位");
    expect(confirmIfAny()).toBeNull();
  });

  it("导入成功给出反馈并清空文本域，失败给出可见原因", async () => {
    const controller = stub({ importContracts: vi.fn(() => Promise.resolve()) });
    render(<ContractJsonPanel controller={controller} />);
    type(T2I);
    await waitFor(() => {
      expect(confirmIfAny()).toBeInTheDocument();
    });
    fireEvent.click(confirmButton());
    await waitFor(() => {
      expect(screen.getByText(/已导入 1 个模式/)).toBeTruthy();
    });
    expect(boxValue()).toBe("");
    expect(confirmIfAny()).toBeNull();
  });

  it("导入失败显示底层原因并保留输入", async () => {
    const controller = stub({
      importContracts: vi.fn(() => Promise.reject(new Error("写入失败"))),
    });
    render(<ContractJsonPanel controller={controller} />);
    type(T2I);
    await waitFor(() => {
      expect(confirmIfAny()).toBeInTheDocument();
    });
    fireEvent.click(confirmButton());
    await waitFor(() => {
      expect(screen.getByText(/导入失败：写入失败/)).toBeTruthy();
    });
    expect(boxValue()).toBe(T2I);
  });
});
