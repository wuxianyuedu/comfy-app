/**
 * 平台重档耗时样本的自动落盘链路契约：
 *   · `ci-heavy-gates.mjs --json-out` 写出的文件能被 `platformSamples()` 读回；
 *   · `refresh-heavy-timing.mjs` 按 API 选最新未过期产物、调用 `gh run download`、
 *     校验形状后原子落盘，缺令牌 / 缺产物 / 下载失败都退 2 且不写缓存；
 *   · GA `pr-gate.yml` 的重档 job 确实带 `--json-out` 并上传该产物（绿跑也带）。
 */
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { main as heavyGatesMain } from "../scripts/ci/ci-heavy-gates.mjs";
import {
  PLATFORM_HEAVY_TIMING_ARTIFACT,
  PLATFORM_HEAVY_TIMING_ENV,
  PLATFORM_HEAVY_TIMING_NAME,
  loadPlatformTiming,
} from "../scripts/gates/heavy-timing-cache.mjs";
import { platformSamples } from "../scripts/gates/precommit-timing-parts.mjs";
import {
  refreshHeavyTiming,
  selectLatestHeavyArtifact,
} from "../scripts/gates/refresh-heavy-timing.mjs";

const ROOT = process.cwd();
const temps: Array<string> = [];

afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempRoot(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function requestUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input.url;
}

describe("重档耗时读数 —— ci-heavy-gates --json-out", () => {
  it("落盘文件与 platformSamples() 同形且带至少一条耗时读数", () => {
    const dir = tempRoot("heavy-json-out-");
    mkdirSync(path.join(dir, ".githooks"), { recursive: true });
    const hook = path.join(dir, ".githooks", "pre-commit");
    copyFileSync(path.join(ROOT, ".githooks", "pre-commit"), hook);
    appendFileSync(hook, '  run "假判据" node -e "console.log(42)"\n', "utf8");
    const out = path.join(dir, "heavy.json");
    const lines: Array<string> = [];
    const code = heavyGatesMain({
      cwd: dir,
      argv: ["--only=假判据", "--json-out", out],
      env: {},
      log: (line) => lines.push(line),
      changedFiles: null,
    });
    expect(code, lines.join("\n")).toBe(0);
    expect(existsSync(out)).toBe(true);
    const text = readFileSync(out, "utf8");
    const parsed: unknown = JSON.parse(text);
    const shape = isRecord(parsed) ? parsed : {};
    const ms = Array.isArray(shape["ms"]) ? shape["ms"] : [];
    expect(ms.length).toBeGreaterThan(0);
    const read = platformSamples(text);
    expect(read.error).toBeNull();
    expect(read.samples.get("假判据")?.length).toBe(1);
  });
});

describe("重档耗时读数 —— refresh-heavy-timing", () => {
  it("选最新一条未过期产物：过期与别的名字跳过", () => {
    const body = {
      artifacts: [
        {
          id: 1,
          name: PLATFORM_HEAVY_TIMING_ARTIFACT,
          expired: false,
          created_at: "2027-01-01T00:00:00Z",
          workflow_run: { id: 10 },
        },
        {
          id: 2,
          name: PLATFORM_HEAVY_TIMING_ARTIFACT,
          expired: false,
          created_at: "2027-01-02T00:00:00Z",
          workflow_run: { id: 20 },
        },
        {
          id: 3,
          name: PLATFORM_HEAVY_TIMING_ARTIFACT,
          expired: true,
          created_at: "2027-01-03T00:00:00Z",
          workflow_run: { id: 30 },
        },
        {
          id: 4,
          name: "pr-gate-static-gates",
          expired: false,
          created_at: "2027-01-04T00:00:00Z",
          workflow_run: { id: 40 },
        },
      ],
    };
    expect(selectLatestHeavyArtifact(body)).toEqual({
      artifactId: 2,
      runId: 20,
      createdAt: "2027-01-02T00:00:00Z",
    });
    expect(selectLatestHeavyArtifact({ artifacts: [] })).toBeNull();
    expect(selectLatestHeavyArtifact(body, "77")?.runId).toBe(77);
  });

  it("拉取成功后原子落盘，默认 gates:roi 读缓存能读回同一批样本", async () => {
    const root = tempRoot("heavy-refresh-ok-");
    const seen: { args: Array<string>; token: string | undefined; url: string } = {
      args: [],
      token: undefined,
      url: "",
    };
    const res = await refreshHeavyTiming({
      root,
      env: { GITHUB_MIRROR_TOKEN: "fake-token-value" },
      log: () => undefined,
      sleep: () => Promise.resolve(),
      fetchImpl: (input) => {
        seen.url = requestUrl(input);
        return Promise.resolve(
          new Response(
            JSON.stringify({
              artifacts: [
                {
                  id: 11,
                  name: PLATFORM_HEAVY_TIMING_ARTIFACT,
                  expired: false,
                  created_at: "2027-01-01T00:00:00Z",
                  workflow_run: { id: 99 },
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      },
      runGh: (_cmd, args, env) => {
        seen.args = args;
        seen.token = env["GH_TOKEN"];
        const dir = args[args.indexOf("--dir") + 1] ?? "";
        mkdirSync(path.join(dir, ".tmp", "timing"), { recursive: true });
        writeFileSync(
          path.join(dir, ".tmp", "timing", PLATFORM_HEAVY_TIMING_NAME),
          JSON.stringify({ ms: [{ label: "重档甲", ms: 4321 }] }),
          "utf8",
        );
        return { status: 0, stdout: "", stderr: "", error: null };
      },
    });
    expect(res.code).toBe(0);
    expect(seen.url).toContain("actions/artifacts?name=");
    expect(seen.url).toContain(encodeURIComponent(PLATFORM_HEAVY_TIMING_ARTIFACT));
    expect(seen.args.slice(0, 3)).toEqual(["run", "download", "99"]);
    expect(seen.token).toBe("fake-token-value");
    const loaded = loadPlatformTiming({ repoRoot: root, env: {} });
    expect(loaded.status).toBe("loaded");
    expect(loaded.samples.get("重档甲")).toEqual([4321]);
  });

  it("没有可用产物 ⇒ 退 2 且不写缓存", async () => {
    const root = tempRoot("heavy-refresh-empty-");
    const lines: Array<string> = [];
    const res = await refreshHeavyTiming({
      root,
      env: { GITHUB_MIRROR_TOKEN: "fake-token-value" },
      log: (line) => lines.push(line),
      sleep: () => Promise.resolve(),
      fetchImpl: () =>
        Promise.resolve(
          new Response(JSON.stringify({ artifacts: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        ),
      runGh: () => {
        throw new Error("不该调用 gh");
      },
    });
    expect(res.code).toBe(2);
    expect(lines.join("\n")).toContain("没有可用");
    const loaded = loadPlatformTiming({
      repoRoot: root,
      env: { [PLATFORM_HEAVY_TIMING_ENV]: "cache/out.json" },
    });
    expect(loaded.status).toBe("missing");
  });

  it("缺令牌 ⇒ 退 2 且一条网络都不发", async () => {
    const root = tempRoot("heavy-refresh-no-token-");
    const lines: Array<string> = [];
    const res = await refreshHeavyTiming({
      root,
      env: {},
      log: (line) => lines.push(line),
      fetchImpl: () => Promise.reject(new Error("不该发请求")),
      runGh: () => ({ status: 1, stdout: "", stderr: "", error: "gh 不在" }),
    });
    expect(res.code).toBe(2);
    expect(lines.join("\n")).toContain("缺 GitHub 令牌");
  });
});

describe("重档耗时读数 —— GA workflow 接线", () => {
  it("heavy-gates job 带 --json-out 并上传产物（绿跑也带）", () => {
    const workflow = readFileSync(path.join(ROOT, ".github", "workflows", "pr-gate.yml"), "utf8");
    expect(workflow).toContain(
      "ci-heavy-gates.mjs --json-out .tmp/timing/comfy-platform-heavy-timing.json",
    );
    const at = workflow.lastIndexOf("- name: 失败时上传诊断产物");
    expect(at).toBeGreaterThan(-1);
    const next = workflow.indexOf("\n  # ──", at);
    const step = next === -1 ? workflow.slice(at) : workflow.slice(at, next);
    expect(step).toContain("if: always()");
    expect(step).toContain(`name: ${PLATFORM_HEAVY_TIMING_ARTIFACT}`);
    expect(step).toContain(`.tmp/timing/${PLATFORM_HEAVY_TIMING_NAME}`);
    expect(step).toContain("include-hidden-files: true");
  });
});
