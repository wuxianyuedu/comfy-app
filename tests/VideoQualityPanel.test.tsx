/**
 * 生视频质检面板行为（ISSUE #5504）：返修项阻断「去合成」由父级判据给出，
 * 没量到只提示不阻断；面板只渲染来自纯判据的读数。
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { hasBlockingQcFailure, VideoQualityPanel } from "~/components/workshop/VideoQualityPanel";
import { shotInputSchema, type Shot } from "~/lib/workshop/types";

afterEach(cleanup);

function shot(id: string, over: Partial<Shot> = {}): Shot {
  return shotInputSchema.parse({
    id,
    index: 0,
    clipStatus: "done",
    clipUrl: "/api/video/a.mp4",
    duration: 3,
    ...over,
  });
}

describe("VideoQualityPanel", () => {
  it("无质检读数时列「没量到」但不阻断", () => {
    const shots = [shot("a")];
    render(<VideoQualityPanel shots={shots} />);
    expect(screen.getByRole("region", { name: "生视频质检" })).toBeTruthy();
    expect(screen.getByText(/没量到 1/)).toBeTruthy();
    expect(hasBlockingQcFailure(shots)).toBe(false);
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
});
