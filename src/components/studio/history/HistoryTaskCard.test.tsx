/**
 * 历史任务卡的键盘可达性（规范 06 §6.11）：详情入口是缩略图上的原生 Button，
 * Enter/Space 与焦点语义免费。另覆盖 ISSUE #4619 的条目形态：模式 / 模型名取代
 * 工作流名，底部补 队列同款动作按钮。另覆盖 ISSUE #4630 的视觉收口：错误内嵌
 * 卡底警示条。另覆盖 ISSUE #4665 的定高与折叠。另覆盖用户反馈 #4710：
 * 提示词背景框定高滚动 + 右上角展开按钮弹大窗看全文、模式/模型固定一排、
 * 状态只由左缘色条表达（角标圆点撤掉、读屏文本保留）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HistoryTaskCard } from "./HistoryTaskCard";
import type { TaskItem } from "./history-types";

// vitest globals: false 下 RTL 不会自动 cleanup，需手动注册
afterEach(cleanup);

const task: TaskItem = {
  id: "t-1",
  type: "T2I",
  workflowName: "测试工作流",
  modelName: "minimax_h3",
  status: "SUCCEEDED",
  prompt: "一只猫",
  createdAt: new Date().toISOString(),
  cover: null,
};

it("相对时间取最近活动时刻：提交在几小时前、刚完成也显示「刚刚」（#5076）", () => {
  renderCard({
    task: {
      ...task,
      createdAt: new Date(Date.now() - 6 * 3_600_000).toISOString(),
      finishedAt: new Date().toISOString(),
    },
  });
  expect(screen.getByText("刚刚")).toBeTruthy();
});

it("终态卡片显示生成耗时，未完任务不显示空耗时（ISSUE #5115）", () => {
  const base = "2026-11-26T10:00:00.000Z";
  renderCard({
    task: {
      ...task,
      claimedAt: base,
      createdAt: base,
      finishedAt: "2026-11-26T10:01:23.000Z",
    },
  });
  expect(screen.getByText("耗时 1m23s")).toBeTruthy();
  cleanup();

  renderCard({ task: { ...task, finishedAt: null } });
  expect(screen.queryByText(/耗时/)).toBeNull();
});

function renderCard(overrides: Partial<Parameters<typeof HistoryTaskCard>[0]> = {}) {
  const onOpenDetail = vi.fn();
  render(
    <HistoryTaskCard
      busy={false}
      hoverReveal={false}
      onAddToLibrary={vi.fn()}
      onCancel={vi.fn()}
      onCopyForReprint={vi.fn()}
      onOpenDetail={onOpenDetail}
      onOpenFolder={vi.fn()}
      onOpenLog={vi.fn()}
      onRemove={vi.fn()}
      onRetry={vi.fn()}
      onToggleSelected={vi.fn()}
      progress={0}
      retrying={false}
      selected={false}
      task={task}
      {...overrides}
    />,
  );
  return { onOpenDetail };
}

describe("HistoryTaskCard 批量选择（#5704）", () => {
  it("勾选框是原生可聚焦控件：点击 / 键盘切换走 onToggleSelected", async () => {
    const onToggleSelected = vi.fn();
    renderCard({ onToggleSelected, selected: false });
    const checkbox = screen.getByRole("checkbox", { name: /选择任务/ });
    checkbox.focus();
    expect(checkbox).toHaveFocus();
    await userEvent.click(checkbox);
    expect(onToggleSelected).toHaveBeenCalledWith("t-1");
  });

  it("selected=true 时勾选框呈选中态", () => {
    renderCard({ selected: true });
    expect(screen.getByRole("checkbox", { name: /选择任务/ })).toBeChecked();
  });
});

describe("HistoryTaskCard 产物预览与详情入口（用户反馈：点图看大图、详情走按钮）", () => {
  it("详情按钮是原生按钮：Enter 也能打开任务详情", async () => {
    const { onOpenDetail } = renderCard();
    const detail = screen.getByRole("button", { name: /详情：查看这一条的任务/ });
    detail.focus();
    expect(detail).toHaveFocus();

    await userEvent.keyboard("{Enter}");

    expect(onOpenDetail).toHaveBeenCalledWith("t-1");
  });

  it("鼠标点击详情按钮打开任务详情", async () => {
    const { onOpenDetail } = renderCard();
    await userEvent.click(screen.getByRole("button", { name: /详情：查看这一条的任务/ }));
    expect(onOpenDetail).toHaveBeenCalledWith("t-1");
  });

  it("点缩略图打开图片查看器，而不是任务详情", async () => {
    const { onOpenDetail } = renderCard({
      task: { ...task, cover: "/api/generated/t1/a.png" },
    });
    await userEvent.click(screen.getByRole("button", { name: "查看大图：任务产物" }));
    expect(document.querySelector('[data-slot="image-viewer"]')).not.toBeNull();
    expect(onOpenDetail).not.toHaveBeenCalled();
  });

  it("视频封面点开走统一视频查看器，而不是任务详情（#5556）", async () => {
    const { onOpenDetail } = renderCard({
      task: { ...task, cover: "/api/generated/t1/clip.mp4" },
    });
    await userEvent.click(screen.getByRole("button", { name: "查看视频：任务产物" }));
    expect(document.querySelector('[data-slot="video-viewer"]')).not.toBeNull();
    expect(onOpenDetail).not.toHaveBeenCalled();
  });

  it("视频卡片默认静态封面：不自动播放、不循环（#5705）", () => {
    renderCard({ task: { ...task, cover: "/api/generated/t1/clip.mp4" } });
    const video = document.querySelector("video");
    expect(video).not.toBeNull();
    expect(video?.autoplay).toBe(false);
    expect(video?.loop).toBe(false);
    expect(video?.paused).toBe(true);
  });
});

describe("HistoryTaskCard 产物数量角标（#5702）", () => {
  it("多产物显示「N 张」角标；单产物不显示", () => {
    renderCard({
      task: {
        ...task,
        cover: "/api/generated/t1/a.png",
        mediaType: "image",
        outputCount: 3,
      },
    });
    expect(screen.getByLabelText("共 3 个产物")).toHaveTextContent("3 张");
    cleanup();

    renderCard({
      task: { ...task, cover: "/api/generated/t1/a.png", mediaType: "image", outputCount: 1 },
    });
    expect(screen.queryByLabelText(/共 \d+ 个产物/)).toBeNull();
  });

  it("视频任务按个计数（视频行不显示「张」）", () => {
    renderCard({
      task: {
        ...task,
        cover: "/api/generated/t1/clip.mp4",
        mediaType: "video",
        outputCount: 2,
      },
    });
    expect(screen.getByLabelText("共 2 个产物")).toHaveTextContent("2 个");
  });
});

describe("HistoryTaskCard memo（ISSUE #4559）", () => {
  /* 「静止卡短路」本身是 React.memo 的框架契约；这里锁的是**我们的决定**：
     这张卡必须保持 memo 包裹。摘掉它，配合每 1.5s 换拍的进度源，
     「加载更多」累积的几十上百张静止卡就会整树陪跑（ISSUE #4559 的现场）。 */
  it("卡片保持 memo 包裹（摘掉会让静止卡每拍陪跑）", () => {
    expect(HistoryTaskCard.$$typeof).toBe(Symbol.for("react.memo"));
  });
});

describe("HistoryTaskCard 条目形态（ISSUE #4619）", () => {
  it("显示模式名称与模型名称，不再显示工作流名", () => {
    renderCard();
    /* 模式：任务类型码 → 工作流类型表的中文标签。 */
    expect(screen.getByText("文生图")).toBeInTheDocument();
    /* 模型：工作流上挂的模型标签。 */
    expect(screen.getByText("minimax_h3")).toBeInTheDocument();
    expect(screen.queryByText("测试工作流")).not.toBeInTheDocument();
  });

  it("没挂模型标签的行回落工作流名（行上仍能认出是哪次提交）", () => {
    renderCard({ task: { ...task, modelName: null } });
    expect(screen.getByText("测试工作流")).toBeInTheDocument();
  });

  it("底部动作区：详情直出，日志 / 输出目录 / 复制去重投收进更多菜单（#5937）", async () => {
    const onOpenLog = vi.fn();
    const onOpenFolder = vi.fn();
    const onCopyForReprint = vi.fn();
    renderCard({ onOpenLog, onOpenFolder, onCopyForReprint });

    await userEvent.click(screen.getByRole("button", { name: "更多操作" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "查看日志" }));
    await userEvent.click(screen.getByRole("button", { name: "更多操作" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "打开输出目录" }));
    await userEvent.click(screen.getByRole("button", { name: "更多操作" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "复制去重投" }));

    expect(onOpenLog).toHaveBeenCalledWith(task);
    expect(onOpenFolder).toHaveBeenCalledWith(task);
    expect(onCopyForReprint).toHaveBeenCalledWith(task);
  });

  it("终态卡有「加入资产库」菜单项，点击带整行任务打开弹窗（ISSUE #4868 / #5937）", async () => {
    const onAddToLibrary = vi.fn();
    renderCard({ onAddToLibrary });
    await userEvent.click(screen.getByRole("button", { name: "更多操作" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "加入资产库" }));
    expect(onAddToLibrary).toHaveBeenCalledWith(task);
  });

  it("进行中（RUNNING）没有「加入资产库」——没有产物可言", () => {
    renderCard({ task: { ...task, status: "RUNNING" } });
    expect(screen.queryByRole("button", { name: "把这一条的产物加入资产库" })).toBeNull();
  });

  it("动作进行中（busy）时禁用 输出目录 与 复制去重投，日志仍可点（#5937）", async () => {
    renderCard({ busy: true });
    await userEvent.click(screen.getByRole("button", { name: "更多操作" }));
    expect(await screen.findByRole("menuitem", { name: "打开输出目录" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("menuitem", { name: "复制去重投" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("menuitem", { name: "查看日志" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("重试对成功卡也给（成功 = 再跑一次），点击走 onRetry（用户反馈 #4710）", async () => {
    const onRetry = vi.fn();
    renderCard({ onRetry });
    await userEvent.click(screen.getByRole("button", { name: "↻ 重试" }));
    expect(onRetry).toHaveBeenCalledWith(task);
  });

  it("失败卡同样有重试；进行中（RUNNING）没有", () => {
    renderCard({ task: { ...task, status: "FAILED", error: "boom" } });
    expect(screen.getByRole("button", { name: "↻ 重试" })).toBeInTheDocument();
    cleanup();
    renderCard({ task: { ...task, status: "RUNNING" } });
    expect(screen.queryByRole("button", { name: "↻ 重试" })).toBeNull();
  });

  it("取消 / 重试 / 删除在卡底动作区（右下角），不在右上角时间列里", () => {
    renderCard({ task: { ...task, status: "FAILED", error: "boom" } });
    const retry = screen.getByRole("button", { name: "↻ 重试" });
    const remove = screen.getByRole("button", { name: "删除" });
    /* 两颗按钮的最近共同容器是底部动作区那一条（带 border-t），不是主行。 */
    expect(retry.closest("div.border-t")).not.toBeNull();
    expect(remove.closest("div.border-t")).not.toBeNull();
    expect(retry.closest("div.border-t")).toBe(remove.closest("div.border-t"));
  });
});

describe("HistoryTaskCard 错误提示条（ISSUE #4630 / #4665）", () => {
  const failedTask: TaskItem = {
    ...task,
    status: "FAILED",
    error: "e2e 假 comfy-cli 按哨兵判定失败：E2E_FAKE_CLI_FAIL_SENTINEL",
  };

  it("失败卡的错误信息内嵌为卡片底部警示条（role=alert）", () => {
    renderCard({ task: failedTask });
    const alert = screen.getByRole("alert");
    /* 错误正文在警示条内（折叠态也可见 —— line-clamp 只裁视觉、不裁 DOM）。 */
    expect(alert.textContent).toContain("错误：");
    expect(alert.textContent).toContain(failedTask.error!);
  });

  it("错误默认单行钳制（truncate），点展开图标看完整错误与建议（ISSUE #4665 / #4710）", async () => {
    renderCard({ task: failedTask });
    /* 折叠态：单行钳制（truncate），完整错误仍在 DOM 里；「建议」不出现。 */
    const p = screen.getByRole("alert").querySelector("p");
    expect(p?.className).toContain("truncate");
    expect(screen.getByRole("alert").textContent).toContain(failedTask.error!);
    expect(screen.queryByText(/建议/)).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "展开错误详情" }));
    expect(screen.getByRole("alert").textContent).toContain("建议：");
    /* 展开态解除单行钳制。 */
    expect(screen.getByRole("alert").querySelector("p")?.className).not.toContain("truncate");

    await userEvent.click(screen.getByRole("button", { name: "收起错误详情" }));
    expect(screen.queryByText(/建议/)).toBeNull();
  });

  it("展开 / 收起开关用图标表达（无文字），带 aria-expanded 随状态翻转", async () => {
    renderCard({ task: failedTask });
    const toggle = screen.getByRole("button", { name: "展开错误详情" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    /* 图标化（用户反馈 #4710）：按钮里不再有「展开 / 收起」文字。 */
    expect(toggle.textContent).not.toContain("展开");
    await userEvent.click(toggle);
    expect(screen.getByRole("button", { name: "收起错误详情" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("结构化校验错误清单只在展开态显示（折叠态不占高）", async () => {
    renderCard({
      task: {
        ...failedTask,
        validationErrors: [
          { classType: "KSampler", field: "steps", message: "步数不能为空", nodeId: "3" },
        ],
      },
    });
    expect(screen.queryByText(/节点配置校验/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "展开错误详情" }));
    expect(screen.getByText(/节点配置校验/)).toBeInTheDocument();
  });

  it("非失败卡不渲染警示条（错误条只属于失败态）", () => {
    renderCard();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("失败但 error 为空串时不渲染空警示条", () => {
    renderCard({ task: { ...task, status: "FAILED", error: "" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("悬停才显示错误与操作（#5415 / #5607）", () => {
  const failedTask: TaskItem = {
    ...task,
    status: "FAILED",
    error: "这条应当失败",
  };

  it("开关关闭时两组信息在卡片流内，始终可见", () => {
    renderCard({ task: failedTask });
    expect(document.querySelector('[data-hover-reveal="true"]')).toBeNull();
    expect(document.querySelector('[data-hover-panel="true"]')).toBeNull();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /详情：查看这一条的任务/ })).toBeInTheDocument();
  });

  it("开关开启后错误条与动作排都收进覆盖面板，卡片正文只留状态与内容", () => {
    renderCard({ task: failedTask, hoverReveal: true });
    const root = document.querySelector<HTMLElement>('[data-hover-reveal="true"]');
    const panel = document.querySelector<HTMLElement>('[data-hover-panel="true"]');
    expect(panel).not.toBeNull();
    // 错误条不再留在卡片正文流里，而是跟着动作排一起收进悬停面板。
    expect(root?.querySelector(':scope > [role="alert"]')).toBeNull();
    expect(panel?.querySelector('[role="alert"]')).not.toBeNull();
    // 动作仍在面板 DOM 中（hover/focus/点按后可见）。
    expect(panel?.querySelector('[aria-label="更多操作"]')).not.toBeNull();
    // 常驻的「显示操作」按钮也一起收起，不再额外撑高卡片。
    expect(screen.queryByRole("button", { name: "显示操作按钮" })).toBeNull();
  });

  it("触屏 / 无 hover 时点卡片固定展开，再点收起；点交互元素不切换", async () => {
    renderCard({ task: failedTask, hoverReveal: true });
    const root = document.querySelector<HTMLElement>('[data-hover-reveal="true"]');
    expect(root).not.toBeNull();
    if (!root) {
      throw new Error("缺少悬停档卡片根节点");
    }
    expect(root.dataset.hoverPinned).toBeUndefined();
    await userEvent.click(root);
    expect(root.dataset.hoverPinned).toBe("true");
    await userEvent.click(root);
    expect(root.dataset.hoverPinned).toBeUndefined();
    await userEvent.click(screen.getByRole("checkbox", { name: "选择任务 测试工作流" }));
    expect(root.dataset.hoverPinned).toBeUndefined();
    root.focus();
    await userEvent.keyboard("{Enter}");
    expect(root.dataset.hoverPinned).toBe("true");
  });
});

describe("HistoryTaskCard 提示词背景框（用户反馈 #4710 / ISSUE #4665）", () => {
  it("提示词在背景框里定高、超出部分块内滚动（长提示词不撑开卡片）", () => {
    renderCard({ task: { ...task, prompt: "一段非常长的提示词。".repeat(80) } });
    const promptEl = screen.getByText(/一段非常长的提示词/);
    /* 文本自身在块内纵向滚动。 */
    expect(promptEl.className).toContain("overflow-y-auto");
    expect(promptEl.className).toContain("text-xs");
    /* 滚动区必须是键盘可达的焦点站点（#6160）：axe scrollable-region-focusable。 */
    expect(promptEl.getAttribute("tabindex")).toBe("0");
    expect(promptEl.className).toContain("focus-visible:ring-2");
    /* 背景框定高（h-16：留出参考图的位置）、有底色，字号从 sm 降到 xs。 */
    const box = promptEl.parentElement;
    expect(box?.className).toContain("h-16");
    expect(box?.className).toContain("bg-canvas");
  });

  it("无提示词时显示占位文案，仍是同一个定高块", () => {
    renderCard({ task: { ...task, prompt: "" } });
    const placeholder = screen.getByText("（无提示词）");
    expect(placeholder.className).toContain("overflow-y-auto");
    expect(placeholder.parentElement?.className).toContain("h-16");
  });

  it("提示词右上角有展开按钮，点开大弹窗看全文", async () => {
    const long = "一段非常长的提示词。".repeat(80);
    renderCard({ task: { ...task, prompt: long } });
    /* 弹窗默认关着：全文虽在 DOM（卡片里滚动可见），但大窗未开。 */
    expect(screen.queryByRole("dialog")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "展开查看完整提示词" }));

    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain(long);
    /* 弹窗里的全文区同样可滚动，也必须是焦点站点（#6160）。 */
    const scrollable = dialog.querySelector<HTMLElement>('[tabindex="0"]');
    expect(scrollable?.className).toContain("overflow-y-auto");
    expect(scrollable?.className).toContain("focus-visible:ring-2");
  });

  it("模式 + 模型名固定一排不换行（whitespace-nowrap + truncate）", () => {
    renderCard();
    const model = screen.getByText("minimax_h3");
    expect(model.className).toContain("truncate");
    /* 行容器不许 flex-wrap：此前有时一行有时两行就是它。 */
    expect(model.parentElement?.className).toContain("whitespace-nowrap");
    expect(model.parentElement?.className).not.toContain("flex-wrap");
  });
});

/** 解码探针的替身：happy-dom 不解码图片，这里既数「有没有新建探针」，也能手动触发 load。 */
class ProbeImage {
  static instances: Array<ProbeImage> = [];
  naturalHeight = 0;
  naturalWidth = 0;
  src = "";
  private readonly listeners = new Map<string, Array<() => void>>();
  constructor() {
    ProbeImage.instances.push(this);
  }
  addEventListener(type: string, fn: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  load(): void {
    for (const fn of this.listeners.get("load") ?? []) {
      fn();
    }
  }
  removeAttribute(name: string): void {
    if (name === "src") {
      this.src = "";
    }
  }
  removeEventListener(type: string, fn: () => void): void {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((f) => f !== fn),
    );
  }
}

describe("HistoryTaskCard 一眼可见的参考图 / 尺寸 / 时长（用户反馈）", () => {
  it("有参考图时在提示词上方铺出来，尺寸与时长同卡直接可读", () => {
    renderCard({
      task: {
        ...task,
        type: "I2V",
        referenceImages: ["ref-1.png"],
        sizeText: "16:9 · 1080p",
        durationText: "6s",
      },
    });

    const strip = screen.getByLabelText("参考图");
    const prompt = screen.getByText("一只猫");
    /* 参考图在上、提示词在下（DOM 顺序即视觉顺序，不要靠绝对定位反着摆）。 */
    expect(strip.compareDocumentPosition(prompt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("尺寸 16:9 · 1080p")).toBeTruthy();
    expect(screen.getByText("时长 6s")).toBeTruthy();
  });

  it("超过三张参考图时折叠成 +N，不把卡片撑成一条长带", () => {
    renderCard({
      task: { ...task, referenceImages: ["a.png", "b.png", "c.png", "d.png", "e.png"] },
    });
    expect(screen.getByText("+2")).toBeTruthy();
  });

  it("产物行已落宽高 ⇒ 直接用库值，一次解码探针都不发", () => {
    ProbeImage.instances = [];
    vi.stubGlobal("Image", ProbeImage);
    renderCard({
      task: {
        ...task,
        cover: "/api/generated/t-1/out.png",
        coverHeight: 1536,
        coverWidth: 1024,
        sizeText: "1:1 · 1MP",
      },
    });
    expect(screen.getByText("尺寸 1:1 · 1MP · 1024×1536")).toBeTruthy();
    expect(ProbeImage.instances).toHaveLength(0);
    vi.unstubAllGlobals();
  });

  it("老行没记宽高 ⇒ 才退回封面解码实测（探针兜底，不是唯一来源）", () => {
    ProbeImage.instances = [];
    vi.stubGlobal("Image", ProbeImage);
    renderCard({
      task: { ...task, cover: "/api/generated/t-1/out.png", sizeText: "1:1 · 1MP" },
    });
    expect(ProbeImage.instances).toHaveLength(1);
    act(() => {
      const el = ProbeImage.instances[0];
      if (!el) {
        throw new Error("探针未创建");
      }
      el.naturalWidth = 832;
      el.naturalHeight = 1216;
      el.load();
    });
    expect(screen.getByText("尺寸 1:1 · 1MP · 832×1216")).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("没有参考图 / 尺寸 / 时长时不渲染这些格子", () => {
    renderCard();
    expect(screen.queryByLabelText("参考图")).toBeNull();
    expect(screen.queryByText(/^尺寸 /)).toBeNull();
    expect(screen.queryByText(/^时长 /)).toBeNull();
  });
});

describe("HistoryTaskCard 悬停覆盖层（#5607）", () => {
  it("悬停档把错误条与动作排收进绝对定位面板，卡片占位不随悬停变化", () => {
    renderCard({ hoverReveal: true });
    const root = document.querySelector<HTMLElement>('[data-hover-reveal="true"]');
    expect(root?.className).not.toContain("grid-rows-[0fr]");
    expect(root?.className).toContain("overflow-visible");

    const panel = document.querySelector<HTMLElement>('[data-hover-panel="true"]');
    expect(panel?.className).toContain("absolute");
    expect(panel?.className).toContain("top-full");
    expect(panel?.className).toContain("opacity-0");
    expect(panel?.className).toContain("group-hover:opacity-100");
    expect(screen.getByRole("button", { name: /详情：查看这一条的任务/ })).toBeTruthy();
    // 错误条与动作排同处一张绝对定位面板，卡片正文高度不再被二者撑开。
    expect(panel?.querySelector('[aria-label="详情：查看这一条的任务"]')).not.toBeNull();
    expect(root?.querySelector(":scope > div:last-child")).toBe(panel);
  });

  it("悬停档展开面板与卡片拼成完整圆角矩形，且背景/边框连续（用户反馈：层级遮挡 + 圆角割裂）", () => {
    renderCard({ hoverReveal: true });
    const root = document.querySelector<HTMLElement>('[data-hover-reveal="true"]');
    const rootClasses = root?.className.split(" ") ?? [];
    /* 卡片 hover 时去掉底部圆角与底边框，面板才接得上——否则上半圆角、下半直角。 */
    expect(rootClasses).toContain("hover:rounded-b-none");
    expect(rootClasses).toContain("focus-within:rounded-b-none");
    expect(rootClasses).toContain("hover:border-b-0");
    expect(rootClasses).toContain("focus-within:border-b-0");
    /* 悬停/焦点时紫色边框高亮，面板同色衔接。 */
    expect(rootClasses).toContain("hover:border-primary");
    expect(rootClasses).toContain("focus-within:border-primary");

    const panel = document.querySelector<HTMLElement>('[data-hover-panel="true"]');
    /* 面板补左右/下三边边框（顶部由 actionBar 的 border-t 分隔），外扩 1px 与卡片
     * 边框对齐；背景跟随 group hover，避免上半 subtle、下半 card 的色差。 */
    const panelClasses = panel?.className.split(" ") ?? [];
    expect(panelClasses).toContain("border-x");
    expect(panelClasses).toContain("border-b");
    expect(panelClasses).toContain("-inset-x-px");
    expect(panelClasses).toContain("group-hover:bg-subtle");
    expect(panelClasses).toContain("group-focus-within:bg-subtle");
    expect(panelClasses).toContain("group-hover:border-primary");
    expect(panelClasses).toContain("group-focus-within:border-primary");
    expect(panelClasses).not.toContain("border-t");
  });

  it("常规档不挂覆盖层，动作排仍在卡片流内", () => {
    renderCard({ hoverReveal: false });
    expect(document.querySelector('[data-hover-panel="true"]')).toBeNull();
  });
});

describe("HistoryTaskCard 状态表达（用户反馈 #4710）", () => {
  it("状态名是**可见**文本，不只靠左缘颜色（#5698 / WCAG 1.4.1）", () => {
    renderCard();
    /* 可见状态文字：读屏与肉眼都读得到「已完成」——不再只是 sr-only。 */
    const visible = screen.getByText("已完成", {
      selector: '[data-slot="history-task-status"]',
    });
    expect(visible).toBeInTheDocument();
    expect(visible.className).not.toContain("sr-only");
  });

  it("失败 / 已取消各有自己的可见状态文字（不靠颜色区分）", () => {
    renderCard({ task: { ...task, status: "FAILED", error: "boom" } });
    expect(
      screen.getByText("失败", { selector: '[data-slot="history-task-status"]' }),
    ).toBeInTheDocument();
    cleanup();

    renderCard({ task: { ...task, status: "CANCELLED" } });
    expect(
      screen.getByText("已取消", { selector: '[data-slot="history-task-status"]' }),
    ).toBeInTheDocument();
  });

  it("失败卡读「失败」，且缩略图右上角的圆点角标已撤掉", () => {
    renderCard({ task: { ...task, status: "FAILED", error: "boom" } });
    const status = screen.getByText("失败", {
      selector: '[data-slot="history-task-status"]',
    });
    /* 旧形态是「绝对定位在缩略图右上角的圆点徽标」；撤掉后状态不再坐在
       任何绝对定位徽标里（可见文字在首行）。 */
    expect(status.closest("span.absolute")).toBeNull();
  });
});

/**
 * ISSUE #6623：特效产物在卡片上不该是一整张网格。`params.sprite` 读得出 ⇒ 封面套上
 * 裁切外壳并停在第 0 格；读不出（旧任务 / 形状不对）⇒ 按普通图片显示，不猜帧数。
 */
describe("精灵图产物只露第 0 帧（ISSUE #6623）", () => {
  const spriteParams = { sprite: { columns: 4, fps: 12, frames: 8, loop: false } };

  it("params.sprite 在 ⇒ 封面进裁切外壳，放大到 4×2、位移落在第 0 格", () => {
    renderCard({ task: { ...task, cover: "http://x/sprite.png", params: spriteParams } });
    const clip = document.querySelector<HTMLElement>('[data-slot="sprite-card-cover"] > div');
    expect(clip).not.toBeNull();
    expect(clip?.style.width).toBe("400%");
    expect(clip?.style.height).toBe("200%");
    /* 第 0 帧 = 左上那一格：不位移。 */
    expect(clip?.style.transform).toBe("translate(-0%, -0%)");
  });

  it("没有 params.sprite（旧任务）⇒ 不裁切，按原图铺满", () => {
    renderCard({ task: { ...task, cover: "http://x/plain.png" } });
    expect(document.querySelector('[data-slot="sprite-card-cover"]')).toBeNull();
  });

  it("形状不对（帧数除不尽列数）⇒ 同样不裁切，不拿错帧数去切一张正常图", () => {
    renderCard({
      task: {
        ...task,
        cover: "http://x/odd.png",
        params: { sprite: { columns: 3, fps: 12, frames: 8, loop: false } },
      },
    });
    expect(document.querySelector('[data-slot="sprite-card-cover"]')).toBeNull();
  });
});
