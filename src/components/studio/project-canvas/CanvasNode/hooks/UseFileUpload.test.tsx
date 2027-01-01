import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { matchesUploadMediaKind, uploadMediaKindError } from "~/lib/project-canvas/media-file-kind";
import { useFileUpload } from "./use-file-upload";

describe("内容载体上传类型校验", () => {
  it("图片节点只接受 image/*，影片节点只接受 video/*", () => {
    const png = new File(["x"], "cover.png", { type: "image/png" });
    const mp4 = new File(["x"], "clip.mp4", { type: "video/mp4" });
    const txt = new File(["x"], "notes.txt", { type: "text/plain" });
    expect(matchesUploadMediaKind(png, "picture")).toBe(true);
    expect(matchesUploadMediaKind(mp4, "picture")).toBe(false);
    expect(matchesUploadMediaKind(mp4, "movie")).toBe(true);
    expect(matchesUploadMediaKind(txt, "movie")).toBe(false);
    expect(uploadMediaKindError("picture")).toContain("图片");
    expect(uploadMediaKindError("movie")).toContain("视频");
  });

  it("拖入错误类型文件（含任意文件）不发起上传、不改写 mediaPath", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const patch = vi.fn();
    const { result } = renderHook(() => useFileUpload({ patch }));
    const txt = new File(["x"], "notes.txt", { type: "text/plain" });
    await result.current.onUploadFile(txt, "movie");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(patch).toHaveBeenCalledWith({
      error: "影片节点只能上传视频文件",
      status: "error",
    });
    expect(patch.mock.calls.some((call) => String(call[0]).includes("mediaPath"))).toBe(false);
    vi.unstubAllGlobals();
  });
});
