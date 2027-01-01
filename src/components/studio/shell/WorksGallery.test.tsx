/* 「所有项目」屏的**渲染**判据（ISSUE #1522 收尾）。逻辑层（取数 / 确认流 / 出处标注）由
 * `works/hooks/UseWorksGallery.test.tsx` 守，`canvas-store.test.ts` 守并集与「两侧一起删」的口径；这里只断言
 * **用户看得见的那层** —— 该屏此前无视图层用例，类型检查 / lint / 逻辑层用例都不看渲染结果（#1522 撞到的
 * Markdown 星号就这么漏出）。铺的是本屏独有出口：说明句与降级句（拉不到服务端时「看不到」不许说成「不存在」）、
 * 只标「只在一侧」的出处标、删除的两步（点删除只弹确认框且标题按出处分叉）、空态 / 加载态下列行都不该在；判据打在文本 / 可访问名上。 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ToastProvider } from "../panels/ToastProvider";
import { WorksGallery } from "./WorksGallery";
import { TooltipProvider } from "~/components/ui/tooltip";
import type { ProjectListEntry } from "~/lib/project-canvas/canvas-store";
import { defaultData, type CanvasNodeType } from "~/lib/project-canvas/canvas-types";
import type { WorksGalleryController } from "../works/hooks/use-works-gallery";

const controllerMock = vi.hoisted(() => vi.fn<() => WorksGalleryController>());

vi.mock("../works/hooks/use-works-gallery", () => ({
  useWorksGallery: (): WorksGalleryController => controllerMock(),
}));

/* 用**真** ToastProvider 包一层，而不是把提示通道 mock 掉：这一屏的删除确认流
 * 会用到它，mock 掉就等于换掉被渲染的那棵树（本文件断言的正是渲染结果）。
 * TooltipProvider 同理（应用里挂在根布局 `app/layout` 上）：`Hint` 的浮层要
 * 它，否则悬停不弹浮层。 */
function renderScreen(): HTMLElement {
  const { container } = render(
    <TooltipProvider delay={0}>
      <ToastProvider>
        <WorksGallery />
      </ToastProvider>
    </TooltipProvider>,
  );
  return container;
}

/** 渲染一屏：controller 的返回值由调用方给定（这一屏的入口就是它）。 */
function renderWith(over: Partial<WorksGalleryController> = {}): void {
  controllerMock.mockReturnValue(controller(over));
  renderScreen();
}

function controller(over: Partial<WorksGalleryController> = {}): WorksGalleryController {
  return {
    projects: [],
    loading: false,
    serverOk: true,
    openProject: () => undefined,
    requestDelete: () => undefined,
    pendingDelete: null,
    cancelDelete: () => undefined,
    confirmDelete: () => Promise.resolve(null),
    deleting: false,
    refresh: () => undefined,
    ...over,
  };
}

function entry(over: Partial<ProjectListEntry> = {}): ProjectListEntry {
  return {
    id: "proj_a",
    name: "山与海",
    updatedAt: Date.now(),
    nodes: [],
    edges: [],
    origin: "both",
    ...over,
  };
}

/* 卡片只数「有几个节点 / 几条线」，不读节点结构 —— 数据用全库唯一的构造出口
 * `defaultData(kind)` 生成（§12.18：别为了凑类型手搓一份缺字段的假节点，
 * 那会随严格声明加字段而过期）。 */
function node(id: string): CanvasNodeType {
  return {
    id,
    type: "canvasNode",
    data: defaultData("image"),
    position: { x: 0, y: 0 },
  };
}

function edge(id: string): ProjectListEntry["edges"][number] {
  return { id, source: "a", target: "b" };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("WorksGallery 说明文案", () => {
  /* 判据是**渲染后的可见文本**，不是源码字符串：源码里「有没有星号」可以靠
   * 肉眼核，但「星号会不会被渲染出来」只有这一层答得了。
     取值直接走页头那句副说明：它由文本 + `<span>` 拼成，`getByText` 拆不开这种
     跨元素结构（改一个字就会让三个用例整片报「找不到」而看不出真原因）。 */
  function descriptionText(): string {
    renderWith();
    return document.querySelector("p.text-ink-muted")?.textContent ?? "";
  }

  it("把「服务端」排成强调，而不是把 Markdown 星号印到界面上", () => {
    const text = descriptionText();
    expect(text).toContain("服务端为准");
    expect(text, "裸的 Markdown 星号会原样显示给用户").not.toContain("**");
  });

  it("说明句说的是「项目」而不是「画布项目」（#6390：项目已含工坊内容与成片）", () => {
    const text = descriptionText();
    expect(text).toContain("画布");
    expect(text, "项目已经不是单纯的画布，首词说成「画布项目」会把它讲窄").not.toMatch(/^画布项目/);
    expect(text).toContain("服务端为准");
  });

  it("词边界没有让 JSX 缩进带出多余空白", () => {
    const text = descriptionText();
    // 中文句子里不该出现词间空格（JSX 会把换行处的空白当内容渲染）。
    expect(text).not.toContain("服务端 为准");
    expect(text).not.toContain("列表以 服务端");
  });

  it("服务端那一轮没拉到：说明按实际口径只显示此前已同步项目，不误称列本机项目", () => {
    renderWith({ serverOk: false });
    expect(
      screen.getByText(/服务端列表拉取失败；当前只显示此前已同步的项目/),
      "降级那一句不在，用户会以为服务端本来就没有这些项目",
    ).toBeInTheDocument();
  });

  it("服务端失败且仅有本地草稿（列表为空）→ 失败空态与刷新入口，而不是「还没有项目」", async () => {
    const refresh = vi.fn();
    renderWith({ projects: [], refresh, serverOk: false });
    expect(screen.getByText("暂时无法加载项目")).toBeInTheDocument();
    expect(screen.queryByText("还没有项目")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "刷新" }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("拉到了就不出现降级那一句（它对正常态是噪声）", () => {
    renderWith({ serverOk: true });
    expect(screen.queryByText(/服务端列表拉取失败/)).not.toBeInTheDocument();
  });
});

describe("WorksGallery 出处标", () => {
  it("「仅服务端」标只给服务端独有的行；两侧都有 / 本地未同步的行不标（ISSUE #4765）", () => {
    renderWith({
      projects: [
        entry({ id: "srv", name: "只在服务端", origin: "server" }),
        entry({ id: "both", name: "两侧都有", origin: "both" }),
      ],
    });
    // 只有一张标 —— `both` 也标出来就是噪声；`local` 行本屏不再列出。
    expect(screen.getAllByText("仅服务端")).toHaveLength(1);
    expect(screen.queryByText("未同步")).toBeNull();
    expect(screen.getByText("两侧都有")).toBeInTheDocument();
  });

  it("出处标带悬停说明：说清删它动的是哪一份", async () => {
    const user = userEvent.setup();
    renderWith({
      projects: [entry({ id: "srv", name: "只在服务端", origin: "server" })],
    });
    const badge = screen.getByText("仅服务端");
    /* 原生 title= 撤干净：出处说明走 <Hint>，悬停落在 tooltip 浮层里。 */
    expect(badge).not.toHaveAttribute("title");
    await user.hover(badge);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toBeInTheDocument();
    });
    expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toContain(
      "服务端",
    );
  });

  it("每张卡的删除入口带上这一行的名字（多处同名时读屏也分得清）", () => {
    renderWith({
      projects: [
        entry({ id: "a", name: "未命名", origin: "server" }),
        entry({ id: "b", name: "未命名", origin: "server" }),
      ],
    });
    const buttons = screen.getAllByRole("button", {
      name: /删除项目「未命名」/,
    });
    expect(buttons).toHaveLength(2);
  });
});

describe("WorksGallery 卡片", () => {
  it("有内容与空画布两种体量各说各的，别把空的说成 0 节点 0 连线", () => {
    renderWith({
      projects: [
        entry({
          id: "filled",
          name: "有内容",
          nodes: [node("n1"), node("n2")],
          edges: [edge("e1")],
        }),
        entry({ id: "empty", name: "空的那张", origin: "local" }),
      ],
    });
    expect(screen.getByText("2 节点 · 1 连线")).toBeInTheDocument();
    expect(screen.getByText("空画布")).toBeInTheDocument();
  });

  it("名字为空时给一个读得懂的兜底名，而不是把空字符串排出来", () => {
    renderWith({ projects: [entry({ id: "noname", name: "" })] });
    expect(screen.getByText("未命名项目")).toBeInTheDocument();
  });

  /* 长名字 + 右上角悬停删除：这两块此前会**叠在一起**（删除按钮是绝对定位、
   * 标题铺满整行），用户看到的就是两段字重着重着。
   * 判据打在**类名契约**上，不是像素：jsdom 不做布局，量不出真实重叠 ——
   * 所以这一层能守的是「标题是否声明了让位」这个必要条件，谁能拿到那一格
   * 的几何（视觉回归 / 浏览器实测）不在本用例的射程内。 */
  it("长名字要给右上角那颗悬停删除让位，不许压到「删除」底下", () => {
    renderWith({
      projects: [entry({ id: "long", name: "像素基线·城市夜景逐镜" })],
    });
    const title = screen.getByText("像素基线·城市夜景逐镜");
    /* 让位那只手在**标题**上（右侧内边距），不是在容器上：容器加 padding 会
     * 连图标与下面两行一起缩，标题仍是铺满的。 */
    expect(
      title.className,
      "标题没给删除按钮留位置，长名字会与「删除」二字重叠（ISSUE #1876）",
    ).toMatch(/\bpr-/);
    // 同时仍需可截断：让位不能退化成「允许标题换行撑高卡片」。
    expect(title.className).toContain("truncate");
  });

  it("删除按钮自己带不透明底并抬起层（让位是主防线，这是兜底）", () => {
    renderWith({
      projects: [entry({ id: "long", name: "像素基线·城市夜景逐镜" })],
    });
    const del = screen.getByRole("button", {
      name: "删除项目「像素基线·城市夜景逐镜」",
    });
    const classes = del.className.split(/\s+/);
    /* 判据按**类名 token 全等**取，不用 `\bbg-` 这类前缀正则：基类里那颗
     * `bg-clip-padding` 也以 `bg-` 开头，前缀匹配会让这条断言永远绿。
     * 底色要的是「有一档底色 token（`bg-card` / `bg-surface-*` …）」，
     * 层级要的是 §16.2.5 刻度表里的 `z-base`（卡片内遮罩那一档），
     * 不是裸数字 —— 裸数字由 `check-overlay-z.cjs` 硬闸拦下。 */
    const hasBackground = classes.some((c) => /^bg-(?:card|surface|background)(?:\/|$)/.test(c));
    expect(hasBackground, "删除按钮没有不透明底：长名字会从「删除」二字底下透出来").toBe(true);
    expect(classes).toContain("z-base");
  });

  it("点卡片把这一行的 id 交给 controller（打开项目不是视图自己的事）", () => {
    const openProject = vi.fn();
    renderWith({
      projects: [entry({ id: "proj_x", name: "山与海" })],
      openProject,
    });
    /* 按可访问名精确取卡片那颗：同一行还有一颗「删除项目「山与海」」，
     * 模糊匹配会同时命中（而点错那颗的后果是删掉用户的项目）。 */
    screen.getByRole("button", { name: "山与海 空画布 刚刚修改" }).click();
    expect(openProject).toHaveBeenCalledWith("proj_x");
  });
});

describe("WorksGallery 删除确认", () => {
  it("点删除只**请求**删除：弹确认框，这一下不该发生任何删除", () => {
    const requestDelete = vi.fn();
    renderWith({
      projects: [entry({ id: "proj_a", name: "山与海" })],
      requestDelete,
    });
    screen.getByRole("button", { name: "删除项目「山与海」" }).click();
    expect(requestDelete).toHaveBeenCalledWith("proj_a");
    // 确认框还没挂（controller 的 pendingDelete 仍为 null）。
    expect(screen.queryByRole("button", { name: "删除项目" })).not.toBeInTheDocument();
  });

  it("确认框按出处分叉：删「仅服务端」那一行说的是服务端，不是普通那句", () => {
    renderWith({
      projects: [entry({ id: "srv", name: "未命名", origin: "server" })],
      pendingDelete: entry({ id: "srv", name: "未命名", origin: "server" }),
    });
    expect(
      screen.getByText("删除服务端上的这条项目？"),
      "删服务端那份却说成「此画布项目」，用户会在删完别处的画布之后才知道删的是什么",
    ).toBeInTheDocument();
    expect(screen.getByText(/本机没有它的副本/)).toBeInTheDocument();
  });

  it("两侧都有的正常行走普通文案（说「服务端」会让人以为本机那份还在）", () => {
    renderWith({
      projects: [entry({ id: "both", name: "山与海" })],
      pendingDelete: entry({ id: "both", name: "山与海" }),
    });
    expect(screen.getByText("删除此画布项目？")).toBeInTheDocument();
    expect(screen.getByText(/画布内的节点与连线、生成任务、成片与工坊内容/)).toBeInTheDocument();
    /* #4737：级联范围必须先知情——任务 / 成片 / 工坊内容与磁盘产物一起删。 */
    expect(
      screen.getByText(/生成任务、成片与工坊内容（含磁盘产物）、系列归属等将一并永久删除/),
    ).toBeInTheDocument();
  });

  it("确认框关着的时候一个字都不该出现（controller 说没有待删项）", () => {
    renderWith({ projects: [entry()], pendingDelete: null });
    expect(screen.queryByText("删除此画布项目？")).not.toBeInTheDocument();
    expect(screen.queryByText("删除服务端上的这条项目？")).not.toBeInTheDocument();
  });
});

describe("WorksGallery 空态与加载态", () => {
  it("一条项目都没有：给空态 + 可点的「新建」（#6104 / #6390）", () => {
    const onOpenTask = vi.fn();
    controllerMock.mockReturnValue(controller());
    render(
      <ToastProvider>
        <WorksGallery onOpenTask={onOpenTask} />
      </ToastProvider>,
    );
    expect(screen.getByText("还没有项目")).toBeInTheDocument();
    // 列表那一节的小标题（「项目 (N)」）在这档下不该在（页头那个 h1 是「所有项目」）。
    expect(screen.queryByRole("heading", { name: /^项目\s*\(/ })).toBeNull();
    const creates = screen.getAllByRole("button", { name: "新建" });
    // 页头 + 空态各一枚；空态那枚在最后。
    creates.at(-1)?.click();
    expect(onOpenTask).toHaveBeenCalledWith("new");
  });

  it("首次取数未落定：与真实卡片网格同形的骨架，不是把空列表当成结论", () => {
    renderWith({ loading: true, projects: [] });
    expect(screen.getByRole("status", { name: "加载项目列表" })).toBeInTheDocument();
    expect(screen.queryByText("还没有项目")).not.toBeInTheDocument();
    expect(screen.queryByText(/正在读取项目列表/)).not.toBeInTheDocument();
  });
});

describe("WorksGallery 头部动作", () => {
  it("「刷新」把重取交给 controller", () => {
    const refresh = vi.fn();
    renderWith({ refresh });
    screen.getByRole("button", { name: /刷新/ }).click();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("「新建」通知容器（视图自己不知道跳到哪去）", () => {
    const onOpenTask = vi.fn();
    controllerMock.mockReturnValue(controller());
    render(
      <ToastProvider>
        <WorksGallery onOpenTask={onOpenTask} />
      </ToastProvider>,
    );
    screen.getAllByRole("button", { name: "新建" })[0]?.click();
    expect(onOpenTask).toHaveBeenCalledTimes(1);
  });
});
