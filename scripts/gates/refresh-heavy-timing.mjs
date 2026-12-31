#!/usr/bin/env node
/**
 * refresh-heavy-timing.mjs —— 把平台重档 job 的耗时读数拉回本地缓存，供 `pnpm gates:roi`
 * 默认合并三份来源。
 *
 * GA `heavy-gates` job 用 `ci-heavy-gates.mjs --json-out` 产出读数并随诊断产物
 * `pr-gate-heavy-gates` 上传；本入口用 GitHub API 找最近一次未过期的同名产物，
 * 调 `gh run download` 取回、按 `platformSamples()` 校验形状后原子写入
 * `<检出根>/.tmp/timing/comfy-platform-heavy-timing.json`。
 *
 * 用法：`pnpm gates:roi:refresh [--repo owner/name] [--run <runId>] [--out <文件>] [--dry-run]`
 * 退码：0 = 落盘成功；2 = 缺令牌 / 下载失败 / 没有可用产物 / 形状不对（不写缓存，不算成功）。
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

import { redactSecrets } from "../ci/ci-github-verdict-logs.mjs";
import { requestJson } from "../ci/ci-github-verdict-request.mjs";
import { resolveGhRepo, resolveGhToken } from "../ship/ship-gh-logs.mjs";
import { withGhKeyringToken } from "../ship/ship-gh-token.mjs";
import {
  PLATFORM_HEAVY_TIMING_ARTIFACT,
  PLATFORM_HEAVY_TIMING_NAME,
  displayTimingPath,
  platformHeavyTimingFile,
} from "./heavy-timing-cache.mjs";
import { platformSamples } from "./precommit-timing-parts.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const TAG = "[gates:roi:refresh]";

/** @typedef {{status: number, stdout: string, stderr: string, error: string | null}} GhResult */
/** @typedef {(cmd: string, args: string[], env: Record<string, string | undefined>) => GhResult} RunGh */

/**
 * @param {string[]} argv
 * @returns {{help: boolean, dryRun: boolean, repo: string | null, runId: string | null, out: string | null, unknown: string[]}}
 */
export function parseRefreshArgs(argv) {
  /** @type {{help: boolean, dryRun: boolean, repo: string | null, runId: string | null, out: string | null, unknown: string[]}} */
  const out = { help: false, dryRun: false, repo: null, runId: null, out: null, unknown: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] ?? "";
    if (a === "--help" || a === "-h") {
      out.help = true;
      continue;
    }
    if (a === "--dry-run") {
      out.dryRun = true;
      continue;
    }
    if (a === "--repo" || a === "--run" || a === "--out") {
      const raw = argv[i + 1] ?? "";
      if (!raw || raw.startsWith("--")) {
        out.unknown.push(`${a} 缺一个值`);
        continue;
      }
      if (a === "--repo") {
        out.repo = raw;
      } else if (a === "--run") {
        out.runId = raw;
      } else {
        out.out = raw;
      }
      i += 1;
      continue;
    }
    out.unknown.push(a);
  }
  return out;
}

function usage() {
  return [
    "用法：pnpm gates:roi:refresh [选项]",
    "  --repo <owner/name>   GitHub 仓库（默认 GITHUB_MIRROR_REPO 或内置镜像仓）",
    "  --run <runId>         指定 GA run；缺省取最近一次未过期的产物",
    "  --out <文件>          缓存落点（默认 <检出根>/.tmp/timing/comfy-platform-heavy-timing.json）",
    "  --dry-run             只打印计划，不发网络请求",
    "  -h, --help            显示帮助",
    "鉴权：GITHUB_MIRROR_TOKEN / GITHUB_TOKEN，缺省回落 gh auth token；下载调用 gh CLI。",
  ].join("\n");
}

/**
 * @param {string} repo owner/name
 * @param {string | null} runId
 * @returns {string} GitHub artifacts API URL
 */
function artifactListUrl(repo, runId) {
  const base = `https://api.github.com/repos/${repo}/actions`;
  if (runId !== null) {
    return `${base}/runs/${encodeURIComponent(runId)}/artifacts?per_page=100`;
  }
  return `${base}/artifacts?name=${encodeURIComponent(PLATFORM_HEAVY_TIMING_ARTIFACT)}&per_page=50`;
}

/**
 * 从 artifacts API 回话里挑最近一条未过期、可下载的产物。
 *
 * @param {unknown} body API 回话
 * @param {string | null} runId 显式指定的 run；null ⇒ 从 workflow_run.id 取
 * @returns {{artifactId: number, runId: number, createdAt: string} | null} 挑中的产物
 */
export function selectLatestHeavyArtifact(body, runId = null) {
  if (!body || typeof body !== "object") {
    return null;
  }
  const raw = /** @type {{artifacts?: unknown}} */ (body).artifacts;
  if (!Array.isArray(raw)) {
    return null;
  }
  /** @type {Array<{artifactId: number, runId: number, createdAt: string}>} */
  const rows = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const r = /** @type {Record<string, unknown>} */ (item);
    if (r["name"] !== PLATFORM_HEAVY_TIMING_ARTIFACT || r["expired"] === true) {
      continue;
    }
    const wr = r["workflow_run"];
    const workflowRunId =
      wr && typeof wr === "object"
        ? Number(/** @type {Record<string, unknown>} */ (wr)["id"])
        : Number.NaN;
    const pickedRunId = runId === null ? workflowRunId : Number(runId);
    const artifactId = Number(r["id"]);
    if (
      !Number.isFinite(pickedRunId) ||
      pickedRunId <= 0 ||
      !Number.isFinite(artifactId) ||
      artifactId <= 0
    ) {
      continue;
    }
    rows.push({
      artifactId,
      runId: pickedRunId,
      createdAt: String(r["created_at"] ?? ""),
    });
  }
  if (rows.length === 0) {
    return null;
  }
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.artifactId - a.artifactId);
  return rows[0] ?? null;
}

/**
 * @param {string} dir
 * @returns {string | null} 下载目录里那份重档读数；找不到 ⇒ null
 */
function findTimingFile(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) {
      const hit = findTimingFile(abs);
      if (hit !== null) {
        return hit;
      }
      continue;
    }
    if (e.name === PLATFORM_HEAVY_TIMING_NAME) {
      return abs;
    }
  }
  return null;
}

/**
 * @param {string} cmd
 * @param {string[]} args
 * @param {Record<string, string | undefined>} env
 * @returns {GhResult}
 */
function defaultRunGh(cmd, args, env) {
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    env: /** @type {NodeJS.ProcessEnv} */ (env),
    timeout: 120_000,
    maxBuffer: 4 << 20,
  });
  return {
    status: typeof res.status === "number" ? res.status : 1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
    error: res.error ? String(res.error) : null,
  };
}

/**
 * 拉取最新平台重档样本并写入本地缓存。
 *
 * @param {{
 *   env?: Record<string, string | undefined>,
 *   repo?: string | null,
 *   runId?: string | null,
 *   out?: string | null,
 *   dryRun?: boolean,
 *   log?: (line: string) => void,
 *   fetchImpl?: typeof fetch,
 *   requestJsonImpl?: typeof requestJson,
 *   runGh?: RunGh,
 *   sleep?: (ms: number) => Promise<void>,
 *   root?: string,
 * }} [options]
 * @returns {Promise<{code: number, outFile?: string}>} 0 = 已落盘；2 = 没拿到样本
 */
export async function refreshHeavyTiming(options = {}) {
  const env = options.env ?? process.env;
  const root = options.root ?? ROOT;
  const log = options.log ?? ((line) => process.stdout.write(`${line}\n`));
  const runGh = options.runGh ?? defaultRunGh;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const repo = options.repo || resolveGhRepo(env);
  const outFile = options.out
    ? path.resolve(root, options.out)
    : platformHeavyTimingFile(root, env);
  const display = displayTimingPath(root, outFile);
  if (options.dryRun) {
    log(
      `${TAG} --dry-run：将从 ${repo} 最近一次产物「${PLATFORM_HEAVY_TIMING_ARTIFACT}」取 ` +
        `${PLATFORM_HEAVY_TIMING_NAME} 并写入 ${display}`,
    );
    return { code: 0, outFile };
  }
  const authEnv =
    resolveGhToken(env) === ""
      ? withGhKeyringToken(env, (cmd, args) => runGh(cmd, args, env))
      : env;
  const token = resolveGhToken(authEnv);
  if (token === "") {
    log(
      `${TAG} 缺 GitHub 令牌（GITHUB_MIRROR_TOKEN / GITHUB_TOKEN，或先 gh auth login）` +
        " ⇒ 没有拉取，缓存未更新",
    );
    return { code: 2 };
  }
  const res = await (options.requestJsonImpl ?? requestJson)(
    {
      fetchImpl: options.fetchImpl ?? globalThis.fetch,
      log,
      sleep,
      token,
    },
    artifactListUrl(repo, options.runId ?? null),
    "重档耗时产物",
  );
  if (!res.ok) {
    const why =
      res.kind === "auth" ? `令牌无权读 Actions 产物（HTTP ${String(res.status)}）` : "读数失败";
    log(`${TAG} 列出产物失败：${why} —— 缓存未更新`);
    return { code: 2 };
  }
  const picked = selectLatestHeavyArtifact(res.body, options.runId ?? null);
  if (picked === null) {
    log(
      `${TAG} 没有可用的「${PLATFORM_HEAVY_TIMING_ARTIFACT}」产物` +
        "（最近一次 GA 重档可能还没跑完或产物已过期）—— 缓存未更新",
    );
    return { code: 2 };
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "comfy-heavy-timing-"));
  try {
    log(
      `${TAG} 拉取产物：${repo} run ${String(picked.runId)}（created ${picked.createdAt || "未知"}）`,
    );
    const ghRes = runGh(
      "gh",
      [
        "run",
        "download",
        String(picked.runId),
        "--repo",
        repo,
        "--name",
        PLATFORM_HEAVY_TIMING_ARTIFACT,
        "--dir",
        tmpDir,
      ],
      { ...authEnv, GH_TOKEN: token },
    );
    if (ghRes.error !== null || ghRes.status !== 0) {
      const detail = redactSecrets(`${ghRes.error ?? ""} ${ghRes.stderr}`.trim(), token).slice(
        0,
        300,
      );
      log(
        `${TAG} gh run download 失败（退出码 ${String(ghRes.status)}）` +
          `${detail ? `：${detail}` : ""} —— 缓存未更新`,
      );
      return { code: 2 };
    }
    const downloaded = findTimingFile(tmpDir);
    if (downloaded === null) {
      log(`${TAG} 产物里没有 ${PLATFORM_HEAVY_TIMING_NAME} —— 缓存未更新`);
      return { code: 2 };
    }
    let text;
    try {
      text = fs.readFileSync(downloaded, "utf8");
    } catch (error) {
      log(`${TAG} 读不到产物里的 ${PLATFORM_HEAVY_TIMING_NAME}：${String(error)} —— 缓存未更新`);
      return { code: 2 };
    }
    const read = platformSamples(text);
    if (read.error !== null) {
      log(`${TAG} 产物里的耗时读数读不出（${read.error}）—— 缓存未更新`);
      return { code: 2 };
    }
    if (read.samples.size === 0) {
      log(`${TAG} 产物里的耗时读数没有任何标签 —— 缓存未更新`);
      return { code: 2 };
    }
    try {
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      const tmpFile = `${outFile}.${String(process.pid)}.tmp`;
      fs.writeFileSync(tmpFile, text.endsWith("\n") ? text : `${text}\n`, "utf8");
      fs.renameSync(tmpFile, outFile);
    } catch (error) {
      log(`${TAG} 写入缓存失败（${display}）：${String(error)}`);
      return { code: 2 };
    }
    log(
      `${TAG} ✓ 平台重档样本已落盘：${display}（${String(read.samples.size)} 个标签，` +
        `来源 run ${String(picked.runId)}）—— 再跑 pnpm gates:roi 即可合并三份来源`,
    );
    return { code: 0, outFile };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * @param {string[]} argv
 * @returns {Promise<number>} 退码
 */
export async function main(argv = process.argv.slice(2)) {
  const args = parseRefreshArgs(argv);
  if (args.help) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }
  if (args.unknown.length > 0) {
    process.stderr.write(`${TAG} 不认识的参数：${args.unknown.join(" ")}\n${usage()}\n`);
    return 2;
  }
  const res = await refreshHeavyTiming({
    repo: args.repo,
    runId: args.runId,
    out: args.out,
    dryRun: args.dryRun,
  });
  return res.code;
}

async function runCli() {
  try {
    process.exitCode = await main();
  } catch (error) {
    process.stderr.write(`${TAG} 没跑起来：${String(error)}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  void runCli();
}
