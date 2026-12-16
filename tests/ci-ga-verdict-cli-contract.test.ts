/**
 * `scripts/ci/ci-ga-verdict-readout.mjs` 的**进程级契约**（argv / env / 退出码那一层）。
 *
 * 上面几层都有判据了：纯判据（`fold` / `identity-hints` / `hints`）、工厂
 * （`identity-reader`）、编排 `main()`（`ci-ga-verdict-readout.test.ts`，注入 `fetchImpl`
 * 与假的 `sleep`）。**唯独 `main()` 之外那一层没有人判**：`process.argv.slice(2)` 怎么切、
 * `process.env` 怎么读、`main()` 的返回值怎么变成退码、以及 `invokedDirectly` 那道守卫
 * （`ci-ga-verdict-readout.mjs` 尾部）—— `main()` 的用例一个都覆盖不到它，因为那些用例
 * 直接 import 函数，从来不经过进程入口。
 *
 * 这里只钉**不依赖平台读数**的那两档，它们自带确定性，不需要等时间、也不需要把平台 mock
 * 做全：
 *
 *   ① 前提不全（PR 号 / 仓库 slug / 令牌）⇒ 退 `2`，逐条念出缺了哪一项，且**一次请求
 *      都不发** —— 不许拿空令牌去撞平台（撞了也只会换回 401，读的人会当成"平台挂了"）；
 *   ② `--dry-run` ⇒ 退 `2`，只回显它会打的那条 URL，**同样一次请求都不发**。
 *
 * ## 为什么「绿 / 红」那两档不在这里
 *
 * 真跑时它们**不必然立即收工**：本机没有 `cnb`、归属链那条 `build/logs` 在 PR 档恒 403，
 * 于是那行 status 认不出绑的是哪个 sha —— 判据按设计念「读不出来 ≠ 本跑的回调不会来」，
 * 继续等满预算（`ownersDenied` 那一档，ISSUE #6452）。线上那一跑能收工，是因为
 * **runner 上有 `cnb`** 且能读到回调 build 绑的 sha。
 *
 * 要把这两档也搬进进程级契约，得先有一个完整平台 mock（statuses + `build/logs` 归属 +
 * 构建记录三条，形状按 `readCallbackOwners` 的约定），单独立案做 —— 不在这里用猜的信封
 * 凑（猜错时用例长成「永远等 70m」，只能靠强杀收场，而强杀在 Windows 上会把未 flush 的
 * stdout 一起丢掉，读数反而不可信）。
 */
import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");
const CLI = path.join(ROOT, "scripts", "ci", "ci-ga-verdict-readout.mjs");
const PR = 6635;
const REPO = "moon-read/comfy-app-t3";
const MERGE_SHA = "abcdef0123456789abcdef0123456789abcdef01";
const STATUS_PREFIX = "cnb/api_trigger_ga_verdict";
/** 子进程最长活多久：到点强杀，用已捕到的输出说失败原因（不让整条用例挂 30s）。
 *  两档被测行为都在 1~2s 内自己收工 —— 这一枚是**看门狗**，不是「等一段时间」。 */
const CHILD_KILL_MS = 20_000;

/**
 * 子进程环境里**一律先清空**的那几格。
 *
 * `CNB_TOKEN` 不是可选的：平台 PR 流水线自己就注入它，于是在 CI 上跑「缺令牌」那一档时，
 * 若不显式清掉，用例拿到的是一枚真令牌 —— 前提齐了、命令去轮询，断言「退 2」当场红，
 * 而红的是**用例自己的现场没擦干净**、不是被测行为（本地绿、平台红的典型形态）。
 *
 * `CNB_API_ENDPOINT` 同理由各用例指到本机桩：留空会回落到 `https://api.cnb.cool`，
 * 「一次请求都不发」就变成一句打不中的断言。
 */
const SCOPED_ENV = {
  ALL_PROXY: "",
  CNB_API_ENDPOINT: "",
  CNB_COMMIT: "",
  CNB_PULL_REQUEST_IID: "",
  CNB_PULL_REQUEST_MERGE_SHA: "",
  CNB_REPO_SLUG: "",
  CNB_TOKEN: "",
  CNB_TRIGGER_TOKEN: "",
  GA_CALLBACK_SHA: "",
  /* 判定格（`judge`）那几枚同理：它是**纯 env 折叠**的一条 build，环境里若漏进
   * 平台的 `GA_VERDICT`，(判据那三档) 会当场全绿 —— 而绿的是宿主环境、不是被测行为。 */
  GA_PR_NUMBER: "",
  GA_ROLE: "",
  GA_VERDICT: "",
  HTTP_PROXY: "",
  HTTPS_PROXY: "",
  /* 标题格（`title`）会在「前两条路都没有标题」时回落站内补读：漏进 `GITHUB_EVENT_PATH`
   * 就会真去读一个文件，把「前提全缺」那一档的前提补齐。`GITHUB_ENV` 同理且**更要紧** ——
   * GA 的每一步都带它，漏清则本机那条「没有 GITHUB_ENV ⇒ 退 2」的用例在平台上走的是
   * 另一支（本地绿、平台红的典型形态）。 */
  GITHUB_ENV: "",
  GITHUB_EVENT_PATH: "",
};

const tempBins: Array<string> = [];

const servers: Array<http.Server> = [];

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.close();
  }
  for (const dir of tempBins.splice(0)) {
    rmSync(dir, { force: true, recursive: true });
  }
});

/** 本机平台替代品：被测的两档都只期望它**一次也不被请求**（命中即记下来好断言）。 */
async function platformStub() {
  const seen: Array<string> = [];
  const server = http.createServer((req, res) => {
    seen.push(String(req.url ?? ""));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        data: [
          {
            context: `${STATUS_PREFIX}/pipeline-1(GA 判决回调)`,
            description: "success [1s]",
            state: "success",
            target_url: "https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/cnb-stub-1#001",
            updated_at: "2026-12-13T08:00:00Z",
          },
        ],
      }),
    );
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve();
    });
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return { endpoint: `http://127.0.0.1:${String(port)}`, seen, server };
}

/** 起一道真进程，回退出码与两路输出（到点强杀，把已有输出带回来）。 */
async function runCli(
  args: Array<string>,
  env: Record<string, string>,
  cli: string = CLI,
): Promise<{ code: number | null; killed: boolean; stderr: string; stdout: string }> {
  // sleep-ok: 到点强杀的看门狗（子进程自己收工时 `clearTimeout` 立即撤掉；不是等条件，也不是赌时间）
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args], {
      cwd: ROOT,
      env: { ...process.env, ...SCOPED_ENV, ...env },
    });
    let stdout = "";
    let stderr = "";
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      child.kill("SIGKILL");
    }, CHILD_KILL_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, killed, stderr, stdout });
    });
  });
}

/** 前提齐的那一套（`--skip-evidence`：取证走的是平台执行者，不在这一层判）。 */
const READY_ARGS = ["--pr", String(PR), "--repo", REPO, "--sha", MERGE_SHA, "--skip-evidence"];

/**
 * 前提表：缺哪一项就要**点名哪一项**，三档同一个退码、同一档「零请求」。
 *
 * 三档一起钉是刻意的 —— `reasons` 那个数组是一段**并列**判断（`if` 三段各自 push），
 * 只判其中一项的用例在另外两项被写坏时是绿的；而三项全缺那一档还多守一件事：
 * 三条原因要一次**全**念出来，否则读的人修一条再跑一次，白等两轮。
 */
const PREREQ_CASES = [
  [
    "三项全缺（本地手跑 / 注入链整条断了）",
    [],
    [
      "PR 编号缺席（--pr / CNB_PULL_REQUEST_IID）",
      "仓库 slug 缺席（--repo / CNB_REPO_SLUG）",
      "令牌缺席（CNB_TOKEN / CNB_TRIGGER_TOKEN）",
    ],
  ],
  [
    "只有令牌缺（平台上最常见的那一形）",
    ["--pr", String(PR), "--repo", REPO, "--sha", MERGE_SHA, "--skip-evidence"],
    ["令牌缺席（CNB_TOKEN / CNB_TRIGGER_TOKEN）"],
  ],
] as const;

describe("CLI 契约：两档不碰网络就收工", () => {
  test.for(PREREQ_CASES)("前提不全 · %s ⇒ 退 2、零请求", async ([, args, reasons]) => {
    const stub = await platformStub();
    servers.push(stub.server);
    const result = await runCli([...args], { CNB_API_ENDPOINT: stub.endpoint });
    expect(result.killed).toBe(false);
    expect(result.code).toBe(2);
    for (const reason of reasons) {
      expect(result.stdout).toContain(`[ga-readout] 前提不成立：${reason}`);
    }
    expect(stub.seen).toHaveLength(0);
  });

  test("--dry-run ⇒ 只回显它会打的那条 URL，不碰网络，退 2", async () => {
    const stub = await platformStub();
    servers.push(stub.server);
    const result = await runCli([...READY_ARGS, "--dry-run"], {
      CNB_API_ENDPOINT: stub.endpoint,
      CNB_TOKEN: "t",
    });
    expect(result.killed).toBe(false);
    expect(result.code).toBe(2);
    expect(result.stdout).toContain(
      `[ga-readout] DRY-RUN：GET ${stub.endpoint}/${REPO}/-/pulls/${String(PR)}/commit-statuses`,
    );
    expect(result.stdout).not.toContain("前提不成立");
    expect(stub.seen).toHaveLength(0);
  });
});

/* ── 三个兄弟 CLI 的**进程入口**（ISSUE #6649）──────────────────────────────
 *
 * 覆盖率读数（`--coverage.include="scripts/ci/ci-ga-verdict-*.mjs"` 跑这一族）显示：
 * `ci-ga-verdict-judge.mjs` / `ci-ga-verdict-placeholder.mjs` / `ci-ga-verdict-title.mjs`
 * 三份的 `main()` 与尾部那道 `invokedDirectly` 守卫**一次都没被执行过** —— 它们自己的
 * 用例都在调内层函数（`judgeVerdict` / `resolveCallbackContext` / `titleFromPull`），
 * 谁也没经过「被平台起起来」那一形。而那一层正是「退码怎么写回去」的唯一现场。
 *
 * ⚠️ 这一层是**覆盖率看不见的那一半**：真进程里跑的东西不进父进程的 v8 报告，
 * 所以这几条用例在覆盖率上永远显示「没跑到」—— 别把它读成「用例是空的」。
 */

const JUDGE = path.join(ROOT, "scripts", "ci", "ci-ga-verdict-judge.mjs");
const PLACEHOLDER = path.join(ROOT, "scripts", "ci", "ci-ga-verdict-placeholder.mjs");
const TITLE = path.join(ROOT, "scripts", "ci", "ci-ga-verdict-title.mjs");

/** 判定格同一份 env：`GA_ROLE=callback` + sha 三处同源 + PR 号同源 ⇒ 只差结论。 */
function judgeEnv(verdict: string) {
  return {
    CNB_COMMIT: MERGE_SHA,
    CNB_PULL_REQUEST_IID: String(PR),
    CNB_PULL_REQUEST_MERGE_SHA: MERGE_SHA,
    GA_CALLBACK_SHA: MERGE_SHA,
    GA_PR_NUMBER: String(PR),
    GA_ROLE: "callback",
    GA_VERDICT: verdict,
  };
}

describe("兄弟 CLI 的进程入口：env ⇒ 退码、前提不全 ⇒ 不碰网络", () => {
  test.for([
    ["success", 0],
    ["failure", 1],
  ] as const)(
    "judge：同源 %s ⇒ 退 %s（判定格只折 env，一条网络都不发）",
    async ([verdict, code]) => {
      const stub = await platformStub();
      servers.push(stub.server);
      const result = await runCli(
        [],
        { ...judgeEnv(verdict), CNB_API_ENDPOINT: stub.endpoint },
        JUDGE,
      );
      expect(result.killed).toBe(false);
      expect(result.code).toBe(code);
      expect(result.stdout).toContain(`conclusion=${verdict}`);
      expect(stub.seen).toHaveLength(0);
    },
  );

  test("judge：env 全空 ⇒ 退 2（角色不是 callback + 结论缺席，fail-closed 不冒充结论）", async () => {
    const result = await runCli([], {}, JUDGE);
    expect(result.killed).toBe(false);
    expect(result.code).toBe(2);
  });

  test("placeholder：前提全缺 ⇒ 退 2、三条原因逐条念、零请求", async () => {
    const stub = await platformStub();
    servers.push(stub.server);
    const result = await runCli([], { CNB_API_ENDPOINT: stub.endpoint }, PLACEHOLDER);
    expect(result.killed).toBe(false);
    expect(result.code).toBe(2);
    for (const reason of [
      "PR 编号缺席（--pr / CNB_PULL_REQUEST_IID）",
      "仓库 slug 缺席（--repo / CNB_REPO_SLUG）",
      "令牌缺席（CNB_TOKEN / CNB_TRIGGER_TOKEN）",
    ]) {
      expect(result.stdout).toContain(`[ga-placeholder] 前提不成立：${reason}`);
    }
    expect(stub.seen).toHaveLength(0);
  });

  test("placeholder：`--dry-run` ⇒ 退 0（占位腿不发请求就算跑完，与回读格那档**相反**）", async () => {
    const stub = await platformStub();
    servers.push(stub.server);
    const result = await runCli(
      [...READY_ARGS, "--dry-run"],
      {
        CNB_API_ENDPOINT: stub.endpoint,
        CNB_TOKEN: "t",
      },
      PLACEHOLDER,
    );
    expect(result.killed).toBe(false);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(
      `[ga-placeholder] DRY-RUN：GET ${stub.endpoint}/${REPO}/-/pulls/${String(PR)}/commit-statuses`,
    );
    expect(stub.seen).toHaveLength(0);
  });

  test("title：不在 actions runner 上（没有 `GITHUB_ENV`）⇒ 退 2、零请求，且说清「标题传不出去」", async () => {
    const stub = await platformStub();
    servers.push(stub.server);
    const result = await runCli([], { CNB_API_ENDPOINT: stub.endpoint }, TITLE);
    expect(result.killed).toBe(false);
    expect(result.code).toBe(2);
    expect(result.stdout).toContain("[ga-title] 没有 GITHUB_ENV");
    expect(result.stdout).toContain("标题传不到下一步");
    expect(stub.seen).toHaveLength(0);
  });
});

/* ── 绿 / 红两档的**进程级**契约（重划后范围的第 2、3 件）─────────────────────
 *
 * 上面几档判的是「不碰网络就收工」。这一族判的是**前提齐了、真的开始轮询**之后那一层 ——
 * 也就是「接线走得到折叠」那一段：`argv` / `env` → 轮询 → 归属链（执行者不在场）→ 三态退码。
 *
 * ⚠️ 这里**没有平台替身**。「做一个完整平台 mock 把两档钉进进程级」那条路线已被实测证伪并撤回：
 * 那要给一个本仓不拥有的远端系统写第二份实现（三个端点 + 猜信封 + 假二进制），而换回来的
 * 只是「有人把可识别的归属递过来时折叠是对的」—— 那两档在生产上是**不可达形**。
 * 所以只桩 `commit-statuses` 这一个端点，应答形状沿用上面 `platformStub()` 那份
 * **已录到的真实应答**（`context` / `description` / `state` / `target_url` / `updated_at`，
 * 与 `pnpm ship --diagnose` 从平台上读回来的那一族一字同形）。
 */

/**
 * 收窄到「这台机器上没有 `cnb`」那一档。
 *
 * 只留系统目录就够：被测进程本身是用 `process.execPath`（绝对路径）起的，不依赖 PATH；
 * 而 `cnb` 的解析（`pnpmInvocation` → `whichCommand`）**只按 PATH 找**，收窄之后必然落空
 * ⇒ 归属链拿到 `ENOENT`，正是「执行者不在场」那一形。GA runner 上本来就没装 `cnb`，
 * 所以本地与平台走的是同一支（这一条不写死就会长成「本地绿、平台红」）。
 */
const NARROW_PATH =
  process.platform === "win32" ? String.raw`C:\Windows\System32` : "/usr/bin:/bin";

/** 轮询那一层的预算：一秒半足够跑完「一眼就拿到终态 ⇒ 立即收工」，又远小于看门狗。 */
const POLL_BUDGET_MS = 1500;
const POLL_INTERVAL_MS = 300;

/** 只桩 `commit-statuses`；`seen` 记命中，用来证明这一族**确实轮询过**（不是靠前提不全提前退 2）。 */
async function statusesStub(row: Record<string, string>) {
  const seen: Array<string> = [];
  const server = http.createServer((req, res) => {
    seen.push(String(req.url ?? ""));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data: [row] }));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve();
    });
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return { endpoint: `http://127.0.0.1:${String(port)}`, seen, server };
}

/**
 * 一枚**在场但慢**的 `cnb` 替身（第 3 件：「PATH 上有真 `cnb` 时不得挂死」）。
 *
 * 它与被撤回的「完整平台 mock」不是一件事：不猜任何信封、不替任何端点应答，只回答
 * 「这台机器上装了 `cnb`，而它某一跳会慢」—— 那正是归属链那一档预算治的变量（`spawnSync` 的
 * 同步阻塞把 `--budget-ms` 变成摆设）。慢是量出来的（5s），不是睡到看门狗（20s）。
 *
 * ⚠️ 形态必须挑对，否则测的是另一件事：`usableCommand()` 在 Windows 上**不真起批处理**
 * （`.cmd` 只有 cmd.exe 会解释，Node 起它必然 `EINVAL`），`.ps1` 则交 PowerShell 宿主起 ——
 * 所以这里给的是 `.ps1`（POSIX 上是 shebang 脚本）。写一枚 `.cmd` 替身会让解析器判「没找到」，
 * 于是这一档悄悄退回成第 2 件那个「执行者不在场」的现场，而两条断言照样全绿。
 *
 * 版本问（`-v` / `--version`）必须**秒回**：解析器会先用它探一次可用性，让它睡过去就等于
 * 把「在场」读成「不在场」。
 */
function slowCnbBinDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ga-cnb-slow-"));
  tempBins.push(dir);
  if (process.platform === "win32") {
    writeFileSync(
      path.join(dir, "cnb.ps1"),
      [
        "param()",
        'if ($args.Count -gt 0 -and ($args[0] -eq "-v" -or $args[0] -eq "--version")) { "cnb 1.25.25"; exit 0 }',
        "Start-Sleep -Seconds 5",
        "exit 1",
        "",
      ].join("\r\n"),
    );
    return dir;
  }
  const file = path.join(dir, "cnb");
  writeFileSync(
    file,
    '#!/bin/sh\ncase "$1" in -v|--version) echo cnb 1.25.25; exit 0;; esac\nsleep 5\nexit 1\n',
  );
  chmodSync(file, 0o755);
  return dir;
}

/** 替身所在目录 + 解释它所需的系统目录（Windows 要 PowerShell，见上面那段）。 */
function slowExecutorPath(): string {
  if (process.platform !== "win32") {
    return [slowCnbBinDir(), NARROW_PATH].join(path.delimiter);
  }
  return [
    slowCnbBinDir(),
    NARROW_PATH,
    String.raw`C:\Windows\System32\WindowsPowerShell\v1.0`,
  ].join(";");
}

/** 本族共用的 argv：前提齐 + 小预算 + `--skip-evidence`（开跑前取证那一跳不在这一层判）。 */
const pollingArgs = (): Array<string> => [
  "--pr",
  String(PR),
  "--repo",
  REPO,
  "--sha",
  MERGE_SHA,
  "--skip-evidence",
  "--budget-ms",
  String(POLL_BUDGET_MS),
  "--poll-ms",
  String(POLL_INTERVAL_MS),
];

describe("进程级：执行者不在场时，绿按绿收、红不许替本跑下判决，且两条都不许挂死", () => {
  /**
   * 两档共用一份形状，只差 `state`。断言三件：
   *   · 退码（`success` ⇒ 0；`failure` ⇒ **2 而不是 1** —— 别人的红不许替本 PR 下判决）；
   *   · 确实轮询过（`seen` 非空）—— 否则这两档其实是被「前提不全」提前退出去的，测不到接线；
   *   · **没被看门狗杀**（`killed === false`）：这一族历史上就红在「等满 20s 被强杀、
   *     stdout 一行都没有」，那种形态下前面两条断言可能恰好都蒙对。
   */
  const cases = [
    ["success", 0, "state=success ⇒ 绿"],
    ["failure", 2, "绿红未知"],
  ] as const;

  for (const [state, code, expectLine] of cases) {
    test(`${state} + 执行者不在场 ⇒ 退 ${code}，念得出那一档的结论，且不挂死`, async () => {
      const stub = await statusesStub({
        context: `${STATUS_PREFIX}/pipeline-1(GA 判决回调)`,
        description: `${state} [1s]`,
        state,
        target_url: "https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/cnb-stub-1#001",
        updated_at: "2026-12-13T08:00:00Z",
      });
      servers.push(stub.server);
      const started = Date.now();
      const result = await runCli(pollingArgs(), {
        CNB_API_ENDPOINT: stub.endpoint,
        CNB_TOKEN: "t",
        PATH: NARROW_PATH,
      });
      const elapsed = Date.now() - started;
      expect(result.killed, "被看门狗强杀 ⇒ 这一档挂死了（同步执行者不受预算约束那一形回潮）").toBe(
        false,
      );
      expect(result.code).toBe(code);
      expect(result.stdout).toContain(expectLine);
      /* 归属链确实是按「这台机没有 cnb」那一支走的 —— 少了这句，两档可能是在**别的**前提
       * （比如令牌没生效）下退出去的，测不到本来要测的那一条。 */
      expect(result.stdout).toContain("这台机器上没有 `cnb`");
      expect(stub.seen.length).toBeGreaterThan(0);
      /* 挂死的先兆是「贴近看门狗」：预算 1.5s 的那两档正常都在 1~3s 内自己收工。
       * 上限给到 8s（看门狗 20s 的一半以下）—— 留出解释器冷启动的余量，又不放过退化。 */
      expect(elapsed).toBeLessThan(8000);
    });
  }

  test("PATH 原样（本机有 `cnb`，而它某一跳会慢）⇒ 仍自己收工，不被强杀、退码不塌成 1", async () => {
    const stub = await statusesStub({
      context: `${STATUS_PREFIX}/pipeline-1(GA 判决回调)`,
      description: "failure [1s]",
      state: "failure",
      target_url: "https://cnb.cool/moon-read/comfy-app-t3/-/build/logs/cnb-stub-1#001",
      updated_at: "2026-12-13T08:00:00Z",
    });
    servers.push(stub.server);
    const started = Date.now();
    const result = await runCli(pollingArgs(), {
      CNB_API_ENDPOINT: stub.endpoint,
      CNB_TOKEN: "t",
      PATH: slowExecutorPath(),
    });
    const elapsed = Date.now() - started;
    expect(
      result.killed,
      "执行者在场但慢 ⇒ 每一跳的超时没压进剩余预算（同步阻塞把预算变成摆设那一形）",
    ).toBe(false);
    expect(result.code).toBe(2);
    /* 12s：这一档的真实成本不是预算本身，而是**每次起解释器**（本仓 §2.1.9 实测
     * PowerShell 冷启动 0.6~3s，归属链一跳一次）。实测把替身从睡 5s 改成睡 10s，
     * 总耗时不动（≈5.5s）⇒ 预算确实夹住了每一跳，多出来的是宿主启动。
     * 上限仍远在看门狗（20s）之下，退化成挂死时这里必红。 */
    expect(elapsed).toBeLessThan(12_000);
    /* 这一档必须与第 2 件那两档**判得开**：执行者在场时念的是「读不成」，
     * 不是「这台机器上没有 cnb」。少了这句，替身没被找到也能全绿 —— 而那测的是第 2 件。 */
    expect(result.stdout).toContain("回调构建列表读不成");
    expect(result.stdout).not.toContain("这台机器上没有 `cnb`");
  });
});
