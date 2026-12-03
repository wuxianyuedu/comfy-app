"use client";

// ── 底部状态栏「应用服务」那一格的 controller（规范 17 §17.2 第②层）──────
// 把探测原始事实（最近一次成功与否 / 是否曾探通 / 是否刚重启）折叠成视图
// 直接可渲染的文案与色调。判据本身在 ~/lib/dev-server-status（纯函数），
// 这里只做「取事实 → 调判据」的接线，便于 renderHook 断言。

import { deriveDevServerStatus, type DevServerStatus } from "~/lib/shell/dev-server-status";
import type { DevCheckoutIdentity } from "~/lib/shell/dev-checkout-identity";

import { useDevServerLiveness } from "./use-dev-server-liveness";

export type DevServerStatusViewModel = {
  /**
   * 这份进程跑的是**哪个检出**（开发检出才有；standalone 为 null）。
   * 多个实例同时开着时，底部状态栏靠它说清「这个窗口是哪份代码」（ISSUE #5683）。
   */
  checkout: DevCheckoutIdentity | null;
  /**
   * 当前是哪一次**启动**（launcher 的 runId）。
   * 消息中心用它把历史消息按「每一次启动」分组，并标出哪一组是当前这一次
   *（见 `~/lib/shell/message-run-groups`）。
   */
  currentRunId: string | null;
  /** 上一次结束记录的落盘时刻（毫秒）；无记录为 null。 */
  lastExitAt: number | null;
  /** 最近一次**真正**重启的时刻（页脚弱化展示用）。 */
  lastRestartAt: number | null;
  /**
   * 这一拍探活端点应答的**原文**（`null` = 还没探通）。给「按应答判应用形态」的
   * 读侧用（`AppRuntimeProvider`，ISSUE #5879）—— 与 `checkout` 同一批落。
   */
  probePayload: Record<string, unknown> | null;
  /**
   * 这一份进程对本次页面会话来说是新的（冷启动 / 真重启；整页刷新**不算**）。它是「进程换了
   * 一个」的唯一判据：探活失败可能只是显示器关闭 / 后台节流 / 瞬时断网，而刷新并没有换进程；
   * 消息中心「已启动 / 已恢复」那条建在它上面，也是 `useDevServerLiveness` 的唯一消费方。
   */
  processIsNew: boolean;
  /**
   * 最后一拍之前**没人在探测**的那一段（毫秒，0 = 紧接上一拍）。
   * 「应用服务已恢复」那条消息要它：那一段里服务是否可达没人问过，
   * 「断开持续了多久」必须带这个注脚（`~/lib/shell/app-service-message`）。
   */
  unprobedMs: number;
} & DevServerStatus;

export function useDevServerStatus(): DevServerStatusViewModel {
  const {
    restarting,
    processIsNew,
    lastRestartAt,
    lastExit,
    lastExitAt,
    reachable,
    routeTableStale,
    processAlive,
    everOnline,
    currentRunId,
    checkout,
    probePayload,
    unprobedMs,
  } = useDevServerLiveness();
  const derived = deriveDevServerStatus({
    everOnline,
    routeTableStale,
    /* 喂「抗抖动后」的可达性（`probeOk` 是单拍事实，冷编译超时那种抖动会在
     * 这里被滤掉），见 use-dev-server-liveness 的 OFFLINE_CONFIRM_FAILURES。 */
    reachable,
    restarted: restarting,
    lastRestartAt,
    lastExit,
    /* 进程外信号（ISSUE #4146）：探活失败时区分「进程没了（真断开）」与
     * 「进程在、一时答不上（软状态 unresponsive）」；null = 没有这条通道，
     * 退回纯 HTTP 判据。 */
    processAlive,
  });
  return {
    ...derived,
    lastRestartAt,
    lastExitAt,
    processIsNew,
    currentRunId,
    checkout,
    probePayload,
    unprobedMs,
  };
}
