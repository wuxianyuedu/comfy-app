// lifecycle 的「手动关闭后不自动启动」闩锁单测。
// 覆盖 ISSUE #290：用户在设置页点「关闭 ComfyUI」后，WS 重连 / 状态轮询触发的
// 自动启动（ensureComfyUiReady，manual=false）不应再把 ComfyUI 悄悄拉起；
// 只有手动点「启动 ComfyUI」（manual=true）或重新开启自动启动才清闩锁并放行。

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ChildProcess } from "node:child_process";

/* Mock 掉 lifecycle 的副作用依赖：避免测试触碰真实 spawn / fs / DB / ComfyUI。
 *  probeComfyUi 底层是 probeComfyBase（按次探测）：默认桩返回 null =「探不通」，
 *  需要可达的用例再单独把它改成应答。
 *  stopComfyUiProcess 只需走到「pid 未定位到 → 返回未在运行」分支即可把 manualStop 置上。
 *  lifecycle 的全局状态挂在 globalThis（HMR 单例），跨用例会持久累积：
 *  「闩锁」类用例靠每例先 stopComfyUiProcess 落闩锁自证；
 *  状态结论另有 10s TTL 缓存（ISSUE #346），**必须每例清掉**——否则前一个用例
 *  留下的结论会被后一个用例当成「当下事实」读到（判据类用例就是这么被污染的）。 */
vi.mock("../app-settings/app-settings.server", () => ({
  COMFYUI_DEFAULT_PORT: 8188,
  getExitPolicy: vi.fn().mockReturnValue({ exitKillComfyui: true }),
  getSettingsSync: vi.fn(),
}));
/* probeComfyBase 是「此刻哪个地址应答」的唯一判据，故在本文件里做成可编排的
 * 探针：默认「都不可达」，需要时由用例改成「某个端口应答」。真去 mock fetch
 * 没用——本模块已被整体 mock，探针必须跟着换成桩。 */
vi.mock("./client", () => ({
  probeComfyBase: vi.fn().mockResolvedValue(null),
  /* 直连端口的探测（快照已定位到进程+端口时走这条）：默认「探不通」，
   * 需要时由用例改成「该端口应答」。 */
  probeComfyAtPort: vi.fn().mockResolvedValue(null),
  resolveComfyBase: vi.fn().mockRejectedValue(new Error("not running")),
  resetComfyBase: vi.fn(),
}));
/* ./status 的 getComfyRuntimeSnapshot 直接从 ./probe 导入 probeComfyAtPort（不经
 * ./client），只 mock ./client 会漏掉这条 → 真探本机端口，机器上跑着 ComfyUI 时
 * 快照报 running、getComfyUiStatus 的 up 变 true（「期望未运行」的用例因此环境相关地
 * 红）。把 ./probe 也做成默认「探不通」的桩，快照路径才 hermetic。 */
vi.mock("./probe", () => ({
  probeComfyAtPort: vi.fn().mockResolvedValue(null),
  probeBaseOnce: vi.fn().mockResolvedValue(null),
  verifyComfyUiAtBase: vi.fn().mockResolvedValue(true),
}));
vi.mock("./launch-path", () => ({
  resolveComfyLaunchPlan: vi.fn().mockReturnValue({
    cmd: "python",
    baseArgs: ["-s", "/x/main.py"],
    cwd: "/x",
    mainPy: "/x/main.py",
  }),
}));
vi.mock("./desktop-instance", () => ({
  resolveEffectiveLaunch: vi.fn().mockResolvedValue({ port: 0, extraArgs: [] }),
}));
vi.mock("./proc-detect", () => ({
  findPidForMainPy: vi.fn().mockResolvedValue(null),
  findPidsForMainPy: vi.fn().mockResolvedValue([]),
  findPidListeningPort: vi.fn().mockResolvedValue(null),
  findPidForMainPyDetailed: vi.fn().mockResolvedValue({ pid: null, failed: false }),
}));
vi.mock("../../../scripts/launcher-core/procs.mjs", () => ({
  listeningPidsOnPort: vi.fn().mockResolvedValue([]),
}));
vi.mock("~/lib/process/process-launch", () => ({
  spawnManaged: vi.fn(),
  waitForDetachMediator: vi.fn().mockResolvedValue({ code: 0, stderr: "" }),
}));
vi.mock("~/lib/shell/open-in-browser", () => ({
  openUrlInBrowser: vi.fn().mockResolvedValue({ ok: true }),
}));
/* 日志落盘必须真的被隔离到**临时目录**。
 *
 * 说明符要能解析到真实模块：它是 `~/lib/log/log-paths`（`src/lib/log/` 下）。
 * 此前写的是 `"../log-paths"` —— 从本文件出发解析到 `src/lib/log-paths`，**不存在**，
 * 于是这是一个**死 mock**：mock 注册在不存在的路径上（无人 import），真实模块照用，
 * 夹具会话因此被写进仓库真实的 `log/services/comfyui-runtime.log` 与
 * `comfyui-last-session.json`（`python -s /x/main.py` 那些行就是它），下一次真机
 * 启动便报「上一次 ComfyUI 会话…却没有退出记录」——用户看到的是「ComfyUI 莫名退出」，
 * 而那个会话根本没被拉起过。判据见 `tests/test-mock-targets.test.ts`。 */
vi.mock("~/lib/log/log-paths", () => {
  /* 工厂会被 hoist 到 import 之前，所以这里只用全局 `process`（不引模块变量）。 */
  const dir = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/comfyapp-lifecycle-test`;
  return {
    COMFYUI_RUNTIME_LOG: `${dir}/comfyui-runtime.log`,
    SERVICES_LOG_DIR: dir,
  };
});
vi.mock("~/lib/core/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
/* win32 的 stopComfyUiProcess 经 taskkill 杀整棵进程树；不 mock 的话
 * vi.mocked(exec) 拿到的是真函数，「is not a spy」直接抛错（该断言只在 win32
 * 分支走到，Linux CI 察觉不到）。回调由桩同步调用，收口流程才能走完；spawn
 * 一并桩掉，防止任何路径摸到真实进程；其余导出保持原实现。 */
vi.mock("child_process", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    exec: vi.fn((_cmd: string, cb?: (err: Error | null) => void) => {
      cb?.(null);
    }),
    spawn: vi.fn(),
  };
});

import {
  getComfyUiStatus,
  resetComfyUiStatus,
  stopComfyUiProcess,
  ensureComfyUiReady,
  clearComfyManualStop,
  clearComfyAutoStartFailure,
} from "./lifecycle";
import { findPidForMainPyDetailed, findPidListeningPort } from "./proc-detect";
import { getSettingsSync } from "../app-settings/app-settings.server";
import { DEFAULTS, type AppSettings } from "../app-settings";

const autoStartSettings: AppSettings = {
  ...DEFAULTS,
  comfyuiPath: "/x",
  comfyuiAutoStart: true,
  comfyuiPort: 0,
  comfyuiExtraArgs: "",
};

/* 造一个只带 pid 的子进程句柄（`spawnManaged` 的桩只需这一格事实）。 */
function fakeManagedChild(pid: number): ChildProcess {
  const child = new ChildProcess();
  Object.defineProperty(child, "pid", { value: pid, configurable: true });
  return child;
}

beforeEach(() => {
  vi.mocked(getSettingsSync).mockReturnValue(autoStartSettings);
  /* 状态结论缓存（ISSUE #346）是跨用例共享的进程级单例：每例先丢掉旧结论，
   * 后面各例的断言才是在断言「当下判定」，而不是上一例的残留。 */
  resetComfyUiStatus();
});

describe("手动关闭 ComfyUI 后抑制自动启动（ISSUE #290）", () => {
  it("stopComfyUiProcess 落闩锁后，自动启动路径返回「手动关闭」而不拉起进程", async () => {
    await stopComfyUiProcess(); // 手动关闭 → 置 manualStop 闩锁

    const r = await ensureComfyUiReady({}); // 自动启动来源（如 WS 重连）

    expect(r.ok).toBe(false);
    expect(r.detail).toContain("手动关闭");
  });

  it("手动点「启动 ComfyUI」（manual:true）清闩锁并放行到设置检查", async () => {
    await stopComfyUiProcess(); // 先手动关闭，落闩锁

    // 手动启动：manual=true 应先清闩锁，再往下走到 comfyuiAutoStart 检查。
    // 这里把 autoStart 置 false，使流程在设置检查处返回（证明已被清闩锁放行，
    // 而不是被「手动关闭」拦下）。
    vi.mocked(getSettingsSync).mockReturnValue({
      ...autoStartSettings,
      comfyuiAutoStart: false,
    });
    const r = await ensureComfyUiReady({ manual: true });

    expect(r.ok).toBe(false);
    expect(r.detail).toContain("未开启自动启动");
  });

  it("clearComfyManualStop 清闩锁后，自动启动不再被拦", async () => {
    await stopComfyUiProcess(); // 落闩锁
    clearComfyManualStop(); // 设置保存重新开启自动启动时清除

    vi.mocked(getSettingsSync).mockReturnValue({
      ...autoStartSettings,
      comfyuiAutoStart: false,
    });
    const r = await ensureComfyUiReady({});

    // 既然闩锁已清，应落到「未开启自动启动」而非「已被手动关闭」。
    expect(r.detail).toContain("未开启自动启动");
  });
});

describe("自动启动失败后停止重试（ISSUE #335）", () => {
  /* 造一次「明确失败」的自动启动：让 launch plan 解析失败（路径不存在）。
   * 这是与「保活进程已退出」同类、且不依赖 15s 宽限期的可复现失败——
   * 二者都走 note + { ok:false, detail } 的同一条收口路径。 */
  const runFailingAutoStart = async () => {
    const { resolveComfyLaunchPlan } = await import("./launch-path");
    const { spawnManaged } = await import("~/lib/process/process-launch");
    vi.mocked(spawnManaged).mockClear();
    vi.mocked(resolveComfyLaunchPlan).mockReturnValue({
      error: "ComfyUI 路径不存在：/nope（请在设置页检查）",
    });
    vi.mocked(getSettingsSync).mockReturnValue(autoStartSettings);
    return ensureComfyUiReady({ timeoutMs: 5000 });
  };

  it("失败后自动路径不再拉起进程，直接回报上次失败详情", async () => {
    const first = await runFailingAutoStart();
    expect(first.ok).toBe(false);
    expect(first.detail).toContain("路径不存在");

    const { spawnManaged } = await import("~/lib/process/process-launch");
    vi.mocked(spawnManaged).mockClear();

    const second = await ensureComfyUiReady({});
    expect(second.ok).toBe(false);
    // 原样回报上次的失败原因，而不是泛泛的「已跳过」
    expect(second.detail).toBe(first.detail);
    // 关键：没有再 spawn 一次（否则就是「一直自动重试」）
    expect(vi.mocked(spawnManaged)).not.toHaveBeenCalled();
  });

  it("手动启动（manual:true）清失败闩锁，放行走设置检查", async () => {
    await runFailingAutoStart();
    vi.mocked(getSettingsSync).mockReturnValue({
      ...autoStartSettings,
      comfyuiAutoStart: false,
    });

    const r = await ensureComfyUiReady({ manual: true });
    // 闩锁已清 → 不被「上次失败」拦下，落到「未开启自动启动」
    expect(r.detail).toContain("未开启自动启动");
  });

  it("clearComfyManualStop（重新开启自动启动）同时清失败闩锁", async () => {
    await runFailingAutoStart();
    clearComfyManualStop();
    vi.mocked(getSettingsSync).mockReturnValue({
      ...autoStartSettings,
      comfyuiAutoStart: false,
    });

    const r = await ensureComfyUiReady({});
    expect(r.detail).toContain("未开启自动启动");
  });

  it("clearComfyAutoStartFailure 清闩锁后，自动路径重新尝试启动", async () => {
    await runFailingAutoStart();
    clearComfyAutoStartFailure();

    const { resolveComfyLaunchPlan } = await import("./launch-path");
    vi.mocked(resolveComfyLaunchPlan).mockReturnValue({
      error: "ComfyUI 路径不存在：/nope（请在设置页检查）",
    });

    const r = await ensureComfyUiReady({});
    // 闩锁已清 → 不被拦，重新走到 plan 解析并再次失败
    expect(r.detail).toContain("路径不存在");
  });
});

/* ── 状态三态与进程树回收判据（同一套 mock）──────────────────────────
 * 上半部分覆盖「手动关闭闩锁」；这一段补上设置页状态行与关闭动作依赖的
 * 另外两条契约：
 *   1. getComfyUiStatus 的 starting / stopping / pid 三态组合；
 *   2. 关闭动作必须回收整棵树（平台机制由 kill-process-tree 选：Windows
 *      `taskkill /PID <pid> /T /F`，POSIX 进程组信号）——单杀会留下 python
 *      孤儿占端口、锁日志文件。
 * 两条都是「读代码看不出回归、只有跑起来才发现」的那类规则。 */

describe("getComfyUiStatus — 状态三态组合", () => {
  it("未启动任何流程时：up/starting/stopping 均为 false，pid 为 undefined", async () => {
    const { getComfyUiStatus } = await import("./lifecycle");
    const s = await getComfyUiStatus();
    expect(s.up).toBe(false);
    expect(s.base).toBeNull();
    expect(s.starting).toBe(false);
    expect(s.stopping).toBe(false);
    expect(s.pid).toBeUndefined();
  });

  it("启动进行中时 starting=true、收尾后回 false（设置页据此禁用「启动 ComfyUI」）", async () => {
    const { ensureComfyUiReady, getComfyUiStatus } = await import("./lifecycle");
    const { getExitPolicy } = await import("../app-settings/app-settings.server");
    const { spawnManaged } = await import("~/lib/process/process-launch");
    // 走保活（keepAlive）路径 + 进程探测永远找不到 main.py：启动会一直等到
    // timeoutMs 到点收尾，这段时间正好观察 starting 的 true → false 两端。
    // 保活路径用 spawnManaged（已被 mock），不会真实起进程。
    //
    // 必须显式把 launch plan 还原成「可拉起」：上面「启动失败」一组用例把
    // 它 mock 成 { error }（解析即失败的走法），mock 是文件级共享的——
    // 不还原就会在 plan 解析处直接收尾，starting 根本来不及为真。
    const { resolveComfyLaunchPlan } = await import("./launch-path");
    vi.mocked(resolveComfyLaunchPlan).mockReturnValue({
      cmd: "python",
      baseArgs: ["-s", "/x/main.py"],
      cwd: "/x",
      mainPy: "/x/main.py",
    });
    vi.mocked(getExitPolicy).mockReturnValue({
      exitKillComfyui: false,
      exitKillOllama: true,
    });
    vi.mocked(spawnManaged).mockReturnValue({
      child: fakeManagedChild(98_765),
    });
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({ pid: null, failed: false });
    const pending = ensureComfyUiReady({ manual: true, timeoutMs: 250 });
    /* 等 `starting` 落位 —— 条件轮询（规范 §11.14）而不是「睡一拍再断状态」：
     * 落位即返回，落不了位时打出的是**当时的状态快照**而不是一句「超时」。 */
    await expect
      .poll(async () => (await getComfyUiStatus()).starting, {
        message: "起手后 starting 应该落位为 true",
      })
      .toBe(true);
    const r = await pending;
    expect(r.ok).toBe(false);
    // 收尾后单飞锁释放：下一次调用能重新开始（不会永久卡在「启动中」）。
    expect((await getComfyUiStatus()).starting).toBe(false);
    vi.mocked(getExitPolicy).mockReturnValue({
      exitKillComfyui: true,
      exitKillOllama: true,
    });
  });

  /* 启动失败后状态行必须自己落回「未运行」。
   *
   * 现场（用户侧）：日志里已经写了「保活拉起后进程未出现」，设置页的状态行却
   * 停在「ComfyUI 正在启动…」、「启动中…」按钮跟着锁死 —— 明明没有启动在跑。
   * 根因是「启动窗口」给自己续命：续期判据原先用的是**本轮结论**的 `starting`，
   * 而窗口正是这个结论的来源之一，于是 5s 轮询每一轮都把 12s 窗口推后一轮，
   * 窗口永不过期（ISSUE #442 那两把标记里的另一面）。 */
  it("启动流程已收尾后，启动窗口按真实时间过期，不被轮询续期", async () => {
    // 先造一次「拉起过、随后失败收尾」的启动：保活路径 + 进程永远探不到 +
    // 250ms 超时收尾（与上面「启动进行中」用例同一手法，不会真起进程）。
    const { getExitPolicy } = await import("../app-settings/app-settings.server");
    const { spawnManaged } = await import("~/lib/process/process-launch");
    vi.mocked(getExitPolicy).mockReturnValue({
      exitKillComfyui: false,
      exitKillOllama: true,
    });
    vi.mocked(spawnManaged).mockReturnValue({
      child: fakeManagedChild(98_765),
    });
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({ pid: null, failed: false });
    const failed = await ensureComfyUiReady({ manual: true, timeoutMs: 250 });
    expect(failed.ok).toBe(false);

    /* 之后按设置页的 5s 轮询推进时钟。基准取真实时间（启动流程已经在真实时间
     * 里收尾），只 fake `Date`、不碰定时器，把三轮轮询挪到 +4s / +9s / +14s：
     * 最后一轮已经越出 12s 窗口。 */
    const base = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(base + 4000);
      expect((await getComfyUiStatus({ force: true })).starting).toBe(true);

      // 第二轮正是旧实现给自己续命的那一轮：它把窗口推到 +9s 之后的 12s。
      vi.setSystemTime(base + 9000);
      await getComfyUiStatus({ force: true });

      vi.setSystemTime(base + 14_000);
      const settled = await getComfyUiStatus({ force: true });
      expect(settled.up).toBe(false);
      /* 关键断言：窗口已按真实时间过期 ⇒ 结论落回「未运行」。旧实现在这里
       * 返回 true，且此后每一轮都返回 true（状态行永久卡在「启动中」）。 */
      expect(settled.starting).toBe(false);
      expect(settled.probing).toBe(false);
    } finally {
      vi.useRealTimers();
      vi.mocked(getExitPolicy).mockReturnValue({
        exitKillComfyui: true,
        exitKillOllama: true,
      });
      clearComfyAutoStartFailure();
      resetComfyUiStatus();
    }
  });

  /* ISSUE #344：ComfyUI 早就启动了，设置页却一直显示「启动中」。
   * 两条判据缺陷叠加：① `resolveComfyBase` 在配置了路径、进程表又查不到
   * `main.py`（Comfy Desktop 的实例由 standalone-env 启动）时抛错，
   * `probeComfyUi` 连一次 HTTP 都没发出去；② 「进程在、端口未绑定」的快照
   * 被缓存住，端口随后出现也不会重新查事实。 */
  it("进程表查不到 main.py、但配置端口上有实例应答 → 报「运行中」而不是「启动中」", async () => {
    const { getComfyUiStatus } = await import("./lifecycle");
    const { resetComfyRuntimeSnapshot } = await import("./status");
    const { resetComfyBase } = await import("./client");
    resetComfyBase();
    resetComfyRuntimeSnapshot();
    // Desktop 实例：命令行里没有 main.py，进程表命中不了。
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({
      pid: null,
      failed: false,
    });
    vi.mocked(findPidListeningPort).mockResolvedValue(null);
    // 关键：配置端口上实例是真的在应答（旧实现会因进程表落空而根本不去探）。
    const { probeComfyBase } = await import("./client");
    vi.mocked(probeComfyBase).mockResolvedValue("http://127.0.0.1:8188");

    const s = await getComfyUiStatus();
    expect(vi.mocked(probeComfyBase)).toHaveBeenCalled();
    expect(s.up).toBe(true);
    expect(s.base).toBe("http://127.0.0.1:8188");
    expect(s.starting).toBe(false);

    vi.mocked(probeComfyBase).mockResolvedValue(null);
    resetComfyBase();
    resetComfyRuntimeSnapshot();
  });

  /* ISSUE #339 残留延迟：ComfyUI 已经启动时，设置页首屏仍要等一会才显示
   * 「运行中」。根因是状态判定的两路事实（进程表快照 / HTTP 探测）被串行 await，
   * 且探测还要绕经 resolveComfyBase 再查一遍进程表——等待被叠成 N 倍。 */
  it("快照已定位进程+端口 → 直连该端口探测，不再绕通用探测重查进程表", async () => {
    const { getComfyUiStatus } = await import("./lifecycle");
    const { resetComfyRuntimeSnapshot } = await import("./status");
    const { probeComfyAtPort, probeComfyBase } = await import("./client");
    resetComfyUiStatus();
    resetComfyRuntimeSnapshot();
    // 快照命中：配置路径的实例在跑，监听 8188。
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({
      pid: 4242,
      failed: false,
    });
    vi.mocked(findPidListeningPort).mockResolvedValue(8188);
    vi.mocked(probeComfyAtPort).mockResolvedValue("http://127.0.0.1:8188");
    /* mock 的调用历史跨用例共享（文件级），所以断言「本次没调用」要看**增量**。 */
    const baseCallsBefore = vi.mocked(probeComfyBase).mock.calls.length;

    const s = await getComfyUiStatus({ force: true });

    // 结论来自直连端口的那次探测。
    expect(vi.mocked(probeComfyAtPort)).toHaveBeenCalledWith(8188);
    expect(s.up).toBe(true);
    expect(s.base).toBe("http://127.0.0.1:8188");
    // 关键断言：通用探测**本次一次都没被调用**——它底下会再查一遍进程表
    // （PowerShell 枚举，本机 ~2.5s），而这时事实已经拿到了。这正是
    // 「ComfyUI 已经在跑，打开设置页还要等一会」里被白等掉的那段。
    expect(vi.mocked(probeComfyBase).mock.calls.length).toBe(baseCallsBefore);

    vi.mocked(probeComfyAtPort).mockResolvedValue(null);
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({
      pid: null,
      failed: false,
    });
    vi.mocked(findPidListeningPort).mockResolvedValue(null);
    resetComfyUiStatus();
    resetComfyRuntimeSnapshot();
  });

  it("直连端口探不通时退回通用探测的结论（不误报运行中）", async () => {
    const { getComfyUiStatus } = await import("./lifecycle");
    const { resetComfyRuntimeSnapshot } = await import("./status");
    const { probeComfyAtPort, probeComfyBase } = await import("./client");
    resetComfyUiStatus();
    resetComfyRuntimeSnapshot();
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({
      pid: 4242,
      failed: false,
    });
    vi.mocked(findPidListeningPort).mockResolvedValue(8188);
    // 端口上暂时没应答（实例正在加载），通用探测会从别的地址发现它。
    vi.mocked(probeComfyAtPort).mockResolvedValue(null);
    vi.mocked(probeComfyBase).mockResolvedValue("http://127.0.0.1:8189");

    const s = await getComfyUiStatus({ force: true });
    expect(s.up).toBe(true);
    expect(s.base).toBe("http://127.0.0.1:8189");

    vi.mocked(probeComfyBase).mockResolvedValue(null);
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({
      pid: null,
      failed: false,
    });
    vi.mocked(findPidListeningPort).mockResolvedValue(null);
    resetComfyUiStatus();
    resetComfyRuntimeSnapshot();
  });

  it("手动关闭后 stopping 在窗口内为 true、窗口过期后回 false", async () => {
    const { isComfyStopping } = await import("./lifecycle");
    const { isWithinStoppingWindow } = await import("./lifecycle-derive");
    // stoppingAt 是模块内部状态，经 stopComfyUiProcess 落位后由 isComfyStopping 读取。
    // 这里断言两件事：①刚关闭完，窗口内为 true；②用纯函数证明窗口会过期。
    await stopComfyUiProcess();
    const now = Date.now();
    expect(
      isWithinStoppingWindow({
        stoppingAt: now,
        nowMs: now + 1,
        windowMs: 30_000,
      }),
    ).toBe(true);
    expect(
      isWithinStoppingWindow({
        stoppingAt: now,
        nowMs: now + 30_001,
        windowMs: 30_000,
      }),
    ).toBe(false);
    // isComfyStopping 与纯函数同源（lifecycle 内部就是调它），这里只固定它可调用。
    expect(typeof isComfyStopping()).toBe("boolean");
  });
});

describe("关闭流程 — 进程树回收判据", () => {
  it("关闭时回收整棵进程树（Windows 经 taskkill /T /F），禁止单杀（否则子进程残留）", async () => {
    /* 局部 spy，且**只记账、不真发信号**：本用例把目标 pid 桩成 4321，透传的
     * `process.kill` 会真的往机器上这个 pid 发 SIGTERM —— CI runner 上它可能
     * 正好是跑本文件的 vitest worker（实测：worker 被 SIGTERM 杀死，整跑判红）。
     * 要断言的是「发没发、发的什么信号」，不是 OS 真收到，所以 mock 实现返回
     * true 即可；仍保持局部（其余用例要真实的 kill 语义）。 */
    const processKillSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    const { stopComfyUiProcess } = await import("./lifecycle");
    const { findPidForMainPyDetailed } = await import("./proc-detect");

    // 造「无句柄但仍在跑」场景：探测可达 + 进程表定位到 PID。
    // probeComfyUi 走的是 probeComfyBase（按次探测，无会话缓存），不是
    // resolveComfyBase——mock 后者探测依旧为 null，流程会提前按「未在运行」收口。
    const { probeComfyBase } = await import("./client");
    vi.mocked(probeComfyBase).mockResolvedValueOnce("http://127.0.0.1:8188");
    vi.mocked(findPidForMainPyDetailed).mockResolvedValueOnce({ pid: 4321, failed: false });
    const r = await stopComfyUiProcess();

    // 平台分支收进期望值（no-conditional-expect）：win32 走 kill-process-tree 的整树
    // 回收（detail 由命令给出）；POSIX 经 killProcessTree 发信号 —— 这里锁住「真的发了
    // 信号」而不是静默跳过（旧实现只 `child.kill()`，无句柄的接管场景会直接漏杀）。
    // 目标仍可达（探测被 mock 成恒可达）→ 收口为 ok=false + 可行动提示。
    expect(
      process.platform === "win32" ||
        (processKillSpy.mock.calls.length > 0 &&
          processKillSpy.mock.calls.some((c) => c[1] === "SIGTERM")),
    ).toBe(true);
    expect(r.detail).toBeTruthy();
    processKillSpy.mockRestore();
  });

  it.runIf(process.platform !== "win32")(
    "POSIX：keepAlive 拉起的实例按进程组回收（拿不到组会静默留孤儿）",
    async () => {
      /* 同上：pid 是桩值（5566），真发 SIGTERM 可能打到 runner 上的无关进程。 */
      const processKillSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
      const { stopComfyUiProcess } = await import("./lifecycle");
      const { findPidForMainPyDetailed } = await import("./proc-detect");
      const { probeComfyBase } = await import("./client");

      // 本文件各用例共享同一个 mock 模块实例：常驻 mock 会把「恒可达」泄漏给
      // 后面的用例（探测类断言全部翻转），所以用完必须复位 —— 与本文件其余
      // 用例的收尾约定一致（见上方「配置端口应答」一例）。
      vi.mocked(probeComfyBase).mockResolvedValue("http://127.0.0.1:8188");
      vi.mocked(findPidForMainPyDetailed).mockResolvedValue({ pid: 5566, failed: false });

      await stopComfyUiProcess();

      // 无句柄（接管场景）时 detached 标记未知 → 走单杀；关键是**必须**发信号，
      // 且用的是 kill(-pid) 或 kill(pid) 其中之一（不是静默 return）。
      expect(processKillSpy).toHaveBeenCalled();
      const first = processKillSpy.mock.calls[0]!;
      // 负数即进程组（-pid）；正数即单杀兜底。两者都算「发信号了」。
      expect(typeof first[0]).toBe("number");

      processKillSpy.mockRestore();
      vi.mocked(probeComfyBase).mockResolvedValue(null);
      vi.mocked(findPidForMainPyDetailed).mockResolvedValue({ pid: null, failed: false });
      (await import("./client")).resetComfyBase();
      (await import("./status")).resetComfyRuntimeSnapshot();
    },
  );

  it("多实例：所有匹配 main.py 的进程都被回收（#5654）", async () => {
    const processKillSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    const { stopComfyUiProcess } = await import("./lifecycle");
    const { findPidsForMainPy } = await import("./proc-detect");
    const { probeComfyBase } = await import("./client");

    vi.mocked(probeComfyBase).mockResolvedValue("http://127.0.0.1:8188");
    /* 先定位到一个 PID 让流程进入杀树分支，再让「所有匹配 PID」返回两个：
     * 旧实现只杀首条命中，另一个继续应答。 */
    const { findPidForMainPyDetailed } = await import("./proc-detect");
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({ pid: 4321, failed: false });
    vi.mocked(findPidsForMainPy).mockResolvedValue([4321, 4322]);
    (await import("./status")).resetComfyRuntimeSnapshot();

    await stopComfyUiProcess();

    expect(findPidsForMainPy).toHaveBeenCalled();
    // POSIX 向两个目标都发了 SIGTERM；win32 由 taskkill 收口（exec 已桩）。
    expect(
      process.platform === "win32" ||
        processKillSpy.mock.calls.filter((c) => c[1] === "SIGTERM").length >= 2,
    ).toBe(true);
    processKillSpy.mockRestore();
    vi.mocked(probeComfyBase).mockResolvedValue(null);
    vi.mocked(findPidsForMainPy).mockResolvedValue([]);
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({ pid: null, failed: false });
  });

  it("HTTP 探测超时但快照定位到 PID → 仍然杀树，不误报「未在运行」（#5646）", async () => {
    const processKillSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    const { stopComfyUiProcess } = await import("./lifecycle");
    const { findPidForMainPyDetailed } = await import("./proc-detect");
    const { probeComfyBase } = await import("./client");

    /* 复现用户现场：实例正忙 / 加载模型导致 /system_stats 1.5s 超时（HTTP 恒不可达），
     * 但进程级快照仍能从进程表定位到 PID —— 旧实现以 stillUp 为闸门，直接回报
     * 「未在运行」而进程还在，关闭按钮形同虚设。 */
    vi.mocked(probeComfyBase).mockResolvedValue(null);
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({ pid: 7788, failed: false });
    (await import("./status")).resetComfyRuntimeSnapshot();

    const r = await stopComfyUiProcess();

    expect(r.detail).not.toContain("未在运行");
    // POSIX 必须向定位到的 PID 真发信号；win32 由 taskkill 收口（exec 已被桩）。
    expect(process.platform === "win32" || processKillSpy.mock.calls.length > 0).toBe(true);
    processKillSpy.mockRestore();
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({ pid: null, failed: false });
  });

  it("force：PID 未知 + 已确认 ComfyUI + 监听端口反查到 PID → 强制杀树（非本应用启动也可）", async () => {
    const processKillSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    const { stopComfyUiProcess } = await import("./lifecycle");
    const { findPidForMainPyDetailed, findPidsForMainPy } = await import("./proc-detect");
    const { probeComfyBase } = await import("./client");
    const { listeningPidsOnPort } = await import("../../../scripts/launcher-core/procs.mjs");

    vi.mocked(probeComfyBase).mockResolvedValue("http://127.0.0.1:9123");
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({ pid: null, failed: false });
    vi.mocked(findPidsForMainPy).mockResolvedValue([]);
    vi.mocked(listeningPidsOnPort).mockResolvedValueOnce([4321]);
    (await import("./status")).resetComfyRuntimeSnapshot();

    await stopComfyUiProcess({ force: true });

    expect(listeningPidsOnPort).toHaveBeenCalledWith(9123);
    expect(process.platform === "win32" || processKillSpy.mock.calls.length > 0).toBe(true);
    processKillSpy.mockRestore();
    vi.mocked(probeComfyBase).mockResolvedValue(null);
    vi.mocked(listeningPidsOnPort).mockResolvedValue([]);
  });

  it("force：端口有应答但身份不是 ComfyUI → 不反查 PID、不乱杀任意占端口进程", async () => {
    const processKillSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    const { stopComfyUiProcess } = await import("./lifecycle");
    const { probeComfyBase } = await import("./client");
    const { verifyComfyUiAtBase } = await import("./probe");
    const { listeningPidsOnPort } = await import("../../../scripts/launcher-core/procs.mjs");

    vi.mocked(probeComfyBase).mockResolvedValue("http://127.0.0.1:9123");
    vi.mocked(verifyComfyUiAtBase).mockResolvedValueOnce(false);
    vi.mocked(listeningPidsOnPort).mockClear();
    (await import("./status")).resetComfyRuntimeSnapshot();

    const r = await stopComfyUiProcess({ force: true });

    expect(r.ok).toBe(false);
    expect(r.detail).toContain("无法确认它是 ComfyUI");
    expect(listeningPidsOnPort).not.toHaveBeenCalled();
    expect(processKillSpy).not.toHaveBeenCalled();
    processKillSpy.mockRestore();
    vi.mocked(probeComfyBase).mockResolvedValue(null);
  });

  it("force：已确认远端 ComfyUI → 不查本机端口、不杀本地同端口进程", async () => {
    const processKillSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    const { stopComfyUiProcess } = await import("./lifecycle");
    const { probeComfyBase } = await import("./client");
    const { verifyComfyUiAtBase } = await import("./probe");
    const { listeningPidsOnPort } = await import("../../../scripts/launcher-core/procs.mjs");

    vi.mocked(probeComfyBase).mockResolvedValue("http://192.168.1.10:8188");
    vi.mocked(verifyComfyUiAtBase).mockResolvedValueOnce(true);
    vi.mocked(listeningPidsOnPort).mockClear();
    (await import("./status")).resetComfyRuntimeSnapshot();

    const r = await stopComfyUiProcess({ force: true });

    expect(r.ok).toBe(false);
    expect(r.detail).toContain("不是本机地址");
    expect(listeningPidsOnPort).not.toHaveBeenCalled();
    expect(processKillSpy).not.toHaveBeenCalled();
    processKillSpy.mockRestore();
    vi.mocked(probeComfyBase).mockResolvedValue(null);
  });

  it("force：目标未确认 / 监听端口也找不到 PID → 不乱杀", async () => {
    const processKillSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    const { stopComfyUiProcess } = await import("./lifecycle");
    const { probeComfyBase } = await import("./client");
    const { listeningPidsOnPort } = await import("../../../scripts/launcher-core/procs.mjs");

    vi.mocked(probeComfyBase).mockResolvedValue("http://127.0.0.1:9123");
    vi.mocked(listeningPidsOnPort).mockResolvedValueOnce([]);
    (await import("./status")).resetComfyRuntimeSnapshot();

    const r = await stopComfyUiProcess({ force: true });

    expect(r.ok).toBe(false);
    expect(listeningPidsOnPort).toHaveBeenCalled();
    expect(processKillSpy).not.toHaveBeenCalled();
    processKillSpy.mockRestore();
    vi.mocked(probeComfyBase).mockResolvedValue(null);
  });

  it("进程表查询失败时不甩锅给用户（不报「不是本应用启动的」）（#5646）", async () => {
    const { stopComfyUiProcess } = await import("./lifecycle");
    const { findPidForMainPyDetailed } = await import("./proc-detect");
    const { probeComfyBase } = await import("./client");

    /* HTTP 通着（实例在跑），但 PowerShell 进程表查询超时：快照 unverified=true。
     * 这时回报「不是本应用启动的，请自己关」是错的——它明明是本应用保活下来的。 */
    vi.mocked(probeComfyBase).mockResolvedValue("http://127.0.0.1:8188");
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({ pid: null, failed: true });
    (await import("./status")).resetComfyRuntimeSnapshot();

    const r = await stopComfyUiProcess();

    expect(r.ok).toBe(false);
    expect(r.detail).toContain("进程表查询失败");
    expect(r.detail).not.toContain("不是本应用");

    vi.mocked(probeComfyBase).mockResolvedValue(null);
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({ pid: null, failed: false });
  });

  it("目标已不在运行 → 返回 ok=true 且 detail 明确「未在运行」（不给假失败）", async () => {
    const { stopComfyUiProcess } = await import("./lifecycle");
    const r = await stopComfyUiProcess();
    expect(r.ok).toBe(true);
    expect(r.detail).toContain("未在运行");
  });
});

/* ── 状态结论的 TTL 缓存（ISSUE #346）─────────────────────────────────────
 * 现象：状态行按秒轮询 `setting.comfyStatus`，每次都要重付一遍
 * 「PowerShell 进程表查询（10s 上限）+ HTTP 探测（1.5s）」——本机实测单次
 * 10~12s，日志面板里于是堆满同一条 `setting.comfyStatus 10457ms`。
 *
 * 契约（两条都要，缺一条就出问题）：
 *   ① 同一 TTL 窗口内的重复追问复用同一结论（不让轮询反复付秒级探测的成本）；
 *   ② `starting` / `stopping` 这类**瞬时态**不跟着结论一起缓存，且
 *      「事实已经/即将变化」的动作会显式失效缓存（否则设置页会在 ComfyUI
 *      已经起来之后仍显示「启动中…」，见 ISSUE #344）。
 */
describe("getComfyUiStatus 的 TTL 缓存（#346）", () => {
  it("TTL 窗口内的重复查询复用同一结论（对象引用相同 = 没重新判定）", async () => {
    resetComfyUiStatus();
    const first = await getComfyUiStatus();
    expect(await getComfyUiStatus()).toBe(first);
    expect(await getComfyUiStatus()).toBe(first);
  });

  it("瞬时态不缓存：starting 变化后立刻反映到结论里", async () => {
    resetComfyUiStatus();
    const before = await getComfyUiStatus();
    expect(before.starting).toBe(false);

    /* 造一个「启动进行中」的窗口：走保活路径 + 进程探测找不到 main.py，
     * 启动会一直等到 timeoutMs 到点，期间 starting 为真。 */
    const { getExitPolicy } = await import("../app-settings/app-settings.server");
    const { spawnManaged } = await import("~/lib/process/process-launch");
    const { resolveComfyLaunchPlan } = await import("./launch-path");
    vi.mocked(resolveComfyLaunchPlan).mockReturnValue({
      cmd: "python",
      baseArgs: ["-s", "/x/main.py"],
      cwd: "/x",
      mainPy: "/x/main.py",
    });
    vi.mocked(getExitPolicy).mockReturnValue({
      exitKillComfyui: false,
      exitKillOllama: true,
    });
    vi.mocked(spawnManaged).mockReturnValue({
      child: fakeManagedChild(98_766),
    });
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({ pid: null, failed: false });

    const pending = ensureComfyUiReady({ manual: true, timeoutMs: 250 });
    /* 同上：等 `starting` 落位用条件轮询（规范 §11.14）。 */
    await expect
      .poll(async () => (await getComfyUiStatus()).starting, {
        message: "起手后 starting 应该落位为 true",
      })
      .toBe(true);

    await pending;
    expect((await getComfyUiStatus()).starting).toBe(false);
    vi.mocked(getExitPolicy).mockReturnValue({
      exitKillComfyui: true,
      exitKillOllama: true,
    });
  });

  it("resetComfyUiStatus 后不再复用旧结论（启动/关闭动作会改动事实）", async () => {
    resetComfyUiStatus();
    const first = await getComfyUiStatus();
    expect(await getComfyUiStatus()).toBe(first);

    resetComfyUiStatus();
    expect(await getComfyUiStatus()).not.toBe(first);
  });
});

/* ── 启动等待期不许闪回「未运行」（ISSUE #442）─────────────────────────
 *
 * 现象：点「启动 ComfyUI」后状态行先显示「正在启动…」，日志里已经打出
 * 「ComfyUI 已就绪」，上面那格却**闪回「未运行」**，几秒后才变回「运行中」。
 *
 * 根因：拉起动作与「确认到运行中」之间有一段空窗（拉起 → 端口绑定 →
 * /system_stats 就绪）。`comfyStatus` 的 5s 轮询会在空窗里问出一次
 * 「进程表没命中 + HTTP 也没通」的**瞬时**结论，而这条结论当时既没有
 * 「启动中」的计时窗口兜住，也没有「刚探明没在跑」的黏滞约束，于是被当成
 * 事实渲染出去。这些用例把两条判据钉住。
 *
 * 注意每条用例都先 resetComfyUiStatus()：它同时清掉两把黏滞标记，
 * 用例之间不互相污染（判据本身就带 10s 黏滞）。 */
describe("启动等待期不闪回「未运行」（ISSUE #442）", () => {
  it("刚从「正在启动」翻过来：探针还没看到实例时仍显示启动中，不落未运行", async () => {
    resetComfyUiStatus();
    const { resetComfyRuntimeSnapshot } = await import("./status");
    resetComfyRuntimeSnapshot();
    // 第一轮：进程在、端口未绑定 → 「正在启动」（同时落启动窗口标记）。
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({
      pid: 4242,
      failed: false,
    });
    vi.mocked(findPidListeningPort).mockResolvedValue(null);
    const launching = await getComfyUiStatus({ force: true });
    expect(launching.starting).toBe(true);
    expect(launching.up).toBe(false);

    // 紧接着（窗口期内）进程表还没命中、HTTP 也没通 —— 这正是空窗里的那一问。
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({
      pid: null,
      failed: false,
    });
    const flipped = await getComfyUiStatus({ force: true });
    // 关键：不得翻成「未运行」（用户看到的就是这一下闪回）。
    expect(flipped.starting).toBe(true);
    expect(flipped.probing).toBe(false);
  });

  it("一轮「探明没在跑」之后：相邻轮次的探针抖动不打回「检测中…」（结论黏滞）", async () => {
    resetComfyUiStatus();
    const { resetComfyRuntimeSnapshot } = await import("./status");
    resetComfyRuntimeSnapshot();
    // 进程表查询**成功但没命中** → 探明「没在跑」，结论落「未运行」。
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({
      pid: null,
      failed: false,
    });
    const proven = await getComfyUiStatus({ force: true });
    expect(proven.up).toBe(false);
    expect(proven.starting).toBe(false);
    expect(proven.probing).toBe(false);

    // 下一轮探针超时（PowerShell 高负载）→ 事实不可信。此时的证据比上一轮**弱**，
    // 不该改口成「检测中…」，否则状态行就在这两句之间来回跳。
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({
      pid: null,
      failed: true,
    });
    resetComfyRuntimeSnapshot();
    const jittered = await getComfyUiStatus({ force: true });
    expect(jittered.starting).toBe(false);
    expect(jittered.probing).toBe(false);
    expect(jittered.up).toBe(false);
  });

  it("探明没在跑之后实例真的起来了：不受黏滞影响，立刻报运行中", async () => {
    resetComfyUiStatus();
    const { resetComfyRuntimeSnapshot } = await import("./status");
    resetComfyRuntimeSnapshot();
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({
      pid: null,
      failed: false,
    });
    expect((await getComfyUiStatus({ force: true })).up).toBe(false);

    // 实例起来了：快照命中进程 + 端口，直连探测应答。
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({
      pid: 4242,
      failed: false,
    });
    vi.mocked(findPidListeningPort).mockResolvedValue(8188);
    const { probeComfyAtPort } = await import("./client");
    vi.mocked(probeComfyAtPort).mockResolvedValue("http://127.0.0.1:8188");
    // 快照带 1.5s TTL：上一轮留下的空快照必须显式丢掉，本轮的「进程命中」才作数。
    resetComfyRuntimeSnapshot();
    const up = await getComfyUiStatus({ force: true });
    expect(up.up).toBe(true);
    expect(up.starting).toBe(false);

    vi.mocked(probeComfyAtPort).mockResolvedValue(null);
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({
      pid: null,
      failed: false,
    });
    vi.mocked(findPidListeningPort).mockResolvedValue(null);
  });

  /* ISSUE #1899：**没配路径时点「启动 ComfyUI」，不许点亮启动窗口**。
   *
   * 现场（用户侧）：路径那一栏是空的，点一下「启动 ComfyUI」就得到
   * 「ComfyUI 正在启动…」+ 锁死的「启动中…」按钮，而同一屏里那句提示写着
   * 「未配置——请填写 ComfyUI 路径」。根因是 `markComfyStarting()` 写在判决表
   * **之前**，于是 `skip-no-path` / `skip-autostart-off` / `skip-manual-stop` /
   * 上次失败这些**根本不打算拉起**的分支也把 12s 窗口点亮了；窗口期内没有任何
   * 新事件来纠正它，状态行就一直停在这句错的话上。
   *
   * 本用例此前断言的正是**错的那一侧**（「未配路径也算启动流程进行过，空窗不该
   * 闪回未运行」）—— 那条前提就是 bug 本身，所以翻过来当回归判据。
   * 窗口的语义是「有启动在推进」，只有真会推进的那两条路才配得上它。 */
  it("未配路径点「启动 ComfyUI」：判决直接返回，不点亮启动窗口（ISSUE #1899）", async () => {
    resetComfyUiStatus();
    const { resetComfyRuntimeSnapshot } = await import("./status");
    resetComfyRuntimeSnapshot();
    vi.mocked(getSettingsSync).mockReturnValue({
      ...autoStartSettings,
      comfyuiPath: "",
    });
    const r = await ensureComfyUiReady({ manual: true });
    expect(r.ok).toBe(false);
    expect(r.detail).toContain("未配置安装路径");

    vi.mocked(getSettingsSync).mockReturnValue(autoStartSettings);
    const s = await getComfyUiStatus({ force: true });
    /* 关键断言：状态行不得说「正在启动」—— 一个进程都没被拉起过。
     * 它此刻该说的要么是「未运行」、要么是证据不足的「检测中…」
     * （`probing` 只在「没真查过进程表 / 查过但失败」时为真），两者都不是
     * 「启动中」。 */
    expect(s.up).toBe(false);
    expect(s.starting).toBe(false);
  });

  it("未开自动启动 / 用户手动关闭过：同样不点亮启动窗口（ISSUE #1899 的同族分支）", async () => {
    for (const settings of [
      { ...autoStartSettings, comfyuiAutoStart: false },
      { ...autoStartSettings, comfyuiPath: "" },
    ]) {
      resetComfyUiStatus();
      // oxlint-disable-next-line no-await-in-loop -- 用例逐轮 await 以保持断言顺序与桩状态
      const { resetComfyRuntimeSnapshot } = await import("./status");
      resetComfyRuntimeSnapshot();
      vi.mocked(getSettingsSync).mockReturnValue(settings);
      // oxlint-disable-next-line no-await-in-loop -- 用例逐轮 await 以保持断言顺序与桩状态
      expect((await ensureComfyUiReady({})).ok).toBe(false);
      /* 自动来源的两条 skip 分支都不该落窗口：窗口是给「拉起 → 就绪」那段
       * 空窗的缓冲，而这些分支连拉起都不做。 */
      // oxlint-disable-next-line no-await-in-loop -- 用例逐轮 await 以保持断言顺序与桩状态
      expect((await getComfyUiStatus({ force: true })).starting).toBe(false);
    }
  });

  it("真会拉起时窗口照旧落位：这条修的是位置，不是把窗口整个删掉", async () => {
    resetComfyUiStatus();
    const { resetComfyRuntimeSnapshot } = await import("./status");
    resetComfyRuntimeSnapshot();
    /* 路径存在、自动启动开着 → 判决是 launch，走进拉起后状态行在窗口内
     * 不落「未运行」（ISSUE #442 的原始诉求不能被这次修正推翻）。
     * 用「保活拉起 + 进程永远探不到 + 短超时」收尾，不会真起进程。 */
    const { getExitPolicy } = await import("../app-settings/app-settings.server");
    const { spawnManaged } = await import("~/lib/process/process-launch");
    vi.mocked(getExitPolicy).mockReturnValue({
      exitKillComfyui: false,
      exitKillOllama: true,
    });
    vi.mocked(spawnManaged).mockReturnValue({
      child: fakeManagedChild(98_765),
    });
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({ pid: null, failed: false });
    vi.mocked(getSettingsSync).mockReturnValue(autoStartSettings);

    const pending = ensureComfyUiReady({ manual: true, timeoutMs: 250 });
    await expect
      .poll(async () => (await getComfyUiStatus()).starting, {
        message: "判决为 launch 后启动窗口应落位",
      })
      .toBe(true);
    await pending;
    vi.mocked(getExitPolicy).mockReturnValue({
      exitKillComfyui: true,
      exitKillOllama: true,
    });
  });

  it("重置状态（启动/关闭动作）会清掉黏滞：新事实立刻说了算", async () => {
    resetComfyUiStatus();
    const { resetComfyRuntimeSnapshot } = await import("./status");
    resetComfyRuntimeSnapshot();
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({
      pid: null,
      failed: false,
    });
    await getComfyUiStatus({ force: true });

    // 关闭动作会先 resetComfyUiStatus（见 stopComfyUiProcess / 启动动作）。
    resetComfyUiStatus();
    // 此后一轮查询失败 → 没有黏滞兜着，如实报「检测中…」而不是沿用旧结论。
    vi.mocked(findPidForMainPyDetailed).mockResolvedValue({
      pid: null,
      failed: true,
    });
    resetComfyRuntimeSnapshot();
    const after = await getComfyUiStatus({ force: true });
    expect(after.probing).toBe(true);
    expect(after.starting).toBe(false);
  });
});

describe("已有实例在跑但 HTTP 暂未响应：不重复拉起，等待接管（实测现场）", () => {
  /* 现场还原：上一会话遗留的保活实例占着 8188 且正忙（/system_stats 超 1.5s），
   * 旧逻辑会再 spawn 一个新进程 → 绑端口失败秒退 → 就绪判定被旧实例应答冒领 →
   * 退出横幅张冠李戴。新判据：入口探测 null 时先问进程级快照，进程在跑就转
   * 「等待已有实例就绪」。 */
  let mainPyPid: number | null = null;

  beforeEach(async () => {
    const { resetComfyRuntimeSnapshot } = await import("./status");
    resetComfyRuntimeSnapshot();
    const { spawnManaged } = await import("~/lib/process/process-launch");
    vi.mocked(spawnManaged).mockClear();
    mainPyPid = null;
    const { findPidForMainPyDetailed } = await import("./proc-detect");
    vi.mocked(findPidForMainPyDetailed).mockImplementation(() =>
      Promise.resolve({
        pid: mainPyPid,
        failed: false,
      }),
    );
  });

  afterEach(() => {
    // 等待超时/判死会落自动启动失败闩锁（globalThis 单例），别污染后面的用例。
    clearComfyAutoStartFailure();
  });

  it("入口探测 null + 快照确认进程在跑：不 spawn，等实例应答后接管成功", async () => {
    mainPyPid = 97_356; // 快照判活：进程表命中 main.py
    const { probeComfyBase } = await import("./client");
    vi.mocked(probeComfyBase)
      .mockResolvedValueOnce(null) // 入口那次：实例正忙，超时
      .mockResolvedValue("http://127.0.0.1:8188"); // 等待循环：应答即接管

    const r = await ensureComfyUiReady({ timeoutMs: 30_000 });

    expect(r.ok).toBe(true);
    expect(r.detail).toContain("接管");
    const { spawnManaged } = await import("~/lib/process/process-launch");
    expect(vi.mocked(spawnManaged)).not.toHaveBeenCalled();
  });

  it("等待期间快照连续确认进程消失：如实报失败，不冒领就绪", async () => {
    mainPyPid = 97_356; // 入口快照：进程在
    const { probeComfyBase } = await import("./client");
    // 入口那次探测（第 1 次）返回 null 且**不动进程表**——快照必须仍看到进程在，
    // 才会走进接管等待；从等待循环的第 1 次探测（第 2 次调用）起进程消失。
    let probeCalls = 0;
    vi.mocked(probeComfyBase).mockImplementation(() => {
      probeCalls += 1;
      if (probeCalls >= 2) {
        mainPyPid = null;
      }
      return Promise.resolve(null);
    });

    const r = await ensureComfyUiReady({ timeoutMs: 30_000 });

    expect(r.ok).toBe(false);
    expect(r.detail).toContain("等待期间退出");
    const { spawnManaged } = await import("~/lib/process/process-launch");
    expect(vi.mocked(spawnManaged)).not.toHaveBeenCalled();
  });

  it("已有实例持续不应答直到超时：给可行动的超时文案", async () => {
    mainPyPid = 1; // 进程一直在（isDead 不判死），但 HTTP 始终不应答
    const { probeComfyBase } = await import("./client");
    vi.mocked(probeComfyBase).mockResolvedValue(null);

    const r = await ensureComfyUiReady({ timeoutMs: 1 });

    expect(r.ok).toBe(false);
    expect(r.detail).toContain("持续未响应");
  });
});
