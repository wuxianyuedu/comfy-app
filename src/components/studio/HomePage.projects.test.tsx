// 首页「继续最近项目」大卡与小卡栅格的分工，两块守同一件事的两面：
// 同一条项目不许在同页出现两次（大卡占第一位，栅格从第二个取）；两个入口必须走同一条打开规则
// （回调落点已并轨为项目主页，`/create/{id}` 随 #2422 退役）—— 该判别此前内联在小卡里，
// 大卡复用就得抄一遍，而两个入口对同一项目做出不同行为是最难发现的漂移。

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { HomePage, type RecentProject } from "./HomePage";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function project(over: Partial<RecentProject> = {}): RecentProject {
  return {
    id: "p1",
    name: "山与海",
    updatedAt: "2 小时前",
    kind: "canvas",
    subtitle: "12 节点",
    ...over,
  };
}

describe("HomePage 项目区", () => {
  it("最近项目只在大卡里出现一次，栅格从第二条开始", () => {
    render(
      <HomePage
        recentProjects={[
          project({ id: "a", name: "第一条" }),
          project({ id: "b", name: "第二条" }),
        ]}
      />,
    );
    /* 大卡的可访问名来自可见文字（项目名 + 类别 + 副标题 + 时间），小卡是普通按钮 ——
     * 两条都在页面上。动作词「继续编辑」在 aria-description 里，不进名字（#6153）。 */
    expect(screen.getByRole("button", { name: /第一条/ })).toBeTruthy();
    expect(screen.getAllByText("第二条").length).toBe(1);
    /* 第一条不能再以栅格小卡的身份出现第二次。 */
    expect(screen.getAllByText("第一条")).toHaveLength(1);
  });

  it("画布项目走画布入口，非画布项目走 onOpenProject 回调 —— 两个入口同一条规则", () => {
    const onOpenCanvasProject = vi.fn();
    const onOpenProject = vi.fn();
    render(
      <HomePage
        onOpenCanvasProject={onOpenCanvasProject}
        onOpenProject={onOpenProject}
        recentProjects={[
          /* 第一条进大卡、第二条进栅格 —— 栅格里**必须**也放一条画布项目：
             只有它能暴露「栅格绕过共用规则、自己又写一遍三元式」。实测把
             onClick 换成 `onOpenProject?.(proj.id)` 之后，原来那版夹具（栅格里
             只有非画布项）四条全绿 —— 那等于没在判这件事。 */
          project({ id: "c1", name: "画布大卡那条", kind: "canvas" }),
          project({ id: "c2", name: "画布栅格那条", kind: "canvas" }),
          project({ id: "g1", name: "生成那条", kind: "generation" }),
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /画布大卡那条/ }));
    expect(onOpenCanvasProject).toHaveBeenCalledWith("c1");

    /* 栅格里的画布项目：必须走同一个入口。 */
    fireEvent.click(screen.getByRole("button", { name: /画布栅格那条/ }));
    expect(onOpenCanvasProject).toHaveBeenCalledWith("c2");
    expect(onOpenProject).not.toHaveBeenCalled();

    /* 栅格里的非画布项目：走另一个回调。 */
    fireEvent.click(screen.getByRole("button", { name: /生成那条/ }));
    expect(onOpenProject).toHaveBeenCalledWith("g1");
  });

  it("没有任何项目时给可操作空态，不再摆无字占位卡", () => {
    const onNewProject = vi.fn();
    const onShowAllProjects = vi.fn();
    const onOpenHistory = vi.fn();
    render(
      <HomePage
        onNewProject={onNewProject}
        onOpenHistory={onOpenHistory}
        onShowAllProjects={onShowAllProjects}
        recentProjects={[]}
      />,
    );
    expect(screen.queryByRole("button", { name: /最近动过/ })).toBeNull();
    expect(screen.getByText("还没有项目")).toBeTruthy();
    expect(screen.queryByRole("status", { name: "正在加载项目" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "新建项目" }));
    expect(onNewProject).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "查看全部项目" }));
    expect(onShowAllProjects).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "去历史" }));
    expect(onOpenHistory).toHaveBeenCalledTimes(1);
  });

  it("只有加载中才摆带可访问名的骨架；失败给错误态与重试", () => {
    const onRetryProjects = vi.fn();
    const { rerender } = render(<HomePage projectsLoading recentProjects={[]} />);
    expect(screen.getByRole("status", { name: "正在加载项目" })).toBeTruthy();
    expect(screen.queryByText("还没有项目")).toBeNull();

    rerender(
      <HomePage
        onRetryProjects={onRetryProjects}
        projectsError="读取失败：磁盘不可用"
        recentProjects={[]}
      />,
    );
    expect(screen.queryByRole("status", { name: "正在加载项目" })).toBeNull();
    expect(screen.getByText("项目加载失败")).toBeTruthy();
    expect(screen.getByText("读取失败：磁盘不可用")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetryProjects).toHaveBeenCalledTimes(1);
  });

  it("首页只留一个「新手指南」按钮入口，点了才打开引导（#5881）", () => {
    const onOpenOnboarding = vi.fn();
    const { rerender } = render(
      <HomePage onOpenOnboarding={onOpenOnboarding} recentProjects={[project()]} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "新手指南" }));
    expect(onOpenOnboarding).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "查看全部 →" })).toBeTruthy();

    /* 未接线时不留一枚点了没反应的按钮。 */
    rerender(<HomePage recentProjects={[project()]} />);
    expect(screen.queryByRole("button", { name: "新手指南" })).toBeNull();
  });

  it("只有一条项目时：大卡在，栅格不重复它（只剩新建入口）", () => {
    render(<HomePage recentProjects={[project({ id: "only", name: "唯一那条" })]} />);
    expect(screen.getByRole("button", { name: /唯一那条/ })).toBeTruthy();
    expect(screen.getAllByText("唯一那条")).toHaveLength(1);
  });

  it("项目删除后 props 变空：最近项目卡同步消失，回到空态（#6039）", () => {
    const { rerender } = render(<HomePage recentProjects={[project()]} />);
    expect(screen.getByRole("button", { name: /山与海/ })).toBeTruthy();
    rerender(<HomePage recentProjects={[]} />);
    expect(screen.queryByRole("button", { name: /山与海/ })).toBeNull();
    expect(screen.getByText("还没有项目")).toBeInTheDocument();
  });

  it("类别徽标浅色档文字走 text-ink-strong、暗色还原类型色；canvas/generation/workflow/video 全覆盖（#6179）", () => {
    const kinds = ["canvas", "generation", "workflow", "video"] as const;
    const kindColor: Record<(typeof kinds)[number], string> = {
      canvas: "#22d3ee",
      generation: "#a78bfa",
      workflow: "#34d399",
      video: "#fbbf24",
    };
    const label: Record<(typeof kinds)[number], string> = {
      canvas: "画布",
      generation: "生成",
      workflow: "工作流",
      video: "视频",
    };
    render(
      <HomePage
        recentProjects={kinds.map((kind, i) => project({ id: `k${i}`, kind, name: `项目${i}` }))}
      />,
    );
    for (const kind of kinds) {
      const badge = screen.getByText(label[kind]);
      const cls = badge.className;
      /* 浅色档可读：徽标文字 `text-ink-strong`，不再把类型色直接当 10px 文字色。 */
      expect(cls, `${kind} 徽标未用 text-ink-strong`).toContain("text-ink-strong");
      /* 暗色档保持现状：`.dark` 还原类型色文字。 */
      expect(cls, `${kind} 徽标未还原暗色类型色`).toContain("dark:[color:var(--kind-color)]");
      expect(cls).toContain("text-3xs");
      expect(cls).toContain("ring-1");
      expect(cls).toContain("ring-inset");
      const style = badge.getAttribute("style") ?? "";
      /* 类型色不删：仍供 tint/ring/dark 文字；不再 inline `color`。 */
      expect(style, `${kind} 仍 inline color`).not.toMatch(/(?:^|;\s*)color\s*:/);
      expect(badge.style.color).toBe("");
      expect(badge.style.getPropertyValue("--kind-color")).toBe(kindColor[kind]);
      /* happy-dom 不解析 `background-color: color-mix(...)`（会丢掉该属性），载体底 15% 交给
         rendered `design:audit` 复核（issue 读数 `background #d7f2f8`）；这里钉 ring CSS var。 */
      expect(style).toContain(`color-mix(in srgb, ${kindColor[kind]} 30%, transparent)`);
    }
  });

  it("顶部「新手指南 / 查看全部」的命中区达到 24px（#5927）", () => {
    render(
      <HomePage
        onOpenOnboarding={vi.fn()}
        onShowAllProjects={vi.fn()}
        recentProjects={[project()]}
      />,
    );
    for (const name of ["新手指南", "查看全部 →"]) {
      const button = screen.getByRole("button", { name });
      expect(button.className).toContain("h-6");
      expect(button.className).not.toContain("p-0");
    }
  });

  it("类别徽标统一 16px；新建卡片的 Plus 用 24 且不单独改线宽（#5927）", () => {
    render(<HomePage recentProjects={[project({ thumbnails: [] })]} />);
    const resume = screen.getByRole("button", { name: /山与海/ });
    expect(resume.querySelector("svg")?.getAttribute("width")).toBe("16");

    const newCard = screen.getByRole("button", { name: "新建项目" });
    const plus = newCard.querySelector("svg");
    expect(plus?.getAttribute("width")).toBe("24");
    expect(plus?.getAttribute("stroke-width")).not.toBe("1.6");
  });
});

describe("首页背景（极光光斑已撤）", () => {
  /* 判据取「内联样式里不许出现 radial-gradient」而不是数类名：那团光斑的实质就是
     内联径向渐变（`AuroraGlow` 把 radial-gradient 写在 style 上），类名怎么换都逃不掉
     这条。它此前是 `mix-blend-screen` + 饱和色、**没有浅色回落** —— 浅色主题下右上角
     糊成一块粉，而首页正是浅色态最常落的屏。 */
  it("首页不再渲染任何径向渐变光斑", () => {
    const { container } = render(<HomePage recentProjects={[]} />);
    const withRadial = [...container.querySelectorAll<HTMLElement>("div[style]")].filter((el) =>
      (el.getAttribute("style") ?? "").includes("radial-gradient"),
    );
    expect(withRadial.map((el) => el.getAttribute("class"))).toEqual([]);
  });

  /* 替代物也要钉住 —— 否则「撤掉光斑」会被连背景一起删干净：顶部那条渐隐带是首页
     与下方内容之间唯一的纵深分隔，且它只该有类、不该有内联样式。 */
  it("顶部渐隐带仍在（只给纵深、不给颜色，也不带内联样式）", () => {
    const { container } = render(<HomePage recentProjects={[]} />);
    const band = container.querySelector("div[aria-hidden]");
    expect(band?.className).toContain("bg-linear-to-b");
    expect(band?.className).toContain("from-surface-1");
    expect(band?.getAttribute("style")).toBeNull();
  });
});

describe("首页内容面（#5418：五块「没什么用」的区块已撤）", () => {
  /* 判据取「这几块的字样一个都不许再出现」：它们是首页上曾经占掉大半屏的
     快捷入口四联卡（新建画布 / 全链路工坊 / 模型库 / 工作流库）与两张状态卡
     （本机算力 / 模型概览）。四张入口在侧栏一直有常驻入口，状态卡的数据在底部
     状态栏与模型库各有一份 —— 摆在首页只是重复，把「接着做哪个项目」挤到折叠以下。
     钉住它是因为「撤了又被人顺手加回来」不会有任何别的信号变红。 */
  it("快捷入口卡与两张状态卡都不再渲染", () => {
    const { container } = render(<HomePage recentProjects={[project()]} />);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const text = container.textContent ?? "";
    /* 「新建画布」刻意不在这张 checklist 里：最近项目区的虚线卡叫「新建项目」，
       它属于项目区、必须留着 —— 撤掉的是那张带副标题的**入口卡**（按可访问名判）。 */
    for (const label of ["全链路工坊", "工作流库", "本机算力", "模型概览"]) {
      expect(text).not.toContain(label);
    }
    expect(screen.queryByRole("button", { name: /^新建画布自由编排节点工作流/ })).toBeNull();
    /* 反过来：项目区必须还在（撤的是入口与状态，不是首页本身）。 */
    expect(text).toContain("最近项目");
  });
});
