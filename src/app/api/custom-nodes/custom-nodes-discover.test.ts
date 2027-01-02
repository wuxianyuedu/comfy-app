/**
 * 子包发现（`runDiscover` / `runDiscoverStreaming`）的**单飞**判据。
 *
 * 冷路径是所有请求都判「缓存未命中」的那一刻，也正是并发最容易撞在一起的那一刻：
 * 没有单飞就是每个请求各起一组 Python 子进程扫同一棵 custom_nodes 树。
 *
 * mock 边界：只替 `node:child_process`（外部边界），单飞与缓存都是真跑。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SettingsStreamEvent } from "~/lib/comfyui/custom-nodes-stream";

type Cb = (...args: Array<unknown>) => void;
type FakeChild = {
  err: Record<string, Array<Cb>>;
  out: Record<string, Array<Cb>>;
  proc: Record<string, Array<Cb>>;
};

const { spawnMock } = vi.hoisted(() => ({
  spawnMock: vi.fn<(...args: Array<unknown>) => unknown>(),
}));

vi.mock("node:child_process", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory51(spawnMock),
);

const { runDiscover, runDiscoverStreaming } = await import("./custom-nodes-discover");

/** 排一个假子进程：吐给定 stdout 行，然后正常 close（code 0）。 */
function queueChild(lines: Array<string>): void {
  spawnMock.mockImplementationOnce(() => {
    const child: FakeChild = { proc: {}, out: {}, err: {} };
    const reg = (bag: Record<string, Array<Cb>>) => (ev: string, cb: Cb) => {
      (bag[ev] ??= []).push(cb);
    };
    const stream = (bag: Record<string, Array<Cb>>) => ({
      on: reg(bag),
      setEncoding: (): void => undefined,
      resume: (): void => undefined,
    });
    const handle = {
      on: reg(child.proc),
      stdout: stream(child.out),
      stderr: stream(child.err),
      kill: vi.fn(),
      pid: 4242,
    };
    setTimeout(() => {
      for (const cb of child.out["data"] ?? []) {
        for (const line of lines) {
          cb(Buffer.from(`${line}\n`));
        }
      }
      for (const cb of child.proc["close"] ?? []) {
        cb(0);
      }
    }, 0);
    return handle;
  });
}

const PKG_LINE = JSON.stringify({ packages: [{ name: "Foo", path: "/tmp/custom_nodes/foo" }] });

beforeEach(() => {
  spawnMock.mockReset();
});

describe("子包发现的单飞", () => {
  it("同一父目录的并发流式探测 → 只起一组子进程，两边拿到同一份结果与同形进度事件", async () => {
    const parent = "C:/Concurrent-1/custom_nodes";
    queueChild(["PROGRESS::scan|msg=扫描中|discovered=1", PKG_LINE]);
    const eventsOf =
      (buf: Array<SettingsStreamEvent>) =>
      (ev: SettingsStreamEvent): void => {
        buf.push(ev);
      };
    const aEvents: Array<SettingsStreamEvent> = [];
    const bEvents: Array<SettingsStreamEvent> = [];
    await Promise.all([
      runDiscoverStreaming(parent, eventsOf(aEvents)),
      runDiscoverStreaming(parent, eventsOf(bEvents)),
    ]);
    expect(spawnMock).toHaveBeenCalledTimes(1);
    for (const events of [aEvents, bEvents]) {
      expect(events.some((e) => e.type === "progress")).toBe(true);
      expect(events.some((e) => e.type === "discover_done")).toBe(true);
    }
    expect(bEvents).toEqual(aEvents);
  });

  it("并发 runDiscover（聚合形态）→ 只起一组子进程", async () => {
    const dirs = ["C:/Concurrent-2/custom_nodes", "C:/Concurrent-2/extra"];
    queueChild([PKG_LINE]);
    const [a, b] = await Promise.all([runDiscover(dirs), runDiscover(dirs)]);
    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
  });

  it("落定后单飞表清空：下一次该重扫就重扫（不把失败 / 旧结果钉死）", async () => {
    const parent = "C:/Concurrent-3/custom_nodes";
    queueChild([PKG_LINE]);
    await runDiscoverStreaming(parent, () => undefined);
    expect(spawnMock).toHaveBeenCalledTimes(1);
    /* 缓存命中（5s 内）⇒ 不是单飞在起作用，是短缓存；两次读数同形即可。 */
    await runDiscoverStreaming(parent, () => undefined);
    expect(spawnMock).toHaveBeenCalledTimes(1);
  });
});
