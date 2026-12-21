/* ── ComfyUI 启动编排（ISSUE #570 第 1~3 项）──────────────────────────
 *
 * 「拉起 + 等待就绪」的**机制**层：`ensureComfyUiReady` 含一个长 IIFE 与三个
 * 不可测回调，全塞在一处会既读不动也测不了。这里保留机制，`lifecycle.ts`
 * 只留「取事实 → 判决 → 交付」。
 *
 * 两条路径（keepAlive / bound）共用 `waitForComfyReady` 的策略注入等待循环：
 * 差别只在探测方式与判死方式，循环体与超时文案只有一份。
 *
 * 与宿主的耦合（`st` 单例、运行日志、横幅、清除「关闭中」标记）经
 * {@link LaunchHost} 注入，而不是回引 `lifecycle.ts` —— 后者会成环（§12.7）。
 */

import { errorText } from "~/lib/error-message";
import { spawn } from "node:child_process";
import { getExitPolicy } from "../app-settings/app-settings.server";
import { COMFYUI_DEFAULT_PORT, comfyUiBaseUrl } from "../endpoints";
import type { getSettingsSync } from "../app-settings/app-settings.server";
import { resolveComfyLaunchPlan } from "./launch-path";
import { buildDepDriftWarning, checkComfyDepDrift } from "./dep-drift";
import { resolveEffectiveLaunch } from "./desktop-instance";
import { findPidListeningPort } from "./proc-detect";
import { buildEarlyExitDetail, buildSpawnArgs, resolveLaunchPolicy } from "./lifecycle-derive";
import {
  createChildExitHandler,
  createOutputSink,
  createRecentOutputLedger,
  waitForComfyReady,
} from "./lifecycle-wait";
import { getComfyRuntimeSnapshot } from "./status";
import { CPU_LIMIT_LABELS, resolveCpuLimitMode } from "./cpu-limit";
import { isDesktopShell } from "~/lib/shell/desktop-shell-client";
import type { EnsureCtx, EnsureResult, LaunchHost } from "./lifecycle-launch-types";
import { applyCpuLimitAsync } from "./lifecycle-launch-cpu";
import { launchKeepAliveMode } from "./lifecycle-keepalive-launch";
import { ensureKeepAliveWatchOnAdoption } from "./lifecycle-keepalive-watch";

export type { EnsureResult, LaunchHost } from "./lifecycle-launch-types";
export { ensureKeepAliveWatchOnAdoption } from "./lifecycle-keepalive-watch";

/**
 * 拉起后的编排入口：按退出策略选 keepAlive 或 bound，两者共用同一套等待原语。
 * 拆出来是为了让 `ensureComfyUiReady` 只留「取事实 → 判决 → 交付」，
 * 启动机制本身（含 288 行 IIFE）不再挤在同一个函数里。
 */
export async function runEnsureLaunch(input: {
  host: LaunchHost;
  note: (msg: string) => void;
  settings: ReturnType<typeof getSettingsSync>;
  timeoutMs?: number | null;
}): Promise<EnsureResult> {
  const { note, settings, host } = input;
  const plan = resolveComfyLaunchPlan(settings.comfyuiPath);
  if ("error" in plan) {
    note(plan.error);
    return { ok: false, base: null, detail: plan.error };
  }
  if (plan.hasDeps === false) {
    note(
      `提示：所选解释器（${plan.cmd}）的 site-packages 里没有 torch，启动大概率会失败——请检查 ComfyUI 环境`,
    );
  }
  /* 源码 ↔ 环境依赖脱节核对（ISSUE #4192）：源码被升级而运行环境的 Python 依赖
   * 没跟上时，ComfyUI 照常能拉起，脱节要等到节点执行期才爆出难懂的 Python
   * TypeError（实测：comfy-aimdo 源码侧要 0.6.0、环境里还是 0.5.6，CLIPTextEncode
   * 报 ModelVBAR ... unexpected keyword argument 'pageout_callback'）。在 spawn
   * 之前做一次只读核对，把 `==` 锁包的差异面提前点名并给出修法。只预警不阻断：
   * 判「能不能拉起」仍归上面的既有链路。checkComfyDepDrift 内部吞掉一切读取
   * 失败（返回 null 即无从核对），预警通道绝不把启动带崩。 */
  const depDriftReport = checkComfyDepDrift(plan.cwd, plan.cmd);
  if (depDriftReport !== null && depDriftReport.drift.length > 0) {
    note(buildDepDriftWarning(depDriftReport));
  }

  // 有效端口/额外参数：桌面实例读 Comfy Desktop 元数据（launchArgs→headless
  // 映射），便携/venv 走设置里的 comfyuiPort / comfyuiExtraArgs。非默认端口
  // 显式传 --port，保证「界面显示端口 = 实际监听端口」一致。
  const deadlineMs: number | null =
    input.timeoutMs === undefined || input.timeoutMs === null ? null : Date.now() + input.timeoutMs;
  const eff = await resolveEffectiveLaunch({
    comfyuiPath: settings.comfyuiPath,
    /* 两处 `??` 是**对外部设置文件的防御**：`getSettingsSync()` 的返回类型写了必有，
     * 但那份 JSON 可能来自旧版本应用（缺键）。读侧按「缺就给默认」兜底。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据 / 历史行可能缺该字段，保留运行期防御守卫
    comfyuiPort: settings.comfyuiPort ?? 0,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据 / 历史行可能缺该字段，保留运行期防御守卫
    comfyuiExtraArgs: settings.comfyuiExtraArgs ?? "",
  });
  const args = buildSpawnArgs({
    baseArgs: plan.baseArgs,
    effectivePort: eff.port,
    defaultPort: COMFYUI_DEFAULT_PORT,
    extraArgs: eff.extraArgs,
  });

  // 退出策略决定拉起方式：exitKillComfyui=true → bound，ComfyUI 挂在应用
  // 进程树内，应用退出连带关闭；false（默认，见 app-settings 的 DEFAULTS）
  // → keepAlive，脱离进程树保活，下次打开应用直接复用。注意开关只在
  // 「拉起时」生效（桌面壳退出是整树强制关闭，退出那一刻没有
  // 机会再决定）。
  const keepAlive = resolveLaunchPolicy(getExitPolicy().exitKillComfyui) === "keepAlive";
  /* 先换一份新的日志文件再写下第一条 —— 顺序反了会把本次的头几行写进上一次
   * 的文件里，而那正是「日志看起来少了一次」的现场（没有报错、只是归属错了）。 */
  host.beginRuntimeSession();
  note(
    `ComfyUI 未运行，按配置路径启动：${plan.cmd} ${args.join(" ")}${keepAlive ? "（保活模式：应用退出后不关闭）" : ""}`,
  );

  const ctx: EnsureCtx = {
    note,
    plan,
    args,
    configuredPort:
      settings.comfyuiPort && settings.comfyuiPort > 0
        ? settings.comfyuiPort
        : COMFYUI_DEFAULT_PORT,
    stdioEnv: {
      ...process.env,
      ...eff.envVars,
      PYTHONIOENCODING: "utf8",
      PYTHONUTF8: "1",
    },
    /* 三态（缺键 / `null` / 数字）在上面的 `deadlineMs` 里归一成两态。 */
    deadline: deadlineMs,
    timeoutDetail: `ComfyUI 启动超过 ${Math.round((input.timeoutMs ?? 0) / 1000)}s 仍未就绪，继续留在后台观察；详见 log/services/comfyui-runtime.log`,
    cpuLimitMode: resolveCpuLimitMode({
      mode: settings.comfyuiCpuLimit,
      platform: process.platform,
      desktopShell: isDesktopShell(),
    }),
  };
  /* 档位说清楚（含「当前不限制」这一档）：用户改了设置之后，唯一能确认
   * 「它真的按我选的来了」的地方就是这一行。 */
  if (ctx.cpuLimitMode !== "off") {
    note(`CPU 档位：${CPU_LIMIT_LABELS[ctx.cpuLimitMode]}（启动后施加）`);
  }
  const result = keepAlive
    ? await launchKeepAliveMode(host, ctx)
    : await launchBoundMode(host, ctx);
  if (!result.ok && result.portConflict === true) {
    /* 端口被占：占着端口的极可能就是另一个 ComfyUI 实例（上一会话的保活移交 /
     * 外部启动）。与其把「启动失败」甩给排队任务，不如转去等那个实例就绪 ——
     * 就绪判定与接管复用同一条路径。只转一次：再失败就如实回报。 */
    /* #5655：这次拉起的进程在 L447 已经写了会话起点，但它因端口冲突秒退了。
     * 不把这次会话收口，下一次接管就会把它当成「仍在保活」的那一轮，
     * 移交提示与退出尾部都会读错对象。 */
    host.markSessionEnd({
      advice: null,
      detail: "port-conflict",
      reason: "本次拉起的进程因端口被占用而秒退",
    });
    note("配置端口已被其他实例占用，转为等待该实例就绪…");
    return waitForExistingInstanceReady({
      host,
      settings,
      timeoutMs: input.timeoutMs ?? null,
      note,
    });
  }
  return result;
}

/**
 * 等待「已在运行的实例」就绪并接管（**不 spawn 新进程**）。
 *
 * 两个入口：
 *   · `ensureComfyUiReady` 的入口分支 —— HTTP 探测没探到（实例正忙 / 冷加载中，
 *     `/system_stats` 超 1.5s）但进程级快照确认进程在跑。此时再 spawn 一个新
 *     进程，结局是「端口被占秒退 + 就绪判定被旧实例的应答冒领 + 退出横幅张冠
 *     李戴」（实测现场）；改为等这个实例自己就绪。
 *   · `runEnsureLaunch` 的端口冲突兜底 —— 拉起后才发现端口被占，转同一条路。
 *
 * 判死用进程级快照而不是 mainPy 进程表直查：快照的候选链覆盖 Comfy Desktop
 * （uv 起、命令行没有 main.py）那一族，且「查询失败（unverified）」与「查过
 * 没命中」分得开 —— 前者不下结论，连续 2 次确认查无进程才判死（与保活退出
 * 监督器同一口径）。
 */
export async function waitForExistingInstanceReady(input: {
  host: LaunchHost;
  note: (msg: string) => void;
  settings: ReturnType<typeof getSettingsSync>;
  /** 硬超时时长（毫秒）；null = 不设硬超时（手动启动语义，与拉起路径一致）。 */
  timeoutMs: number | null;
}): Promise<EnsureResult> {
  const { host, settings, note } = input;
  let goneStreak = 0;
  const result = await waitForComfyReady({
    deadline: input.timeoutMs === null ? null : Date.now() + input.timeoutMs,
    timeoutDetail: `已有 ComfyUI 实例持续未响应（等待 ${Math.round((input.timeoutMs ?? 0) / 1000)}s 后放弃）；可能正忙或已卡死，详见 log/services/comfyui-runtime.log`,
    readyDetail: "ComfyUI 已就绪（接管已在运行的实例）",
    onReady: (base) => {
      note(`ComfyUI 已就绪（接管）：${base}`);
    },
    onDead: (detail) => {
      note(detail);
    },
    earlyExit: () =>
      host.st.stopRequested === true
        ? {
            ok: false,
            base: null,
            detail: "已手动关闭 ComfyUI，停止等待启动",
          }
        : null,
    probe: () => host.probeComfyUi(2000),
    isDead: async () => {
      const snap = await getComfyRuntimeSnapshot();
      if (snap.unverified || !snap.didQueryProcTable || snap.running) {
        goneStreak = 0;
        return null;
      }
      goneStreak += 1;
      return goneStreak >= 2
        ? "已在运行的 ComfyUI 实例在等待期间退出。可重新触发启动；详见 log/services/comfyui-runtime.log"
        : null;
    },
  });
  if (result.ok) {
    /* 接管：与入口快路径同款 —— 这个实例不是本次拉起的，补挂退出监督
     * （幂等：已挂着就不重挂）。 */
    ensureKeepAliveWatchOnAdoption({ host, settings, note });
  }
  return result;
}

/**
 * bound 模式：直连 spawn（与父同组），stdio 直管，等就绪靠「已知子进程 PID
 * 的监听端口 + /system_stats」双重确认。
 */
async function launchBoundMode(host: LaunchHost, ctx: EnsureCtx): Promise<EnsureResult> {
  const { note, plan, args, stdioEnv, deadline, timeoutDetail } = ctx;
  const { st, appendRuntimeLog, clearComfyStopping } = host;
  let child: ReturnType<typeof spawn>;
  try {
    child = spawn(plan.cmd, args, {
      cwd: plan.cwd,
      stdio: ["ignore", "pipe", "pipe"],
      // 不隐藏控制台：python.exe 会弹出一个窗口，实时显示 ComfyUI 的启动/打印输出，
      // 方便排查问题（请勿改回 windowsHide: true，否则看不到日志）。
      windowsHide: false,
      // 强制 Python UTF-8 模式：中文 Windows（GBK/CP936 代码页）上，自定义
      // 节点 print 含 emoji 等非 GBK 字符会抛 UnicodeEncodeError 导致进程
      // 崩溃（exit=1）。PYTHONIOENCODING 覆盖 stdout/stderr 编码，
      // PYTHONUTF8 启用 Python 3.7+ UTF-8 模式。
      env: stdioEnv,
    });
  } catch (error) {
    const detail = errorText(error, "启动 ComfyUI 失败");
    note(detail);
    return { ok: false, base: null, detail };
  }
  st.child = child;
  // bound 是普通 spawn（与父同组），POSIX 上拿不到独立进程组 → 单杀兜底。
  st.childDetached = false;
  st.stopRequested = false;
  clearComfyStopping();
  appendRuntimeLog(
    `[spawn] pid=${child.pid} cmd=${plan.cmd} args=${JSON.stringify(args)} cwd=${plan.cwd}`,
  );
  host.markSessionStart({ pid: child.pid ?? null, mode: "bound" });
  /* CPU 档位（ISSUE #1959）：bound 路径亲手持有子进程，PID 直接可信 ——
   * 起进程后立刻施加，不等就绪（理由见 applyCpuLimitAsync）。 */
  applyCpuLimitAsync({
    pid: child.pid ?? null,
    mode: ctx.cpuLimitMode,
    note,
  });

  // 最近输出留底：进程秒退时从里面提取「No module named 'X'」给出可行动的报错
  const ledger = createRecentOutputLedger();
  const outSink = createOutputSink({
    appendRuntimeLog,
    pushRecent: ledger.push,
  });
  child.stdout?.on("data", outSink);
  child.stderr?.on("data", outSink);
  /* 会话起点：存活时长基于它算（「跑了 3 分钟就死」与「刚起就死」是两种问题）。 */
  const spawnedAt = Date.now();
  const onChildGone = createChildExitHandler({
    /* 横幅直接写「为什么退出」：此前只有 `code=...`，而用户的问题是
     * 「它是由什么退出的」—— 结论该出现在日志里，不该留给读者去推。 */
    subject: "ComfyUI",
    appendRuntimeLog,
    log: note,
    clearChild: () => {
      if (st.child === child) {
        st.child = undefined;
      }
    },
    context: () => ({
      pid: child.pid ?? null,
      uptimeMs: Date.now() - spawnedAt,
      stopRequested: st.stopRequested === true,
      mode: "bound",
    }),
    onExitReport: (report) => {
      host.markSessionEnd(report);
    },
  });
  child.on("exit", onChildGone);
  /* 异步 spawn 失败（EACCES / 被安全软件拦截 / existsSync 校验与真正 spawn
   * 之间的竞态）走的是 **error 事件**而不是同步抛错，且 `exit` 不会发——
   * 不接住就是 uncaughtException 打挂应用服务，而上面的等待循环拿不到任何
   * 信号、会一直空转到 deadline（设置页手动启动没有 deadline）。按「进程
   * 没了」同形收口：清句柄（isDead 随之判死、用留底给出口）+ 落账（ISSUE #4202）。 */
  child.on("error", (err: Error) => {
    appendRuntimeLog(`[spawn] ComfyUI 子进程启动失败：${err.message}`);
    onChildGone(null, null);
  });

  /* 等待循环：deadline 为 null（设置页手动启动）时不设硬超时，一直等到
   * 就绪、进程退出或用户手动关闭；显式传 timeoutMs 的调用方（任务自动
   * 启动）到点后照旧放弃本次等待。 */
  const result = await waitForComfyReady({
    deadline,
    timeoutDetail,
    readyDetail: "ComfyUI 已启动并就绪",
    onReady: (base) => {
      note(`ComfyUI 已就绪：${base}`);
    },
    /* 用户点了「关闭 ComfyUI」→ 退出循环（child 也会随之消失）。放在
     * child 判断之前，避免把主动关闭误报成「进程启动后立即退出」。 */
    earlyExit: () =>
      st.stopRequested === true
        ? { ok: false, base: null, detail: "已手动关闭 ComfyUI，停止等待启动" }
        : null,
    probe: () => probeChildReady(child),
    /* 子进程句柄被清掉（= 进程已退出）→ 用留底给出可行动的报错。 */
    isDead: () => Promise.resolve(st.child === child ? null : buildEarlyExitDetail(ledger.lines)),
  });
  if (!result.ok) {
    note(result.detail);
  }
  return result;
}

/**
 * bound 模式的一次就绪探测：用子进程 PID 查实际监听端口（不靠端口猜测），
 * 再以 `/system_stats` 确认，避免误认同机其他 ComfyUI 实例。
 */
export async function probeChildReady(child: ReturnType<typeof spawn>): Promise<string | null> {
  const childPid = child.pid;
  /* `ChildProcess.pid` 在类型上是 `number | undefined`，而「spawn 失败」那一档
   * 在运行期也可能给 `null` —— 两个都判掉（类型感知判据会把它读成「恒同值」，
   * 这里按运行期事实保留守卫）。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期可能为 null（类型只写了 undefined）
  if (childPid === undefined || childPid === null) {
    return null;
  }
  const listenPort = await findPidListeningPort(childPid);
  if (listenPort === null) {
    return null;
  }
  const base = comfyUiBaseUrl(listenPort);
  try {
    const r = await fetch(`${base}/system_stats`, { signal: AbortSignal.timeout(2000) });
    if (r.ok) {
      return base;
    }
  } catch {
    /* catch-ignore: HTTP 探测失败：进程在但 /system_stats 还没响应，继续等 */
  }
  return null;
}
