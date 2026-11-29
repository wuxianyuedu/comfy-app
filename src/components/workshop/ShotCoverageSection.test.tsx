/**
 * 机位覆盖分区（ISSUE #5326）：基础镜候选、机位预设与顺序警示的接线契约。
 */
import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ShotCoverageSection } from "./ShotCoverageSection";
import type { Shot } from "~/lib/workshop/types";

function makeShot(patch: Partial<Shot> = {}): Shot {
  return {
    id: "shot-1",
    index: 1,
    sceneId: "s1",
    sceneHeading: "场景 1",
    shotType: "medium",
    description: "",
    characterIds: [],
    prompt: "",
    negativePrompt: "",
    params: {},
    status: "idle",
    ...patch,
  };
}

describe("ShotCoverageSection", () => {
  it("只列已有片段的其它镜作基础镜，机位预设写回", () => {
    const onChange = vi.fn();
    const base = makeShot({
      id: "base",
      index: 0,
      clipUrl: "/api/generated/base.mp4",
      status: "done",
    });
    const target = makeShot({ id: "shot-1", index: 1 });
    render(<ShotCoverageSection allShots={[base, target]} onChange={onChange} shot={target} />);
    // base 的镜号是 #00（index 0 两位补零），作为候选可点
    expect(screen.getByText("#00")).toBeTruthy();
    fireEvent.click(screen.getByText("低角度"));
    expect(onChange).toHaveBeenCalledWith("shot-1", { coveragePreset: "low" });
    cleanup();
  });

  it("覆盖镜排在基础镜之前时给顺序警示", () => {
    const later = makeShot({
      id: "base",
      index: 2,
      clipUrl: "/api/generated/base.mp4",
      status: "done",
    });
    const target = makeShot({
      id: "shot-1",
      index: 1,
      coverageFromShotId: "base",
    });
    render(<ShotCoverageSection allShots={[target, later]} onChange={vi.fn()} shot={target} />);
    expect(screen.getByText(/请先生成基础动作/)).toBeTruthy();
  });

  it("没有可覆盖的基础片段时给引导，不报错", () => {
    const target = makeShot({ id: "shot-1", index: 1 });
    render(<ShotCoverageSection allShots={[target]} onChange={vi.fn()} shot={target} />);
    expect(screen.getByText(/先生成基础动作/)).toBeTruthy();
  });
});
