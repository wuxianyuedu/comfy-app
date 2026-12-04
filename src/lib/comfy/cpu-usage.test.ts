/** CPU 占用率采样纯函数（#5893）：首拍不伪造 0%，差分夹在 0–100。 */
import { describe, expect, it } from "vitest";

import {
  cpuTimesFromCpus,
  cpuUsagePct,
  resetCpuUsageSamplerForTest,
  sampleCpuUsage,
} from "./cpu-usage";

function cpu(idle: number, user: number) {
  return { times: { idle, irq: 0, nice: 0, sys: 0, user } };
}

describe("cpu-usage", () => {
  it("多核 times 汇总 idle / total", () => {
    expect(cpuTimesFromCpus([cpu(10, 30), cpu(20, 40)])).toEqual({ idle: 30, total: 100 });
  });

  it("按 idle 增量算占用率并夹在 0–100", () => {
    expect(cpuUsagePct({ idle: 100, total: 200 }, { idle: 100, total: 300 })).toBe(100);
    expect(cpuUsagePct({ idle: 100, total: 200 }, { idle: 150, total: 300 })).toBe(50);
    expect(cpuUsagePct({ idle: 100, total: 200 }, { idle: 200, total: 300 })).toBe(0);
    expect(cpuUsagePct({ idle: 100, total: 200 }, { idle: 100, total: 200 })).toBeNull();
  });

  it("首拍只建基线，第二拍才给读数", () => {
    resetCpuUsageSamplerForTest();
    expect(sampleCpuUsage([cpu(10, 10)])).toBeUndefined();
    expect(sampleCpuUsage([cpu(20, 20)])).toBe(50);
  });
});
