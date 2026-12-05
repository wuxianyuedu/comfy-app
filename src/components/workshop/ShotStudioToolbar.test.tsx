// 生图工具栏（#5952）：失败计数可点、全部出图后按钮给终态、设置图标 16px。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_SHOT_SIZE } from "./shot-size-config";
import { ShotStudioToolbar } from "./ShotStudioToolbar";

vi.mock("./ModelCascadeSelect", () => ({ ModelCascadeSelect: () => null }));
vi.mock("./SeedAdvancedField", () => ({ SeedAdvancedField: () => null }));
vi.mock("./ShotSizePicker", () => ({ ShotSizePicker: () => null }));

afterEach(cleanup);

function renderToolbar(over: Partial<Parameters<typeof ShotStudioToolbar>[0]> = {}) {
  const onJumpToFailure = vi.fn();
  render(
    <ShotStudioToolbar
      batchBusy={false}
      batchReady
      busyCount={0}
      doneCount={0}
      failedCount={0}
      modelSelection={{ mode: "", model: "" }}
      onGenerateBatch={vi.fn()}
      onJumpToFailure={onJumpToFailure}
      onModelSelectionChange={vi.fn()}
      onOpenModelAdapters={vi.fn()}
      onSeedChange={vi.fn()}
      onShotSizeChange={vi.fn()}
      pendingCount={2}
      seedInput=""
      shotSize={DEFAULT_SHOT_SIZE}
      totalCount={2}
      {...over}
    />,
  );
  return { onJumpToFailure };
}

describe("ShotStudioToolbar 的失败出口与终态（#5952）", () => {
  it("失败计数是可点按钮，点击跳第一张失败镜头", () => {
    const { onJumpToFailure } = renderToolbar({ failedCount: 2 });
    const chip = screen.getByRole("button", { name: "跳到失败镜头（2）" });
    expect(chip).toHaveTextContent("失败 2");
    fireEvent.click(chip);
    expect(onJumpToFailure).toHaveBeenCalledTimes(1);
  });

  it("全部出图后主按钮给「本批已全部出图」终态并保持禁用", () => {
    renderToolbar({ doneCount: 2, pendingCount: 0, totalCount: 2 });
    const button = screen.getByRole("button", { name: "本批已全部出图" });
    expect(button).toBeDisabled();
  });

  it("设置图标走 16px 档", () => {
    renderToolbar();
    expect(
      screen
        .getByRole("button", { name: /模型适配/ })
        .querySelector("svg")
        ?.getAttribute("width"),
    ).toBe("16");
  });
});
