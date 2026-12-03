// 参考素材库配方槽与结果动作（#5813）：缩略图预览、清空全部、下载 / 打开目录 / 再生成。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ToastProvider } from "~/components/studio/ToastProvider";

const io = vi.hoisted(() => ({
  copyText: vi.fn(() => Promise.resolve(true)),
  downloadUrl: vi.fn(),
}));
vi.mock("~/lib/browser-io", () => io);

let controller: Record<string, unknown>;
vi.mock("./hooks/use-reference-library", () => ({
  useReferenceLibrary: () => controller,
}));

const { ReferenceLibrary } = await import("./ReferenceLibrary");

function baseController() {
  return {
    assign: vi.fn(),
    clearAllSlots: vi.fn(),
    clearSearch: vi.fn(),
    clearSlot: vi.fn(),
    empty: { hint: "", title: "空" },
    generate: vi.fn(() => Promise.resolve()),
    generating: false,
    items: [],
    kind: "pose",
    kinds: [
      { key: "pose", label: "动作姿势" },
      { key: "costume", label: "服装穿搭" },
      { key: "portrait", label: "人像脸型" },
    ],
    loading: false,
    nextPage: vi.fn(),
    openResultFolder: vi.fn(() => Promise.resolve({ ok: true, detail: "已定位" })),
    page: 0,
    prevPage: vi.fn(),
    q: "",
    recipeText: "@人像 黑发少年正脸：只取脸和发型",
    refresh: vi.fn(),
    resultPath: "/api/generated/image/out.png",
    revealDataDir: vi.fn(() => Promise.resolve({ ok: true, detail: "" })),
    revealing: false,
    setKind: vi.fn(),
    setQ: vi.fn(),
    slots: {
      portrait: {
        label: "黑发少年正脸",
        localPath: "/api/generated/portrait/a.webp",
        role: "portrait",
      },
    },
    total: 0,
  };
}

function view() {
  return (
    <ToastProvider>
      <ReferenceLibrary />
    </ToastProvider>
  );
}

beforeEach(() => {
  controller = baseController();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("参考素材库配方槽（#5813）", () => {
  it("槽内显示缩略图，点开可预览", () => {
    render(view());
    fireEvent.click(screen.getByRole("button", { name: "预览 黑发少年正脸" }));
    expect(screen.getByRole("dialog", { name: "黑发少年正脸" })).toBeTruthy();
  });

  it("清空全部与复制提示词可用", async () => {
    render(view());
    fireEvent.click(screen.getByRole("button", { name: "清空全部" }));
    expect(controller.clearAllSlots).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "复制提示词" }));
    await expect
      .poll(() => (io.copyText.mock.calls.at(-1) as [string] | undefined)?.[0])
      .toBe(controller.recipeText);
  });

  it("生成结果可下载 / 打开目录 / 再生成", () => {
    render(view());
    fireEvent.click(screen.getByRole("button", { name: "下载" }));
    expect(io.downloadUrl).toHaveBeenCalledWith(
      "/api/generated/image/out.png",
      expect.stringMatching(/^reference-.*\.png$/),
    );
    fireEvent.click(screen.getByRole("button", { name: "打开目录" }));
    expect(controller.openResultFolder).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "再生成" }));
    expect(controller.generate).toHaveBeenCalledTimes(1);
  });
});
