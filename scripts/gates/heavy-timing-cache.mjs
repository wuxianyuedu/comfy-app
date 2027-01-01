import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { platformSamples } from "./precommit-timing-parts.mjs";

/** 平台重档样本缓存的文件名（`<检出根>/.tmp/timing/` 下，本机、不入库）。 */
export const PLATFORM_HEAVY_TIMING_NAME = "comfy-platform-heavy-timing.json";

/**
 * GA 侧重档 job 上传的诊断产物名。失败时它与 `coverage/` 同包，成功时只含耗时读数
 * （上传步骤 `if-no-files-found: ignore`，绿跑不产生覆盖目录也不报错）。
 */
export const PLATFORM_HEAVY_TIMING_ARTIFACT = "pr-gate-heavy-gates";

/** 测试与临时覆盖缓存路径用的环境变量（相对路径按检出根解析）。 */
export const PLATFORM_HEAVY_TIMING_ENV = "COMFY_PLATFORM_HEAVY_TIMING_FILE";

/**
 * 默认缓存路径：`<检出根>/.tmp/timing/comfy-platform-heavy-timing.json`。
 *
 * @param {string} repoRoot 检出根
 * @returns {string} 绝对路径
 */
export function platformHeavyTimingPath(repoRoot) {
  return path.join(repoRoot, ".tmp", "timing", PLATFORM_HEAVY_TIMING_NAME);
}

/**
 * 读取侧与刷新侧共用的落点解析：环境变量给了就用它（相对检出根），否则默认路径。
 *
 * @param {string} repoRoot 检出根
 * @param {Record<string, string | undefined>} [env] 进程环境
 * @returns {string} 绝对路径
 */
export function platformHeavyTimingFile(repoRoot, env = process.env) {
  const raw = String(env[PLATFORM_HEAVY_TIMING_ENV] ?? "").trim();
  return raw === "" ? platformHeavyTimingPath(repoRoot) : path.resolve(repoRoot, raw);
}

/**
 * 输出里给人看的路径：检出内给相对路径（更好照抄），检出外保留绝对路径（点名单文件时有用）。
 *
 * @param {string} repoRoot 检出根
 * @param {string} absPath 绝对路径
 * @returns {string} 展示路径
 */
export function displayTimingPath(repoRoot, absPath) {
  const rel = path.relative(repoRoot, absPath).split(path.sep).join("/");
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    return absPath.split(path.sep).join("/");
  }
  return rel;
}

/**
 * @typedef {{
 *   samples: Map<string, number[]>,
 *   status: "loaded" | "missing" | "invalid",
 *   explicit: boolean,
 *   file: string,
 *   display: string,
 *   error: string | null,
 * }} PlatformTimingSource
 */

/**
 * 读平台重档样本：显式 `--heavy-json` 优先，否则读 `.tmp/timing/` 的自动缓存。
 *
 * `missing` 是默认缓存还不存在时的正常态（不报 error，由输出给刷新提示）；
 * `invalid` 与显式指定的文件读不到才带 error —— 不静默折成 0 条样本。
 *
 * @param {{repoRoot: string, explicitPath?: string | null | undefined, env?: Record<string, string | undefined> | undefined, readText?: ((file: string) => string) | undefined, exists?: ((file: string) => boolean) | undefined}} input 读取输入
 * @returns {PlatformTimingSource} 平台样本与状态
 */
export function loadPlatformTiming({
  repoRoot,
  explicitPath = null,
  env = process.env,
  readText = (file) => fs.readFileSync(file, "utf8"),
  exists = (file) => fs.existsSync(file),
}) {
  const explicit = typeof explicitPath === "string" && explicitPath.trim() !== "";
  const file = explicit
    ? path.resolve(repoRoot, String(explicitPath))
    : platformHeavyTimingFile(repoRoot, env);
  const display = displayTimingPath(repoRoot, file);
  if (!exists(file)) {
    return {
      samples: new Map(),
      status: "missing",
      explicit,
      file,
      display,
      error: explicit ? `平台重档那份读数读不到（${String(explicitPath)}）` : null,
    };
  }
  let text;
  try {
    text = readText(file);
  } catch (error) {
    return {
      samples: new Map(),
      status: "invalid",
      explicit,
      file,
      display,
      error: `平台重档那份读数读不到（${display}）：${String(error)}`,
    };
  }
  const read = platformSamples(text);
  if (read.error !== null) {
    return {
      samples: new Map(),
      status: "invalid",
      explicit,
      file,
      display,
      error: `平台重档那份读数读不出（${display}：${read.error}）`,
    };
  }
  return {
    samples: read.samples,
    status: "loaded",
    explicit,
    file,
    display,
    error: null,
  };
}

/**
 * 平台样本没读进时给输出表补一行出口提示（读到时不占行）；缺样本不折成 0ms。
 *
 * @param {PlatformTimingSource} source loadPlatformTiming 的返回
 * @returns {string | null} 提示行；读到时为 null
 */
export function platformTimingHint(source) {
  if (source.status === "loaded") {
    return null;
  }
  const why =
    source.status === "missing"
      ? `${source.display} 不存在`
      : (source.error ?? `${source.display} 读不出`);
  return (
    `  · 平台重档样本缺失（${why}）⇒ 刷新：pnpm gates:roi:refresh` +
    "（从最近一次 GA 重档产物拉取并落盘缓存；也可用 --heavy-json <文件> 指定）"
  );
}
