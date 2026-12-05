// 特效结果卡的失败出口（#6113）：onRetry 必须透传到共用结果卡，
// 否则「按同配方重试」会静默消失、用户只能重跑整批。
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { EffectResultCard } from "./EffectResultCard";
import { EFFECT_PRESETS } from "./effect-presets";

afterEach(cleanup);

describe("EffectResultCard — 单条重试", () => {
  it("失败卡拿到 onRetry 时渲染「按同配方重试」，点击只回调这一条", () => {
    const onRetry = vi.fn();
    const preset = EFFECT_PRESETS[0];
    if (preset === undefined) {
      throw new Error("特效预设为空");
    }
    render(
      <EffectResultCard
        id={preset.id}
        onAddToLibrary={vi.fn()}
        onCancel={vi.fn()}
        onRetry={onRetry}
        preset={preset}
        result={{ error: "超时", status: "failed" }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "按同配方重试" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
