/**
 * 「最近变更」那一行的判据（ISSUE #5750 / #5879）：它描述的是**当前这一版**
 * 是怎么来的 —— 还原默认之后不能再挂着上一版的「删除 1」。
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { derivedModeContract } from "~/lib/workshop/model-mode-contract";

import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";
import { ContractHistoryControls } from "./ContractHistoryControls";

afterEach(cleanup);

function stub(overrides: Partial<ModeContractEditorController> = {}): ModeContractEditorController {
  return {
    mode: "T2I",
    draft: derivedModeContract("T2I"),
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

describe("历史操作条的「最近变更」（#5879）", () => {
  it("有摘要时逐项念出来", () => {
    render(
      <ContractHistoryControls
        controller={stub({
          lastChange: {
            added: ["seed"],
            mode: "T2I",
            removed: ["negative"],
            requiredChanged: [],
          },
        })}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("新增 1");
    expect(screen.getByRole("status").textContent).toContain("删除 1");
  });

  it("摘要为 null 时那一行整行不渲染（还原默认之后就是这一档）", () => {
    render(<ContractHistoryControls controller={stub({ lastChange: null })} />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText(/最近变更/)).toBeNull();
  });
});
