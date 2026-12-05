// FinalComposer 行为测试：纯客户端合成 stage 的用户可见契约。钉死四组：① 时间线真实呈现（每镜缺省 4s、片段计数、缺片段静帧占位提示）；
// ② 导出合成清单（产物字段与镜头顺序、onRendered 完成记账）；③ 逐镜编辑（时长 1~20 钳取写回 onShotsChange）；④ 门禁与完成态。
// `downloadJson` 是唯一需要替身的边界（真会触发浏览器下载），其余全走真组件。
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { FinalComposer } from "./FinalComposer";
import { downloadJson } from "~/lib/browser-io";
import type { Shot } from "~/lib/workshop/types";

vi.mock("~/lib/browser-io", () => ({ downloadJson: vi.fn() }));

function makeShot(patch: Partial<Shot> = {}): Shot {
  return {
    id: "shot-1",
    index: 1,
    sceneId: "scene-1",
    sceneHeading: "场景1 · 清晨",
    shotType: "medium",
    description: "",
    characterIds: [],
    prompt: "a cat, cinematic",
    negativePrompt: "",
    params: {},
    status: "done",
    ...patch,
  };
}

function renderComposer(shots: Array<Shot>, rendered = false) {
  const onShotsChange = vi.fn<(shots: Array<Shot>) => void>();
  const onRendered = vi.fn();
  const onGoStoryboard = vi.fn();
  const onGoVideo = vi.fn();
  render(
    <FinalComposer
      onGoStoryboard={onGoStoryboard}
      onGoVideo={onGoVideo}
      onRendered={onRendered}
      onShotsChange={onShotsChange}
      rendered={rendered}
      shots={shots}
      title="测试项目"
    />,
  );
  return { onShotsChange, onRendered, onGoStoryboard, onGoVideo };
}

beforeEach(() => {
  vi.mocked(downloadJson).mockClear();
});

afterEach(() => {
  cleanup();
});

describe("FinalComposer 时间线呈现", () => {
  it("空镜头列表：标题 + 说明 + 跳回场景分镜动作（#5954）", () => {
    const { onGoStoryboard } = renderComposer([]);
    expect(screen.getByText("还没有镜头")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "去「场景分镜」生成镜头" }));
    expect(onGoStoryboard).toHaveBeenCalledTimes(1);
  });

  it("时间线按镜头列出：未出图的显示「待生成画面」，片段计数如实", () => {
    renderComposer([
      makeShot({ id: "s1", imageUrl: "/api/generated/1.png" }),
      makeShot({
        id: "s2",
        index: 2,
        sceneHeading: "场景2 · 正午",
        imageUrl: undefined,
      }),
    ]);
    expect(screen.getByText("场景1 · 清晨")).toBeTruthy();
    expect(screen.getByText("场景2 · 正午")).toBeTruthy();
    expect(screen.getByText(/待生成画面/)).toBeTruthy();
    expect(screen.getByText(/片段 0\/2/)).toBeTruthy();
    /* 缺片段镜头的静帧占位提示 */
    expect(screen.getByText(/2 个镜头还没有视频片段/)).toBeTruthy();
  });

  it("缺片段提示带「回视频生成补齐」动作", () => {
    const { onGoVideo } = renderComposer([
      makeShot({ id: "s1", imageUrl: "/api/generated/1.png" }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: "回「视频生成」补齐" }));
    expect(onGoVideo).toHaveBeenCalledTimes(1);
  });

  it("有图无片段的镜头标注「以静帧占位」，时长缺省按 4s 计入片长", () => {
    renderComposer([makeShot({ id: "s1", imageUrl: "/api/generated/1.png" })]);
    expect(screen.getByText(/待生成视频（以静帧占位）/)).toBeTruthy();
    /* duration 未给 → 4s；单镜片长约 4s */
    expect(screen.getByText(/片长约 4s/)).toBeTruthy();
  });

  it("rendered 为真时展示完成横幅", () => {
    renderComposer([makeShot({ clipUrl: "/api/generated/1.mp4" })], true);
    expect(screen.getByText(/合成清单已导出/)).toBeTruthy();
  });
});

describe("FinalComposer 成片出口（#2476）", () => {
  it("传入 onComposeFilm 时显示「去成片合成 MP4」且点击调用回调", () => {
    const onComposeFilm = vi.fn();
    render(
      <FinalComposer
        onComposeFilm={onComposeFilm}
        onGoStoryboard={vi.fn()}
        onGoVideo={vi.fn()}
        onRendered={vi.fn()}
        onShotsChange={vi.fn()}
        rendered
        shots={[makeShot({ clipUrl: "/api/generated/1.mp4" })]}
        title="测试项目"
      />,
    );
    const btn = screen.getByRole("button", { name: /去成片合成 MP4/ });
    fireEvent.click(btn);
    expect(onComposeFilm).toHaveBeenCalledTimes(1);
  });

  it("未传入 onComposeFilm 时不渲染出口按钮", () => {
    renderComposer([makeShot({ clipUrl: "/api/generated/1.mp4" })], true);
    expect(screen.queryByRole("button", { name: /去成片合成 MP4/ })).toBeNull();
  });

  it("导出清单是唯一实心；预览与去成片降档，播放图标 16px（#5954）", () => {
    render(
      <FinalComposer
        onComposeFilm={vi.fn()}
        onGoStoryboard={vi.fn()}
        onGoVideo={vi.fn()}
        onRendered={vi.fn()}
        onShotsChange={vi.fn()}
        rendered
        shots={[makeShot({ clipUrl: "/api/generated/1.mp4" })]}
        title="测试项目"
      />,
    );
    const exportButton = screen.getByRole("button", { name: "导出合成清单" });
    const preview = screen.getByRole("button", { name: /串播预览/ });
    const compose = screen.getByRole("button", { name: /去成片合成 MP4/ });
    expect(exportButton.className).toContain("bg-primary-500");
    expect(preview.className).not.toContain("bg-primary-500");
    expect(compose.className).not.toContain("bg-primary-500");
    expect(preview.querySelector("svg")?.getAttribute("width")).toBe("16");
  });
});

describe("FinalComposer 导出合成清单", () => {
  it("导出：产物按时间线序携带镜头字段，并记账 rendered", () => {
    const { onRendered } = renderComposer([
      makeShot({
        id: "s2",
        index: 2,
        duration: 6,
        motion: "high",
        transition: "dissolve",
        dialogue: "台词一句",
        imageUrl: "/api/generated/2.png",
        clipUrl: "/api/generated/2.mp4",
      }),
      makeShot({ id: "s1", imageUrl: "/api/generated/1.png" }),
    ]);

    fireEvent.click(screen.getByRole("button", { name: /导出合成清单/ }));

    expect(vi.mocked(downloadJson)).toHaveBeenCalledTimes(1);
    const [plan, filename] = vi.mocked(downloadJson).mock.calls[0]!;
    expect(filename).toBe("测试项目-合成清单.json");
    expect(plan).toMatchObject({
      project: "测试项目",
      totalShots: 2,
      timeline: [
        {
          order: 1,
          shotId: "s2",
          durationSec: 6,
          motion: "high",
          transition: "dissolve",
          dialogue: "台词一句",
          clipUrl: "/api/generated/2.mp4",
        },
        {
          order: 2,
          shotId: "s1",
          imageUrl: "/api/generated/1.png",
          clipUrl: null,
          durationSec: 4,
        },
      ],
    });
    expect(onRendered).toHaveBeenCalledTimes(1);
  });
});

describe("FinalComposer 逐镜编辑", () => {
  it("时长输入被钳到 1~20：越界值写回前收口", async () => {
    const user = userEvent.setup();
    const { onShotsChange } = renderComposer([makeShot({ id: "s1", duration: 5 })]);

    const input = screen.getByDisplayValue("5");
    await user.clear(input);
    await user.type(input, "99");
    /* 每次键入都会 updateShot；最后一条 patch 应是钳取后的 20。 */
    const patches = onShotsChange.mock.calls.map((call) => call[0][0]?.duration);
    expect(patches.at(-1)).toBe(20);
  });

  it("清空时长按缺省 4 处理（NaN 兜底）", async () => {
    const user = userEvent.setup();
    const { onShotsChange } = renderComposer([makeShot({ id: "s1", duration: 5 })]);

    const input = screen.getByDisplayValue("5");
    await user.clear(input);
    const patches = onShotsChange.mock.calls.map((call) => call[0][0]?.duration);
    expect(patches.at(-1)).toBe(4);
  });
});

describe("FinalComposer 串播预览（#4428）", () => {
  it("无画面镜头也按 duration 推进：时间线走得完，不永久卡住", async () => {
    vi.useFakeTimers();
    try {
      renderComposer([
        makeShot({ id: "s1", index: 1, duration: 2, imageUrl: "/api/generated/1.png" }),
        makeShot({ id: "s2", index: 2, duration: 3 }),
      ]);
      fireEvent.click(screen.getByRole("button", { name: /串播预览/ }));
      expect(screen.getByText(/镜 01/)).toBeTruthy();

      /* 第 1 镜有图无片段：按 2s 静帧推进。 */
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(screen.getByText(/镜 02/)).toBeTruthy();
      expect(screen.getByText(/该镜头缺少画面，已跳过/)).toBeTruthy();

      /* 第 2 镜无画面：修缺陷前两个推进源都缺席，播放器永久停在这里。 */
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(screen.getByRole("button", { name: /串播预览/ })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
