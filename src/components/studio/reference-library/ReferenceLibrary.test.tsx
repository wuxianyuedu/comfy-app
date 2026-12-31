// 参考素材库配方槽与结果动作（#5813）：缩略图预览、清空全部、下载 / 打开目录 / 再生成。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ToastProvider } from "~/components/studio/panels/ToastProvider";

const io = vi.hoisted(() => ({
  copyText: vi.fn(() => Promise.resolve(true)),
  downloadUrl: vi.fn(),
}));
vi.mock("~/lib/browser-io", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory75(io),
);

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
    error: null,
    generate: vi.fn(() => Promise.resolve()),
    generating: false,
    hasMore: false,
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
    totalPages: 1,
  };
}

function view() {
  return (
    <ToastProvider>
      <ReferenceLibrary />
    </ToastProvider>
  );
}

const refItem = {
  id: "ref-1",
  localPath: "/api/generated/pose/a.webp",
  name: "长发少女正面姿势素材",
  subdir: null,
};

beforeEach(() => {
  controller = baseController();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("参考素材库分页（#6115）", () => {
  it("末页（本页正好 60 条）禁用「下一页」，页码显示总页数 / 总条数", () => {
    controller["total"] = 60;
    controller["totalPages"] = 1;
    controller["hasMore"] = false;
    render(view());
    expect(screen.getByText("第 1 / 1 页 · 共 60 条")).toBeTruthy();
    expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled();
  });

  it("还有下一页时按总条数启用，点击只翻一页", () => {
    controller["total"] = 121;
    controller["totalPages"] = 3;
    controller["hasMore"] = true;
    render(view());
    expect(screen.getByText("第 1 / 3 页 · 共 121 条")).toBeTruthy();
    const next = screen.getByRole("button", { name: "下一页" });
    expect(next).not.toBeDisabled();
    fireEvent.click(next);
    expect(controller["nextPage"]).toHaveBeenCalledTimes(1);
  });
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
    expect(controller["clearAllSlots"]).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "复制提示词" }));
    /* 反馈走 toast（复制出口自带成败文案），不依赖 mock 调用元组。 */
    expect(await screen.findByText("已复制参考提示词")).toBeTruthy();
  });

  it("生成结果可下载 / 打开目录 / 再生成", () => {
    render(view());
    fireEvent.click(screen.getByRole("button", { name: "下载" }));
    expect(io.downloadUrl).toHaveBeenCalledWith(
      "/api/generated/image/out.png",
      expect.stringMatching(/^reference-.*\.png$/),
    );
    fireEvent.click(screen.getByRole("button", { name: "打开目录" }));
    expect(controller["openResultFolder"]).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "再生成" }));
    expect(controller["generate"]).toHaveBeenCalledTimes(1);
  });

  it("载入中给与网格同形的骨架，而不是一行字（#5930）", () => {
    controller = { ...baseController(), loading: true };
    render(view());
    expect(screen.getByRole("status", { name: "正在加载参考素材" })).toBeTruthy();
    expect(screen.queryByText("载入中…")).toBeNull();
  });

  it("槽位分配 / 清除按钮的命中区达到 24px（#5930）", () => {
    controller = { ...baseController(), items: [refItem] };
    render(view());
    for (const name of ["人像", "服装", "姿势"]) {
      const button = screen.getByRole("button", { name });
      expect(button.className).toContain("h-6");
      expect(button.className).not.toContain("h-auto");
    }
    const clear = screen.getByRole("button", { name: "清除" });
    expect(clear.className).toContain("h-6");
    expect(clear.className).not.toContain("h-auto");
  });

  it("素材名与槽内已选名可看全文，行内图标统一 16px（#5930）", () => {
    controller = { ...baseController(), items: [refItem] };
    render(view());
    const name = screen.getByText(refItem.name);
    expect(name.tagName).toBe("SPAN");
    expect(name.className).toContain("truncate");

    const selected = screen.getByText("黑发少年正脸");
    expect(selected.tagName).toBe("SPAN");
    expect(selected.className).toContain("truncate");

    const icons = [...document.querySelectorAll("svg")];
    expect(icons.length).toBeGreaterThan(0);
    expect(icons.every((icon) => icon.getAttribute("class")?.includes("size-4"))).toBe(true);
  });

  it("列表查询失败进 error 档，不显示「参考素材库还没有导入数据」空态（#6096）", () => {
    controller = { ...baseController(), items: [], error: "参考素材读取失败：服务未就绪" };
    render(view());
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByText("空")).toBeNull();
    expect(screen.getByText("读取失败")).toBeTruthy();
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
    expect(screen.getByText(/服务未就绪/)).toBeTruthy();
  });
});
