import process from "node:process";
import { describe, expect, it } from "vitest";

import { CODE } from "../scripts/ship/ship-core.mjs";
import { logParallelSessionAdvice, remoteMovedAdviceLines } from "../scripts/ship/ship-local.mjs";
import { classifyPushFailure } from "../scripts/ship/ship-push-failure.mjs";
import { parseArgs } from "../scripts/ship/ship-args.mjs";
import { runDiagnose } from "../scripts/ship/ship-diagnose.mjs";
import { runPreflightStage } from "../scripts/ship/ship-preflight.mjs";

type FakeResult = {
  error: string | null;
  status: number;
  stderr: string;
  stdout: string;
};

const ok = (stdout = ""): FakeResult => ({ status: 0, stdout, stderr: "", error: null });
const fail = (): FakeResult => ({ status: 1, stdout: "", stderr: "", error: null });

const REJECTED_STDERR = [
  " ! [rejected]        feat/x -> feat/x (fetch first)",
  "error: failed to push some refs to 'https://cnb.cool/moon-read/comfy-app-t3'",
].join("\n");

describe("并行会话推送自查", () => {
  it("远端顶端与本地跟踪引用不一致 ⇒ 明说先 fetch 看，若是同一处修复不要重写", () => {
    const lines = remoteMovedAdviceLines(
      { aheadCount: 2, remoteSha: "dd16e1903aaa", trackedSha: "c0d1043a9bbb" },
      { remote: "origin", branch: "fix/x" },
    );
    const text = lines.join("\n");
    expect(text).toContain("并行会话自查");
    expect(text).toContain("dd16e190");
    expect(text).toContain("c0d1043a");
    expect(text).toContain("git fetch origin");
    expect(text).toContain("同一处修复");
    expect(text).toContain("不要重写");
  });

  it("两边一致 / 读数取不到 ⇒ 不编告警", () => {
    expect(
      remoteMovedAdviceLines(
        { aheadCount: 0, remoteSha: "dd16e1903", trackedSha: "dd16e1903" },
        { remote: "origin", branch: "fix/x" },
      ),
    ).toEqual([]);
    expect(
      remoteMovedAdviceLines(
        { aheadCount: null, remoteSha: null, trackedSha: null },
        { remote: "origin", branch: "fix/x" },
      ),
    ).toEqual([]);
  });

  it("接线：有本地跟踪引用才探远端，命中不一致就输出两行", () => {
    const logs: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      if (args[0] === "rev-parse" && args.includes("--quiet")) {
        return ok("");
      }
      if (args[0] === "rev-parse") {
        return ok("c0d1043a9aaa\n");
      }
      if (args[0] === "ls-remote") {
        return ok("dd16e1903bbb\trefs/heads/fix/x\n");
      }
      if (args[0] === "rev-list") {
        return ok("1\t2\n");
      }
      return ok("");
    };
    logParallelSessionAdvice({ run, log: (s) => logs.push(s), remote: "origin", branch: "fix/x" });
    expect(logs.join("\n")).toContain("并行会话自查");
    expect(logs.join("\n")).toContain("不要重写");

    const skipped: Array<string> = [];
    let called = 0;
    logParallelSessionAdvice({
      run: () => {
        called += 1;
        return fail();
      },
      log: (s) => skipped.push(s),
      remote: "origin",
      branch: "fix/new",
    });
    expect(called).toBe(1);
    expect(skipped).toEqual([]);
  });

  it("退 8 话术同时保留并轨出口和「远端已是同一处修复 ⇒ 不要重写」", () => {
    const got = classifyPushFailure("", REJECTED_STDERR, {
      remote: "origin",
      branch: "feat/x",
      aheadCount: 1,
    });
    expect(got.kind).toBe("non_fast_forward");
    expect(got.note).toContain("同一处修复");
    expect(got.note).toContain("不要重写");
    expect(got.note).toContain("git fetch origin && git merge origin/feat/x");
  });

  it("阶段 0 接线：远端顶端动过 ⇒ 提交前就念并行会话自查（退码不变）", async () => {
    const logs: Array<string> = [];
    const run = (cmd: string, args: Array<string>): FakeResult => {
      if (cmd === "git" && args[0] === "rev-parse" && args.includes("--abbrev-ref")) {
        return ok("feat/x\n");
      }
      if (cmd === "git" && args[0] === "rev-parse" && args[1] === "HEAD") {
        return ok("abc1234\n");
      }
      if (cmd === "git" && args[0] === "rev-parse" && args.includes("--quiet")) {
        return ok("");
      }
      if (cmd === "git" && args[0] === "rev-parse") {
        return ok("c0d1043a9aaa\n");
      }
      if (cmd === "git" && args[0] === "ls-remote") {
        return ok("dd16e1903bbb\trefs/heads/feat/x\n");
      }
      if (cmd === "git" && args[0] === "rev-list") {
        return ok("1\t2\n");
      }
      return ok("");
    };
    const res = await runPreflightStage({
      run,
      log: (s) => logs.push(s),
      relay: () => undefined,
      opt: parseArgs([]),
      root: process.cwd(),
      up: { remote: "origin", base: "master", source: "remote-head" },
      baseRef: null,
      baseBranch: "master",
      slug: "moon-read/comfy-app-t3",
      cnbOk: true,
      handle: null,
      readInstances: () => Promise.resolve({ running: false }),
    });
    expect(logs.join("\n")).toContain("并行会话自查");
    expect(res.action).toBe("finish");
    expect(res.codes).toContain(CODE.READOUT_MISSING);
  });

  it("--diagnose 判红接线：修 CI 红第一步也念并行会话自查", () => {
    const logs: Array<string> = [];
    const failedStatus = {
      status: 200,
      data: {
        sn: "b1",
        status: "error",
        pipelinesStatus: {
          p0: {
            id: "p0",
            name: "质量门禁",
            status: "error",
            stages: [{ id: "s0", name: "ESLint（零警告）", status: "error" }],
          },
        },
      },
    };
    const run = (cmd: string, args: Array<string>): FakeResult => {
      if (args[1] === "get-build-status") {
        return ok(JSON.stringify(failedStatus));
      }
      if (cmd === "git" && args[0] === "rev-parse" && args[1] === "--abbrev-ref") {
        return ok("feat/x\n");
      }
      if (cmd === "git" && args[0] === "rev-parse" && args.includes("--quiet")) {
        return ok("");
      }
      if (cmd === "git" && args[0] === "rev-parse") {
        return ok("c0d1043a9aaa\n");
      }
      if (cmd === "git" && args[0] === "ls-remote") {
        return ok("dd16e1903bbb\trefs/heads/feat/x\n");
      }
      if (cmd === "git" && args[0] === "rev-list") {
        return ok("1\t2\n");
      }
      return ok("");
    };
    const code = runDiagnose({
      run,
      log: (s) => logs.push(s),
      slug: "moon-read/comfy-app-t3",
      cnbOk: true,
      remote: "origin",
      sn: "b1",
    });
    expect(code).toBe(CODE.RED);
    expect(logs.join("\n")).toContain("并行会话自查");
  });
});
