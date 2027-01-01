/**
 * dev:status 实例读数的 `stale`：按心跳超期阈值判，不再对已登记记录恒为 true。
 */
import { describe, expect, it } from "vitest";

import { buildInstancesReading } from "../scripts/launcher-core/dev-instances.mjs";
import { HEARTBEAT_STALE_MS, buildInstanceRecord } from "../scripts/dev-launcher-session.mjs";

const ROOT_A = "/repo/comfy-app-t3";

describe("dev:status 实例读数的 stale", () => {
  it("刚心跳过为 false，超过 HEARTBEAT_STALE_MS 才为 true（不再恒真）", () => {
    const now = 5_000_000;
    const root = buildInstanceRecord(
      ROOT_A,
      { launcher_pid: 111, child_pids: [], app_port: 3311, mode: "web", started_at: "t0" },
      { now, head: { branch: "master", commit: "abc" } },
    ).root;
    const recordAt = (updatedAt: number) =>
      buildInstanceRecord(
        ROOT_A,
        { launcher_pid: 111, child_pids: [], app_port: 3311, mode: "web", started_at: "t0" },
        { now: updatedAt, head: { branch: "master", commit: "abc" } },
      );
    const readAt = (record: ReturnType<typeof buildInstanceRecord>) =>
      buildInstancesReading({
        root,
        records: [{ record }],
        table: [],
        listening: new Map(),
        now,
        isAlive: () => true,
        readHead: () => ({ branch: null, commit: null }),
      }).instances.find((i) => i.root === root);

    const fresh = readAt(recordAt(now - HEARTBEAT_STALE_MS));
    expect(fresh?.stale).toBe(false);
    expect(fresh?.orphan).toBe(false);

    const old = readAt(recordAt(now - HEARTBEAT_STALE_MS - 1));
    expect(old?.stale).toBe(true);
    // 宽限是心跳阈值的 10 倍：stale 与 orphan 各按各的阈值，不再互相打脸。
    expect(old?.orphan).toBe(false);
  });
});
