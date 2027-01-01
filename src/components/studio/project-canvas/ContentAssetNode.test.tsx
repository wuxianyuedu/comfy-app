import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { defaultData } from "~/lib/project-canvas/canvas-types";
import { ContentAssetBody } from "./ContentAssetNode";

afterEach(cleanup);

describe("ContentAssetBody 影片节点预览", () => {
  it("显式按 video 渲染，媒体带查询串时仍是 <video> 并带语义化可访问名", () => {
    const data = { ...defaultData("video"), mediaPath: "clip.mp4", mediaName: "clip.mp4" };
    const { container } = render(
      <ContentAssetBody
        data={data}
        kind="movie"
        onPatch={() => undefined}
        onPickMedia={() => undefined}
      />,
    );
    const video = container.querySelector("video");
    expect(video).not.toBeNull();
    expect(video?.getAttribute("aria-label")).toBe("视频：clip.mp4");
    expect(video?.getAttribute("src")).toContain("filename=clip.mp4");
    expect(container.querySelector("img")).toBeNull();
  });
});
