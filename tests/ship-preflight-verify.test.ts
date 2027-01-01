/**
 * 阶段 0 的 verify:changed 可选接入判据：默认只念提示不改退码；显式 `--verify` 才跑，
 * 结论只读 verify-changed.mjs 自己的退出码（0 绿 / 1 红 / 2 没跑起来），红与没跑起来
 * 都按阶段 0 既有口径落码停手；dry-run 与依赖没就绪各念一句跳过。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { parseArgs } from "../scripts/ship/ship-args.mjs";
import { CODE } from "../scripts/ship/ship-core.mjs";
import { runPreflightStage } from "../scripts/ship/ship-preflight.mjs";
import {
  decideVerifyChanged,
  formatVerifyChangedLine,
  runVerifyChanged,
} from "../scripts/ship/ship-preflight-verify.mjs";

type FakeResult = {
  error: string | null;
  status: number;
  stderr: string;
  stdout: string;
};

const ok = (stdout: string): FakeResult => ({ status: 0, stdout, stderr: "", error: null });

const FRESH_OK = JSON.stringify({
  code: 0,
  remoteChecked: true,
  remoteAgeMs: 1000,
  remoteDrifts: [],
  installDrift: null,
  envBroken: false,
});

const HOOK = [
  'run_group D0 "形态前置档" sh -c \'',
  'run "格式" node scripts/gates/check-format.cjs --staged',
  "'",
].join("\n");

describe("--verify 旗标解析", () => {
  it("默认关，显式点名才开", () => {
    expect(parseArgs([]).verify).toBe(false);
    expect(parseArgs(["--verify"]).verify).toBe(true);
  });
});

describe("decideVerifyChanged / formatVerifyChangedLine：跳过规则是纯函数", () => {
  it("默认不跑但念提示（入口在默认路径上可见）", () => {
    const d = decideVerifyChanged({ enabled: false, dryRun: false, depsState: "clean" });
    expect(d.run).toBe(false);
    expect(d.why).toContain("verify:changed");
    expect(formatVerifyChangedLine({ skippedLine: d.why })).toContain("没跑");
  });

  it("--verify 开且依赖就绪才跑；dry-run / 依赖没就绪都跳过并给原因", () => {
    expect(decideVerifyChanged({ enabled: true, dryRun: false, depsState: "clean" }).run).toBe(
      true,
    );
    expect(decideVerifyChanged({ enabled: true, dryRun: true, depsState: "clean" }).why).toContain(
      "--dry-run",
    );
    expect(
      decideVerifyChanged({ enabled: true, dryRun: false, depsState: "no-install" }).why,
    ).toContain("no-install");
  });

  it("读数三态各念一句，没跑起来不冒充绿", () => {
    expect(formatVerifyChangedLine({ status: 0, ms: 1200, skippedLine: null })).toContain("全绿");
    expect(formatVerifyChangedLine({ status: 1, ms: 1200, skippedLine: null })).toContain("红");
    expect(formatVerifyChangedLine({ status: -1, ms: 1200, skippedLine: null })).toContain(
      "没跑起来",
    );
  });
});

describe("runVerifyChanged：按原样命令跑、红时转发原话", () => {
  it("命令恰是既有入口、给足墙钟预算；非 0 才转发", () => {
    const seen: Array<{ args: Array<string>; cmd: string; timeoutMs: number | undefined }> = [];
    const relayed: Array<string> = [];
    const run = (cmd: string, args: Array<string>, opts?: { timeoutMs?: number }) => {
      seen.push({ cmd, args, timeoutMs: opts?.timeoutMs });
      return { status: 1, stdout: "某档红", stderr: "", error: null };
    };
    const r = runVerifyChanged({ run, relay: (x) => relayed.push(x.stdout), now: () => 0 });
    expect(r.status).toBe(1);
    expect(seen[0]?.cmd).toBe("node");
    expect(seen[0]?.args).toEqual(["scripts/devtools/verify-changed.mjs"]);
    expect(seen[0]?.timeoutMs ?? 0).toBeGreaterThan(180_000);
    expect(relayed).toEqual(["某档红"]);
  });
});

describe("阶段 0 接线：默认提示不改退码，--verify 红 / 没跑起来都停手", () => {
  function wiringIo(opts: { fresh?: FakeResult; hook?: string; verifyStatus?: number }) {
    const rootDir = mkdtempSync(path.join(os.tmpdir(), "ship-verify-"));
    mkdirSync(path.join(rootDir, ".githooks"), { recursive: true });
    writeFileSync(path.join(rootDir, ".githooks", "pre-commit"), opts.hook ?? HOOK, "utf8");
    const calls: Array<string> = [];
    const logs: Array<string> = [];
    const relayed: Array<string> = [];
    const run = (cmd: string, args: Array<string>): FakeResult => {
      const key = [cmd, ...args].join(" ");
      calls.push(key);
      const gitKey = args.join(" ");
      if (cmd === "git" && gitKey === "rev-parse --abbrev-ref HEAD") {
        return ok("feat/x\n");
      }
      if (cmd === "git" && gitKey === "rev-parse HEAD") {
        return ok("abc1234\n");
      }
      if (cmd === "git" && gitKey.includes("status --porcelain")) {
        if (args.includes("changelog.d")) {
          return ok("?? changelog.d/8068-x.md\n");
        }
        return ok("A  src/a.ts\n");
      }
      if (cmd === "node" && gitKey.includes("check-deps-freshness")) {
        return opts.fresh ?? ok(FRESH_OK);
      }
      if (cmd === "node" && args[0] === "scripts/devtools/verify-changed.mjs") {
        const status = opts.verifyStatus ?? 0;
        return {
          status,
          stdout: status === 0 ? "" : "verify:changed 的红读数",
          stderr: "",
          error: status < 0 ? "ENOENT" : null,
        };
      }
      if (cmd === "node" && args[0]?.startsWith("scripts/")) {
        return ok("");
      }
      return ok("");
    };
    return { rootDir, calls, logs, relayed, run };
  }

  async function stage(
    opts: { args?: Array<string>; fresh?: FakeResult; verifyStatus?: number } = {},
  ) {
    const io = wiringIo(opts);
    try {
      const res = await runPreflightStage({
        run: io.run,
        log: (l) => io.logs.push(l),
        relay: (r) => io.relayed.push(r.stdout),
        opt: parseArgs(opts.args ?? []),
        root: io.rootDir,
        up: { remote: "origin", base: "master", source: "remote-head" },
        baseRef: "origin/master",
        baseBranch: "master",
        slug: "moon-read/comfy-app-t3",
        cnbOk: true,
        handle: null,
        readInstances: () => Promise.resolve({ running: false }),
        platform: "linux",
      });
      return { res, text: io.logs.join("\n"), calls: io.calls, relayed: io.relayed };
    } finally {
      rmSync(io.rootDir, { recursive: true, force: true });
    }
  }

  it("默认：只念提示，verify-changed 一步不起，退码不变", async () => {
    const { res, text, calls } = await stage();
    expect(res.action).toBe("continue");
    expect(res.codes).not.toContain(CODE.RED);
    expect(text).toContain("verify:changed：没跑");
    expect(text).toContain("pnpm verify:changed");
    expect(calls.some((c) => c.includes("verify-changed.mjs"))).toBe(false);
  });

  it("--verify 绿 ⇒ 照走，读数念全绿", async () => {
    const { res, text, calls } = await stage({ args: ["--verify"], verifyStatus: 0 });
    expect(res.action).toBe("continue");
    expect(res.codes).toContain(CODE.GREEN);
    expect(text).toContain("verify:changed：全绿");
    expect(calls.filter((c) => c.includes("verify-changed.mjs")).length).toBe(1);
  });

  it("--verify 红 ⇒ 落 1 停手，并转发判据原话", async () => {
    const { res, text, relayed } = await stage({ args: ["--verify"], verifyStatus: 1 });
    expect(res.action).toBe("finish");
    expect(res.codes).toContain(CODE.RED);
    expect(text).toContain("verify:changed：有档红");
    expect(relayed.join("\n")).toContain("verify:changed 的红读数");
  });

  it("--verify 没跑起来 ⇒ 落「没跑起来」家族，不念成红", async () => {
    const { res, text } = await stage({ args: ["--verify"], verifyStatus: 2 });
    expect(res.action).toBe("finish");
    expect(res.codes).toContain(CODE.NOT_RUN);
    expect(res.codes).not.toContain(CODE.RED);
    expect(text).toContain("没跑起来");
  });

  it("--verify 但依赖没就绪 ⇒ 跳过并念判据原值，一步不起", async () => {
    const { res, text, calls } = await stage({
      args: ["--verify"],
      fresh: {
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
      },
    });
    expect(res.action).toBe("continue");
    expect(text).toContain("依赖没就绪");
    expect(calls.some((c) => c.includes("verify-changed.mjs"))).toBe(false);
  });

  it("--verify --dry-run ⇒ 只念计划，一步不起", async () => {
    const { res, text, calls } = await stage({ args: ["--verify", "--dry-run"] });
    expect(res.action).toBe("dry-run");
    expect(text).toContain("--dry-run");
    expect(calls.some((c) => c.includes("verify-changed.mjs"))).toBe(false);
  });
});
