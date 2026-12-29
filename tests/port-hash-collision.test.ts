/**
 * 800 槽路径哈希**撞槽**的判据与出口（承接单 7189）。
 *
 * 端口推导把检出路径哈希进 3200~3999 的 800 个槽（`app-port.mjs` / `single_instance.rs`，
 * 四语言同一条公式）；两份检出撞进同槽时端口相同，第二份起不来。这里锁的是起服务之前
 * 那一层：占位者定性（另一份检出 / 另一个 Next 服务 / 其它程序）、出口文案与实测空闲的
 * 候选端口；以及直连入口预检在「本检出自己的服务占着」与「探测不可用」两档下的分寸。
 */
import { describe, expect, it, vi } from "vitest";

import { isRecord } from "~/lib/is-record";
import {
  PORT_OCCUPANT_KIND,
  classifyForeignPortOccupant,
  describePortCollision,
  isAppDevServerCmdline,
  portCollisionNotice,
  reportPortCollision,
  suggestFreePortNear,
} from "../scripts/launcher-core/port-collision.mjs";

const ROOT = "G:/ComfyAPP/comfy-app-t3-branch3";

/** 把 `unknown` 收窄成带 kind 的记录（不直接 `as`）。 */
function expectOccupant(value: unknown): { kind: string; otherRoot: string | null } {
  if (!isRecord(value) || typeof value["kind"] !== "string") {
    throw new Error(`定性结果形状不对：${JSON.stringify(value)}`);
  }
  return {
    kind: value["kind"],
    otherRoot: typeof value["otherRoot"] === "string" ? value["otherRoot"] : null,
  };
}

describe("classifyForeignPortOccupant —— 占位者是谁（另一份检出？别的程序？）", () => {
  it("Windows 带引号的另一检出 dev.mjs：定成另一份检出并认出检出根", () => {
    const got = expectOccupant(
      classifyForeignPortOccupant(
        String.raw`"C:\Program Files\nodejs\node.exe" "F:\AI\other-checkout\scripts\dev.mjs" -p 3311 -H 127.0.0.1`,
        ROOT,
      ),
    );
    expect(got).toEqual({
      kind: PORT_OCCUPANT_KIND.otherCheckoutApp,
      otherRoot: "f:/ai/other-checkout",
    });
  });

  it("POSIX 另一检出 start.mjs 同样命中", () => {
    const got = expectOccupant(
      classifyForeignPortOccupant("node /repos/other/scripts/start.mjs -p 3311", ROOT),
    );
    expect(got).toEqual({
      kind: PORT_OCCUPANT_KIND.otherCheckoutApp,
      otherRoot: "/repos/other",
    });
  });

  it("另一检出的 next dev（直接路径与 pnpm .pnpm 落点）都认得出检出根", () => {
    const direct = expectOccupant(
      classifyForeignPortOccupant(
        String.raw`node "F:\AI\other\node_modules\next\dist\bin\next" dev --turbopack -p 3311`,
        ROOT,
      ),
    );
    expect(direct).toEqual({
      kind: PORT_OCCUPANT_KIND.otherAppServer,
      otherRoot: "f:/ai/other",
    });
    const pnpmLayout = expectOccupant(
      classifyForeignPortOccupant(
        "node /repos/other/node_modules/.pnpm/next@16.4.3/node_modules/next/dist/bin/next dev -p 3311",
        ROOT,
      ),
    );
    expect(pnpmLayout).toEqual({
      kind: PORT_OCCUPANT_KIND.otherAppServer,
      otherRoot: "/repos/other",
    });
  });

  it("next-server 进程标题看不出检出根：otherRoot 如实给 null，不猜", () => {
    const got = expectOccupant(classifyForeignPortOccupant("next-server (v16.4.3)", ROOT));
    expect(got).toEqual({ kind: PORT_OCCUPANT_KIND.otherAppServer, otherRoot: null });
  });

  it("其它程序 / 空命令行：otherProgram", () => {
    expect(expectOccupant(classifyForeignPortOccupant("python /tmp/whatever.py", ROOT))).toEqual({
      kind: PORT_OCCUPANT_KIND.otherProgram,
      otherRoot: null,
    });
    expect(expectOccupant(classifyForeignPortOccupant("", ROOT))).toEqual({
      kind: PORT_OCCUPANT_KIND.otherProgram,
      otherRoot: null,
    });
  });

  it("命令行恰好是本检出自己的应用服务：定成 ownApp，不冒充另一份检出", () => {
    const got = expectOccupant(
      classifyForeignPortOccupant(`node ${ROOT}/scripts/dev.mjs -p 3311`, ROOT),
    );
    expect(got).toEqual({ kind: PORT_OCCUPANT_KIND.ownApp, otherRoot: null });
  });
});

describe("describePortCollision —— 出口文案（现状 + 证据 + 可行动作）", () => {
  it("另一份检出撞槽：点名检出根、给实测空闲的 COMFYAPP_PORT 候选", () => {
    const text = describePortCollision({
      port: 3311,
      occupant: {
        kind: PORT_OCCUPANT_KIND.otherCheckoutApp,
        otherRoot: "f:/ai/other-checkout",
        pids: [4242],
        cmdline: "node f:/ai/other-checkout/scripts/dev.mjs -p 3311",
      },
      suggestion: 3314,
    });
    expect(text).toContain("端口 3311");
    expect(text).toContain("另一份检出的应用服务（检出 f:/ai/other-checkout）（PID 4242）");
    expect(text).toContain("800 个槽");
    expect(text).toContain("COMFYAPP_PORT=3314");
    expect(text).toContain("实测当前空闲");
    expect(text).toContain("占用者命令行：node f:/ai/other-checkout/scripts/dev.mjs -p 3311");
  });

  it("没有候选端口（探测没找到）时出口退化为「填一个空端口」，不编数字", () => {
    const text = describePortCollision({
      port: 3311,
      occupant: { kind: PORT_OCCUPANT_KIND.otherProgram, pids: [77], cmdline: "" },
      suggestion: null,
    });
    expect(text).toContain("其它程序（PID 77）");
    expect(text).toContain("COMFYAPP_PORT=<1~65535 内的空端口>");
    expect(text).not.toContain("COMFYAPP_PORT=undefined");
  });

  it("本检出自己的服务占着：说清同一端口只能起一个，不导向改端口", () => {
    const text = describePortCollision({
      port: 3311,
      occupant: { kind: PORT_OCCUPANT_KIND.ownApp, pids: [9001], cmdline: "" },
      suggestion: 3314,
    });
    expect(text).toContain("本检出的应用服务");
    expect(text).toContain("结束占用该端口的进程");
    expect(text).not.toContain("COMFYAPP_PORT=");
  });

  it("超长命令行截断，避免整行糊进启动页错误面板", () => {
    const text = describePortCollision({
      port: 3311,
      occupant: {
        kind: PORT_OCCUPANT_KIND.otherProgram,
        pids: [1],
        cmdline: `node ${"x".repeat(400)}`,
      },
      suggestion: null,
    });
    const line = text.split("\n").find((item) => item.startsWith("占用者命令行：")) ?? "";
    expect(line.length).toBeLessThan(220);
    expect(line.endsWith("…")).toBe(true);
  });
});

describe("suggestFreePortNear —— 实测空闲的候选端口", () => {
  it("从 +3 起跳过被占的（+1/+2 是 Next 顺延位），返回第一个空闲端口", async () => {
    const tried: Array<number> = [];
    const port = await suggestFreePortNear(3301, {
      probe: (candidate) => {
        tried.push(candidate);
        return candidate === 3306;
      },
    });
    expect(port).toBe(3306);
    expect(tried).toEqual([3304, 3305, 3306]);
  });

  it("候选全不空闲：返回 null（文案退化为「填一个空端口」）", async () => {
    const port = await suggestFreePortNear(3301, { probe: () => false, limit: 8 });
    expect(port).toBeNull();
  });

  it("越过 65535 即停：不再调 probe、不给出越界端口", async () => {
    const probe = vi.fn(() => true);
    const port = await suggestFreePortNear(65_533, { probe });
    expect(port).toBeNull();
    expect(probe).not.toHaveBeenCalled();
  });
});

describe("portCollisionNotice —— 直连入口（pnpm dev / pnpm start）起 Next 之前的预检", () => {
  it("端口空闲：返回 null，也不去读命令行 / 探测候选", async () => {
    const readCommandLines = vi.fn(() => Promise.resolve(new Map<number, string>()));
    const suggest = vi.fn(() => Promise.resolve(3400));
    const notice = await portCollisionNotice({
      port: 3311,
      root: ROOT,
      listeningPids: () => Promise.resolve([]),
      readCommandLines,
      suggest,
    });
    expect(notice).toBeNull();
    expect(readCommandLines).not.toHaveBeenCalled();
    expect(suggest).not.toHaveBeenCalled();
  });

  it("另一份检出的应用服务占着：文案点名撞槽并给候选端口", async () => {
    const notice = await portCollisionNotice({
      port: 3311,
      root: ROOT,
      listeningPids: () => Promise.resolve([5555]),
      readCommandLines: () =>
        Promise.resolve(new Map([[5555, "node /other/scripts/dev.mjs -p 3311"]])),
      suggest: () => Promise.resolve(3402),
    });
    expect(notice).toContain("另一份检出的应用服务（检出 /other）");
    expect(notice).toContain("COMFYAPP_PORT=3402");
  });

  it("本检出自己的应用服务占着：报「已在运行」，不调候选探测", async () => {
    const suggest = vi.fn(() => Promise.resolve(3402));
    const notice = await portCollisionNotice({
      port: 3311,
      root: ROOT,
      listeningPids: () => Promise.resolve([5556]),
      readCommandLines: () =>
        Promise.resolve(new Map([[5556, `node ${ROOT}/scripts/dev.mjs -p 3311`]])),
      suggest,
    });
    expect(notice).toContain("本检出的应用服务");
    expect(suggest).not.toHaveBeenCalled();
  });

  it("端口探测不可用：放行（null）—— 便利预检不把启动挡在探测坏掉上", async () => {
    const notice = await portCollisionNotice({
      port: 3311,
      root: ROOT,
      listeningPids: () => Promise.reject(new Error("netstat 不可用")),
      readCommandLines: () => Promise.resolve(new Map<number, string>()),
      suggest: () => Promise.resolve(null),
    });
    expect(notice).toBeNull();
  });

  it("命令行读不到（权限受限）：仍把占位 PID 报出来，不静默放行", async () => {
    const notice = await portCollisionNotice({
      port: 3311,
      root: ROOT,
      listeningPids: () => Promise.resolve([777]),
      readCommandLines: () => Promise.reject(new Error("CIM 拒绝访问")),
      suggest: () => Promise.resolve(3408),
    });
    expect(notice).toContain("其它程序（PID 777）");
    expect(notice).toContain("COMFYAPP_PORT=3408");
  });
});

describe("reportPortCollision —— 编排器出口（log + error 状态 + staleShell）", () => {
  it("把撞槽说明记 ERROR、把候选端口文案经 staleShell 写进 error 状态，并退 1", async () => {
    const logs: Array<string> = [];
    const statuses: Array<{
      extra: unknown;
      message: string;
      phase: string;
      progress: number;
    }> = [];
    let timelineReports = 0;
    const code = await reportPortCollision(
      {
        port: 3311,
        pids: [4242],
        cmdline: "node /other/scripts/dev.mjs -p 3311",
        kind: PORT_OCCUPANT_KIND.otherCheckoutApp,
        otherRoot: "/other",
      },
      {
        log: (message) => {
          logs.push(message);
        },
        status: (phase, progress, message, extra) => {
          statuses.push({ phase, progress, message, extra });
        },
        reportTimeline: () => {
          timelineReports += 1;
        },
      },
      { suggest: () => Promise.resolve(3340) },
    );
    expect(code).toBe(1);
    expect(timelineReports).toBe(1);
    expect(logs.join("\n")).toContain("COMFYAPP_PORT=3340");
    expect(statuses).toHaveLength(1);
    expect(statuses[0]?.phase).toBe("error");
    expect(statuses[0]?.progress).toBe(1);
    expect(statuses[0]?.message).toContain("端口 3311 被占用");
    const extra = statuses[0]?.extra;
    const record = isRecord(extra) ? extra : {};
    expect(record["error"]).toBe(true);
    const staleShell = typeof record["staleShell"] === "string" ? record["staleShell"] : "";
    expect(staleShell).toContain("另一份检出的应用服务（检出 /other）");
    expect(staleShell).toContain("COMFYAPP_PORT=3340");
  });

  it("候选探测抛错时仍给出「填一个空端口」的出口，不让出口本身变成异常", async () => {
    const logs: Array<string> = [];
    const statuses: Array<unknown> = [];
    const code = await reportPortCollision(
      {
        port: 3311,
        pids: [1],
        cmdline: "",
        kind: PORT_OCCUPANT_KIND.otherProgram,
        otherRoot: null,
      },
      {
        log: (message) => {
          logs.push(message);
        },
        status: (...args) => {
          statuses.push(args);
        },
        reportTimeline: () => undefined,
      },
      { suggest: () => Promise.reject(new Error("绑定探测失败")) },
    );
    expect(code).toBe(1);
    expect(logs.join("\n")).toContain("COMFYAPP_PORT=<1~65535 内的空端口>");
    expect(statuses).toHaveLength(1);
  });
});

describe("isAppDevServerCmdline 随撞槽判据搬入 port-collision.mjs 后语义不变（原导出面保留）", () => {
  it("本检出根 + dev.mjs / next dev 命中，别的检出根不命中", () => {
    expect(isAppDevServerCmdline(`node ${ROOT}/scripts/dev.mjs -p 3311`, ROOT)).toBe(true);
    expect(
      isAppDevServerCmdline(`node "${ROOT}/node_modules/next/dist/bin/next" dev -p 3311`, ROOT),
    ).toBe(true);
    expect(isAppDevServerCmdline("node /other/scripts/dev.mjs -p 3311", ROOT)).toBe(false);
    expect(isAppDevServerCmdline("", ROOT)).toBe(false);
  });
});
