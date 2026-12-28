/**
 * 保活会话的**退出监督器**（`lifecycle-launch` 的拆分件）。
 *
 * 同一时刻最多一个（挂 globalThis 跨 HMR：模块级变量在热重载后换新、旧监督器的
 * interval 还活着，新实例看到 null 会再挂一个 → 双监督器并存、退出横幅双发）。
 * 「本次拉起」与「重启后接管」两条路径共用同一个装配入口。
 */

import { getExitPolicy } from "../app-settings/app-settings.server";
import { COMFYUI_DEFAULT_PORT } from "../endpoints";
import type { getSettingsSync } from "../app-settings/app-settings.server";
import { resolveComfyLaunchPlan } from "./launch-path";
import { findLatestKeepAliveLogs } from "./keepalive-logs";
import { findPidForMainPyDetailed } from "./proc-detect";
import { probeComfyAtPort } from "./probe";
import { resolveLaunchPolicy } from "./lifecycle-derive";
import { reportKeepAliveExit, startComfyExitWatcher } from "./lifecycle-exit";
import type { LaunchHost } from "./lifecycle-launch-types";

/* 当前保活会话的退出监督器（同一时刻最多一个，重新拉起前会被停掉）。
 * 挂 globalThis（#4230）：同文件其它跨 HMR 单例同款——模块级变量在 dev 热重载
 * 后换新、旧监督器的 interval 还活着（unref 后可活到事件循环结束），新实例看到
 * null 会再挂一个 → 双监督器并存、退出横幅可能双发。键名带版本号是既定坑位写法
 * （`??=` 只认键名，不给旧单例补字段）。 */
declare global {
  var comfyKeepAliveWatchV1: { stop: () => void } | null | undefined;
}

function currentKeepAliveWatch(): { stop: () => void } | null {
  return globalThis.comfyKeepAliveWatchV1 ?? null;
}

function setKeepAliveWatch(watch: { stop: () => void } | null): void {
  globalThis.comfyKeepAliveWatchV1 = watch;
}

/**
 * 保活退出监督的统一装配入口：「本次会话拉起」与「重启后接管」两条路径共用。
 * 同一时刻最多一个监督器 —— 重新拉起前会先停掉上一个，否则它会一直盯着旧
 * 会话、把新进程当成「旧的那个回来了」。
 */
export function startKeepAliveWatch(params: {
  /** 配置端口（已解析成最终值）：退出监督的便宜先导探测用（ISSUE #4197）。 */
  configuredPort: number;
  host: LaunchHost;
  isStopped: () => boolean;
  /** 崩溃尾部来源（本次拉起的重定向文件；接管场景给不出来时留空 ——
   *  监督照常工作，只是退出时带不出尾部）。 */
  logs?: { err?: string | undefined; out?: string | undefined };
  mainPy: string;
  note: (msg: string) => void;
}): void {
  currentKeepAliveWatch()?.stop();
  setKeepAliveWatch(
    startComfyExitWatcher({
      findPid: () => findPidForMainPyDetailed(params.mainPy),
      /* 便宜先导信号（ISSUE #4197）：每拍先探配置端口（环回 HTTP 毫秒级），
       * 应答 = 实例活着、不再起 PowerShell 进程表枚举——否则实例在跑多久，
       * WMI 查询就每 10s 陪跑多久。端口不应答（加载中 / 偏移端口 / 抖动）
       * 才落到 findPid 确认，判死判据不变。COMFYUI_BASE（远端实例）时
       * probeComfyAtPort 恒回 null ⇒ 每拍都走进程表，与旧行为一致。 */
      probeAlive: () => probeComfyAtPort(params.configuredPort).then((base) => base !== null),
      isStopped: params.isStopped,
      onExit: (facts) => {
        const report = reportKeepAliveExit({
          facts,
          stopRequested: params.isStopped(),
          appendRuntimeLog: params.host.appendRuntimeLog,
          log: params.note,
          keepAliveLogs: params.logs,
        });
        params.host.markSessionEnd(report);
        /* 监督器已自停：清掉引用，之后若这个实例又活了（外部/别处拉起），
         * 「接管」路径能重新挂上监督。 */
        setKeepAliveWatch(null);
      },
    }),
  );
}

/**
 * 「接管」场景补挂保活退出监督：应用重启后复用了上一次会话拉起的保活实例
 * （或实例由外部启动），那次拉起发生在上一个进程里，本次会话的
 * `launchKeepAliveMode` 根本没机会给它装监督器 —— 于是它之后真没了就只剩
 * 状态轮询里的「未运行」，原因一个字都没有，正是「保活莫名退出」的来源。
 *
 * 只在保活策略下生效（bound 模式有子进程句柄，退出由直连的 exit 事件落）。
 * 幂等：状态轮询 / WS 重连会反复走到这里，监督器一旦挂上就不再重挂 —— 重挂
 * 会把「进程开头时间」重置成最后一次轮询的时刻，存活时长就失真了。
 */
export function ensureKeepAliveWatchOnAdoption(input: {
  host: LaunchHost;
  note: (msg: string) => void;
  settings: ReturnType<typeof getSettingsSync>;
}): void {
  const { host, settings, note } = input;
  if (resolveLaunchPolicy(getExitPolicy().exitKillComfyui) !== "keepAlive") {
    return;
  }
  if (currentKeepAliveWatch() !== null) {
    return;
  }
  const plan = resolveComfyLaunchPlan(settings.comfyuiPath);
  if ("error" in plan) {
    return;
  }
  /* #5655：本轮接管的是上一会话的实例，记一条新的移交起点。否则最新会话标记
   * 还停在端口冲突秒退的那次失败拉起上，对账与移交提示都会读错对象。 */
  host.markSessionStart({ pid: null, mode: "keepAlive" });
  startKeepAliveWatch({
    host,
    mainPy: plan.mainPy,
    configuredPort:
      settings.comfyuiPort && settings.comfyuiPort > 0
        ? settings.comfyuiPort
        : COMFYUI_DEFAULT_PORT,
    logs: findLatestKeepAliveLogs(),
    isStopped: () => host.st.stopRequested === true,
    note,
  });
}
