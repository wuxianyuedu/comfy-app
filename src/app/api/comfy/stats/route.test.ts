/**
 * `GET /api/comfy/stats` —— 状态栏显存/内存格的轮询端点（规范 §10 降级要求的落点）。钉四件：有数据按采集器形状转发并补 `processAlive: true` 但不许覆盖采集器字段；
 * 读不到时回落进程级快照 `{ online:false, processAlive: snap.running }`（跑图 GPU 满载时 `/system_stats` 连续超时，只认 HTTP 会把「正在生成」闪报成「未运行」），降级包永远带 `online`；
 * `await connection()` 不能掉（被缓存后状态栏永远停在第一次的值 —— 只会静默坏，是本用例长期存在的理由）。
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getSystemStats = vi.fn<() => Promise<unknown>>();
const getComfyRuntimeSnapshot = vi.fn<() => Promise<unknown>>();
const sampleCpuUsage = vi.fn<() => number | undefined>(() => undefined);

vi.mock("~/lib/comfy/cpu-usage", () => ({
  sampleCpuUsage: () => sampleCpuUsage(),
}));
vi.mock("~/lib/comfyui/client", () => ({
  getSystemStats: () => getSystemStats(),
}));
vi.mock("~/lib/comfyui/status", () => ({
  getComfyRuntimeSnapshot: () => getComfyRuntimeSnapshot(),
}));

beforeEach(() => {
  getSystemStats.mockReset();
  getComfyRuntimeSnapshot.mockReset();
  sampleCpuUsage.mockReset();
  sampleCpuUsage.mockReturnValue(undefined);
  // 默认「进程也不在」：只有专门验回落的用例才需要覆盖它。
  getComfyRuntimeSnapshot.mockResolvedValue({ running: false });
});

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal();
  const { nextServerConnectionMockBoundary } =
    await import("../../../../../tests/helpers/wire-mock-boundary");
  return nextServerConnectionMockBoundary(actual);
});

describe("GET /api/comfy/stats", () => {
  it("在线：转发采集结果并补 processAlive，且不覆盖采集器自己的字段", async () => {
    const payload = {
      online: true,
      vramUsed: 1,
      memory: { gib_used: 6.5, gib_total: 8 },
      system: { os: "windows" },
    };
    getSystemStats.mockResolvedValueOnce(payload);
    const { GET } = await import("./route");
    const res = await GET();
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ...payload,
      processAlive: true,
    });
    // 这一拍根本不该去查进程表（HTTP 已经给出结论）
    expect(getComfyRuntimeSnapshot).not.toHaveBeenCalled();
  });

  it("带上主机 CPU 占用率，ComfyUI 离线也保留", async () => {
    sampleCpuUsage.mockReturnValueOnce(37);
    getSystemStats.mockResolvedValueOnce(null);
    getComfyRuntimeSnapshot.mockResolvedValueOnce({ running: false });
    const { GET } = await import("./route");
    await expect((await GET()).json()).resolves.toEqual({
      online: false,
      cpuUsage: 37,
      processAlive: false,
      vramUsed: 0,
      vramFree: 0,
      vramTotal: 0,
      ramUsed: 0,
      ramTotal: 0,
    });
  });

  it("空对象不算「离线」： `{}` 是「采到了但没字段」，仍走在线档", async () => {
    getSystemStats.mockResolvedValueOnce({});
    const { GET } = await import("./route");
    await expect((await GET()).json()).resolves.toEqual({
      processAlive: true,
    });
  });

  it("采不到 + 进程在跑 → 降级包带 processAlive:true 与全零数值字段（跑图满载不该闪成未运行；形状契约见 #4867）", async () => {
    getSystemStats.mockResolvedValueOnce(null);
    getComfyRuntimeSnapshot.mockResolvedValueOnce({ running: true });
    const { GET } = await import("./route");
    await expect((await GET()).json()).resolves.toEqual({
      online: false,
      processAlive: true,
      vramUsed: 0,
      vramFree: 0,
      vramTotal: 0,
      ramUsed: 0,
      ramTotal: 0,
    });
  });

  it("采不到 + 进程也不在 → 两个都假（状态栏据此显示离线，而不是空白或抛错）", async () => {
    getSystemStats.mockResolvedValueOnce(null);
    getComfyRuntimeSnapshot.mockResolvedValueOnce({ running: false });
    const { GET } = await import("./route");
    await expect((await GET()).json()).resolves.toEqual({
      online: false,
      processAlive: false,
      vramUsed: 0,
      vramFree: 0,
      vramTotal: 0,
      ramUsed: 0,
      ramTotal: 0,
    });
  });

  it("采集器回 undefined 也给完整降级包（判据按真值走，不能回出一个没有 online 字段的结果）", async () => {
    // 类型上 `getSystemStats(): Promise<… | null>` 不该给 undefined，但这里读的
    // 是外部 HTTP 的收口：少一个字段就会让状态栏出现第三种状态。
    getSystemStats.mockResolvedValueOnce(undefined);
    getComfyRuntimeSnapshot.mockResolvedValueOnce({ running: false });
    const { GET } = await import("./route");
    await expect((await GET()).json()).resolves.toEqual({
      online: false,
      processAlive: false,
      vramUsed: 0,
      vramFree: 0,
      vramTotal: 0,
      ramUsed: 0,
      ramTotal: 0,
    });
  });

  it("Cache Components：GET 显式 connection()，不再用旧 route segment config", async () => {
    const mod = await import("./route");
    expect("dynamic" in mod).toBe(false);
    expect("runtime" in mod).toBe(false);
    const src = readFileSync(new URL("route.ts", import.meta.url), "utf8");
    expect(src).toContain("await connection()");
  });
});
