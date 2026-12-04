import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { vanillaApi } from "~/trpc/vanilla";
import { ToastProvider } from "./ToastProvider";
import { FilmStudio } from "./FilmStudio";

/* FilmStudio 通过 vanilla tRPC 客户端拉数，测试里整体替换该模块：
 * 只保留组件挂载路径用到的 skill.list / film.list，其余（create/start/
 * cancel/compose/detail）同样给出桩实现，避免误触发真实网络请求。 */
vi.mock("./hooks/use-comfy-readiness", () => ({
  useComfyReadiness: () => ({ connecting: false, online: false }),
}));

vi.mock("~/trpc/vanilla", () => ({
  vanillaApi: {
    skill: { list: { query: vi.fn().mockResolvedValue({ skills: [] }) } },
    film: {
      list: {
        query: vi.fn().mockResolvedValue({ films: [], ffmpegAvailable: false }),
      },
      detail: { query: vi.fn().mockResolvedValue(null) },
      create: { mutate: vi.fn().mockResolvedValue({ id: "f-1" }) },
      createFromProject: { mutate: vi.fn().mockResolvedValue({ id: "f-1" }) },
      start: { mutate: vi.fn().mockResolvedValue({}) },
      cancel: { mutate: vi.fn().mockResolvedValue({}) },
      compose: { mutate: vi.fn().mockResolvedValue({}) },
    },
  },
}));

afterEach(cleanup);

describe("FilmStudio", () => {
  it("挂载后拉取技能与近期影片，并渲染工作台外壳", async () => {
    const { container } = render(
      <ToastProvider>
        <FilmStudio />
      </ToastProvider>,
    );

    expect(container).not.toBeEmptyDOMElement();
    await expect.poll(() => vanillaApi.skill.list.query).toHaveBeenCalled();
    expect(vanillaApi.film.list.query).toHaveBeenCalled();
    /* 按 §11.9 断言**用户可见结果**，不再 dump 整棵 49KB 的 DOM 树。
     * 这一屏要钉住的是「挂载后那些区块真的都在」，按区块各挑一条可失败的
     * 判据（标题文案 / 可访问名 / 可交互基元的 role）：
     *   顶栏 → 预览区 → 分镜列表 → 时间轴 → 右侧「镜头属性」。 */
    /* SAFETY: 类型断言已复核 */
    for (const [what, text] of [
      /* 顶栏只剩项目名 —— 「· 视频成片工作室」那个副名与页签 / 侧栏那一项指同一件事，
       * 已按 ISSUE #1423 去掉；标题本身是数据（默认「未命名成片」），下一行看一眼。 */
      ["顶栏", "未命名成片"],
      ["预览区", "未命名成片"],
      ["分镜列表", "分镜列表"],
      ["时间轴", "视频轨"],
      ["时间轴·字幕轨", "字幕轨"],
      ["属性区", "镜头属性"],
    ] as const) {
      expect(screen.getByText(text), `${what}没渲染出来`).toBeInTheDocument();
    }
    /* 空操作入口必须撤掉（#5957）：没有真实播放 / 编辑历史时，不露出
     * 「播放」「撤销」「重做」；新增镜头仍是可点击的真实动作。 */
    expect(screen.getByLabelText("新增镜头")).toBeInTheDocument();
    for (const name of ["播放", "播放预览", "撤销", "重做"] as const) {
      expect(screen.queryByLabelText(name)).toBeNull();
    }
    // 孤儿「时间轴缩放」标签撤掉，时间线明确标注只读。
    expect(screen.queryByText("时间轴缩放")).toBeNull();
    expect(screen.getByText("时间线示意（只读）")).toBeInTheDocument();
    // 状态栏只报可核实条件，不再假称 ComfyUI / 模型 / GPU 就绪。
    expect(screen.queryByText(/Wan I2V 视频模型就绪/)).toBeNull();
    expect(screen.getByText(/ComfyUI 未连接/)).toBeInTheDocument();
    expect(screen.getByText(/未选择视频工作流/)).toBeInTheDocument();
    // 剧本来源的镜头属性标明是演示数据，不做无效编辑。
    expect(screen.getByText(/以下为演示镜头，仅供预览/)).toBeInTheDocument();
    // 剧本输入框是这一屏的主动作，空态下也该在。
    expect(screen.getByPlaceholderText("支持一句话自动分镜…")).toBeInTheDocument();
  });
});
