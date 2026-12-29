/**
 * 生视频质检面板行为（ISSUE #5504）：返修项阻断「去合成」由父级判据给出，
 * 没量到只提示不阻断；面板只渲染来自纯判据的读数。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { hasBlockingQcFailure, VideoQualityPanel } from "~/components/workshop/VideoQualityPanel";
import { shotSchema, type Shot } from "~/lib/workshop/types";

afterEach(cleanup);

function shot(id: string, over: Partial<Shot> = {}): Shot {
  return shotSchema.parse({
    id,
    index: 0,
    clipStatus: "done",
    clipUrl: "/api/video/a.mp4",
    duration: 3,
    ...over,
  });
}

describe("VideoQualityPanel", () => {
  it("无质检读数时列「没量到」但不阻断，且不用计划时长冒充已量到", () => {
    const shots = [shot("a", { duration: 3 })];
    render(<VideoQualityPanel shots={shots} />);
    expect(screen.getByRole("region", { name: "生视频质检" })).toBeTruthy();
    expect(screen.getByText(/没量到 1/)).toBeTruthy();
    expect(screen.getByText(/未实现或尚未评测/)).toBeTruthy();
    expect(screen.getByText(/自动档会停在人工确认/)).toBeTruthy();
    expect(hasBlockingQcFailure(shots)).toBe(false);
  });

  it("口型回落提示逐镜可见（ISSUE #6262）", () => {
    render(
      <VideoQualityPanel
        shots={[
          shot("a", {
            lipSyncNotice: "本镜有对白音轨，但未配置 lipSyncWorkflow ⇒ 本镜回落图生视频",
          }),
        ]}
      />,
    );
    expect(screen.getByRole("list", { name: "口型通道回落提示" })).toBeTruthy();
    expect(screen.getByText(/未配置 lipSyncWorkflow/)).toBeTruthy();
  });

  it("质检失败项进返修队列并阻断进合成", () => {
    const shots = [
      shot("a", {
        videoQC: {
          distortionScore: 0.5,
          durationSec: 3,
          expectedSec: 3,
          firstFrameHashMatches: true,
          flickerScore: 0.1,
          hasAudio: false,
          hasClip: true,
          identityScore: 0.95,
          motionAlignment: 0.95,
        },
      }),
    ];
    render(<VideoQualityPanel shots={shots} />);
    expect(screen.getByText("返修")).toBeTruthy();
    expect(screen.getByText("肢体畸变")).toBeTruthy();
    expect(hasBlockingQcFailure(shots)).toBe(true);
  });

  it("受控返修（ISSUE #5506）：失败时可读返修动作 + 新任务/变体口径；有回调才给「仅重跑失败镜」", () => {
    const shots = [
      shot("a", {
        videoQC: {
          distortionScore: 0.5,
          durationSec: 3,
          expectedSec: 3,
          firstFrameHashMatches: true,
          flickerScore: 0.1,
          hasAudio: false,
          hasClip: true,
          identityScore: 0.95,
          motionAlignment: 0.95,
        },
      }),
    ];
    const { rerender } = render(<VideoQualityPanel shots={shots} />);
    expect(screen.getByText(/返修动作 单镜重跑 \/ 局部重绘 \/ 放大修复/)).toBeTruthy();
    expect(screen.getByText(/不覆盖原产物/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "仅重跑失败镜" })).toBeNull();

    let called = 0;
    rerender(
      <VideoQualityPanel
        onReworkFailed={() => {
          called += 1;
        }}
        shots={shots}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "仅重跑失败镜" }));
    expect(called).toBe(1);
  });

  it("单镜受控返修（ISSUE #5506）：每个返修项给 rerun/local-redraw/upscale/reseed/swap-model；回调 kind+shotId", () => {
    const shots = [
      shot("a", {
        videoQC: {
          distortionScore: 0.5,
          durationSec: 3,
          expectedSec: 3,
          firstFrameHashMatches: true,
          flickerScore: 0.1,
          hasAudio: false,
          hasClip: true,
          identityScore: 0.95,
          motionAlignment: 0.95,
        },
      }),
    ];
    const seen: Array<[string, string]> = [];
    render(
      <VideoQualityPanel
        onRework={(kind, id) => {
          seen.push([kind, id]);
        }}
        shots={shots}
      />,
    );
    expect(screen.getByRole("button", { name: "单镜重跑" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "局部重绘" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "放大修复" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "换 seed 重出" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "换模型保留构图" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "局部重绘" }));
    expect(seen).toEqual([["local-redraw", "a"]]);
  });
});
