// ci-github-mirror-push 的判据（原 `tests/ci-github-mirror-push.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：入口终点与 once 档。
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CODE,
  MIRROR_ENTRY_TIMEOUT_MS,
  runMirror,
  runMirrorEntry,
} from "../../scripts/ci/ci-github-mirror-push.mjs";
import { SHA, okEnv, remoteRefLine, gitOk } from "../helpers/ci-mirror-push-fixtures";

/** 入口那一层的终点（`861623ced` 的回归）。
 * 现场：`ci-github-mirror-push.mjs:765` 顶层 `await import('./ci-github-mirror-master.mjs')`，而那一份**静态** import 本文件 ⇒ ESM 循环顶层 await 互等永不 settle；
 * Node 报 `Warning: Detected unsettled top-level await` 退 13，日志里没有三态读数（`.cnb.yml` 那格 10m 一次都没走到）。
 * 这里钉三件事：装载悬挂 ⇒ 假定时器到点退 2 并念清在等什么；执行面抛错 ⇒ 退 2 且 `--readout` 不折零；真进程不再落到 exit 13 那档兜底。 */
describe("runMirrorEntry（入口的终点）", () => {
  /** 假定时器：`armed[0].cb()` 就是「到点」，一次真分钟都不等。 */
  function fakeTimers() {
    const armed: Array<{ cb: () => void; ms: number }> = [];
    const cleared: Array<unknown> = [];
    return {
      armed,
      cleared,
      clearTimer: (handle: unknown) => {
        cleared.push(handle);
      },
      setTimer: (cb: () => void, ms: number) => {
        armed.push({ cb, ms });
        return `timer-${String(armed.length)}`;
      },
    };
  }

  it("上限短于镜像格外框（10m），否则超时形同虚设", () => {
    expect(MIRROR_ENTRY_TIMEOUT_MS).toBeLessThan(10 * 60_000);
    expect(MIRROR_ENTRY_TIMEOUT_MS).toBeGreaterThan(0);
  });

  it("master 档装载悬挂 ⇒ 假时钟到点退 2，并念「在等什么 / 等了多久 / 最后读数 / 为什么非零」", async () => {
    const timers = fakeTimers();
    const heard: Array<string> = [];
    const pending = runMirrorEntry({
      clearTimer: timers.clearTimer,
      env: {},
      /* 永不 settle 的装载：体内那句 `0` 只是让「空函数」那条 lint 判据闭嘴。 */
      importMaster: () => new Promise<never>(() => 0),
      log: (line: string) => heard.push(line),
      master: true,
      readout: true,
      setTimer: timers.setTimer,
    });
    /* 定时器是同步挂上的 —— 「每一次等待都有终点」的落点就在这一颗。 */
    expect(timers.armed).toHaveLength(1);
    expect(timers.armed[0]?.ms).toBe(MIRROR_ENTRY_TIMEOUT_MS);
    timers.armed[0]?.cb();
    const code = await pending;
    /* 悬挂不属于三态任何一形：`--readout` 折零以「已拿到读数」为前提 ⇒ 这里**必须**退 2。 */
    expect(code).toBe(CODE.NO_FACT);
    expect(timers.cleared).toHaveLength(1);
    const all = heard.join("\n");
    expect(all).toContain("结论：exit 2 —— 等待超时：装载 --master 的执行面");
    expect(all).toContain("在等什么：动态 import ./ci-github-mirror-master.mjs");
    expect(all).toContain("等了多久：30s（到点；上限 MIRROR_ENTRY_TIMEOUT_MS，外框 10m 之内）");
    expect(all).toContain("最后读数：（还没打出任何读数：卡在模块装载）");
    expect(all).toContain("--readout 折零以「已拿到读数」为前提");
  });

  it("装载完成 ⇒ 定时器立刻清掉，跑完照旧折读数档（退 0）", async () => {
    const timers = fakeTimers();
    const heard: Array<string> = [];
    const code = await runMirrorEntry({
      clearTimer: timers.clearTimer,
      env: {},
      importMaster: () =>
        Promise.resolve({
          runMasterMirror: (runIo) => {
            runIo.log("[mirror-master] DRY-RUN：没推，计划如上");
            return Promise.resolve(CODE.OK);
          },
        }),
      log: (line: string) => heard.push(line),
      master: true,
      readout: true,
      setTimer: timers.setTimer,
    });
    expect(code).toBe(CODE.OK);
    expect(timers.cleared).toHaveLength(1);
    expect(heard.join("\n")).not.toContain("等待超时");
  });

  it("执行面抛错 ⇒ 退 2（`--readout` 不折零），最后读数念出抛错前那一行", async () => {
    const timers = fakeTimers();
    const heard: Array<string> = [];
    const code = await runMirrorEntry({
      clearTimer: timers.clearTimer,
      env: {},
      log: (line: string) => heard.push(line),
      readout: true,
      runPr: (runIo) => {
        runIo.log("[mirror] 卡在推送这一跳");
        throw new Error("git push spawn 失败");
      },
      setTimer: timers.setTimer,
    });
    expect(code).toBe(CODE.NO_FACT);
    const all = heard.join("\n");
    expect(all).toContain("结论：exit 2 —— 入口抛错（git push spawn 失败）");
    expect(all).toContain("最后读数：[mirror] 卡在推送这一跳");
  });

  it("真进程回归：--master --dry-run 不再落到 Node 的 exit 13 兜底", () => {
    /* 现场那一跑就是这颗：`Detected unsettled top-level await` + EXITCODE=13。
     * 令牌留空 ⇒ 走 fail-closed 的 exit 2，不发任何网络请求。 */
    const script = path.resolve(
      import.meta.dirname,
      "..",
      "..",
      "scripts",
      "ci/ci-github-mirror-push.mjs",
    );
    const result = spawnSync(process.execPath, [script, "--master", "--dry-run"], {
      cwd: path.resolve(import.meta.dirname, "..", ".."),
      encoding: "utf8",
      env: { ...process.env, GITHUB_MIRROR_TOKEN: "" },
    });
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const stderr = result.stderr ?? "";
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const stdout = result.stdout ?? "";
    expect(stderr).not.toContain("unsettled top-level await");
    expect(result.status).not.toBe(13);
    expect(result.status).toBe(CODE.NO_FACT);
    expect(stdout).toContain("[mirror-master] 结论：exit 2");
  });
});

/* ── 托管机镜像实验（那次改动）：once 档与「等托管机」前置 ──────────────────── */
describe("once 档：四跳各只试一次，失败了也不重试（那次改动 / 那次改动）", () => {
  /** 自带迷你假件（runMirror 的 `harness` 在另一个 describe 的作用域里）：只数刀数与听读数。 */
  function onceHarness(opts: { lfsCode?: number; lfsStderr?: string; pushCode?: number } = {}) {
    const heard: Array<string> = [];
    const pushes: Array<Array<string>> = [];
    const lfsPushes: Array<Array<string>> = [];
    const runGit = (args: Array<string>) => {
      if (args[0] === "rev-parse") {
        return {
          code: 0,
          stdout: `${SHA}
`,
          stderr: "",
        };
      }
      if (args[0] === "ls-remote") {
        return {
          code: 0,
          stdout: `${remoteRefLine(String(args[2] ?? "refs/heads/main"))}
`,
          stderr: "",
        };
      }
      /* `lfs ls-files --json` 是推送后的对象核对清单：不是一次 `lfs push`，别记进 lfsPushes
       * （缺省清单为空 ⇒ 不发 batch 请求）。 */
      if (args.includes("ls-files")) {
        return { code: 0, stdout: JSON.stringify({ files: [] }), stderr: "" };
      }
      if (args.includes("lfs")) {
        lfsPushes.push(args);
        return { code: opts.lfsCode ?? 0, stdout: "", stderr: opts.lfsStderr ?? "" };
      }
      if (args.includes("push")) {
        pushes.push(args);
        return {
          code: opts.pushCode ?? 0,
          stdout: "",
          /* egress 形状才进重试面（认证 / 拒收类一次交账）—— 缺省档要量的是重试阶梯本身。 */
          stderr: opts.pushCode ? "Failed to connect to github.com port 443 after 21066 ms" : "",
        };
      }
      return gitOk(args);
    };
    const io = {
      cnbJson: () => null,
      env: okEnv,
      fetchImpl: () => Promise.resolve(new Response(null, { status: 204 })),
      log: (line: string) => heard.push(line),
      mkdirSync: () => undefined,
      root: "/repo",
      runGit,
      sleep: () => Promise.resolve(),
      writeFileSync: () => undefined,
    };
    return { heard, io, lfsPushes, pushes };
  }

  it("推送那一跳：once ⇒ 恰好 1 刀；缺省 ⇒ 吃满重试阶梯", async () => {
    const onceRun = onceHarness({ pushCode: 1 });
    const onceCode = await runMirror({ ...onceRun.io, once: true });
    expect(onceCode).toBe(CODE.NO_FACT);
    expect(onceRun.pushes, "once 档不许有第二刀").toHaveLength(1);

    const retryRun = onceHarness({ pushCode: 1 });
    const retryCode = await runMirror(retryRun.io);
    expect(retryCode).toBe(CODE.NO_FACT);
    expect(retryRun.pushes.length, "缺省档必须还在重试（兜底语义没被顺手拆掉）").toBeGreaterThan(1);
  });

  it("LFS 那一跳：once ⇒ 恰好 1 刀；缺省 ⇒ 吃满 LFS 的重试阶梯", async () => {
    const egress = "Failed to connect to github.com port 443 after 21066 ms";
    const onceRun = onceHarness({ lfsCode: 1, lfsStderr: egress });
    const onceCode = await runMirror({ ...onceRun.io, once: true });
    expect(onceCode).toBe(CODE.FAIL);
    expect(onceRun.lfsPushes, "once 档的 LFS 跳不许有第二刀").toHaveLength(1);

    const retryRun = onceHarness({ lfsCode: 1, lfsStderr: egress });
    await runMirror(retryRun.io);
    expect(retryRun.lfsPushes.length, "缺省档必须还在重试").toBeGreaterThan(1);
  });
});
