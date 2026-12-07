// 状态栏视图的可见行为：断言用户能看到什么，不断言内部 state/hook 调用细节
// （规范 11.2 行为测试优先）。依赖 useComfyReadiness（指标）/ useDevServerStatus
// （应用服务那一格）/ useFps（FPS 归属）/ useSchemaSyncStatus
// （两个周期源），逐个换桩。

import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { BrowserStatusBar } from "./BrowserStatusBar";
import { TooltipProvider } from "~/components/ui/tooltip";

import type { ComfyStatusViewModel } from "./hooks/use-comfy-readiness";
import type * as FpsModule from "./hooks/use-fps";
import type * as SchemaSyncModule from "./hooks/use-schema-sync-status";
import type { DevServerStatusViewModel } from "./hooks/use-dev-server-status";

const readinessMock = vi.hoisted(() => vi.fn());
const fpsMock = vi.hoisted(() => vi.fn());
const schemaSyncMock = vi.hoisted(() =>
  vi.fn<() => SchemaSyncModule.SchemaSyncStatus>(() => ({
    phase: "ready",
    detail: null,
    canPush: false,
  })),
);
/* 日志面板的计数可改：错误数 > 0 时按钮会出现数字徽标（#6181 的可访问名判据）。 */
const logState = vi.hoisted(() => ({ error: 0, isOpen: false }));

vi.mock("./hooks/use-comfy-readiness", () => ({
  useComfyReadiness: readinessMock,
}));
vi.mock("./hooks/use-fps", async (importOriginal) => {
  const actual = await importOriginal<typeof FpsModule>();
  return { ...actual, useFps: fpsMock };
});
/* 状态栏还挂着 schema 同步周期源（有专用用例），这里换桩 ——
 * 不换则每条用例都真发请求，撞 `localhost:3000` 的 ECONNREFUSED，并在拆窗
 * 时把这些在飞请求打成 AbortError 噪声（ISSUE #2458：噪声来自别的文件）。 */
vi.mock("./hooks/use-schema-sync-status", async (importOriginal) => {
  const actual = await importOriginal<typeof SchemaSyncModule>();
  return {
    ...actual,
    useSchemaSyncStatus: schemaSyncMock,
  };
});
// 状态栏需要 LogProvider 上下文；这里只关心指标项，换成透传壳。
vi.mock("./logs/LogProvider", () => ({
  useLogPanel: <T,>(
    selector: (state: { counts: { error: number }; isOpen: boolean; toggleOpen: () => void }) => T,
  ) => selector({ isOpen: logState.isOpen, counts: { error: logState.error }, toggleOpen: noop }),
}));
// 应用服务那一格的 controller 换成桩：判据本身在 ~/lib/dev-server-status
// 有独立用例，这里只断言「状态栏把状态渲染成用户看得见的文案与色调」。
/* 桩的返回形状写进 `vi.hoisted` 的泛型里（`fn<…>`）：`vi.fn()` 缺省参数是
 * `any`，外壳那一层要读它的一格，读出来才有类型。 */
const devServerMock = vi.hoisted(() =>
  vi.fn<(over?: Partial<DevServerStatusViewModel>) => DevServerStatusViewModel>(),
);
vi.mock("./hooks/use-dev-server-status", () => ({
  useDevServerStatus: devServerMock,
}));
// 「断开 / 启动」记进消息中心那条接线也换桩：它会真的去打
// `/api/dev/last-exit`，而这份用例关心的是状态栏那一格的渲染（那个 hook 有
// 自己的用例，见 message-center/hooks/use-app-service-message-log.test.ts）。
vi.mock("~/components/message-center/hooks/use-app-service-message-log", () => ({
  /* 桩函数带一句说明而不是空函数体（`no-empty-function`）：空桩看不出「这里是
   * 有意不做」，将来若有人忘了换桩，那条静默的网络调用更难查。 */
  useAppServiceMessageLog: () => {
    /* 消息记录不在这份用例的断言面里（它有独立用例） */
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/workspace" }));
// 反馈按钮自带 controller（ToastProvider / TRPCProvider 上下文），有独立用例；
// 这份用例只断言状态栏第 1~3 区的指标与可访问名，把它换成透传壳，避免每条
// 用例都被迫补一整套应用接线（与上面 LogProvider / 消息中心换桩同一口径）。
vi.mock("~/components/feedback/FeedbackButton", () => ({
  FeedbackButton: () => {
    /* 反馈按钮不在本用例的断言面里 */
  },
}));
// 地址栏复制（ISSUE #4810）的失败出口走 toast：换桩收住调用，断言「失败有可见
// 报错」而不真起 ToastProvider（成功路径的「已复制」闪现不经过它）。
const toastError = vi.hoisted(() => vi.fn());
vi.mock("~/components/studio/ToastProvider", () => ({
  useToast: () => ({
    toast: vi.fn(),
    success: vi.fn(),
    error: toastError,
    info: vi.fn(),
    loading: vi.fn(),
    update: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

function noop() {
  /* 测试桩：仅为满足 LogProvider 上下文的最小形状 */
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  logState.error = 0;
  logState.isOpen = false;
});

const GIB = 1024 * 1024 * 1024;

function viewModel(over: Partial<ComfyStatusViewModel> = {}): ComfyStatusViewModel {
  const online = over.online ?? true;
  return {
    stats: null,
    online,
    connecting: false,
    stale: false,
    cpuPct: 32,
    cudaVram: { used: 2 * GIB, total: 8 * GIB, pct: 25 },
    smiVram: null,
    ram: { used: 16 * GIB, total: 32 * GIB, pct: 50 },
    degradedNote: null,
    ...over,
  };
}

function devServer(over: Partial<DevServerStatusViewModel> = {}): DevServerStatusViewModel {
  return {
    state: "online",
    label: "应用服务运行中",
    title: "应用服务（dev server）在线：页面查询、保存与任务提交都走它",
    lastRestartAt: null,
    exitNotice: null,
    lastExitAt: null,
    /* 状态栏自己不画它，但消息中心「已启动 / 已恢复」那条记录靠它判边沿；
     * 夹具不给真值的话，接线会安静地退化成「永不记录」。 */
    processIsNew: true,
    /* 当前是哪一次启动：消息中心按它把历史消息分成「每一次启动」一组。
     * 夹具不给的话分组退化成「未标记启动」—— 接线看着照跑，只是分不了批。 */
    currentRunId: "a1b2c3",
    /* 停表那一段（这一拍之前没人在探测的毫秒数）。夹具给 0 = 每一拍都在探，
     * 于是恢复那条不会多出一行「没有探测」的标注。 */
    unprobedMs: 0,
    /* 运行目录那一格（ISSUE #5683）：默认给 null = standalone 分发 / 还没探到，
     * 整格不渲染。开发检出的那一条由下面的专项用例显式给值。 */
    checkout: null,
    /* 探活端点应答原文（ISSUE #5879）：状态栏据此把「这个进程是开发检出还是
     * 分发产物」写回根布局那份 `AppRuntimeProvider`。这一层不画它，给 null 即可。 */
    probePayload: null,
    ...over,
  };
}

function renderBar(
  vm: ComfyStatusViewModel,
  fps: number | null = 60,
  server: DevServerStatusViewModel = devServer(),
) {
  readinessMock.mockReturnValue(vm);
  fpsMock.mockReturnValue(fps);
  devServerMock.mockReturnValue(server);
  /* `Hint` 的浮层要 `TooltipProvider`（应用里挂在根布局 `app/layout` 上），否则
   * 悬停不弹浮层 —— 包一层即等价。 */
  return render(
    <TooltipProvider delay={0}>
      <BrowserStatusBar />
    </TooltipProvider>,
  );
}

describe("BrowserStatusBar 资源指标已迁出", () => {
  it("状态栏不再渲染显存 / 内存资源区（迁到执行总控悬浮面板）", () => {
    renderBar(viewModel({ smiVram: { used: 3 * GIB, total: 12 * GIB, pct: 25 } }));

    expect(screen.queryByText("显存")).toBeNull();
    expect(screen.queryByText("显存·ComfyUI")).toBeNull();
    expect(screen.queryByText("内存")).toBeNull();
    expect(screen.queryByText("ComfyUI 未运行，显存/内存暂不可用")).toBeNull();
  });

  it("那一格显示的是应用服务状态，而不是 ComfyUI 连接态", () => {
    renderBar(viewModel());

    expect(screen.getByLabelText("应用服务运行中")).toBeInTheDocument();
    expect(screen.queryByText("已就绪")).toBeNull();
  });

  it("应用服务断开：以告警色显示「已断开」，用户能区分于 ComfyUI 离线", () => {
    renderBar(
      viewModel(),
      60,
      devServer({
        state: "offline",
        label: "应用服务已断开",
        title: "应用服务（dev server）当前不可达：页面里的查询与保存都会失败",
      }),
    );

    const cell = screen.getByLabelText("应用服务已断开");
    expect(cell).toBeInTheDocument();
    expect(cell.dataset.devServer).toBe("offline");
  });

  it("应用服务刚重启：显示「已重启」并带出真正重启时刻", () => {
    renderBar(
      viewModel(),
      60,
      devServer({
        state: "online",
        label: "应用服务已重启",
        lastRestartAt: new Date("2026-09-12T08:30:00").getTime(),
      }),
    );

    expect(screen.getByLabelText("应用服务已重启")).toBeInTheDocument();
    expect(screen.getByText(/08:30:00/)).toBeInTheDocument();
  });

  it("断开且原因已知：把原因作为**可见文字**摆出来，而不是只挂在 hover 上（ISSUE #1692）", async () => {
    const user = userEvent.setup();
    /* 悬停不是可发现的动作：用户盯着「已断开」四个字，唯一想问的就是为什么。
     * 状态栏那一格窄，只放「为什么」这一句，完整三句（为什么 / 这一次的具体
     * 退出事实 / 现在做什么）在 <Hint> 里。 */
    renderBar(
      viewModel(),
      60,
      devServer({
        state: "offline",
        label: "应用服务已断开",
        title: "本地服务自身退出了。服务被 SIGKILL 结束。看 log/nextjs/ 下最新一份输出。",
        exitNotice: {
          why: "本地服务自身退出了（编译失败 / 端口被占 / pnpm 异常都会这样）",
          detail:
            "服务被 SIGKILL 结束：被强制结束（内存不足被系统结束、或任务管理器结束进程都会这样）",
          action: "看 log/nextjs/ 下最新一份输出；重新启动一次通常即可恢复",
        },
      }),
    );

    // 可见：不只是 <Hint> 里有（断开那一格的可见句子本身必须存在）。
    const visible = screen.getByText(/本地服务自身退出了/);
    expect(visible).toBeInTheDocument();
    /* 完整三句挂在 <Hint> 上：原生 title= 撤干净，悬停能看全三句（为什么 / 退出事实 / 做什么）。 */
    expect(visible).not.toHaveAttribute("title");
    await user.hover(visible);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toBeInTheDocument();
    });
    const popup = document.querySelector('[data-slot="tooltip-content"]');
    expect(popup?.textContent).toContain("SIGKILL");
    expect(popup?.textContent).toContain("重新启动一次");
  });

  it("没有原因可讲时不占位（不摆一句「原因未知」的噪声）", () => {
    renderBar(
      viewModel(),
      60,
      devServer({
        state: "offline",
        label: "应用服务已断开",
        title: "应用服务不可达：页面里的查询与保存都会失败。",
        exitNotice: null,
      }),
    );
    expect(screen.queryByText(/未知/)).toBeNull();
  });

  it("FPS 归属：状态栏渲染实时帧率（画布内已无 FpsMeter）", async () => {
    const user = userEvent.setup();
    renderBar(viewModel(), 60);
    expect(screen.getByText("FPS")).toBeInTheDocument();
    expect(screen.getByText("60")).toBeInTheDocument();
    /* 原生 title= 撤干净：帧率口径说明走 <Hint>。 */
    expect(screen.getByText("FPS")).not.toHaveAttribute("title");
    await user.hover(screen.getByText("FPS"));
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toBeInTheDocument();
    });
    expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toContain(
      "全应用实时帧率",
    );
  });
});

describe("BrowserStatusBar 纯图标按钮的可访问名", () => {
  /**
   * 日志面板入口只有图标，没有可见文字。缺 `accessibleName` 时它既无 `aria-label`
   * 也无 `title`：读屏用户点到匿名按钮，自动化只能等一个不存在的 `title`（`locator.click`
   * 无独立超时，会耗满用例预算）。`ui/hint` 的契约：纯图标按钮传 accessibleName，由它写成子元素 aria-label。
   */
  it("日志面板入口的提示文案同时是它的可访问名", () => {
    renderBar(viewModel());

    const trigger = screen.getByRole("button", { name: /^日志面板/ });
    expect(trigger).toBeInTheDocument();
    /* 名字由 aria-label 给（可见文字仍为空）：换成只写 title 就守不住读屏这条路。 */
    expect(trigger.getAttribute("aria-label")).toMatch(/^日志面板/);
    expect(trigger.getAttribute("aria-label")).not.toContain("条错误");
  });

  it("错误数 > 0 时可见计数徽标进入可访问名（#6181）", () => {
    logState.error = 6;
    renderBar(viewModel());

    const trigger = screen.getByRole("button", { name: /日志面板 \(关\)，6 条错误/ });
    expect(trigger).toBeInTheDocument();
    /* 徽标「6」是这颗按钮唯一可见的文字：名字必须包含它，否则 Label in Name 不成立
     * （axe label-content-name-mismatch）。 */
    expect(trigger.textContent).toContain("6");
  });
});

describe("BrowserStatusBar 地址栏复制（ISSUE #4810）", () => {
  /** happy-dom 的 navigator.clipboard 不可靠：在原对象上补一个可断言的桩。
   * `impl` 同步决定成败（抛错 = 拒绝写入），包一层 Promise 让 `copyText`
   * 的 await 照常工作。 */
  function stubClipboard(impl: (text: string) => void) {
    const writeText = vi.fn((text: string) => {
      return Promise.resolve().then(() => {
        impl(text);
      });
    });
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    return writeText;
  }

  it("点击地址区：把点击那一刻的完整地址写进剪贴板，并把「安全」闪成「已复制」", async () => {
    const user = userEvent.setup();
    const writeText = stubClipboard(() => {
      /* 成功路径：写入调用本身即成功，无需额外动作 */
    });
    renderBar(viewModel());

    await user.click(screen.getByRole("button", { name: /安全/ }));

    /* 等 DOM（「已复制」亮起）用 waitFor + jest-dom 匹配器（§11.14.3 的正当形态）；
     * 写入断言放在亮起之后：闪现只在 onSuccess 里发生，能亮就说明写入已发生。 */
    await waitFor(() => {
      expect(screen.getByText("已复制")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /已复制.*localhost/ })).toBeInTheDocument();
    });
    expect(writeText).toHaveBeenCalledWith(window.location.href);
  });

  it("复制失败：给可见报错（toast），不亮「已复制」", async () => {
    const user = userEvent.setup();
    stubClipboard(() => {
      throw new Error("denied");
    });
    /* 剪贴板拒绝后会走 execCommand 兜底：一并判死，钉住「失败」这一支。 */
    Object.defineProperty(document, "execCommand", {
      value: vi.fn(() => false),
      configurable: true,
    });
    renderBar(viewModel());

    await user.click(screen.getByRole("button", { name: /安全/ }));

    /* 等的是「报错调用到了」这个值：按 §11.14.3 用 expect.poll，不越界到 waitFor。 */
    await expect
      .poll(() => toastError.mock.calls.length, { message: "复制失败要有可见报错" })
      .toBeGreaterThan(0);
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining("复制失败"));
    expect(screen.queryByText("已复制")).toBeNull();
  });
});

describe("BrowserStatusBar 地址区字号与锁图标尺寸（ISSUE #4883）", () => {
  /** 地址区是记号档、不是正文：Button 基类是 text-sm(14px)，必须显式覆盖到 micro 档，
   * 否则同一状态栏里左大右小。锁图标同理 —— Button 基类给无 size- 类的 svg 兜底
   * size-4(16px)，size 属性敌不过 CSS，必须带 size- 类才真正落档。 */
  it("地址区文字用 text-3xs、锁图标用 size-[10px]，不落回 Button 的 text-sm / size-4 兜底", () => {
    renderBar(viewModel());

    const addressButton = screen.getByRole("button", { name: /安全/ });
    expect(addressButton).toHaveClass("text-3xs");
    expect(addressButton).not.toHaveClass("text-sm");

    const lock = addressButton.querySelector("svg");
    expect(lock).not.toBeNull();
    /* 关键是带 size- 类：Button 基类只兜底「无 size- 类的 svg」，带上它就避开 size-4。 */
    expect(lock).toHaveClass("size-2.5");
  });
});

describe("BrowserStatusBar 运行目录（ISSUE #5683）", () => {
  /* 同时开多个实例（不同检出 / worktree）时，状态栏最左那一格说明「这个窗口跑的是
   * 哪份代码」：显示目录名、悬停给完整路径、点击复制。standalone 分发整格不画。 */
  it("开发检出：显示目录名，点击把完整路径写进剪贴板", async () => {
    const user = userEvent.setup();
    const written: string[] = [];
    Object.defineProperty(window.navigator, "clipboard", {
      value: {
        writeText: vi.fn((text: string) => {
          written.push(text);
          return Promise.resolve();
        }),
      },
      configurable: true,
    });
    renderBar(
      viewModel(),
      60,
      devServer({
        checkout: {
          name: "comfy-app-t3-branch1",
          root: String.raw`G:\ComfyAPP\comfy-app-t3-branch1`,
        },
      }),
    );

    const cell = screen.getByRole("button", { name: /目录.*comfy-app-t3-branch1/ });
    await user.click(cell);

    /* 复制是异步的（`useCopyFeedback` 内部 await），等的是**值**不是 DOM ⇒ `expect.poll`（§11.14.3）。 */
    await expect.poll(() => written).toEqual([String.raw`G:\ComfyAPP\comfy-app-t3-branch1`]);
  });

  it("standalone 分发（checkout 为 null）：整格不渲染，不留半截标签", () => {
    renderBar(viewModel(), 60, devServer({ checkout: null }));

    expect(screen.queryByRole("button", { name: /目录/ })).toBeNull();
    expect(screen.queryByText("目录")).toBeNull();
  });
});

describe("BrowserStatusBar 可点目标命中区 ≥24px（#6154）", () => {
  it("目录 / 安全地址 / 系统消息 / 日志都有 min-h-6", () => {
    renderBar(
      viewModel(),
      60,
      devServer({
        checkout: {
          name: "comfy-app-t3-branch1",
          root: String.raw`G:\ComfyAPP\comfy-app-t3-branch1`,
        },
      }),
    );

    for (const name of [/目录.*comfy-app-t3-branch1/, /安全/, /系统消息/, /日志面板/]) {
      const target = screen.getByRole("button", { name });
      expect(target.className, `${String(name)} 的命中区低于 24px`).toContain("min-h-6");
    }
  });

  it("数据库结构两种可点形态（立即同步 / 已同步刷新）都有 min-h-6", () => {
    schemaSyncMock.mockReturnValue({ phase: "stale", detail: null, canPush: true });
    renderBar(viewModel(), 60, devServer());
    expect(
      screen.getByRole("button", { name: /数据库结构过期.*点击同步/ }).className,
      "数据库结构过期的同步按钮命中区低于 24px",
    ).toContain("min-h-6");
    cleanup();

    schemaSyncMock.mockReturnValue({ phase: "synced", detail: null, canPush: true });
    renderBar(viewModel(), 60, devServer());
    expect(
      screen.getByRole("button", { name: /数据库已同步.*点此刷新/ }).className,
      "数据库已同步的刷新按钮命中区低于 24px",
    ).toContain("min-h-6");
  });

  it("点「点击同步」的确认弹窗说明会先尝试保数据（#6156）", async () => {
    schemaSyncMock.mockReturnValue({ phase: "stale", detail: null, canPush: true });
    renderBar(viewModel(), 60, devServer());
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /数据库结构过期.*点击同步/ }));
    expect(await screen.findByText(/同步会先尝试保数据/)).toBeTruthy();
    expect(screen.getByText(/若变更确实包含删列/)).toBeTruthy();
  });

  /* 反馈按钮在本用例里被全局桩（见文件头），读源码钉同一个形态；它的点击行为
   * 有 FeedbackDialog 的独立用例。 */
  it("反馈按钮源码带 min-h-6", () => {
    const feedback = readFileSync("src/components/feedback/FeedbackButton.tsx", "utf8");
    expect(feedback).toContain("min-h-6");
  });
});
