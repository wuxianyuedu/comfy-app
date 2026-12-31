// ship 的取数判据（原 `tests/ship.test.ts` 第四批分片，用例体逐行搬移、不重排）：那次改动 绿是谁给的 + 合并验真回读。
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import type { FakeResult } from "../helpers/ship-fixtures";
import { mergeAndVerify } from "../../scripts/ship/ship-platform.mjs";
import { pollUntilTerminal } from "../../scripts/ship/ship-poll.mjs";
import { gaReadoutStage, GA_READOUT_STAGE_NAME } from "../../scripts/ci/ci-build-readout.mjs";
import { runDiagnose } from "../../scripts/ship/ship-diagnose.mjs";

const H = "#";
const ROOT = path.resolve(import.meta.dirname, "../..");

describe("那次改动：门禁本体在 GA 的那一跑，读数要说明「绿是谁给的」", () => {
  const GA_SHA = "d02ec96364d5f3713b77c91b0d3fe789878f1747";
  const ok = (body: string) => ({ status: 0, stdout: body, stderr: "", error: null });
  const GA_STATUS = {
    status: 200,
    data: {
      sn: "b1",
      status: "success",
      pipelinesStatus: {
        p0: {
          status: "success",
          stages: [
            { id: "prepare", name: "Prepare", status: "success", duration: 4202 },
            { id: "ga", name: "GA 判决回读", status: "success", duration: 201_265 },
            { id: "end", name: "End", status: "success", duration: 1200 },
          ],
        },
      },
    },
  };

  it("gaReadoutStage：按格名找到 GA 回读格，带出 status 与 duration（毫秒）", () => {
    expect(gaReadoutStage(GA_STATUS)).toEqual({
      name: "GA 判决回读",
      status: "success",
      durationMs: 201_265,
    });
    expect(gaReadoutStage({ data: { status: "success", pipelinesStatus: {} } })).toBeNull();
    expect(gaReadoutStage(null)).toBeNull();
    expect(GA_READOUT_STAGE_NAME).toBe("GA 判决回读");
  });

  it("GA_READOUT_STAGE_NAME 与 .cnb.yml 现役格名逐字一致", () => {
    const stageNames = readFileSync(path.join(ROOT, ".cnb.yml"), "utf8")
      .split(/\r?\n/)
      .map((line) => /^\s*-\s*name:\s*(?<name>.+?)\s*$/.exec(line)?.groups?.["name"])
      .filter((name): name is string => name !== undefined);
    expect(stageNames.filter((name) => name === GA_READOUT_STAGE_NAME)).toHaveLength(1);
  });

  it("轮询命中终态 ⇒ 念「门禁本体在 GA」+ 等了多久 + --gh-logs 出口", async () => {
    const log: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      if (args[1] === "get-build-logs") {
        return ok(
          JSON.stringify({
            status: 200,
            data: { data: [{ sn: "b1", sha: GA_SHA, event: "pull_request", createTime: "t" }] },
          }),
        );
      }
      if (args[1] === "get-build-status") {
        return ok(JSON.stringify(GA_STATUS));
      }
      return ok("");
    };
    const out = await pollUntilTerminal({
      run,
      log: (s) => log.push(s),
      slug: "org/repo",
      newSha: GA_SHA,
      now: () => 0,
      sleep: () => undefined,
      number: 3616,
    });
    expect(out.buildState).toBe("green");
    const all = log.join("\n");
    expect(all).toContain("门禁本体在 GA");
    expect(all).toContain("等了 3m21s");
    expect(all).toContain("pnpm ship --gh-logs 3616");
  });

  it("--diagnose：绿 ⇒ 念「本次绿来自 GA 回读」，不再让 11s 的 success 冒充门禁", () => {
    const log: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      if (args[1] === "get-build-status") {
        return ok(JSON.stringify(GA_STATUS));
      }
      return ok("");
    };
    const code = runDiagnose({
      run,
      log: (s) => log.push(s),
      slug: "org/repo",
      cnbOk: true,
      sn: "b1",
    });
    expect(code).toBe(CODE.GREEN);
    const all = log.join("\n");
    expect(all).toContain("本次绿来自 GA 回读");
    expect(all).toContain("门禁本体在 GA");
    expect(all).toContain("等了 3m21s");
  });

  it("--diagnose：GA 回读还在跑 ⇒ 念「未取到终态」，不许把 CNB 侧的壳当绿", () => {
    const log: Array<string> = [];
    const running = {
      status: 200,
      data: {
        sn: "b1",
        status: "running",
        pipelinesStatus: {
          p0: {
            status: "running",
            stages: [
              { id: "prepare", name: "Prepare", status: "success", duration: 4202 },
              { id: "ga", name: "GA 判决回读", status: "start", duration: 201_265 },
            ],
          },
        },
      },
    };
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      if (args[1] === "get-build-status") {
        return ok(JSON.stringify(running));
      }
      return ok("");
    };
    const code = runDiagnose({
      run,
      log: (s) => log.push(s),
      slug: "org/repo",
      cnbOk: true,
      sn: "b1",
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(log.join("\n")).toContain("GA 回读未取到终态");
  });

  /* 那次改动：红在「GA 判决回读」那一格时，**判据 fail-closed 收工**与
   * **执行器自己跑挂**在平台读数上一模一样（同一个格名、同一个 `return code 2`），
   * 而下一动作是反的。这一段钉的是「--diagnose 把它们分开念」的接线。 */
  const GA_STAGE_STATUS = {
    status: 200,
    data: {
      status: "error",
      pipelinesStatus: {
        "p-001": {
          id: "p-001",
          name: "质量门禁",
          stages: [
            { duration: 1200, id: "prepare", name: "Prepare", status: "success" },
            {
              duration: 11_500,
              error: "任务执行失败，返回码：2, signal: -1",
              id: "stage-0",
              name: "GA 判决回读",
              status: "error",
            },
            { duration: 3000, id: "stage-1", name: "ESLint（零警告）", status: "error" },
          ],
          status: "error",
        },
      },
    },
  };

  it("--diagnose：回读格 fail-closed 收工 ⇒ 明说「不是执行器崩溃」，并指向真正的红格", () => {
    const log: Array<string> = [];
    const stageBody = {
      status: 200,
      data: {
        content: [
          "[ga-readout] 归属链三环全被读权挡回来了（403）",
          "[ga-readout] 结论：exit 2 —— 没判过（fail-closed：没等到结论不许合）",
        ],
        duration: 11_500,
        error: "任务执行失败，返回码：2, signal: -1",
      },
    };
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      if (args[1] === "get-build-status") {
        return ok(JSON.stringify(GA_STAGE_STATUS));
      }
      if (args[1] === "get-build-stage") {
        /* 两格都要取：内容按格 id 分流。 */
        return ok(JSON.stringify(args.includes("stage-0") ? stageBody : { status: 200, data: {} }));
      }
      return ok("");
    };
    const code = runDiagnose({
      cnbOk: true,
      log: (s) => log.push(s),
      run,
      slug: "org/repo",
      sn: "cnb-kf1-1k9hjp6fn",
    });
    const text = log.join("\n");
    expect(text).toContain("fail-closed 收工");
    expect(text).toContain("不是执行器崩溃");
    expect(text).toContain("真正的代码红在别的格：ESLint（零警告）");
    /* 红仍是红：退码不看这段读数。 */
    expect(code).toBe(CODE.RED);
  });

  it("--diagnose：回读格正文里没有那句收工读数 ⇒ 念「更可能是自己跑挂了」", () => {
    const log: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      if (args[1] === "get-build-status") {
        return ok(JSON.stringify(GA_STAGE_STATUS));
      }
      if (args[1] === "get-build-stage") {
        return ok(
          JSON.stringify(
            args.includes("stage-0")
              ? { data: { content: ["Error: boom", "    at main"] }, error: "返回码：2" }
              : { data: {} },
          ),
        );
      }
      return ok("");
    };
    const code = runDiagnose({
      cnbOk: true,
      log: (s) => log.push(s),
      run,
      slug: "org/repo",
      sn: "cnb-kf1-1k9hjp6fn",
    });
    expect(log.join("\n")).toContain("更可能是自己跑挂了");
    expect(code).toBe(CODE.RED);
  });
});

describe("那次改动：合并验真读的是合并后的那一笔提交", () => {
  const MERGE_SHA = "b7663a9b1234567890abcdef1234567890abcdef12";
  const ok = (stdout = ""): FakeResult => ({ status: 0, stdout, stderr: "", error: null });
  const cnbEnvelope = (data: unknown) => ok(JSON.stringify({ status: 200, data }));

  /** 只答合并那一段要问的几件事；`cat-file -e` 按参数形状分别给结论。 */
  function mergeIo(opts: {
    /** 合并提交对象在不在本地（模拟 ref 传播窗口）。 */
    commitLocal?: boolean;
    /** 首查碎片不在、复取后在（模拟 那次改动 的 ref 传播窗口）。 */
    fragHitsAfterRefetch?: boolean;
    /** 碎片在不在合并提交里。 */
    fragInCommit?: boolean;
    /** PR 回读的 is_merged；缺键用 undefined。 */
    isMerged?: boolean | undefined;
    /** 合并回执给不给 sha。 */
    withSha?: boolean;
  }) {
    const log: Array<string> = [];
    const calls: Array<string> = [];
    let fragmentProbes = 0;
    const run = (cmd: string, args: Array<string>): FakeResult => {
      calls.push([cmd, ...args].join(" "));
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "merge-pull") {
        return cnbEnvelope({
          merged: true,
          ...(opts.withSha === false ? {} : { sha: MERGE_SHA }),
        });
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "get-pull") {
        /* 合并前的标题回读、合并后的验真回读共用这一问；给一份可合并 / 已合并的形状。 */
        return cnbEnvelope({
          number: 3464,
          mergeable_state: "mergeable",
          blocked_on: "",
          is_merged: opts.isMerged ?? true,
          state: "closed",
          title: `revert(ci): 撤掉 push 档受控造红探针 (${H}3464)`,
          base: { ref: "refs/heads/master" },
        });
      }
      if (cmd === "git" && args[0] === "cat-file" && args[2]?.startsWith(MERGE_SHA)) {
        const spec = args[2];
        if (spec.endsWith("^{commit}")) {
          return opts.commitLocal === false ? { ...ok(), status: 1 } : ok();
        }
        fragmentProbes += 1;
        if (opts.fragHitsAfterRefetch === true && fragmentProbes === 1) {
          /* 首查落在传播窗口里：对象已在、引用/内容还在路上。 */
          return { ...ok(), status: 1 };
        }
        return opts.fragInCommit === false ? { ...ok(), status: 1 } : ok();
      }
      /* 旧引用一律判「查不到」：这一组就是要证明验真不再问它。 */
      if (cmd === "git" && args[0] === "cat-file" && args[2]?.includes("origin/master")) {
        return { ...ok(), status: 1 };
      }
      return ok();
    };
    return { run, log, calls };
  }

  const ctx = (f: ReturnType<typeof mergeIo>) => ({
    run: f.run,
    log: (s: string) => f.log.push(s),
    slug: "moon-read/comfy-app-t3",
    number: 3464,
    frags: ["changelog.d/3457-push-real-red-revert.md"],
    baseRef: "origin/master",
    up: { remote: "origin", base: "origin/master", source: "upstream" },
    merge: true,
    buildState: "green" as const,
    explicitTitle: "revert(ci): 撤掉 push 档受控造红探针",
  });

  it("合并提交对象已在本地、碎片在其中 ⇒ 退 0；且 cat-file 查的是 mergeSha，不是 origin/master", () => {
    const f = mergeIo({ commitLocal: true, fragInCommit: true, isMerged: true });
    expect(mergeAndVerify(ctx(f))).toBe(CODE.GREEN);
    const all = f.log.join("\n");
    expect(all).toContain("合并提交可解析=true");
    expect(all).toContain("碎片在合并提交里=true");
    /* 钉住 那次改动 的根因：验真那一查必须按合并回执的 sha 问，不许再问陈旧引用。 */
    const checks = f.calls.filter((c) => c.startsWith("git cat-file -e "));
    expect(checks.length).toBeGreaterThan(0);
    expect(checks.every((c) => c.includes(MERGE_SHA))).toBe(true);
    expect(checks.some((c) => c.includes("origin/master"))).toBe(false);
  });

  it("窗口内合并对象还没同步到本地 ⇒ 退 5「没有读数」，不把 is_merged=true 读成红", () => {
    const f = mergeIo({ commitLocal: false, isMerged: true });
    expect(mergeAndVerify(ctx(f))).toBe(CODE.READOUT_MISSING);
    const all = f.log.join("\n");
    expect(all).toContain("合并提交可解析=false");
    expect(all).toContain("碎片在合并提交里=(未判定)");
    expect(all).toContain("还没同步到本检出");
    expect(all).toContain("不把「引用未刷新」读成「没合上」");
  });

  it("回执没给 sha ⇒ 同样没有测量对象，退 5 而不是红", () => {
    const f = mergeIo({ withSha: false, isMerged: true });
    expect(mergeAndVerify(ctx(f))).toBe(CODE.READOUT_MISSING);
    expect(f.log.join("\n")).toContain("合并提交可解析=false");
  });

  it("对象在、碎片确实不在 ⇒ 退 1（真事实为红，这一格不因新口径被绕过）", () => {
    const f = mergeIo({ commitLocal: true, fragInCommit: false, isMerged: true });
    expect(mergeAndVerify(ctx(f))).toBe(CODE.RED);
    const all = f.log.join("\n");
    expect(all).toContain("合并提交可解析=true");
    expect(all).toContain("碎片在合并提交里=false");
    /* 那次改动：判 false 时把比对对象与缺的路径念出来 —— 「没找到」要可归因
     * （本地滞后 / 传播窗口 ≠ 平台没落地）。 */
    expect(all).toContain("碎片验真比对对象：合并提交 b7663a9b");
    expect(all).toContain("changelog.d/3457-push-real-red-revert.md");
  });

  it("首查落在传播窗口（碎片暂时查不到）⇒ 复取一次再判，仍在 ⇒ 退 0（那次改动）", () => {
    const f = mergeIo({
      commitLocal: true,
      fragHitsAfterRefetch: true,
      fragInCommit: true,
      isMerged: true,
    });
    expect(mergeAndVerify(ctx(f))).toBe(CODE.GREEN);
    const all = f.log.join("\n");
    expect(all).toContain("复取主干后确认碎片都在合并提交里");
    expect(all).toContain("碎片在合并提交里=true");
    /* 复取那一次真的又 fetch 了一回：窗口内的第一眼不算结论。 */
    expect(f.calls.filter((c) => c === "git fetch origin master").length).toBe(2);
  });

  it("PR 回读 is_merged=false ⇒ 仍是红（平台明确说没合上，与窗口那一格分开）", () => {
    const f = mergeIo({ commitLocal: true, fragInCommit: true, isMerged: false });
    expect(mergeAndVerify(ctx(f))).toBe(CODE.RED);
  });

  it("is_merged 缺键 ⇒ 退 5，不按「没合上」落红（与 那次改动 同一口径）", () => {
    const f = mergeIo({ commitLocal: true, fragInCommit: true, isMerged: undefined });
    /* 夹具的 `?? true` 会把 undefined 变成 true，这里直接覆盖 get-pull 的应答。 */
    const run = (cmd: string, args: Array<string>): FakeResult => {
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "get-pull") {
        return cnbEnvelope({
          number: 3464,
          mergeable_state: "mergeable",
          state: "closed",
          title: "t",
        });
      }
      return f.run(cmd, args);
    };
    expect(mergeAndVerify({ ...ctx(f), run })).toBe(CODE.READOUT_MISSING);
  });
});
