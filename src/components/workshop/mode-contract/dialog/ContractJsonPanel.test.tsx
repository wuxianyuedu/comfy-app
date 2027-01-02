/**
 * JSON 面板的导入路判据：诊断与 diff 是派生读数，可以退到过渡帧；
 * 但「确认导入」必须按输入框当前那一份文本落盘 —— 否则滞后档会把上一帧的内容
 * 当成作者刚打完的那一份。单模式区块只覆盖当前选中模式。
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { derivedModeContract } from "~/lib/workshop/model-mode-contract";

import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";
import { ContractJsonPanel } from "./ContractJsonPanel";

afterEach(cleanup);

function stub(overrides: Partial<ModeContractEditorController> = {}): ModeContractEditorController {
  const draft = derivedModeContract("T2I");
  return {
    mode: "T2I",
    draft,
    failedModes: [],
    configured: [],
    devCheckout: true,
    stored: [draft],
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
const WITH_EXTRA =
  '[{"inputs":["prompt","negative"],"mode":"T2I"},{"inputs":["first-frame"],"mode":"I2V"}]';

/* 诊断走滞后档 ⇒ 输入后的**下一帧**才更新（真机上就是一帧，人眼看不出来）。
 * 等这一帧用的是「等 DOM 出现」那一种形态（§11.14.3 认它），不是拿 waitFor 裹一个值。 */
describe("JSON 面板的导入路（只作用于当前模式）", () => {
  it("合法数组：只取当前模式那一份覆盖当前模式，其它模式不导入", async () => {
    const controller = stub();
    render(<ContractJsonPanel controller={controller} />);
    type(WITH_EXTRA);
    await waitFor(() => {
      expect(screen.getByText(/将覆盖当前模式 T2I/)).toBeInTheDocument();
    });
    fireEvent.click(confirmButton());
    const imported = vi.mocked(controller.importContracts).mock.calls[0]?.[0];
    expect(imported?.map((c) => c.mode)).toEqual(["T2I"]);
    expect(imported?.[0]?.inputs).toContain("negative");
  });

  it("改过文本后再点：导入的是最新那一份，不是上一帧的", async () => {
    const controller = stub();
    render(<ContractJsonPanel controller={controller} />);
    type(WITH_EXTRA);
    await waitFor(() => {
      expect(confirmIfAny()).toBeInTheDocument();
    });
    type('[{"inputs":["first-frame","duration"],"mode":"I2V"}]');
    fireEvent.click(confirmButton());
    const imported = vi.mocked(controller.importContracts).mock.calls[0]?.[0];
    /* 输入里写的是 I2V，但在 T2I 的单模式区块里导入只覆盖当前模式 T2I。 */
    expect(imported?.map((c) => c.mode)).toEqual(["T2I"]);
    expect(imported?.[0]?.inputs).toEqual(["first-frame", "duration"]);
  });

  it("单对象 JSON 也可导入，并固定为当前模式", async () => {
    const controller = stub();
    render(<ContractJsonPanel controller={controller} />);
    type('{"inputs":["prompt"],"mode":"I2V"}');
    await waitFor(() => {
      expect(confirmIfAny()).toBeInTheDocument();
    });
    fireEvent.click(confirmButton());
    const imported = vi.mocked(controller.importContracts).mock.calls[0]?.[0];
    expect(imported?.map((c) => c.mode)).toEqual(["T2I"]);
  });

  it("校验失败：念出诊断提示且不出现确认按钮", async () => {
    const controller = stub();
    render(<ContractJsonPanel controller={controller} />);
    type('{"mode":"T2I"}');
    await waitFor(() => {
      expect(screen.getByText(/inputs 不是非空数组/)).toBeInTheDocument();
    });
    expect(screen.getByRole("alert").textContent).toContain("JSON 校验失败");
    expect(confirmIfAny()).toBeNull();
    expect(controller.importContracts).not.toHaveBeenCalled();
  });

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

  it("导出区不再出现「导出全部」按钮（已挪到全局操作区）", () => {
    render(<ContractJsonPanel controller={stub()} />);
    expect(screen.queryByRole("button", { name: "导出全部" })).toBeNull();
  });
});

describe("JSON 面板的诊断与导入反馈", () => {
  it("导入成功给出反馈并清空文本域，失败给出可见原因", async () => {
    const controller = stub({ importContracts: vi.fn(() => Promise.resolve()) });
    render(<ContractJsonPanel controller={controller} />);
    type(T2I);
    await waitFor(() => {
      expect(confirmIfAny()).toBeInTheDocument();
    });
    fireEvent.click(confirmButton());
    await waitFor(() => {
      expect(screen.getByText(/已导入当前模式 T2I 的 JSON/)).toBeTruthy();
    });
    expect(boxValue()).toBe("");
    await waitFor(() => {
      expect(confirmIfAny()).not.toBeInTheDocument();
    });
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
    await expect.poll(() => screen.queryByText(/导入失败：写入失败/)).toBeTruthy();
    expect(boxValue()).toBe(T2I);
  });
});
