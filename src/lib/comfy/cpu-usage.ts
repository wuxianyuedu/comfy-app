/**
 * 主机 CPU 占用率采样（纯函数 + 一个模块级上一拍快照）。
 *
 * 为什么用 `os.cpus()` 的 times 差分：`os.loadavg()` 在 Windows 恒为 0，
 * 不能作为跨平台 CPU 占用率。相邻两次采样之间 idle 增量占总增量越低，
 * 这一段的 CPU 越忙；首拍没有基线时返回 `undefined`，不伪造 0%。
 */
import "server-only";

import { cpus } from "node:os";

import { clamp } from "~/lib/clamp";

export type CpuTimesLike = {
  idle: number;
  irq: number;
  nice: number;
  sys: number;
  user: number;
};

export type CpuTimes = {
  idle: number;
  total: number;
};

export type CpuInfoLike = { times: CpuTimesLike };

export function cpuTimesFromCpus(list: ReadonlyArray<CpuInfoLike>): CpuTimes {
  let idle = 0;
  let total = 0;
  for (const cpu of list) {
    const { idle: cpuIdle, irq, nice, sys, user } = cpu.times;
    idle += cpuIdle;
    total += cpuIdle + irq + nice + sys + user;
  }
  return { idle, total };
}

/** 两次采样之间的 CPU 占用率（0–100 整数）；增量非正时返回 null。 */
export function cpuUsagePct(previous: CpuTimes, current: CpuTimes): number | null {
  const totalDelta = current.total - previous.total;
  const idleDelta = current.idle - previous.idle;
  if (totalDelta <= 0 || idleDelta < 0) {
    return null;
  }
  return Math.round(clamp(100 * (1 - idleDelta / totalDelta), 0, 100));
}

let previousSample: CpuTimes | null = null;

/** 采一次 CPU 占用率；首次调用建立基线并返回 undefined。 */
export function sampleCpuUsage(list: ReadonlyArray<CpuInfoLike> = cpus()): number | undefined {
  const current = cpuTimesFromCpus(list);
  const usage = previousSample === null ? undefined : cpuUsagePct(previousSample, current);
  previousSample = current;
  return usage ?? undefined;
}

/** 只给用例：清掉上一拍基线。 */
export function resetCpuUsageSamplerForTest(): void {
  previousSample = null;
}
