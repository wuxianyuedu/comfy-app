/**
 * 判据提示分区（ISSUE #5332）：复用既有纯函数，按当前镜筛出语速 / 景别 / 连续性提示。
 */
import { describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { ShotJudgementSection } from "./ShotJudgementSection";
import type { Shot } from "~/lib/workshop/types";

function makeShot(patch: Partial<Shot> = {}): Shot {
  return {
    id: "shot-1",
    index: 0,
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

describe("ShotJudgementSection", () => {
  it("无判据问题时给可读说明", () => {
    const shot = makeShot({
      characterIds: ["c1"],
      dialogue: "你好",
      duration: 3,
      prompt: "prompt A",
      description: "description A",
    });
    render(
      <ShotJudgementSection
        allShots={[shot]}
        characters={[{ id: "c1" }]}
        scenes={[{ id: "s1" }]}
        shot={shot}
      />,
    );
    expect(screen.getByText(/未发现判据问题/)).toBeTruthy();
    cleanup();
  });

  it("当前镜语速超载时给出提示", () => {
    const shot = makeShot({
      characterIds: ["c1"],
      dialogue: "一".repeat(70),
      duration: 10,
      prompt: "prompt A",
      description: "description A",
    });
    render(
      <ShotJudgementSection
        allShots={[shot]}
        characters={[{ id: "c1" }]}
        scenes={[]}
        shot={shot}
      />,
    );
    expect(screen.getByText(/超过 6 字\/秒上限/)).toBeTruthy();
  });

  it("设了目标时长时显示分镜总时长与偏差读数", () => {
    const shot = makeShot({
      characterIds: ["c1"],
      duration: 60,
      prompt: "prompt A",
      description: "description A",
    });
    render(
      <ShotJudgementSection
        allShots={[shot]}
        characters={[{ id: "c1" }]}
        scenes={[{ id: "s1" }]}
        shot={shot}
        targetDurationSec={180}
      />,
    );
    expect(screen.getByText("分镜总时长 60s / 目标 180s（偏差 -120s，-66.7%）")).toBeTruthy();
  });
});
