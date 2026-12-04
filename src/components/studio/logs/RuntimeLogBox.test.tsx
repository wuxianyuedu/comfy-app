// @vitest-environment jsdom
/* 为何**不**留在 DOM 档默认的 happy-dom（这是本档的例外，口径见规范 §11.17）：
 * 与上面两条同因（base-ui 弹层的 `getAnimations` 时钟差异）：全屏查看是一个
 * 弹层，「退出全屏」之后它在 happy-dom 下不卸载 ⇒ `queryByRole("dialog")`
 * 非空；jsdom 下同一段代码同步卸载。
 */
/**
 * `RuntimeLogBox` 的交互契约（设置页三段 + 侧栏「ComfyUI」页共用）。三条用户反馈：小窗口要全屏
 * 查看（全屏里也能切换启动）；多次启动要按每次启动切换；服务重启后日志堆在同一文件（ISSUE #1326）
 * → 一次启动一份文件，列表截断时说明还有更早的。断言对齐可见行为，不锁样式类。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RuntimeLogController } from "./use-runtime-log-source";
import { RuntimeLogBox } from "./RuntimeLogBox";

const FILE_NAME = "comfyui-runtime.log";
const TITLE = `启动日志（${FILE_NAME}）`;

function controller(over: Partial<RuntimeLogController> = {}): RuntimeLogController {
  return {
    text: "[spawn] pid=1\n",
    segments: [{ text: "[spawn] pid=1\n" }],
    sessions: [
      {
        id: "comfyui-runtime-20260930-100741.log",
        title: "09-30 10:07:41",
        startedAt: new Date(2026, 8, 30, 10, 7, 41).getTime(),
        scope: "current",
        crashed: false,
      },
    ],
    sessionId: "comfyui-runtime-20260930-100741.log",
    truncated: false,
    windowed: false,
    total: 1,
    active: false,
    selectSession: vi.fn(),
    refresh: vi.fn(() => Promise.resolve()),
    ...over,
  };
}

function renderBox(log: RuntimeLogController) {
  return render(
    <RuntimeLogBox
      emptyHint="暂无日志 —— 点「启动 ComfyUI」后这里会实时输出"
      fileName={FILE_NAME}
      log={log}
    />,
  );
}

/**
 * 两次运行的可选项（**文案形态与端点 `formatRunLabel` 的输出逐字一致**）。
 * 视图直接渲染服务端给的 `title`，夹具必须按服务端那套写——手写「长得像」的字符串
 * 会在改口径时一起漂过去。
 */
function twoSessions(): RuntimeLogController["sessions"] {
  return [
    {
      id: "comfyui-runtime-20260930-100103.log",
      title: "09-30 10:01:03",
      startedAt: new Date(2026, 8, 30, 10, 1, 3).getTime(),
      scope: "current",
      crashed: false,
    },
    {
      id: "comfyui-runtime-20260930-100741.log",
      title: "09-30 10:07:41",
      startedAt: new Date(2026, 8, 30, 10, 7, 41).getTime(),
      scope: "current",
      crashed: false,
    },
  ];
}

afterEach(cleanup);

describe("RuntimeLogBox", () => {
  it("只有一次运行时不给下拉（选不出别的东西的下拉只是噪声）", () => {
    renderBox(controller());
    expect(screen.queryByLabelText("切换要查看的启动")).toBeNull();
  });

  it("多次启动时下拉列出每份的时刻，切换回传那一份的文件名", async () => {
    const user = userEvent.setup();
    const log = controller({
      sessions: twoSessions(),
      sessionId: "comfyui-runtime-20260930-100741.log",
    });
    renderBox(log);

    /* P76 之后这里不再是原生 `<select>`（裸 select 已被判据拦下），而是 `ui/select-menu`
     * 的 combobox：当前值在触发器可见文字里，选项要点开才在 DOM 里。定位改读 combobox
     * 可见文字 + 弹层 `role="option"`；选项要点完整指针序列（Base UI 的提交挂在指针抬起上）。 */
    const trigger = screen.getByLabelText("切换要查看的启动");
    expect(trigger.textContent).toContain("09-30 10:07:41");

    /* 选项是**异步挂载**的：Base UI 的弹层走 portal，`user.click` 落下时它还没
     * 进 DOM。同步 `getAllByRole` 在空载的事件循环里恰好来得及，CPU 被并行用例
     * 抢满时就查不到（实测红在 `Unable to find an accessible element with the
     * role "option"`）—— 这里要的是「等到它出现」，不是「再快一点」。 */
    await user.click(trigger);
    const labels = (await screen.findAllByRole("option")).map((option) => option.textContent);
    expect(labels).toEqual(["09-30 10:01:03", "09-30 10:07:41"]);

    const first = (await screen.findAllByRole("option")).find((option) =>
      option.textContent?.startsWith("09-30 10:01:03"),
    );
    if (!first) {
      throw new Error("弹层里没有 10:01:03 那一档启动");
    }
    await user.click(first);
    expect(log.selectSession).toHaveBeenCalledWith("comfyui-runtime-20260930-100103.log");
  });

  it("刷新按钮触发 refresh", () => {
    const log = controller();
    renderBox(log);
    fireEvent.click(screen.getByText("刷新"));
    expect(log.refresh).toHaveBeenCalledTimes(1);
  });

  it("正文为空时显示分区自己的空态引导", () => {
    renderBox(controller({ text: "", segments: [] }));
    expect(screen.getByText("暂无日志 —— 点「启动 ComfyUI」后这里会实时输出")).toBeTruthy();
  });

  it("正文被截断时给出可见说明（不让用户以为日志本来就长这样）", () => {
    renderBox(controller({ truncated: true, windowed: true }));
    expect(screen.getByText("该次启动的输出过长，只显示最近一段。")).toBeTruthy();
  });

  it("列表被上限截断时说明「还有更早的几次」", () => {
    /* 一次启动一份文件之后同一天可能攒几十份（服务被反复重启），下拉列不完。
     * 不说出来的后果是用户以为「这个服务只启动过这些次」—— 而界面上看不出任何
     * 异常（硬规则 4：失败路径必须有用户可见出口）。 */
    renderBox(controller({ sessions: twoSessions(), total: 12 }));
    expect(screen.getByText("该服务一共启动过 12 次，下拉只列最近 2 次。")).toBeTruthy();
  });

  it("全屏查看：铺满内容区的面板里带同一个下拉，退出后回到小窗口", () => {
    const log = controller({
      sessions: twoSessions(),
      sessionId: "comfyui-runtime-20260930-100741.log",
    });
    renderBox(log);

    fireEvent.click(screen.getByLabelText("全屏查看"));
    const panel = screen.getByRole("dialog");
    expect(panel.getAttribute("aria-labelledby")).toBeTruthy();
    /* 全屏里仍有会话下拉（用户反馈第 2 条的落点）与小窗口的正文 */
    expect(screen.getAllByLabelText("切换要查看的启动")).toHaveLength(1);
    expect(screen.getByText("[spawn] pid=1")).toBeTruthy();
    /* 小窗口整块被替换掉，因此不再有「全屏查看」按钮 */
    expect(screen.queryByLabelText("全屏查看")).toBeNull();

    fireEvent.click(screen.getByLabelText("退出全屏"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByLabelText("全屏查看")).toBeTruthy();
  });

  it("点击弹窗外（窗口标题栏）不关闭全屏视图：只能由退出按钮或 Esc 关", () => {
    // 全屏视图铺满标题行下方后，弹窗外唯一可点的就是标题栏；用户点标题栏
    // （想拖动窗口）把全屏视图整个关掉是用户实测反馈，这里钉住不回归。
    renderBox(
      controller({
        sessions: twoSessions(),
        sessionId: "comfyui-runtime-20260930-100741.log",
      }),
    );
    fireEvent.click(screen.getByLabelText("全屏查看"));
    expect(screen.getByRole("dialog")).toBeTruthy();

    fireEvent.pointerDown(document.body);
    fireEvent.pointerUp(document.body);
    fireEvent.click(document.body);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("启动进行中显示「跟随中」徽标", () => {
    renderBox(controller({ active: true }));
    expect(screen.getByText("跟随中")).toBeTruthy();
    expect(screen.getByText(TITLE)).toBeTruthy();
  });

  it("行首流前缀不再显示：正文直接可读，也不再有无穷尽的 [out]/[err] 释义（#4699）", () => {
    const log = controller({
      text: "[err] [INFO] boot\n[out] ready\n",
      segments: [{ text: "[err] [INFO] boot\n[out] ready\n" }],
    });
    renderBox(log);
    /* 流前缀剥掉：INFO 走 stderr 是常态，[err] 满屏只会让人以为在报错。 */
    expect(screen.getByText(/\[INFO\] boot/)).toBeTruthy();
    expect(screen.getByText(/ready/)).toBeTruthy();
    expect(screen.queryByText(/\[err\]/)).toBeNull();
    expect(screen.queryByText(/\[out\]/)).toBeNull();
    /* 旧的常驻释义随前缀一起退场。 */
    expect(screen.queryByText(/表示标准输出 \/ 标准错误流/)).toBeNull();
  });

  it("时间戳默认显示；点「隐藏时间戳」后逐行剥掉、再点恢复（小窗口与全屏共用同一状态）", () => {
    const log = controller({
      text: "2026-11-17 16:28:42 [err] [INFO] first\n2026-11-17 16:28:43 [out] second\n",
      segments: [
        { text: "2026-11-17 16:28:42 [err] [INFO] first\n2026-11-17 16:28:43 [out] second\n" },
      ],
    });
    renderBox(log);

    /* 默认显示原文时间戳（流前缀已剥，见上一条）。 */
    expect(screen.getByText(/2026-11-17 16:28:42 \[INFO\] first/)).toBeTruthy();

    /* 开关态由可见文案与 aria-label 给出（不在视图手写 aria-pressed，P77）。 */
    const hide = screen.getByLabelText("隐藏时间戳");
    /* 行头动作是独立按钮，必须保持 24px 触控目标（#5965）。 */
    expect(hide.className).toContain("h-6");
    expect(hide.className).not.toContain("h-auto");
    expect(screen.getByRole("button", { name: "刷新" }).className).toContain("h-6");
    expect(hide.textContent).toContain("隐藏时间");
    fireEvent.click(hide);

    expect(screen.queryByText(/2026-11-17 16:28:42/)).toBeNull();
    expect(screen.getByText(/\[INFO\] first/)).toBeTruthy();
    expect(screen.getByText(TITLE)).toBeTruthy();

    /* 开关状态在小窗口与全屏之间共享：进全屏仍是隐藏态。 */
    fireEvent.click(screen.getByLabelText("全屏查看"));
    expect(screen.getByLabelText("显示时间戳")).toBeTruthy();
    expect(screen.queryByText(/2026-11-17 16:28:42/)).toBeNull();
    expect(screen.getByText(/\[INFO\] first/)).toBeTruthy();

    fireEvent.click(screen.getByLabelText("显示时间戳"));
    expect(screen.getByText(/2026-11-17 16:28:42 \[INFO\] first/)).toBeTruthy();
  });
});
