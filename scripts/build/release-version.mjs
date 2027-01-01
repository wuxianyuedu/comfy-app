#!/usr/bin/env node
/**
 * release-version.mjs — 计算本次桌面发布版本号。
 *
 * `package-desktop.yml` 每次定时 / push / 手动发布都会上传新的 `latest.json`，
 * 但 Tauri updater 只认「比当前更新的 SemVer」——同版本覆盖资产不会触发客户端更新。
 * 本脚本从当前 `tauri.conf.json` 与上一次发布的 `latest.json` 计算本次版本：
 *
 *   · 首次发布（没有 previous）⇒ 直接用当前版本；
 *   · 当前版本 > 上一次发布（人工已按 D7 升 minor / major）⇒ 直接用当前版本；
 *   · 否则在上一次发布的版本上递增 patch（源版本落后或被重复发布时也保持递增）。
 *
 * 用法：
 *   node scripts/build/release-version.mjs
 *   node scripts/build/release-version.mjs --previous updater/previous-latest.json
 *   node scripts/build/release-version.mjs --tauri-conf src-tauri/tauri.conf.json --previous <file>
 *
 * stdout 只输出版本号；读不到 / 解析失败退 1。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const DEFAULT_TAURI_CONF = path.join("src-tauri", "tauri.conf.json");
const VERSION_RE = /^\d+\.\d+\.\d+$/u;

/**
 * @typedef {{ major: number, minor: number, patch: number, text: string }} ParsedVersion
 */

/**
 * @param {unknown} raw @param {string} label @returns {ParsedVersion}
 */
export function parseReleaseVersion(raw, label = "版本号") {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!VERSION_RE.test(text)) {
    throw new Error(`${label} 不是 MAJOR.MINOR.PATCH 形态：${JSON.stringify(raw)}`);
  }
  const parts = text.split(".");
  return {
    major: Number(parts[0]),
    minor: Number(parts[1]),
    patch: Number(parts[2]),
    text,
  };
}

/**
 * @param {ParsedVersion} a @param {ParsedVersion} b @returns {number}
 */
function compareSemver(a, b) {
  if (a.major !== b.major) {
    return a.major - b.major;
  }
  if (a.minor !== b.minor) {
    return a.minor - b.minor;
  }
  return a.patch - b.patch;
}

/**
 * 计算本次发布版本（纯函数）。
 * @param {{ current: unknown, previous?: unknown }} input @returns {string}
 */
export function resolveReleaseVersion(input) {
  const current = parseReleaseVersion(input.current, "当前版本");
  const rawPrevious = typeof input.previous === "string" ? input.previous.trim() : "";
  if (rawPrevious === "") {
    return current.text;
  }
  const previous = parseReleaseVersion(rawPrevious, "上一次发布版本");
  if (compareSemver(current, previous) > 0) {
    return current.text;
  }
  return `${previous.major}.${previous.minor}.${previous.patch + 1}`;
}

/**
 * @param {string} file @param {string} label @returns {string}
 */
function readVersionFromJson(file, label) {
  const abs = path.resolve(ROOT, file);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(abs, "utf8"));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`读不到或解析不了${label} ${file}：${reason}`, { cause: error });
  }
  const version = typeof parsed?.version === "string" ? parsed.version.trim() : "";
  if (version === "") {
    throw new Error(`${label} ${file} 里没有 version 字段`);
  }
  return version;
}

/** @param {string} confPath @returns {string} */
export function readTauriVersion(confPath = DEFAULT_TAURI_CONF) {
  return readVersionFromJson(confPath, "tauri.conf.json");
}

/** @param {string} manifestPath @returns {string} */
export function readManifestVersion(manifestPath) {
  return readVersionFromJson(manifestPath, "上一次发布清单");
}

/**
 * @param {string[]} argv @returns {{ tauriConf: string, previousFile: string }}
 */
export function parseReleaseVersionArgs(argv) {
  /** @param {string} name @param {string} [fallback] @returns {string} */
  const flag = (name, fallback = "") => {
    const i = argv.indexOf(name);
    if (i === -1) {
      return fallback;
    }
    const value = String(argv[i + 1] ?? "");
    if (value === "" || value.startsWith("--")) {
      throw new Error(`${name} 缺少取值`);
    }
    return value;
  };
  return {
    tauriConf: flag("--tauri-conf", DEFAULT_TAURI_CONF),
    previousFile: flag("--previous"),
  };
}

/**
 * @param {Array<string>} [argv] @param {{ log?: (line: string) => void, error?: (line: string) => void }} [io]
 * @returns {number}
 */
export function main(argv = scriptArgs(), io = {}) {
  const log = io.log ?? ((line) => writeStdout(`${line}\n`));
  const err = io.error ?? ((line) => process.stderr.write(`${line}\n`));
  try {
    const args = parseReleaseVersionArgs(argv);
    const current = readTauriVersion(args.tauriConf);
    const previous = args.previousFile ? readManifestVersion(args.previousFile) : "";
    log(resolveReleaseVersion({ current, previous }));
    return 0;
  } catch (error) {
    err(`[release-version] ✗ ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
