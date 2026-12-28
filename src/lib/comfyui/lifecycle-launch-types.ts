/**
 * ComfyUI 启动编排的**契约叶子**（`lifecycle-launch` 及其拆分件共用）。
 *
 * 为什么单独一份：`LaunchHost` / `EnsureCtx` / `EnsureResult` 与两个保活节拍常量
 * 被主文件、保活拉起、保活监督器三方同时引用。留在主文件里会形成
 * `launch ⇄ keepalive-*` 的导入环 —— §12.7 的判据只看 AST 上有没有 import 边，
 * `import type` 同样算边。
 */

import type { spawn } from "node:child_process";

import type { ComfyExitReport } from "./lifecycle-exit";
import type { CpuLimitMode } from "./cpu-limit";

export type EnsureResult = {
  base: string | null;
  detail: string;
  ok: boolean;
  /** 保活拉起的进程因端口被占而绑定失败（caller 据此转「等待已有实例就绪」）。 */
  portConflict?: boolean;
};

/** 保活启动的进程存在性检查：宽限期（解释器冷启动也要时间）后才首次检查，

 *  之后限频复查 —— 防止把「正在启动」误判为「没起来」，也避免每轮轮询
 *  都扫一次进程表。 */
export const COMFY_KEEPALIVE_GRACE_MS = 15_000;
export const COMFY_KEEPALIVE_PROCESS_CHECK_INTERVAL_MS = 5000;

/** 宿主提供的能力（`lifecycle.ts` 注入；本模块不反向 import 它）。 */
export type LaunchHost = {
  /** 写本次启动的 runtime 日志一行。 */
  appendRuntimeLog: (line: string) => void;
  /**
   * 开一次启动的日志文件（`comfyui-runtime-<时刻>.log`），返回它的路径。
   *
   * 由拉起**之前**那一步调用 —— 一次启动一份文件之后，「本次启动的日志在哪」
   * 是文件本身回答的（不在是同一份文件里靠横幅分段）。同秒内重复启动由写入器
   * 分叉出 `-2` / `-3`，不会覆盖前一次的现场。
   */
  beginRuntimeSession: () => string;
  /** 清掉「关闭中」标记（进程已确认退出 / 用户重新点了启动）。 */
  clearComfyStopping: () => void;
  /** 本地时间戳（保活重定向文件名用）。 */
  localTimestamp: () => string;
  /** 记下「本次会话结束了」。应用自己也一起没了时这一步不会发生 ——
   *  那正是下次启动要反推的情况。 */
  markSessionEnd: (report: ComfyExitReport) => void;
  /** 记下「本次会话开始了」（写 `log/services/comfyui-last-session.json`）。 */
  markSessionStart: (info: { mode: "keepAlive" | "bound"; pid: number | null }) => void;
  /** 探测 ComfyUI 是否可达（注入以避免 `本模块 → lifecycle.ts` 的循环依赖）。 */
  probeComfyUi: (timeoutMs?: number) => Promise<string | null>;
  /** 启动单飞锁与子进程句柄（HMR 单例）。 */
  st: {
    child?: ReturnType<typeof spawn> | undefined;
    childDetached?: boolean | undefined;
    stopRequested?: boolean;
  };
};

/** 启动编排的上下文：把「怎么记日志」「探到多少事实」显式传下去，让两条
 *  启动路径（keepAlive / bound）与等待循环都不再闭包捕获 `ensureComfyUiReady`
 *  的局部状态 —— 这正是 ISSUE #570 第 1~3 项要拆掉的那 288 行 IIFE。 */
export type EnsureCtx = {
  /** 最终启动参数（已含 --port / --enable-cors-header / 额外参数）。 */
  args: Array<string>;
  /** 配置端口（0 / 未配置已按平台默认解析成最终值）：保活退出监督器的便宜
   *  先导探测用它（ISSUE #4197），两条保活装配路径共用同一个口径。 */
  configuredPort: number;
  /** 生效的 CPU 档位（ISSUE #1959）。在拉起前解析一次、两条路径共用 ——
   *  「哪一档」是用户设置，与「怎么起」无关，不该在两条路径里各判一遍。 */
  cpuLimitMode: CpuLimitMode;
  /** 硬超时绝对时间戳；null = 不设硬超时。 */
  deadline: number | null;
  /** 记一条日志（logger + onLog + 运行日志文件）。 */
  note: (msg: string) => void;
  /** 解析出的启动计划（cmd / args / cwd / mainPy）。 */
  plan: { cmd: string; cwd: string; mainPy: string };
  /** 子进程环境（含 PYTHONIOENCODING / PYTHONUTF8 / 桌面实例 envVars）。 */
  stdioEnv: NodeJS.ProcessEnv;
  /** 超时未就绪文案（**唯一一处**，两条路径共用）。 */
  timeoutDetail: string;
};
