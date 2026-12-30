// ship 的取数判据（原 `tests/ship.test.ts` 第五批分片，用例体逐行搬移、不重排）：readFreshnessState / drift 建议 / 新鲜度分档。
import os from "node:os";
import { describe, expect, it, TestRunner } from "vitest";
import { isRecord } from "~/lib/is-record";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import { parseArgs } from "../../scripts/ship/ship-args.mjs";
import { freshnessDriftAdvice, readFreshnessState } from "../../scripts/ship/ship-freshness.mjs";
import { runPreflightStage } from "../../scripts/ship/ship-preflight.mjs";
import type { FakeResult } from "../helpers/ship-fixtures";

describe("readFreshnessState：判据原值里三件不同的事必须分开读", () => {
  /** 这一条用例这次**真跑了**吗。见文件头「`-t` 筛出来的绿」那一节。 */
  function ranThisCase(): boolean {
    return TestRunner.getCurrentTest()?.result?.state !== "skip";
  }

  const json = (o: unknown): FakeResult => ({
    /* code 按字段读（B5 清账）：缺席 / 空值都当 0。 */
    status: Number(isRecord(o) && o["code"] !== undefined && o["code"] !== null ? o["code"] : 0),
    stdout: JSON.stringify(o),
    stderr: "",
    error: null,
  });

  it("干净 ⇒ clean", () => {
    if (!ranThisCase()) {
      return;
    }
    expect(
      readFreshnessState(
        json({
          code: 0,
          remoteChecked: true,
          remoteDrifts: [],
          installDrift: null,
          envBroken: false,
        }),
      ),
    ).toBe("clean");
  });

  it("远端漂移 ⇒ drift（唯一该念成「红了」的那一档）", () => {
    if (!ranThisCase()) {
      return;
    }
    expect(
      readFreshnessState(
        json({
          code: 1,
          remoteChecked: true,
          remoteDrifts: [{ file: "pnpm-lock.yaml", kind: "modified" }],
          installDrift: null,
          envBroken: false,
        }),
      ),
    ).toBe("drift");
  });

  it("依赖没装 ⇒ no-install（不是漂移，更不是「跑不了门禁」）", () => {
    if (!ranThisCase()) {
      return;
    }
    expect(
      readFreshnessState(
        json({
          code: 1,
          remoteChecked: true,
          remoteDrifts: [],
          installDrift: { state: "no-install", unresolved: [] },
          envBroken: false,
        }),
      ),
    ).toBe("no-install");
  });

  it("没装 + 远端也改过依赖 ⇒ drift：先 pull 再装才是完整动作", () => {
    if (!ranThisCase()) {
      return;
    }
    // 只说「没装」会让人在旧基线上装一套旧依赖，出口漏掉前半步。
    expect(
      readFreshnessState(
        json({
          code: 1,
          remoteChecked: true,
          remoteDrifts: [{ file: "package.json", kind: "modified" }],
          installDrift: { state: "no-install", unresolved: [] },
          envBroken: false,
        }),
      ),
    ).toBe("drift");
  });

  it("envBroken 压过其余（环境不可信时红与绿都不构成结论）", () => {
    if (!ranThisCase()) {
      return;
    }
    expect(
      readFreshnessState(
        json({
          code: 2,
          remoteChecked: false,
          remoteDrifts: [],
          installDrift: { state: "no-install", unresolved: [] },
          envBroken: true,
        }),
      ),
    ).toBe("env");
  });

  it("负控制：起不来 / 形状对不上 ⇒ unknown，既不念「红了」也不念「没问题」", () => {
    if (!ranThisCase()) {
      return;
    }
    expect(readFreshnessState({ status: 1, stdout: "", stderr: "", error: null })).toBe("unknown");
    expect(
      readFreshnessState({
        status: 1,
        stdout: "not json",
        stderr: "",
        error: "ENOENT",
      }),
    ).toBe("unknown");
    // 有 JSON 但没有判据自己的 `code`：读出来的不是那份判据的结论。
    expect(readFreshnessState(json({ remoteDrifts: [], installDrift: null }))).toBe("unknown");
  });
});

/**
 * drift 的分形态下一动作（那次改动）：固定话术「先 git pull + pnpm install」在
 * 「切换分支 / 换基线」的现场两处不准（git pull 无关、漏 deps:guard 前置与指南出处）。
 * 判据原值不变，只钉**转述**的内容。
 */

describe("freshnessDriftAdvice：drift 按判据原值分形态给下一动作（那次改动）", () => {
  const json = (o: unknown): FakeResult => ({
    /* code 按字段读（B5 清账）：缺席 / 空值都当 0。 */
    status: Number(isRecord(o) && o["code"] !== undefined && o["code"] !== null ? o["code"] : 0),
    stdout: JSON.stringify(o),
    stderr: "",
    error: null,
  });
  const joined = (r: { lines: Array<string> }): string => r.lines.join("\n");

  it("② 干净 / ③ 漂移（切换分支现场）：出口是 deps:sync 与指南，不提 git pull", () => {
    const r = freshnessDriftAdvice(
      json({
        code: 1,
        remoteChecked: true,
        remoteDrifts: [],
        installDrift: { state: "drift", unresolved: [] },
        envBroken: false,
      }),
    );
    expect(r.shape).toBe("install");
    const text = joined(r);
    expect(text).toContain("pnpm install");
    expect(text).toContain("pnpm deps:guard");
    /* 那次改动：两句话术合成一条 deps:sync，连带清掉陈旧 .next/types。 */
    expect(text).toContain("pnpm deps:sync");
    expect(text).toContain("docs/guides/sync-after-pull.md");
    expect(text).not.toContain("git pull");
  });

  it("② 基线漂移：保留 git pull 话术（且也带 deps:guard 前置）", () => {
    const r = freshnessDriftAdvice(
      json({
        code: 1,
        remoteChecked: true,
        remoteDrifts: [{ file: "pnpm-lock.yaml", kind: "content" }],
        installDrift: null,
        envBroken: false,
      }),
    );
    expect(r.shape).toBe("remote");
    const text = joined(r);
    expect(text).toContain("git pull");
    expect(text).toContain("pnpm deps:guard");
  });

  it("②③ 同时：两个动作都给，先 pull 再装", () => {
    const r = freshnessDriftAdvice(
      json({
        code: 1,
        remoteChecked: true,
        remoteDrifts: [{ file: "pnpm-lock.yaml", kind: "content" }],
        installDrift: { state: "drift", unresolved: [] },
        envBroken: false,
      }),
    );
    expect(r.shape).toBe("both");
    const text = joined(r);
    expect(text.indexOf("git pull")).toBeGreaterThan(-1);
    expect(text.indexOf("git pull")).toBeLessThan(text.indexOf("pnpm install"));
  });

  it("读数分层不完整：保守给通用出口（两样都点），不编归因", () => {
    const r = freshnessDriftAdvice({ status: 1, stdout: "not json", stderr: "", error: null });
    expect(r.shape).toBe("generic");
    const text = joined(r);
    expect(text).toContain("pnpm install");
    expect(text).toContain("pnpm deps:guard");
  });

  it("no-install 的安装漂移不算 ③：remoteDrifts 为空时它已被 readFreshnessState 归 no-install", () => {
    const r = freshnessDriftAdvice(
      json({
        code: 1,
        remoteChecked: true,
        remoteDrifts: [],
        installDrift: { state: "no-install", unresolved: [] },
        envBroken: false,
      }),
    );
    expect(r.shape).toBe("generic");
  });
});

describe("ship 阶段 0 的依赖新鲜度那一格：读数分档，不再只看退出码（那次改动）", () => {
  /** 这一条用例这次**真跑了**吗。见文件头「`-t` 筛出来的绿」那一节。 */
  function ranThisCase(): boolean {
    return TestRunner.getCurrentTest()?.result?.state !== "skip";
  }

  /** 阶段 0 需要的几跳：分支 / sha / 一份碎片；依赖判据那一跳由用例给。 */
  function preflightIo(fresh: FakeResult) {
    const logs: Array<string> = [];
    const run = (cmd: string, args: Array<string>): FakeResult => {
      const key = args.join(" ");
      if (cmd === "node" && key.includes("check-deps-freshness")) {
        return fresh;
      }
      if (cmd === "git" && key === "rev-parse --abbrev-ref HEAD") {
        return { status: 0, stdout: "feat/x\n", stderr: "", error: null };
      }
      if (cmd === "git" && key === "rev-parse HEAD") {
        return { status: 0, stdout: "abc1234\n", stderr: "", error: null };
      }
      if (cmd === "git" && key.includes("status --porcelain -- changelog.d")) {
        return {
          status: 0,
          stdout: "?? changelog.d/2390-x.md\n",
          stderr: "",
          error: null,
        };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    return { run, logs };
  }

  async function stage(fresh: FakeResult) {
    const { run, logs } = preflightIo(fresh);
    const res = await runPreflightStage({
      run,
      log: (l: string) => logs.push(l),
      relay: () => undefined,
      opt: parseArgs([]),
      root: os.tmpdir(),
      up: { remote: "origin", base: "master", source: "remote-head" },
      baseRef: "origin/master",
      baseBranch: "master",
      slug: "moon-read/comfy-app-t3",
      cnbOk: true,
      handle: null,
      readInstances: () => Promise.resolve({ running: false }),
      platform: "linux",
    });
    return { res, text: logs.join("\n") };
  }

  it("依赖没装 ⇒ 落 7 并念「还没装」，而不是「红」，且后面的阶段照跑", async () => {
    if (!ranThisCase()) {
      return;
    }
    const { res, text } = await stage({
      status: 1,
      stdout: JSON.stringify({
        code: 1,
        remoteChecked: true,
        remoteDrifts: [],
        installDrift: { state: "no-install", unresolved: [] },
        envBroken: false,
      }),
      stderr: "",
      error: null,
    });
    // 这是本条的立案现场：过去这一格 action=finish + CODE.RED，整条链一步都走不了。
    // 那次改动 码表化把它从 2 细分到 7 PREFLIGHT（本地前置「还没装」，出口是 pnpm install）。
    expect(res.action).toBe("continue");
    expect(res.codes).toContain(CODE.PREFLIGHT);
    expect(res.codes).not.toContain(CODE.RED);
    expect(text).toContain("依赖还没装");
    expect(text).toContain("pnpm install");
    expect(text).toContain("硬规则 26");
    // 那句最该被撤掉的话一个字都不许留（它教的正是硬规则 26 禁止的事）。
    expect(text).not.toContain("依赖新鲜度红了");
  });

  it("真漂移 ⇒ 保持 1 且停在阶段 0（该拦的仍然拦）", async () => {
    if (!ranThisCase()) {
      return;
    }
    const { res, text } = await stage({
      status: 1,
      stdout: JSON.stringify({
        code: 1,
        remoteChecked: true,
        remoteDrifts: [{ file: "pnpm-lock.yaml", kind: "modified" }],
        installDrift: null,
        envBroken: false,
      }),
      stderr: "",
      error: null,
    });
    expect(res.action).toBe("finish");
    expect(res.codes).toContain(CODE.RED);
    expect(text).toContain("依赖新鲜度红了");
  });

  it("envBroken ⇒ 5，出口指向 git 读数而不是 `pnpm install`", async () => {
    if (!ranThisCase()) {
      return;
    }
    const { res, text } = await stage({
      status: 2,
      stdout: JSON.stringify({
        code: 2,
        remoteChecked: false,
        remoteDrifts: [],
        installDrift: null,
        envBroken: true,
      }),
      stderr: "",
      error: null,
    });
    expect(res.action).toBe("continue");
    expect(res.codes).toContain(CODE.READOUT_MISSING);
    expect(res.codes).not.toContain(CODE.RED);
    expect(text).toContain("git 状态");
    expect(text).not.toContain("依赖新鲜度红了");
  });

  it("判据起不来（读数是空的）⇒ 5，既不念「红了」也不念「没问题」", async () => {
    if (!ranThisCase()) {
      return;
    }
    const { res, text } = await stage({
      status: -1,
      stdout: "",
      stderr: "",
      error: "ENOENT",
    });
    expect(res.action).toBe("continue");
    expect(res.codes).toContain(CODE.READOUT_MISSING);
    expect(text).toContain("没有给出可读的结论");
    expect(text).not.toContain("依赖新鲜度红了");
  });
});
