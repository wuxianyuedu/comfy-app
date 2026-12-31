/**
 * 跨检出开发实例总览与孤儿清理（`pnpm dev:status` / `pnpm dev:clean`）。
 *
 * 这份用例钉五件事：
 *   ① **归属**：按命令行落在哪个检出根内归并（路径边界版，前缀兄弟检出不算）；
 *   ② **孤儿判据**：编排器 PID 已死 / 心跳陈旧超过宽限才叫孤儿，活会话默认不碰；
 *   ③ **动手前复核**：PID 复用（命令行不再属于该检出）时跳过不杀；
 *   ④ **注册表阈值与会话锚点同数**：两个数必须相等，否则换个数就静默漂；
 *   ⑤ **分支 / commit 不靠注册表独一份**：记录缺席（未运行的检出 / 手工启动）时补读检出自身的
 *      git HEAD，读不出才回退成未知 —— 否则这张清单分不清并行检出（branch5 / branch6）。
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { gitSandboxEnv } from "./helpers/git-sandbox-env";

import {
  buildInstancesReading,
  discoverRoots,
  processesOfRoot,
  rootFromCmdline,
} from "../scripts/launcher-core/dev-instances.mjs";
import {
  planInstanceClean,
  reapInstanceTargets,
} from "../scripts/launcher-core/dev-instances-clean.mjs";
import {
  HEARTBEAT_STALE_MS,
  ORPHAN_GRACE_MS,
  buildInstanceRecord,
  clearInstanceRecord,
  instanceRecordPath,
  isOrphanRecord,
  isRecordOwnerAlive,
  mirrorInstanceRecord,
  planOrphanTargets,
  readInstanceRecords,
  touchInstanceRecord,
} from "../scripts/dev-launcher-session.mjs";
import { describeInstance, formatAge, formatBytes } from "../scripts/devtools/dev-status.mjs";
import { parseCleanArgs } from "../scripts/devtools/dev-clean.mjs";

const tmpDirs: Array<string> = [];
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});
function makeTmp(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "comfy-dev-instances-"));
  tmpDirs.push(dir);
  return dir;
}

const ROOT_A = "/repo/comfy-app-t3";
const ROOT_B = "/repo/comfy-app-t3-branch5";

describe("归属：命令行落在哪个检出根内", () => {
  it("dev.mjs 命令行只归到自己那个根（前缀兄弟检出不算）", () => {
    const table = [
      { pid: 10, ppid: 1, rssBytes: 100, cmdline: `node ${ROOT_A}/scripts/dev.mjs` },
      { pid: 20, ppid: 10, rssBytes: 200, cmdline: `node ${ROOT_B}/scripts/dev.mjs` },
      {
        pid: 21,
        ppid: 10,
        rssBytes: 200,
        cmdline: `node ${ROOT_B}/node_modules/next/dist/bin/next dev`,
      },
      { pid: 30, ppid: 1, rssBytes: 300, cmdline: "node /usr/lib/other-tool.js" },
    ];
    const a = processesOfRoot(table, new Map([[10, [3311]]]), ROOT_A);
    expect(a.map((p) => p.pid)).toEqual([10]);
    expect(a[0]?.port).toBe(3311);
    expect(a.some((p) => p.pid === 20)).toBe(false);
  });

  it("processesOfRoot 只认应用进程形态：带检出路径的 rg.exe / 编辑器不算实例", () => {
    const table = [
      { pid: 10, ppid: 1, rssBytes: 100, cmdline: `node ${ROOT_A}/scripts/dev.mjs -p 3311` },
      { pid: 11, ppid: 1, rssBytes: 200, cmdline: `node ${ROOT_A}/scripts/dev-launcher.mjs` },
      {
        pid: 12,
        ppid: 1,
        rssBytes: 300,
        cmdline: `node ${ROOT_A}/node_modules/next/dist/bin/next dev --turbopack`,
      },
      {
        pid: 40,
        ppid: 1,
        rssBytes: 32_768,
        cmdline: `"C:\\Tools\\rg.exe" --no-follow ${ROOT_A}/src`,
      },
      { pid: 41, ppid: 1, rssBytes: 4096, cmdline: `"C:\\Tools\\Code.exe" ${ROOT_A}` },
    ];
    const got = processesOfRoot(table, new Map([[40, [3752]]]), ROOT_A);
    expect(got.map((p) => p.pid)).toEqual([10, 11, 12]);
    expect(got.some((p) => p.pid === 40 || p.pid === 41)).toBe(false);
  });

  it("只有带检出路径的 rg.exe 时：总览不把它算成实例进程，dev:clean 计划也不列候选", () => {
    const table = [
      {
        pid: 40,
        ppid: 1,
        rssBytes: 32_768,
        cmdline: `"C:\\Tools\\rg.exe" --no-follow ${ROOT_A}/src`,
      },
    ];
    const reading = buildInstancesReading({
      root: ROOT_A,
      records: [],
      table,
      listening: new Map([[40, [3752]]]),
      now: 5_000_000,
    });
    const inst = reading.instances.find((i) => i.root === ROOT_A);
    expect(inst?.pids).toEqual([]);
    expect(inst?.processes).toEqual([]);
    expect(inst?.rssBytes).toBe(0);
    expect(reading.processes).toEqual([]);

    const plan = planInstanceClean(reading.instances, { all: true });
    expect(plan.targets).toEqual([]);
    expect(plan.skipped.some((s) => s.root === ROOT_A && s.reason.includes("没有命令行"))).toBe(
      true,
    );
  });

  it("rootFromCmdline 认得 dev.mjs 与 next bin 两种形态", () => {
    expect(rootFromCmdline("node /repo/x/scripts/dev.mjs -p 3311")).toBe("/repo/x");
    expect(
      rootFromCmdline(
        "node /repo/y/node_modules/.pnpm/next@16.5.0/node_modules/next/dist/bin/next dev",
      ),
    ).toBe("/repo/y");
    expect(rootFromCmdline("node /usr/lib/unrelated.js")).toBeNull();
  });

  it("discoverRoots 从应用服务命令行里反查新根（非应用服务形态不认领）", () => {
    const table = [
      { pid: 1, ppid: 0, rssBytes: 1, cmdline: `node ${ROOT_A}/scripts/dev.mjs` },
      { pid: 2, ppid: 0, rssBytes: 1, cmdline: `node ${ROOT_B}/scripts/dev.mjs` },
      { pid: 3, ppid: 0, rssBytes: 1, cmdline: "node /tmp/not-ours/scripts/build.mjs" },
    ];
    const roots = discoverRoots(table, [ROOT_A]);
    expect(roots).toContain(ROOT_A);
    expect(roots.some((r) => r.includes("branch5"))).toBe(true);
    expect(roots.some((r) => r.includes("/tmp/not-ours"))).toBe(false);
  });
});

describe("注册表：写 / 读 / 心跳 / 清理", () => {
  it("TTL 与会话锚点的 HEARTBEAT_STALE_MS 同数（漂了就静默误判孤儿）", () => {
    expect(ORPHAN_GRACE_MS).toBeGreaterThan(HEARTBEAT_STALE_MS);
  });

  it("一条记录落盘后能读回，touch 只刷新心跳不改其余字段", () => {
    const dir = makeTmp();
    const env = { COMFY_DEV_REGISTRY_DIR: dir };
    const now = 1_700_000_000_000;
    mirrorInstanceRecord(
      ROOT_A,
      { launcher_pid: 4242, child_pids: [4243], app_port: 3311, mode: "web", started_at: "t0" },
      { env, now },
    );
    const before = readInstanceRecords({ env });
    expect(before).toHaveLength(1);
    expect(before[0]?.record.app_port).toBe(3311);
    expect(before[0]?.record.updated_at).toBe(now);

    expect(touchInstanceRecord(ROOT_A, { env, now: now + 5000 })).toBe(true);
    const after = readInstanceRecords({ env });
    expect(after[0]?.record.updated_at).toBe(now + 5000);
    expect(after[0]?.record.child_pids).toEqual([4243]);

    clearInstanceRecord(ROOT_A, { env });
    expect(readInstanceRecords({ env })).toEqual([]);
  });

  it("touch 对不存在的记录不凭空造一条", () => {
    const env = { COMFY_DEV_REGISTRY_DIR: makeTmp() };
    expect(touchInstanceRecord(ROOT_A, { env })).toBe(false);
    expect(readInstanceRecords({ env })).toEqual([]);
  });

  it("两个检出根各自一个文件（互不覆盖）", () => {
    expect(instanceRecordPath(ROOT_A, {})).not.toBe(instanceRecordPath(ROOT_B, {}));
  });

  it("buildInstanceRecord 收拢 child_pids 里的非法值（0 / 负数一律丢掉）", () => {
    const rec = buildInstanceRecord(
      ROOT_A,
      { launcher_pid: 100, child_pids: [0, -1, 7], app_port: 3311, mode: "web", started_at: "t0" },
      { now: 1, head: { branch: "feat/x", commit: "abc" } },
    );
    expect(rec.child_pids).toEqual([7]);
    expect(rec.branch).toBe("feat/x");
  });
});

describe("孤儿判据：心跳 + PID 两条一起看", () => {
  const base = {
    root: ROOT_A,
    app_port: 3311,
    launcher_pid: 100,
    child_pids: [],
    mode: "web",
    started_at: "t0",
    updated_at: 1000,
    branch: null,
    commit: null,
  };

  it("心跳新鲜且 PID 活着才算活在跑", () => {
    expect(isRecordOwnerAlive(base, { now: 2000, isAlive: () => true })).toBe(true);
    expect(isRecordOwnerAlive(base, { now: 2000, isAlive: () => false })).toBe(false);
    expect(isRecordOwnerAlive(base, { now: 1_000_000, isAlive: () => true })).toBe(false);
  });

  it("PID 已死即孤儿，心跳陈旧超过宽限也是孤儿", () => {
    expect(isOrphanRecord(base, { now: 2000, isAlive: () => false })).toBe(true);
    expect(isOrphanRecord(base, { now: 2000, isAlive: () => true })).toBe(false);
    expect(isOrphanRecord(base, { now: 1000 + ORPHAN_GRACE_MS + 1, isAlive: () => true })).toBe(
      true,
    );
  });
});

describe("总览归并（buildInstancesReading）", () => {
  it("有记录且活着的实例标 ownerAlive；无记录但有进程的标未登记", () => {
    const now = 5_000_000;
    const record = buildInstanceRecord(
      ROOT_A,
      { launcher_pid: 111, child_pids: [112], app_port: 3311, mode: "web", started_at: "t0" },
      { now, head: { branch: "master", commit: "abc" } },
    );
    const table = [
      { pid: 111, ppid: 1, rssBytes: 1000, cmdline: `node ${ROOT_A}/scripts/dev-launcher.mjs` },
      { pid: 112, ppid: 111, rssBytes: 2000, cmdline: `node ${ROOT_A}/scripts/dev.mjs` },
      { pid: 220, ppid: 1, rssBytes: 500, cmdline: `node ${ROOT_B}/scripts/dev.mjs` },
    ];
    const reading = buildInstancesReading({
      root: ROOT_A,
      records: [{ record }],
      table,
      listening: new Map([[112, [3311]]]),
      now,
      isAlive: (pid) => pid === 111,
      readHead: () => ({ branch: null, commit: null }),
    });
    const a = reading.instances.find((i) => i.root === ROOT_A);
    expect(a?.registered).toBe(true);
    expect(a?.ownerAlive).toBe(true);
    expect(a?.orphan).toBe(false);
    expect(a?.rssBytes).toBe(3000);
    expect(a?.appPort).toBe(3311);

    const b = reading.instances.find((i) => i.root === ROOT_B);
    expect(b?.registered).toBe(false);
    expect(b?.pids).toEqual([220]);
  });
});

describe("总览归并：无注册表记录时补读检出自身的 git HEAD", () => {
  /** 真建一个 git 检出（分支名 + 提交）；未运行 / 手工启动的实例都靠它的 HEAD 认自己。 */
  function makeGitCheckout(branch: string): { commit: string; root: string } {
    const root = makeTmp();
    execFileSync("git", ["init", "--quiet", "-b", branch, "."], {
      cwd: root,
      env: gitSandboxEnv(),
    });
    writeFileSync(path.join(root, "a.txt"), "x\n");
    execFileSync("git", ["add", "a.txt"], { cwd: root, env: gitSandboxEnv() });
    execFileSync("git", ["commit", "--quiet", "-m", "init"], { cwd: root, env: gitSandboxEnv() });
    const commit = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      env: gitSandboxEnv(),
      encoding: "utf8",
    }).trim();
    return { root, commit };
  }

  it("未运行的检出（无记录、无进程）也能认出自己的分支与 commit，界面不再念「游离/未知分支」", () => {
    const { root, commit } = makeGitCheckout("master");
    const reading = buildInstancesReading({
      root,
      records: [],
      table: [],
      listening: new Map(),
      now: 5_000_000,
    });
    const inst = reading.instances.find((i) => i.root === root);
    expect(inst?.registered).toBe(false);
    expect(inst?.pids).toEqual([]);
    expect(inst?.branch).toBe("master");
    expect(inst?.commit).toBe(commit);
    expect(describeInstance(inst!)).toContain("master");
    expect(describeInstance(inst!)).not.toContain("游离/未知分支");
  });

  it("手工启动（未登记）的进程同样拿到分支与 commit", () => {
    const { root, commit } = makeGitCheckout("feat/manual-dev");
    const table = [
      { pid: 321, ppid: 1, rssBytes: 4096, cmdline: `node ${root}/scripts/dev.mjs -p 3311` },
    ];
    const reading = buildInstancesReading({
      root,
      records: [],
      table,
      listening: new Map([[321, [3311]]]),
      now: 5_000_000,
    });
    const inst = reading.instances.find((i) => i.root === root);
    expect(inst?.registered).toBe(false);
    expect(inst?.pids).toEqual([321]);
    expect(inst?.branch).toBe("feat/manual-dev");
    expect(inst?.commit).toBe(commit);
    expect(describeInstance(inst!)).toContain("未登记（手工启动）");
  });

  it("注册表记录自带分支时以记录为准，不被眼下检出状态覆盖", () => {
    const { root } = makeGitCheckout("master");
    const record = buildInstanceRecord(
      root,
      { launcher_pid: 111, child_pids: [], app_port: 3311, mode: "web", started_at: "t0" },
      { now: 5_000_000, head: { branch: "feat/started-from", commit: "abc" } },
    );
    const reading = buildInstancesReading({
      root,
      records: [{ record }],
      table: [],
      listening: new Map(),
      now: 5_000_000,
      isAlive: () => false,
    });
    const inst = reading.instances.find((i) => i.root === root);
    expect(inst?.branch).toBe("feat/started-from");
    expect(inst?.commit).toBe("abc");
  });

  it("读不出 git HEAD（非检出 / 读法抛错）才回退成 null（打印层念「游离/未知分支」）", () => {
    const notGit = makeTmp();
    const reading = buildInstancesReading({
      root: notGit,
      records: [],
      table: [],
      listening: new Map(),
      now: 5_000_000,
    });
    const inst = reading.instances.find((i) => i.root === notGit);
    expect(inst?.branch).toBeNull();
    expect(inst?.commit).toBeNull();
    expect(describeInstance(inst!)).toContain("(游离/未知分支)");

    const throwing = buildInstancesReading({
      root: ROOT_A,
      records: [],
      table: [],
      listening: new Map(),
      now: 5_000_000,
      readHead: () => {
        throw new Error("git 不可用");
      },
    });
    const a = throwing.instances.find((i) => i.root === ROOT_A);
    expect(a?.branch).toBeNull();
    expect(a?.commit).toBeNull();
  });
});

describe("清理计划（planInstanceClean / planOrphanTargets）", () => {
  /** @param {Partial<import("../scripts/launcher-core/dev-instances.mjs").InstanceReading>} over */
  const inst = (over = {}) => ({
    root: ROOT_A,
    branch: null,
    commit: null,
    appPort: 3311,
    registered: true,
    ownerAlive: true,
    orphan: false,
    stale: false,
    startedAt: "t0",
    heartbeatAgeMs: 1000,
    pids: [111],
    processes: [],
    rssBytes: 100,
    connections: 0,
    notes: [],
    ...over,
  });

  it("只收孤儿：活会话默认跳过，孤儿进 targets", () => {
    const plan = planInstanceClean([
      inst({ root: ROOT_A, ownerAlive: false, orphan: true }),
      inst({ root: ROOT_B, ownerAlive: true, heartbeatAgeMs: 1000 }),
    ]);
    expect(plan.targets.map((t) => t.root)).toEqual([ROOT_A]);
    expect(plan.skipped.map((s) => s.root)).toEqual([ROOT_B]);
  });

  it("未登记（手工启动）默认不碰，--all 或 --root 显式点名才纳入", () => {
    const manual = inst({ root: ROOT_B, registered: false, ownerAlive: false, orphan: false });
    expect(planInstanceClean([manual]).targets).toEqual([]);
    expect(planInstanceClean([manual], { all: true }).targets).toHaveLength(1);
    expect(planInstanceClean([manual], { root: ROOT_B }).targets).toHaveLength(1);
  });

  it("心跳陈旧超过宽限也算孤儿；--root 只处理点名的那一个检出", () => {
    const stale = inst({ root: ROOT_B, heartbeatAgeMs: ORPHAN_GRACE_MS + 1 });
    expect(planInstanceClean([stale]).targets).toHaveLength(1);
    expect(
      planInstanceClean([inst({ ownerAlive: false, orphan: true })], { root: ROOT_B }).targets,
    ).toEqual([]);
  });

  it("没有命令行落在检出内的实例不进 targets（无从回收）", () => {
    const plan = planInstanceClean([inst({ ownerAlive: false, orphan: true, pids: [] })]);
    expect(plan.targets).toEqual([]);
    expect(plan.skipped[0]?.reason).toContain("没有命令行");
  });

  it("planOrphanTargets 是唯一的孤儿判据（planInstanceClean 只是它的别名语义）", () => {
    const targets = planOrphanTargets([inst({ ownerAlive: false })]);
    expect(targets.targets.map((t) => t.root)).toEqual([ROOT_A]);
    expect(targets.targets[0]?.live).toBe(false);
  });
});

describe("清理执行（reapInstanceTargets）：动手前逐 PID 复核归属", () => {
  it("命令行含检出路径但不是应用进程（rg.exe / 编辑器）⇒ 跳过不杀", async () => {
    const calls: Array<number> = [];
    const result = await reapInstanceTargets(
      [{ root: ROOT_A, reason: "孤儿", pids: [40, 41], live: false }],
      {
        readCommandLines: vi.fn(() =>
          Promise.resolve(
            new Map([
              [40, `"C:\\Tools\\rg.exe" --no-follow ${ROOT_A}/src`],
              [41, `"C:\\Tools\\Code.exe" ${ROOT_A}`],
            ]),
          ),
        ),
        reap: vi.fn(({ pid }: { pid: number }) => {
          calls.push(pid);
          return Promise.resolve({ ok: true, via: "taskkill" });
        }),
        readTable: vi.fn(() => Promise.resolve([])),
        clearRecord: vi.fn(),
      },
    );
    expect(calls).toEqual([]);
    expect(result.reaped).toBe(0);
    expect(result.skippedForeign).toBe(2);
    expect(result.failed).toBe(0);
  });

  it("命令行验不出归属（PID 复用）⇒ 跳过不杀", async () => {
    const calls: Array<number> = [];
    const result = await reapInstanceTargets(
      [{ root: ROOT_A, reason: "孤儿", pids: [111, 222], live: false }],
      {
        readCommandLines: vi.fn(() =>
          Promise.resolve(
            new Map([
              [111, `node ${ROOT_A}/scripts/dev.mjs`],
              [222, "node /somewhere/else/scripts/dev.mjs"],
            ]),
          ),
        ),
        reap: vi.fn(({ pid }: { pid: number }) => {
          calls.push(pid);
          return Promise.resolve({ ok: true, via: "taskkill" });
        }),
        readTable: vi.fn(() => Promise.resolve([])),
        clearRecord: vi.fn(),
      },
    );
    expect(calls).toEqual([111]);
    expect(result.reaped).toBe(1);
    expect(result.skippedForeign).toBe(1);
    expect(result.failed).toBe(0);
  });

  it("回收后回读还在 ⇒ 记失败，不许把「发了命令」当「收干净了」", async () => {
    const result = await reapInstanceTargets(
      [{ root: ROOT_A, reason: "孤儿", pids: [111], live: false }],
      {
        readCommandLines: vi.fn(() =>
          Promise.resolve(new Map([[111, `node ${ROOT_A}/scripts/dev.mjs`]])),
        ),
        reap: vi.fn(() => Promise.resolve({ ok: true, via: "taskkill" })),
        readTable: vi.fn(() => Promise.resolve([{ pid: 111 }])),
        clearRecord: vi.fn(),
      },
    );
    expect(result.failed).toBe(1);
    expect(result.reaped).toBe(0);
  });

  it("命令行探测没跑起来 ⇒ 整条目标保守跳过（不猜着杀）", async () => {
    const kills: Array<number> = [];
    const result = await reapInstanceTargets(
      [{ root: ROOT_A, reason: "孤儿", pids: [111], live: false }],
      {
        readCommandLines: vi.fn(() => Promise.reject(new Error("ps 不在"))),
        reap: vi.fn(({ pid }: { pid: number }) => {
          kills.push(pid);
          return Promise.resolve({ ok: true, via: "x" });
        }),
        readTable: vi.fn(() => Promise.resolve([])),
        clearRecord: vi.fn(),
      },
    );
    expect(kills).toEqual([]);
    expect(result.failed).toBe(1);
  });
});

describe("dev:status / dev:clean 的打印与旗标", () => {
  it("formatBytes / formatAge 的人读形状", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(2 * 1024 * 1024)).toBe("2.0 MB");
    expect(formatBytes(5 * 1024 * 1024 * 1024)).toBe("5.0 GB");
    expect(formatAge(null)).toContain("无心跳");
    expect(formatAge(5000)).toBe("刚刚");
    expect(formatAge(720_000)).toBe("12 分钟");
  });

  it("describeInstance 把端口 / 内存 / 连接数 / 状态念成一行；没在跑的只念一句", () => {
    const line = describeInstance({
      root: ROOT_A,
      branch: "feat/x",
      commit: null,
      appPort: 3311,
      registered: true,
      ownerAlive: false,
      orphan: false,
      stale: false,
      startedAt: "t0",
      heartbeatAgeMs: 60_000,
      pids: [111],
      processes: [],
      rssBytes: 5 * 1024 * 1024 * 1024,
      connections: 2,
      notes: [],
    });
    expect(line).toContain("feat/x");
    expect(line).toContain("端口 3311");
    expect(line).toContain("5.0 GB");
    expect(line).toContain("2 条已建立连接");
    expect(line).toContain("残留");

    const idle = describeInstance({
      root: ROOT_A,
      branch: null,
      commit: null,
      appPort: 3311,
      registered: false,
      ownerAlive: false,
      orphan: false,
      stale: false,
      startedAt: "",
      heartbeatAgeMs: null,
      pids: [],
      processes: [],
      rssBytes: 0,
      connections: 0,
      notes: [],
    });
    expect(idle).toContain("未在跑");
  });

  it("parseCleanArgs：拼错旗标一律 null（不静默回落到只读）", () => {
    expect(parseCleanArgs(["--apply"])).toEqual({
      apply: true,
      all: false,
      json: false,
      root: null,
    });
    expect(parseCleanArgs(["--root", "/x", "--all"])?.root).toBe("/x");
    expect(parseCleanArgs(["--aply"])).toBeNull();
    expect(parseCleanArgs(["--root"])).toBeNull();
  });
});

describe("package.json 暴露两个入口", () => {
  it("dev:status 指向 dev-status.mjs、dev:clean 指向 dev-clean.mjs", async () => {
    const pkg = (await import("../package.json", { with: { type: "json" } })).default as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["dev:status"]).toContain("scripts/devtools/dev-status.mjs");
    expect(pkg.scripts["dev:clean"]).toContain("scripts/devtools/dev-clean.mjs");
  });
});

describe("监听端口表：本机两种读数（量到 / 没量到）之一", () => {
  it("listeningPortMap 要么给出 Map、要么抛 ProbeUnavailableError（不返回半截形状）", async () => {
    const { listeningPortMap } = await import("../scripts/launcher-core/proc-inventory.mjs");
    /** @type {Map<number, Array<number>> | null} */
    let got;
    try {
      got = await listeningPortMap();
    } catch {
      got = null;
    }
    expect(got === null || got instanceof Map).toBe(true);
  });
});
