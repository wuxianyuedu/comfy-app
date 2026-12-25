import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type * as ProductionClientModule from "~/lib/production/production-client";
import type * as ShotWritebackModule from "~/lib/production/shot-writeback";
import { subscribeAppEvent } from "~/lib/app-events";
import { setActive } from "~/lib/project-canvas/canvas-store";
import { vanillaApi } from "~/trpc/vanilla";
import { ToastProvider } from "../panels/ToastProvider";
import { FilmStudio } from "./FilmStudio";

/* FilmStudio 通过 vanilla tRPC 客户端拉数，测试里整体替换该模块：
 * 只保留组件挂载路径用到的 skill.list / film.list，其余（create/start/
 * cancel/compose/detail）同样给出桩实现，避免误触发真实网络请求。 */
vi.mock("../hooks/use-comfy-readiness", () => ({
  useComfyReadiness: () => ({ connecting: false, online: false }),
}));
vi.mock("~/lib/film/bgm-client", () => ({
  fetchBgmLibrary: vi.fn().mockResolvedValue([]),
  uploadBgm: vi.fn(),
}));

/* 活跃项目的镜头列表来源：默认无项目（回落剧本模式），来源相关用例在用例内改写返回值。
 * 保留模块其余真实导出（只替换取数与退回这两个出口）。 */
const fetchProductionMock = vi.hoisted(() =>
  vi.fn<(id: string) => Promise<unknown>>(() => Promise.resolve(null)),
);
const requestShotRedoMock = vi.hoisted(() =>
  vi.fn<(projectId: string, shotId: string) => Promise<void>>(() => Promise.resolve()),
);
const requestShotLipSyncMock = vi.hoisted(() =>
  vi.fn<(projectId: string, shotId: string, mode: string) => Promise<void>>(() =>
    Promise.resolve(),
  ),
);
vi.mock("~/lib/production/production-client", async (importOriginal) => ({
  ...(await importOriginal<typeof ProductionClientModule>()),
  fetchProduction: fetchProductionMock,
}));
vi.mock("~/lib/production/shot-writeback", async (importOriginal) => ({
  ...(await importOriginal<typeof ShotWritebackModule>()),
  requestShotLipSync: requestShotLipSyncMock,
  requestShotRedo: requestShotRedoMock,
}));

const filmListQuery = vi.hoisted(() =>
  vi.fn<() => Promise<unknown>>(() => Promise.resolve({ films: [], ffmpegAvailable: false })),
);
const filmDetailQuery = vi.hoisted(() =>
  vi.fn<() => Promise<unknown>>(() => Promise.resolve(null)),
);
const setClipDecisionMutate = vi.hoisted(() => vi.fn(() => Promise.resolve({ ok: true })));
const retakeRejectedMutate = vi.hoisted(() =>
  vi.fn(() => Promise.resolve({ ok: true, retaken: 1 })),
);

vi.mock("~/trpc/vanilla", () => ({
  vanillaApi: {
    skill: { list: { query: vi.fn().mockResolvedValue({ skills: [] }) } },
    film: {
      list: {
        query: filmListQuery,
      },
      lipSyncWorkflows: {
        query: vi.fn().mockResolvedValue({ workflows: [{ id: "wf-lip", name: "口型工作流" }] }),
      },
      detail: { query: filmDetailQuery },
      create: { mutate: vi.fn().mockResolvedValue({ id: "f-1" }) },
      createFromProject: { mutate: vi.fn().mockResolvedValue({ id: "f-1" }) },
      start: { mutate: vi.fn().mockResolvedValue({}) },
      cancel: { mutate: vi.fn().mockResolvedValue({}) },
      compose: { mutate: vi.fn().mockResolvedValue({}) },
      subtitles: {
        query: vi.fn().mockResolvedValue({
          items: [],
          styleId: "anime-outline",
          saved: false,
          burnError: null,
        }),
      },
      saveSubtitles: { mutate: vi.fn().mockResolvedValue({ ok: true }) },
      composeSubtitles: { mutate: vi.fn().mockResolvedValue({ ok: true, error: null }) },
      setClipDecision: { mutate: setClipDecisionMutate },
      retakeRejected: { mutate: retakeRejectedMutate },
    },
  },
}));

beforeEach(() => {
  /* 活跃项目 id 存在 localStorage：每条用例从「没有活跃项目」开始。 */
  window.localStorage.clear();
  filmListQuery.mockReset().mockResolvedValue({ films: [], ffmpegAvailable: false });
  filmDetailQuery.mockReset().mockResolvedValue(null);
  setClipDecisionMutate.mockClear();
  retakeRejectedMutate.mockClear();
  fetchProductionMock.mockReset();
  fetchProductionMock.mockResolvedValue(null);
  requestShotRedoMock.mockReset();
  requestShotRedoMock.mockResolvedValue();
  requestShotLipSyncMock.mockReset();
  requestShotLipSyncMock.mockResolvedValue();
});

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
      ["属性区·字幕页签", "字幕"],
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

  it("剧本来源的样例镜头只标「示例」，不冒充真实状态徽标（#6100）", async () => {
    render(
      <ToastProvider>
        <FilmStudio />
      </ToastProvider>,
    );

    /* 三枚样例镜头（MOCK_SHOTS）逐行标「示例」；「完成 / 生成中」这类真状态
     * 徽标只属于项目真实镜头，样例上不得出现。 */
    expect(await screen.findAllByText("示例")).toHaveLength(3);
    expect(screen.queryByText("生成中")).toBeNull();
    expect(screen.queryByText("完成")).toBeNull();
    // 说明挪到左栏列表上方，用户不必去右栏找。
    expect(screen.getByText(/这里的增删改不会进入成片/)).toBeInTheDocument();
  });

  it("活跃项目还没有镜头：仍只显示「示例」，并保持剧本来源（不自动切项目）", async () => {
    setActive("proj_empty");
    fetchProductionMock.mockResolvedValue({ shots: [] });
    render(
      <ToastProvider>
        <FilmStudio />
      </ToastProvider>,
    );

    await expect.poll(() => fetchProductionMock).toHaveBeenCalledWith("proj_empty");
    expect(await screen.findAllByText("示例")).toHaveLength(3);
    expect(screen.queryByText("生成中")).toBeNull();
    expect(screen.queryByText("完成")).toBeNull();
    // 没有真实镜头就不该出现「还没有镜头」空态（那是项目来源专属）。
    expect(screen.queryByText("还没有镜头")).toBeNull();
  });

  it("有产出的项目：左栏显示真实镜头与真实状态徽标", async () => {
    setActive("proj_full");
    fetchProductionMock.mockResolvedValue({
      shots: [
        { id: "s1", status: "done", sceneHeading: "镜头甲", duration: 3.2 },
        { id: "s2", status: "running", sceneHeading: "镜头乙" },
      ],
    });
    render(
      <ToastProvider>
        <FilmStudio />
      </ToastProvider>,
    );

    /* 镜头名同时出现在左栏行与右栏属性（选中首镜），故按「至少一处」断言；
     * 徽标只在左栏渲染，是「真实镜头进了列表」的强判据。 */
    expect(await screen.findAllByText("镜头甲")).not.toHaveLength(0);
    expect(screen.getByText("镜头乙")).toBeInTheDocument();
    expect(screen.getByText("完成")).toBeInTheDocument();
    expect(screen.getByText("生成中")).toBeInTheDocument();
    expect(screen.queryByText("示例")).toBeNull();
    expect(screen.queryByText("还没有镜头")).toBeNull();
  });

  it("项目镜头退回后列表清空：左栏给空态，「去镜头生图」广播分区切换（#6100）", async () => {
    setActive("proj_redo");
    fetchProductionMock.mockResolvedValueOnce({
      shots: [{ id: "s1", status: "done", sceneHeading: "镜头甲" }],
    });
    fetchProductionMock.mockResolvedValue({ shots: [] });
    render(
      <ToastProvider>
        <FilmStudio />
      </ToastProvider>,
    );

    // 有真实镜头 → 来源自动切「项目镜头」→ 行上带退回入口。
    fireEvent.click(await screen.findByLabelText("退回让 AI 重做这一镜"));
    expect(await screen.findByText("还没有镜头")).toBeInTheDocument();
    expect(requestShotRedoMock).toHaveBeenCalledWith("proj_redo", "s1");
    // 空态不回落样例：既没有「示例」，也没有真状态徽标。
    expect(screen.queryByText("示例")).toBeNull();
    expect(screen.queryByText("完成")).toBeNull();

    const seen: Array<{ projectId?: string; section: string }> = [];
    const off = subscribeAppEvent("project:section", (payload) => {
      seen.push(payload);
    });
    fireEvent.click(screen.getByRole("button", { name: /去镜头生图/ }));
    off();
    expect(seen).toContainEqual({ projectId: "proj_redo", section: "shots" });
  });

  /* 地标结构（ISSUE #6170）：这一屏渲染在外壳 `SidebarInset` 的 `<main>` 之内，
   * 自己再带一个 `<main>` 就是嵌套 + 重复（axe `landmark-main-is-top-level` /
   * `landmark-no-duplicate-main`），两枚无名 aside 又让 `landmark-unique` 判不出哪个是哪个。
   * 这里钉住的是**形态**：零 `<main>`、地标各带唯一可访问名。 */
  it("不自己造 <main>，三枚地标各有唯一可访问名（#6170）", () => {
    const { container } = render(
      <ToastProvider>
        <FilmStudio />
      </ToastProvider>,
    );

    expect(container.querySelectorAll("main")).toHaveLength(0);
    expect(screen.getAllByRole("complementary")).toHaveLength(2);
    expect(screen.getByRole("complementary", { name: "分镜列表" })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "镜头属性" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "成片预览与时间线" })).toBeInTheDocument();
    /* 地标名互不相同 —— 重名就是 `landmark-unique` 命中的那一形。 */
    const names = screen
      .getAllByRole("complementary")
      .map((node) => node.getAttribute("aria-label"));
    expect(new Set(names).size).toBe(names.length);
  });

  /* `role="status"` 不许挂在 `<footer>` 上（axe `aria-allowed-role`：footer 的地标角色是
   * contentinfo，不允许再声明 status）。活区落在状态文本容器上，并且真的会播报。 */
  it("状态栏的 role=status 挂在文本容器而不是 footer 上（#6170）", () => {
    const { container } = render(
      <ToastProvider>
        <FilmStudio />
      </ToastProvider>,
    );

    const footer = container.querySelector("footer");
    expect(footer).not.toBeNull();
    expect(footer?.getAttribute("role")).toBeNull();

    const live = screen.getByRole("status");
    expect(live.tagName).toBe("SPAN");
    expect(live).toHaveAttribute("aria-live", "polite");
    expect(footer?.contains(live)).toBe(true);
    expect(live).toHaveTextContent(/ComfyUI 未连接/);
  });

  it("右栏提供口型工作流下拉；项目镜头可逐镜切口型开关", async () => {
    setActive("proj_lip");
    fetchProductionMock.mockResolvedValue({
      shots: [{ id: "s1", status: "done", sceneHeading: "对白镜", lipSync: "auto" }],
    });
    render(
      <ToastProvider>
        <FilmStudio />
      </ToastProvider>,
    );
    expect(await screen.findByText("口型工作流（可选，工作流库）")).toBeInTheDocument();
    expect(await screen.findByLabelText("逐镜口型同步")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(requestShotLipSyncMock).toHaveBeenCalledWith("proj_lip", "s1", "off");
  });

  it("项目最近成片的片段审批：可批准、看驳回理由、只重出这一镜", async () => {
    setActive("proj_clip");
    fetchProductionMock.mockResolvedValue({
      shots: [{ id: "s1", status: "done", sceneHeading: "镜头甲", duration: 3 }],
    });
    filmListQuery.mockResolvedValue({
      films: [
        {
          createdAt: new Date(),
          finalVideo: "/f.mp4",
          id: "f-clip",
          projectId: "proj_clip",
          progress: 100,
          shotCount: 1,
          status: "DONE",
          title: "成片",
        },
      ],
      ffmpegAvailable: true,
    });
    filmDetailQuery.mockResolvedValue({
      film: {
        bgmName: null,
        error: null,
        finalVideo: "/f.mp4",
        fps: 16,
        framesPerShot: 49,
        id: "f-clip",
        logs: null,
        progress: 100,
        script: "",
        shots: [
          {
            duration: 3,
            heading: "镜头甲",
            id: "fs1",
            order: 0,
            params: { clipDecision: "rejected", clipRejectReason: "手部变形" },
            progress: 100,
            prompt: "p",
            shotId: "s1",
            status: "SUCCEEDED",
            videoPath: "/v.mp4",
          },
        ],
        size: "1280x720",
        status: "DONE",
        styleSlug: null,
        subtitleOn: true,
        title: "成片",
        type: "short_video",
      },
    });
    render(
      <ToastProvider>
        <FilmStudio />
      </ToastProvider>,
    );
    expect(await screen.findByText("当前状态：已驳回")).toBeInTheDocument();
    expect(screen.getByText(/驳回理由：手部变形/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "批准片段" }));
    expect(setClipDecisionMutate).toHaveBeenCalledWith({
      id: "f-clip",
      shotId: "fs1",
      decision: "approved",
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "只重出这一镜" })).not.toBeDisabled();
    });
    fireEvent.click(screen.getByRole("button", { name: "只重出这一镜" }));
    expect(retakeRejectedMutate).toHaveBeenCalledWith({
      id: "f-clip",
      shotId: "fs1",
    });
  });
});
