/**
 * `reconcilePort` 在**主端口被外来进程占用**时返回 `blocked`（承接单 7189）——
 * 编排器据此在起服务前快速失败并给出口，而不是只记一句 WARN 就照样起 Next。
 *
 * 底层 `node:child_process` 被替身接管（与 `probe-unavailable-fail-closed.test.ts`
 * 同一手法）：Windows 分支在任何平台上真跑一遍，netstat 给出一条 LISTENING，
 * PowerShell 分别回答「cwd 不在本检出」与「命令行是另一份检出的 scripts/dev.mjs」。
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isRecord } from "~/lib/is-record";

const ROOT = "G:/ComfyAPP/comfy-app-t3-branch3";

const mocks = vi.hoisted(() => ({
  execFile: vi.fn(
    (
      _command: string,
      _args: ReadonlyArray<string>,
      _options: unknown,
      callback: (error: Error | null, stdout: string, stderr: string) => void,
    ) => {
      callback(null, "", "");
    },
  ),
}));

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  execFile: mocks.execFile,
}));

let restorePlatform: (() => void) | null = null;

beforeEach(() => {
  vi.resetModules();
  mocks.execFile.mockReset();
  const original = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "win32", configurable: true });
  restorePlatform = () => {
    if (original) {
      Object.defineProperty(process, "platform", original);
    }
  };
});

afterEach(() => {
  restorePlatform?.();
  restorePlatform = null;
});

/** 端口 3311 上只有一个外来监听者（PID 4242），命令行是另一份检出的 dev.mjs。 */
function wireForeignCheckoutOn(port: number): void {
  const netstat = ["", `  TCP    127.0.0.1:${port}   0.0.0.0:0   LISTENING       4242`, ""].join(
    "\r\n",
  );
  mocks.execFile.mockImplementation((command, args, _options, callback) => {
    if (command === "netstat") {
      callback(null, netstat, "");
      return;
    }
    const script = String(args[2] ?? "");
    if (script.includes("ConvertTo-Json")) {
      callback(
        null,
        JSON.stringify({
          ProcessId: 4242,
          CommandLine: String.raw`node F:\AI\other-checkout\scripts\dev.mjs -p 3311`,
        }),
        "",
      );
      return;
    }
    // processCwd：cwd 不在本检出根内
    callback(null, String.raw`F:\AI\other-checkout`, "");
  });
}

type ReconcileResult = {
  blocked: {
    cmdline: string;
    kind: string;
    otherRoot: string | null;
    pids: Array<number>;
    port: number;
  } | null;
  summary: string;
};

function expectReconcileResult(value: unknown): ReconcileResult {
  if (!isRecord(value) || typeof value["summary"] !== "string") {
    throw new Error(`reconcilePort 形状不对：${JSON.stringify(value)}`);
  }
  if (value["blocked"] === null) {
    return { summary: value["summary"], blocked: null };
  }
  if (!isRecord(value["blocked"])) {
    throw new Error(`blocked 形状不对：${JSON.stringify(value["blocked"])}`);
  }
  const blocked = value["blocked"];
  if (typeof blocked["kind"] !== "string") {
    throw new Error(`blocked 形状不对：${JSON.stringify(value["blocked"])}`);
  }
  return {
    summary: value["summary"],
    blocked: {
      port: Number(blocked["port"]),
      pids: Array.isArray(blocked["pids"])
        ? blocked["pids"].filter((pid): pid is number => typeof pid === "number")
        : [],
      cmdline: typeof blocked["cmdline"] === "string" ? blocked["cmdline"] : "",
      kind: blocked["kind"],
      otherRoot: typeof blocked["otherRoot"] === "string" ? blocked["otherRoot"] : null,
    },
  };
}

describe("reconcilePort：主端口被外来进程占用 → blocked 带占位者定性", () => {
  it("主端口被另一份检出的应用服务占着：归 other-checkout-app 并认出检出根，不回收", async () => {
    wireForeignCheckoutOn(3311);
    const { reconcilePort } = await import("../scripts/launcher-core/port-reap.mjs");
    const logs: Array<string> = [];
    const result = expectReconcileResult(
      await reconcilePort({ log: (message) => logs.push(message) }, 3311, ROOT, {
        explicit: false,
      }),
    );
    expect(result.blocked).toEqual({
      port: 3311,
      pids: [4242],
      cmdline: String.raw`node F:\AI\other-checkout\scripts\dev.mjs -p 3311`,
      kind: "other-checkout-app",
      otherRoot: "f:/ai/other-checkout",
    });
    expect(result.summary).toContain("3311 被其它进程占用（PID 4242）");
    expect(result.summary).toContain("3312 空闲");
    expect(result.summary).toContain("3313 空闲");
    // 多检出保护：只提示不回收。
    expect(logs.join("\n")).toContain("多检出并行保护，不清理");
  });

  it("主端口空闲：blocked 为 null（既有摘要形状不变）", async () => {
    wireForeignCheckoutOn(3399);
    const { reconcilePort } = await import("../scripts/launcher-core/port-reap.mjs");
    const logs: Array<string> = [];
    const result = expectReconcileResult(
      await reconcilePort({ log: (message) => logs.push(message) }, 3311, ROOT, {
        explicit: false,
      }),
    );
    expect(result.blocked).toBeNull();
    expect(result.summary).toBe("3311 空闲；3312 空闲；3313 空闲");
    expect(logs).toEqual([]);
  });
});

describe("启动链路接线：撞槽判据必须在起服务之前快速失败并落 error 状态", () => {
  it("dev-launcher：reconcilePort 的 blocked 有消费点，且排在 bootDevServerStage 之前", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "scripts", "dev-launcher.mjs"), "utf8");
    expect(src).toContain("portCheck.blocked");
    const branch = src.indexOf("if (portCheck.blocked)");
    expect(branch).toBeGreaterThan(-1);
    expect(branch).toBeLessThan(src.indexOf("bootDevServerStage("));
    expect(src.slice(branch, branch + 300)).toContain(
      "reportPortCollision(portCheck.blocked, { log, status, reportTimeline })",
    );
  });

  it("dev.mjs / start.mjs：起 Next 之前做撞槽预检（失败非零退出并打印说明）", () => {
    for (const rel of ["scripts/dev.mjs", "scripts/start.mjs"]) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      const probe = src.indexOf("await portCollisionNotice(");
      expect(probe, `${rel}: 必须调 portCollisionNotice`).toBeGreaterThan(-1);
      expect(probe, `${rel}: 撞槽预检必须在起 Next 之前`).toBeLessThan(
        src.indexOf("spawnSync(process.execPath, [nextBin"),
      );
      const out = src.slice(probe, probe + 400);
      expect(out).toContain("process.exit(1)");
      expect(out).toContain("✗");
    }
  });
});
