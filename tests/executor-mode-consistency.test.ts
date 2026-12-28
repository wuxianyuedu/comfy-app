/**
 * `COMFY_EXECUTOR` 跨宿主一致性门禁（P3 §5 ADR §14 D5 · Phase 4-A4）：三处实现中 host 那份漏了 `trim()` 与 `.env` 回读，
 * 于是 `COMFY_EXECUTOR=" host "` 或只写 `.env` 时静默跑成骨架（任务停在队列等回收器判失败）。本文件把「三处同值」变成
 * 可失败断言（共享向量 + 两侧真跑，同 `tests/app-port-cross-language.test.ts`）；同层收进 `scripts/launcher-core/executor-mode.mjs`，跨层 TS 留原处比对（§18.4 分层）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const { warnMock } = vi.hoisted(() => ({ warnMock: vi.fn() }));
vi.mock("~/lib/core/logger", () => ({
  logger: { warn: warnMock, info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
import { isRecord, isUnknownArray } from "~/lib/is-record";

import {
  EXECUTOR_ENV_KEY,
  normalizeExecutorMode,
  resolveExecutorMode,
} from "../scripts/launcher-core/executor-mode.mjs";
import { RUNTIME_SCRIPTS } from "../scripts/standalone-private-inputs.mjs";
import { launcherChainSource } from "./helpers/launcher-source";
import { stripComments } from "./helpers/strip-comments";
import { resolveExecutorClaim } from "~/lib/comfyui/executor-mode";

const ROOT = process.cwd();
const VECTORS_FILE = "tests/fixtures/executor-mode-vectors.json";
/** 判据的纯 Node 实现与它的两个使用方。 */
const LAUNCHER = path.join(ROOT, "scripts", "dev-launcher.mjs");
const HOST = path.join(ROOT, "scripts", "executor-host.mjs");
const TS_SIDE = path.join(ROOT, "src", "lib", "comfyui", "executor-mode.ts");

/** 共享向量文件的形状守卫（B5 清账，不走 as 断言）。 */
function isVectorsFile(value: unknown): value is {
  vectors: Array<{ mode: string; raw: string; unknown: string | null }>;
} {
  if (!isRecord(value) || !isUnknownArray(value["vectors"])) {
    return false;
  }
  return value["vectors"].every(
    (entry) =>
      isRecord(entry) && typeof entry["mode"] === "string" && typeof entry["raw"] === "string",
  );
}

const parsedVectors: unknown = JSON.parse(fs.readFileSync(path.join(ROOT, VECTORS_FILE), "utf8"));
if (!isVectorsFile(parsedVectors)) {
  throw new Error("executor-mode 共享向量文件形状不对");
}
const vectors = parsedVectors.vectors;

const original = process.env[EXECUTOR_ENV_KEY];
const tmpDirs: Array<string> = [];

/* 去注释后再比对：判据针对的是**代码**，而注释里正当会出现「漏了 `trim()`」
 * 这类叙述（解释为什么要收口），拿原文去匹配会自打自。实现全仓只写一次，
 * 见 `./helpers/strip-comments`（§12.18）。 */

function tempEnvFile(lines: Array<string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "executor-mode-"));
  tmpDirs.push(dir);
  const file = path.join(dir, ".env");
  fs.writeFileSync(file, `${lines.join("\n")}\n`, "utf8");
  return file;
}

beforeAll(() => {
  expect(vectors.length, "共享向量不能为空").toBeGreaterThan(0);
});

afterEach(() => {
  Reflect.deleteProperty(process.env, EXECUTOR_ENV_KEY);
  warnMock.mockClear();
});

afterAll(() => {
  if (original !== undefined) {
    process.env[EXECUTOR_ENV_KEY] = original;
  }
  for (const dir of tmpDirs) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

describe("两侧对同一组向量给出同一判决", () => {
  it.for(vectors.map((v) => [v.raw, v.mode]))("COMFY_EXECUTOR=%j → 两侧同为 %s", ([raw, mode]) => {
    const node = normalizeExecutorMode(raw);
    process.env[EXECUTOR_ENV_KEY] = raw;
    expect(resolveExecutorClaim()).toBe(node.mode);
    expect(node.mode).toBe(mode);
  });

  it("未设该 key 时两侧都按 inline（且都不算「未知值」）", () => {
    const node = normalizeExecutorMode(undefined);
    expect(node).toEqual({ mode: "inline", unknown: null });
    expect(resolveExecutorClaim()).toBe("inline");
  });

  it("未知值：判决按 inline，但原值要回给调用方去提示（两侧都不静默）", async () => {
    const node = normalizeExecutorMode(" HOST2 ");
    expect(node.mode).toBe("inline");
    expect(node.unknown).toBe("host2");

    /* TS 侧的提示是 **warn-once**（模块级标志，防刷屏）：上面的向量组里已经
     * 有未知值触发过它，所以这里必须重取一份新模块实例，否则断的是「上一次
     * 用过一次」而不是「这一条也提示」。 */
    vi.resetModules();
    const fresh = await import("~/lib/comfyui/executor-mode");
    warnMock.mockClear();
    process.env[EXECUTOR_ENV_KEY] = " HOST2 ";
    expect(fresh.resolveExecutorClaim()).toBe("inline");
    expect(warnMock).toHaveBeenCalledTimes(1);
    expect(String(warnMock.mock.calls[0]?.[0])).toContain("不识别");
  });
});

describe("`.env` 回读这一层只在纯 Node 侧存在，且真的回读", () => {
  it("进程 env 没给该 key → 回读 .env（这是「手工起 host 只改 .env」能成立的前提）", () => {
    const file = tempEnvFile([`${EXECUTOR_ENV_KEY}="host"`]);
    expect(resolveExecutorMode({ procEnv: {}, envFilePath: file })).toMatchObject({ mode: "host" });
  });

  it("进程 env 显式给了空值 → 视为「我要关掉」，不被 .env 顶掉（与 @next/env 同形）", () => {
    const file = tempEnvFile([`${EXECUTOR_ENV_KEY}=host`]);
    expect(
      resolveExecutorMode({
        procEnv: { [EXECUTOR_ENV_KEY]: "" },
        envFilePath: file,
      }),
    ).toMatchObject({ mode: "inline" });
  });

  it("读不到 .env 不致命：按未设处理", () => {
    expect(
      resolveExecutorMode({
        procEnv: {},
        envFilePath: path.join(ROOT, "tmp", "definitely-missing.env"),
      }),
    ).toMatchObject({ mode: "inline", unknown: null });
  });

  it("桌包传 defaultMode=host：未给 key 才是 host；显式空值 / inline 仍是回退", () => {
    const missing = path.join(ROOT, "tmp", "definitely-missing.env");
    expect(resolveExecutorMode({ procEnv: {}, envFilePath: missing, defaultMode: "host" })).toEqual(
      { mode: "host", unknown: null },
    );
    expect(
      resolveExecutorMode({
        procEnv: { COMFY_EXECUTOR: "" },
        envFilePath: missing,
        defaultMode: "host",
      }),
    ).toEqual({ mode: "inline", unknown: null });
    expect(
      resolveExecutorMode({
        procEnv: { COMFY_EXECUTOR: "inline" },
        envFilePath: missing,
        defaultMode: "host",
      }),
    ).toEqual({ mode: "inline", unknown: null });
  });
});

describe("两个纯 Node 宿主不许再各写一份归一化", () => {
  /* 「编排器」这一侧读**现算的链路闭包**而不是主文件：R5 拆刀（ISSUE #1811）后
   * 门控那一段住 `launcher-core/dev-boot.mjs`，只读主文件会让 `toContain` 落空
   * 而 `not.toMatch` 对着空串恒真 —— 那正是这条判据要防的形态。 */
  /* SAFETY: 类型断言已复核 */
  for (const [label, file] of [
    ["dev-launcher.mjs", LAUNCHER],
    ["executor-host.mjs", HOST],
  ] as const) {
    const src =
      label === "dev-launcher.mjs" ? launcherChainSource() : fs.readFileSync(file, "utf8");

    it(`${label} 读同一份 launcher-core/executor-mode.mjs`, () => {
      expect(src).toContain("launcher-core/executor-mode.mjs");
      expect(src).toMatch(/resolveExecutorMode\(/);
    });

    it(`${label} 里没有第二份 trim/小写归一化（漂移就是这么来的）`, () => {
      const code = stripComments(src);
      expect(code).not.toMatch(new RegExp(`${EXECUTOR_ENV_KEY}[^\\n]*(toLowerCase|trim\\(\\))`));
      expect(code).not.toMatch(new RegExp(`process\\.env\\.${EXECUTOR_ENV_KEY}\\s*\\?\\?`));
    });

    it(`${label} 对未知值留一行可见提示`, () => {
      expect(src).toContain("不识别");
    });
  }

  it("TS 侧那份不许反向依赖 scripts/（跨层共享的代价，写在文件头）", () => {
    const ts = stripComments(fs.readFileSync(TS_SIDE, "utf8"));
    expect(
      ts.includes(`process.env.${EXECUTOR_ENV_KEY}`) ||
        ts.includes(`process.env["${EXECUTOR_ENV_KEY}"]`),
    ).toBe(true);
    // 只看代码：它的文件头注释里正该出现那份纯 Node 实现的路径（解释为什么两份）
    expect(fs.readFileSync(TS_SIDE, "utf8")).toContain("launcher-core");
    expect(ts).not.toContain("launcher-core");
  });

  it("共享向量文件两侧都引用得到（防止有人把断言改成写死值）", () => {
    expect(fs.existsSync(path.join(ROOT, VECTORS_FILE))).toBe(true);
  });
});

describe("产物白名单登记（缺一份就是桌包里 host 静默跑骨架）", () => {
  it("RUNTIME_SCRIPTS 含 launcher-core/executor-mode.mjs", () => {
    expect(RUNTIME_SCRIPTS).toContain("launcher-core/executor-mode.mjs");
  });
});
