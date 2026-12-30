// ship 的取数判据（原 `tests/ship.test.ts` 第六批分片，用例体逐行搬移、不重排）：parseArgs（--stage-log）/ 落盘回读 / --result / 写侧快动作。
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import { parseArgs } from "../../scripts/ship/ship-args.mjs";
import { main } from "../../scripts/ship/ship.mjs";
import { createShipResultSink, readShipResult } from "../../scripts/ship/ship-result.mjs";
import { parseStatusTarget, statusExitCode } from "../../scripts/ship/ship-status.mjs";

const H = "#";

describe("parseArgs：--stage-log 的形状（自由文本 + 可选构建号）", () => {
  it("只给格名 ⇒ 不设构建号（走按 HEAD 归属那一路）", () => {
    const got = parseArgs(["--stage-log", "受影响用例"]);
    expect(got.stageLog).toBe(true);
    expect(got.stageLogSn).toBeNull();
    expect(got.stageLogRef).toBe("受影响用例");
    expect(got.stageLogBad).toEqual([]);
  });

  it("构建号 + 格名 ⇒ 各归各位", () => {
    const got = parseArgs(["--stage-log", "cnb-68q-1k5sc5kgq", "受影响用例"]);
    expect(got.stageLogSn).toBe("cnb-68q-1k5sc5kgq");
    expect(got.stageLogRef).toBe("受影响用例");
  });

  it("格名**没加引号**带空格 ⇒ 拼回完整一串（切一截就必然反查落空）", () => {
    const got = parseArgs(["--stage-log", "cnb-68q-1k5sc5kgq", "API", "文档生成与自检"]);
    expect(got.stageLogSn).toBe("cnb-68q-1k5sc5kgq");
    expect(got.stageLogRef).toBe("API 文档生成与自检");
  });

  it("等号写法与空格写法同形，且不吞后面的旗标", () => {
    expect(parseArgs(["--stage-log=stage-27"]).stageLogRef).toBe("stage-27");
    const next = parseArgs(["--stage-log", "stage-27", "--dry-run"]);
    expect(next.stageLogRef).toBe("stage-27");
    expect(next.dryRun).toBe(true);
  });

  it("只给构建号、没给格名 ⇒ 记进 bad（不能默默去读一格不存在的东西）", () => {
    const got = parseArgs(["--stage-log", "cnb-68q-1k5sc5kgq"]);
    expect(got.stageLogSn).toBe("cnb-68q-1k5sc5kgq");
    expect(got.stageLogBad).toEqual(["(缺点名哪一格)"]);
  });
});

/* 那次改动：落盘回读点挂在 `main()` 的**唯一出口**上。模块级用例管的是
 * `ship-result.mjs` 自己的形状；这一组管的是「编排层真的把它接上了」，以及
 * 「注入调用不会把本机真实检出的『上一次 ship』写成测试假读数」。 */

describe("那次改动：main() 的落盘回读点挂载", () => {
  const minimal = {
    root: process.cwd(),
    log: () => undefined,
    probeCnb: () => true,
  };

  it("显式给 shipResultResolve ⇒ 退 2 也写终态，不是只留一笔 running", async () => {
    const gitDir = mkdtempSync(path.join(os.tmpdir(), "ship-3206-"));
    try {
      const code = await main({
        ...minimal,
        args: ["--merg"],
        shipResultResolve: () => gitDir,
      });
      expect(code).toBe(CODE.NOT_RUN);
      const reading = readShipResult(process.cwd(), () => gitDir);
      expect(reading.found).toBe(true);
      expect(reading.result).toMatchObject({ status: "not-run", exitCode: 2 });
      expect(reading.result?.lineCount).toBeGreaterThan(0);
      expect(reading.result?.finishedAt).not.toBeNull();
    } finally {
      rmSync(gitDir, { recursive: true, force: true });
    }
  });

  it("不给 shipResultResolve ⇒ 真实检出的落盘结论一个字都不变", async () => {
    const before = JSON.stringify(readShipResult(process.cwd()));
    await main({ ...minimal, args: ["--merg"] });
    expect(JSON.stringify(readShipResult(process.cwd()))).toBe(before);
  });
});

/* ── `pnpm ship --result`：本机「状态 + 事件」只读口（那次改动）──────────
 * 数据源只有落盘那份快照，一次也不碰平台（连 cnb 都不 probe）。这里钉三件事：
 * 读不到不冒充结论、human / json 两种形态、与显式动作互斥。 */

describe("ship --result：状态 + 事件只读口（那次改动）", () => {
  let gitDir: string;
  beforeEach(() => {
    gitDir = mkdtempSync(path.join(os.tmpdir(), "ship-result-flag-"));
  });
  afterEach(() => {
    rmSync(gitDir, { recursive: true, force: true });
  });
  const run = (args: Array<string>, log: Array<string>) =>
    main({
      args,
      log: (l: string) => log.push(l),
      probeCnb: () => {
        throw new Error("--result 不该 probe cnb（它在 probe 之前就分派完了）");
      },
      root: process.cwd(),
      resolveGitDir: () => gitDir,
    });

  it("没有落盘读数 ⇒ 0 + 明说不构成结论（一次也不 probe cnb）", async () => {
    const log: Array<string> = [];
    const code = await run(["--result"], log);
    const text = log.join("\n");
    expect(code).toBe(CODE.GREEN);
    expect(text).toContain("没有上一次 ship 的落盘读数");
    expect(text).toContain("结论：exit 0");
    /* 那次改动：只读口的 0 只表示这次读成功，收尾不许复用写链的码表词。 */
    expect(text).not.toContain("全绿到终态");
  });

  it("那次改动：被跟踪那一跑还在 running ⇒ 退 4，收尾不写「全绿到终态」", async () => {
    /* 现场：后台 ship --no-wait 跑到 push 段，--result 正文先警告「没给结论」，
     * 末行却打「结论：exit 0 —— 全绿到终态」。现在退出码是 4（无终态）、
     * 结论词改成「单件动作完成」，两行不再自相矛盾。 */
    const sink = createShipResultSink({
      root: process.cwd(),
      resolve: () => gitDir,
      args: ["--no-wait"],
    });
    sink.append("[ship] ▶ 已提交（门槛全过）");
    const log: Array<string> = [];
    const code = await run(["--result"], log);
    const text = log.join("\n");
    expect(code).toBe(CODE.CI_PENDING);
    expect(text).toContain("没给结论");
    expect(text).not.toContain("全绿到终态");
    expect(text).toContain("单件动作完成");
  });

  it("有落盘读数 ⇒ 摘要 + 事件时间线；--result=json 出原始 JSON", async () => {
    const sink = createShipResultSink({
      root: process.cwd(),
      resolve: () => gitDir,
      args: ["--no-wait"],
    });
    sink.append("[ship] ▶ 新建 PR | pr=3923 | state=open");
    sink.finish(0);
    const log: Array<string> = [];
    expect(await run(["--result"], log)).toBe(CODE.GREEN);
    const text = log.join("\n");
    expect(text).toContain("单件动作完成");
    expect(text).not.toContain("全绿到终态");
    expect(text).toContain("▶ 新建 PR | pr=3923 | state=open");
    expect(text).toContain("· stage · 新建 PR · pr=3923 state=open");
    expect(text).toContain("· finished · exit=0 status=green");

    const jsonLog: Array<string> = [];
    expect(await run(["--result=json"], jsonLog)).toBe(CODE.GREEN);
    /* JSON 是一条 log（内含换行）；其后还有 finish() 的结论行，只看首条。
     * 字符串断言代替 JSON.parse：`parsed.found` 那一族 any 扩散是 lint 的硬红。 */
    const jsonText = jsonLog[0] ?? "";
    expect(jsonText).toContain('"found": true');
    expect(jsonText).toContain('"pr": 3923');
    expect(jsonText).toContain('"kind": "finished"');
  });

  it("与显式动作同行 ⇒ 2（只读一次只做一件）", async () => {
    const log: Array<string> = [];
    const code = await run(["--result", "--merge"], log);
    expect(code).toBe(CODE.NOT_RUN);
    expect(log.join("\n")).toContain("--result 只读、一次只做一件：不与 --merge 同跑");
  });

  it("只读口不落盘：即使处在 CLI 入口，--result 也不改写那份文件（那次改动）", async () => {
    /* 后台那一跑的活读数在盘上；查询自己再写一份（write-ahead 一创建就写 running）
     * 会把它覆盖掉 —— 轮询的眼睛毁掉它正在看的东西。 */
    const sink = createShipResultSink({
      root: process.cwd(),
      resolve: () => gitDir,
      args: ["--no-wait"],
    });
    sink.append("[ship] ▶ 等 CI | build=cnb-x | pr=3923");
    const file = path.join(gitDir, "ship-result.json");
    const before = readFileSync(file, "utf8");
    const log: Array<string> = [];
    await main({
      args: ["--result"],
      log: (l: string) => log.push(l),
      probeCnb: () => true,
      root: process.cwd(),
      resolveGitDir: () => gitDir,
      shipResultResolve: () => gitDir,
    });
    expect(readFileSync(file, "utf8")).toBe(before);
  });
});

/* ── 写侧快动作也不落盘（那次改动）──────────────────────────────────────
 * 现场：流程长跑（--mode auto 等 CI）期间，一笔 --comment 快动作收口时把自己的
 * 结论覆盖进 `.git/ship-result.json`，status=running 的活读数被掩掉 ⇒
 * `pnpm ship:wait` 拿旧结论当终态、等错对象。单件动作（读的 + 写的）都不写，
 * 这份文件只当「流程那一跑」的账。 */

describe("写侧快动作不落盘（那次改动）", () => {
  it("--comment 收口不改写 status=running 的活读数", async () => {
    const gitDir = mkdtempSync(path.join(os.tmpdir(), "ship-4510-"));
    try {
      const sink = createShipResultSink({
        root: process.cwd(),
        resolve: () => gitDir,
        args: ["--mode", "auto"],
      });
      sink.append("[ship] ▶ 等 CI | build=cnb-d4h-1k7phkuvk | pr=4468");
      const file = path.join(gitDir, "ship-result.json");
      const before = readFileSync(file, "utf8");

      const log: Array<string> = [];
      /* 缺 --body-file ⇒ --comment 在任何平台调用之前就退 2；这里只看落盘那一格。 */
      await main({
        args: ["--comment", "4468"],
        log: (l: string) => log.push(l),
        probeCnb: () => true,
        root: process.cwd(),
        resolveGitDir: () => gitDir,
        shipResultResolve: () => gitDir,
      });
      expect(readFileSync(file, "utf8")).toBe(before);
    } finally {
      rmSync(gitDir, { recursive: true, force: true });
    }
  });

  it("那次改动：--find-issues / --screenshot-reply / --edit-issue 收口都不改写活快照", async () => {
    /* 现场：后台 ship 等 CI（status=running）期间跑 `--find-issues` 查重，它的
     * 单件结论覆盖掉活快照 ⇒ `ship:wait` 把旧结论当终态、等错对象（那次改动 同形）。
     * 这三个是当时手写白名单漏掉的较新动作；逐个拿真 `main()` 跑一遍落盘那格。 */
    const cases = [
      ["--find-issues", "串行 读盘"],
      ["--screenshot-reply", "4764", "--file", "/tmp/x.png"],
      ["--edit-issue", "4764"],
    ];
    await Promise.all(
      cases.map(async (args) => {
        const gitDir = mkdtempSync(path.join(os.tmpdir(), "ship-5239-"));
        try {
          const sink = createShipResultSink({
            root: process.cwd(),
            resolve: () => gitDir,
            args: ["--mode", "auto"],
          });
          sink.append("[ship] ▶ 等 CI | build=cnb-5239 | pr=5238");
          const file = path.join(gitDir, "ship-result.json");
          const before = readFileSync(file, "utf8");

          const log: Array<string> = [];
          await main({
            args,
            log: (l: string) => log.push(l),
            probeCnb: () => true,
            root: process.cwd(),
            resolveGitDir: () => gitDir,
            shipResultResolve: () => gitDir,
          });
          expect(readFileSync(file, "utf8"), args.join(" ")).toBe(before);
        } finally {
          rmSync(gitDir, { recursive: true, force: true });
        }
      }),
    );
  });
});

/* ── `pnpm ship --status`：每一格状态的只读统一查询口（那次改动）──────────
 * 判定本体全部复用既有执行者（classifyBuildOutcome / readPullVerdict / issues get），
 * 这一组用例钉三件事：退码映射只有一份、命令行形状只有一份、读面一次也不写平台。 */

describe("ship --status：目标解析与退码映射（那次改动）", () => {
  it("parseStatusTarget：#号 / 裸号 / 分支名 / 空值，refs/heads 前缀剥掉", () => {
    expect(parseStatusTarget(`${H}3804`)).toEqual({ kind: "pr", number: 3804 });
    expect(parseStatusTarget("3804")).toEqual({ kind: "pr", number: 3804 });
    expect(parseStatusTarget("feat/x")).toEqual({ kind: "branch", name: "feat/x" });
    expect(parseStatusTarget("refs/heads/feat/x")).toEqual({ kind: "branch", name: "feat/x" });
    expect(parseStatusTarget("")).toBeNull();
    expect(parseStatusTarget(null)).toBeNull();
  });

  it("statusExitCode：退码映射只有一份（绿/红/合并/缺键/冲突/无终态/没提过PR）", () => {
    const base = {
      pullFound: true,
      windowComplete: true,
      isMergedTri: "not_merged" as const,
      mergeable: "mergeable" as const,
      ciState: "green" as const,
    };
    expect(statusExitCode(base)).toBe(CODE.GREEN);
    expect(statusExitCode({ ...base, isMergedTri: "merged" as const })).toBe(CODE.GREEN);
    expect(statusExitCode({ ...base, ciState: "red" as const })).toBe(CODE.RED);
    expect(statusExitCode({ ...base, mergeable: "conflict" as const })).toBe(CODE.CONFLICT);
    expect(statusExitCode({ ...base, isMergedTri: "unknown" as const })).toBe(CODE.NOT_RUN);
    expect(statusExitCode({ ...base, ciState: "running" as const })).toBe(CODE.CI_PENDING);
    expect(statusExitCode({ ...base, ciState: "cancelled" as const })).toBe(CODE.CI_PENDING);
    expect(statusExitCode({ ...base, ciState: "no-build" as const })).toBe(CODE.CI_PENDING);
    expect(statusExitCode({ ...base, ciState: "not-read" as const })).toBe(CODE.NOT_RUN);
    /* 生命周期先于 CI 收口（那次改动）：关闭未合并的 PR 拿它的历史绿读数念绿 = 把
     * 「已放弃」读成「已交付」；缺键也不猜。不传 `pullLifecycle`（老调用形状）时
     * 与引入这一格之前逐字一致（按 open 读）。 */
    expect(
      statusExitCode({
        ...base,
        ciState: "green" as const,
        pullLifecycle: "closed-unmerged" as const,
      }),
    ).toBe(CODE.NOT_RUN);
    expect(statusExitCode({ ...base, pullLifecycle: "unknown" as const })).toBe(CODE.NOT_RUN);
    expect(statusExitCode({ ...base, pullLifecycle: "merged" as const })).toBe(CODE.GREEN);
    /* 分支没提过 PR：窗口取满是正面事实（退 1 提醒），扫到上界是没取到（退 2）。 */
    expect(
      statusExitCode({ ...base, pullFound: false, windowComplete: true, ciState: "not-read" }),
    ).toBe(CODE.RED);
    expect(
      statusExitCode({ ...base, pullFound: false, windowComplete: false, ciState: "not-read" }),
    ).toBe(CODE.NOT_RUN);
  });
});
